import { NonNegativeInt, ThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import { RoomError, type Room, type RoomId, type RoomMember } from "@t3tools/contracts/rooms";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { RoomGateway } from "./RoomGateway.ts";
import { isRoomTerminal } from "./roomDelivery.ts";

export const RoomReadResult = Schema.Struct({
  roomId: Schema.String,
  status: Schema.String,
  objective: Schema.String,
  members: Schema.Array(Schema.String),
  memory: Schema.String,
  memoryVersion: NonNegativeInt,
  messages: Schema.Array(Schema.String),
  runs: Schema.optional(Schema.Array(Schema.String)),
  receipts: Schema.optional(Schema.Array(Schema.String)),
});
export const MemoryInput = Schema.Struct({
  content: Schema.String.check(Schema.isMaxLength(64 * 1024)),
  expectedVersion: NonNegativeInt,
});
export const FinishInput = Schema.Struct({
  summary: Schema.String.check(Schema.isMaxLength(20000)),
  reviewedThrough: Schema.optional(NonNegativeInt),
});
const Operation = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read") }),
  Schema.Struct({ kind: Schema.Literal("memory"), ...MemoryInput.fields }),
  Schema.Struct({ kind: Schema.Literal("finish"), ...FinishInput.fields }),
]);
const Reply = Schema.Union([
  Schema.Struct({ error: Schema.String }),
  Schema.Struct({ version: NonNegativeInt }),
  Schema.Struct({ snapshot: RoomReadResult }),
  Schema.Struct({ status: Schema.String }),
]);
export type RoomOperation = typeof Operation.Type;
export type RoomReply = typeof Reply.Type;
export const ExchangeInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  response: Schema.optional(Schema.Struct({ id: Schema.String, reply: Reply })),
});
export const ExchangeOutput = Schema.Struct({
  request: Schema.optional(Schema.Struct({ id: Schema.String, operation: Operation })),
});
export interface RemoteTurn {
  readonly roomId: RoomId;
  readonly member: RoomMember;
  readonly deliveryId: string;
  readonly runId: RunId;
}
export function roomReadResult(room: Room) {
  return {
    roomId: room.id,
    status: room.status,
    objective: room.objective,
    members: room.members.map(
      (member) => `@${member.role.handle} (${member.role.name}, ${member.status})`,
    ),
    runs: room.runs?.map(
      (run) =>
        `@${room.members.find((m) => m.id === run.memberId)?.role.handle} #${run.throughSequence} ${run.status} (${run.tools} tools, ${run.failures} failed)`,
    ),
    receipts: room.receipts?.map(
      (item) =>
        `#${item.sequence ?? room.messages.find((m) => m.id === item.messageId)?.sequence} ${item.kind} @${item.handle} ${item.task} [${item.status}]`,
    ),
    memory: room.memory.content,
    memoryVersion: room.memory.version,
    messages: room.messages.map((message) => {
      const author = room.members.find((member) => member.id === message.sender.memberId);
      return `#${message.sequence} ${author ? "@" + author.role.handle : message.sender.kind}: ${message.text}${message.finalAnswer ? "\n" + message.finalAnswer : ""}`;
    }),
  };
}

// The room owner can reach the member over its link. The reverse link need not exist.
export function makeRoomExchange(
  gateway: RoomGateway["Service"],
  uuid: () => Effect.Effect<string>,
) {
  const pending = new Map<
    string,
    {
      threadId: ThreadId;
      runId: RunId;
      operation: RoomOperation;
      result: Deferred.Deferred<RoomReply>;
    }
  >();
  const verify = Effect.fn("RoomExchange.verify")(function* (threadId: ThreadId, runId: RunId) {
    const run = yield* gateway.readRun(threadId, runId);
    if (
      !run ||
      run.status === "queued" ||
      isRoomTerminal(run.status) ||
      !run.userMessageId?.includes(":thread-send:delivery%3Aroom%3A") ||
      (yield* gateway.finalAssistantText(threadId, runId)) === null
    )
      return yield* new RoomError({
        code: "forbidden",
        message: "This turn is not an active room delivery.",
      });
  });
  const request = Effect.fn("RoomExchange.request")(function* (
    threadId: ThreadId,
    runId: RunId,
    operation: RoomOperation,
  ) {
    yield* verify(threadId, runId);
    const id = yield* uuid();
    const result = yield* Deferred.make<RoomReply>();
    const response = yield* Effect.acquireUseRelease(
      Effect.sync(() => pending.set(id, { threadId, runId, operation, result })),
      () => Deferred.await(result).pipe(Effect.timeoutOption("60 seconds")),
      () => Effect.sync(() => pending.delete(id)),
    );
    if (Option.isNone(response))
      return yield* new RoomError({
        code: "unavailable",
        message: "The room host did not confirm the operation. Read the room before retrying.",
      });
    return response.value;
  });
  const exchange = Effect.fn("RoomExchange.exchange")(function* ({
    threadId,
    runId,
    response,
  }: typeof ExchangeInput.Type): Effect.fn.Return<typeof ExchangeOutput.Type, RoomError> {
    for (const [id, entry] of pending) {
      if (entry.threadId !== threadId || entry.runId !== runId) continue;
      if (response && response.id !== id) continue;
      yield* verify(threadId, runId);
      if (!response) return { request: { id, operation: entry.operation } };
      pending.delete(id);
      yield* Deferred.succeed(entry.result, response.reply);
      break;
    }
    return {};
  });
  return { request, exchange };
}
