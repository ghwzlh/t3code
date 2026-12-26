import { RoomError, type RoomMember } from "@t3tools/contracts/rooms";
import { OrchestratorMcpThreadReadResult } from "@t3tools/contracts/orchestratorMcp";
import { type EnvironmentId, type RunId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import type { PeerMcpClient } from "../peer/PeerMcpClient.ts";

const terminal = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
] as const satisfies ReadonlyArray<OrchestrationV2RunStatus>;
export function isRoomTerminal(status: string): status is (typeof terminal)[number] {
  return terminal.some((value) => value === status);
}

export const readRemoteReply = Effect.fn("RoomDelivery.readRemoteReply")(function* (
  client: PeerMcpClient["Service"],
  environmentId: EnvironmentId,
  member: RoomMember,
  wake: RunId,
  messageId: string | undefined,
  mode: "reply" | "ownership" = "reply",
) {
  const read = (cursor: Record<string, unknown>) =>
    client.call({
      environmentId,
      tool: "t3_thread_read",
      arguments: {
        threadId: member.threadId,
        view: "messages",
        limit: 100,
        maxCharsPerItem: mode === "reply" ? 20000 : 64,
        ...cursor,
      },
      limits: {
        runtimeMode: member.role.runtimeMode,
        interactionMode: member.role.interactionMode,
      },
      success: OrchestratorMcpThreadReadResult,
    });
  let beforePosition: number | undefined;
  let answer: { text: string; itemId: string } | undefined;
  while (true) {
    const page = yield* read(beforePosition === undefined ? {} : { beforePosition });
    for (const item of [...page.items].reverse()) {
      if (item.type === "user_message" && item.createdBy === "user") return null;
      if (item.runId !== wake) continue;
      if (
        item.type === "user_message" &&
        item.createdBy === "agent" &&
        (messageId === undefined || item.messageId === messageId)
      )
        return answer ?? { text: "", itemId: undefined };
      if (
        mode === "ownership" ||
        item.type !== "assistant_message" ||
        item.subagentId !== undefined ||
        answer !== undefined ||
        !item.text?.trim()
      )
        continue;
      let text = item.text;
      let offset = item.nextTextOffset;
      while (offset != null) {
        const more = yield* read({ itemId: item.itemId, textOffset: offset });
        const part = more.items.find((entry) => entry.itemId === item.itemId);
        if (!part || (part.nextTextOffset != null && part.nextTextOffset <= offset)) return null;
        text += part.text ?? "";
        offset = part.nextTextOffset;
      }
      answer = { text: text.trim(), itemId: item.itemId };
    }
    if (
      page.earlierPosition == null ||
      (beforePosition !== undefined && page.earlierPosition >= beforePosition)
    )
      return null;
    beforePosition = page.earlierPosition;
  }
});

export const lookupRemoteDelivery = Effect.fn("RoomDelivery.lookupRemoteDelivery")(function* (
  client: PeerMcpClient["Service"],
  environmentId: EnvironmentId,
  member: RoomMember,
  deliveryId: string,
) {
  const suffix = `:thread-send:${encodeURIComponent(deliveryId)}`;
  let beforePosition: number | undefined;
  while (true) {
    const page = yield* client.call({
      environmentId,
      tool: "t3_thread_read",
      arguments: {
        threadId: member.threadId,
        view: "messages",
        limit: 100,
        maxCharsPerItem: 64,
        ...(beforePosition === undefined ? {} : { beforePosition }),
      },
      limits: {
        runtimeMode: member.role.runtimeMode,
        interactionMode: member.role.interactionMode,
      },
      success: OrchestratorMcpThreadReadResult,
    });
    for (const item of page.items) {
      if (
        item.type === "user_message" &&
        item.createdBy === "agent" &&
        item.messageId?.endsWith(suffix) &&
        item.runId
      )
        return { runId: item.runId, messageId: item.messageId };
    }
    if (page.earlierPosition == null) return null;
    if (beforePosition !== undefined && page.earlierPosition >= beforePosition)
      return yield* new RoomError({
        code: "unavailable",
        message: "Remote message history did not advance.",
      });
    beforePosition = page.earlierPosition;
  }
});
