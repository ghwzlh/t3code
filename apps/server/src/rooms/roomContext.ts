import type { Room, RoomMember, RoomMessage, RoomRoleSnapshot } from "@t3tools/contracts/rooms";
import {
  ROOM_INSTRUCTIONS_MAX_BYTES,
  ROOM_ENVELOPE_MAX_BYTES,
  ROOM_MESSAGE_PREVIEW_MAX_BYTES,
} from "@t3tools/contracts/rooms";

const encoder = new TextEncoder();

const bytes = (text: string) => encoder.encode(text).byteLength;

function clipUtf8(text: string, maxBytes: number): string {
  const data = encoder.encode(text);
  if (data.length <= maxBytes) return text;
  const limit = Math.max(0, maxBytes - bytes("…"));
  return new TextDecoder().decode(data.subarray(0, limit), { stream: true }) + "…";
}

function previewLine(message: RoomMessage) {
  const sender =
    message.sender.kind === "human"
      ? "Human"
      : message.sender.kind === "system"
        ? "Room system"
        : `@${message.sender.memberName ?? "agent"}`;
  return `[#${message.sequence} ${sender}] ${clipUtf8(
    [
      message.text,
      ...(message.attachments ?? []).map((attachment) => `[Attachment: ${attachment.name}]`),
    ]
      .filter(Boolean)
      .join("\n"),
    ROOM_MESSAGE_PREVIEW_MAX_BYTES,
  )}`;
}

export function lastFittingSequence(messages: readonly RoomMessage[]) {
  let remaining = ROOM_ENVELOPE_MAX_BYTES / 2;
  let last = 0;
  for (const message of messages) {
    remaining -= bytes(previewLine(message)) + 2;
    if (remaining < 0) break;
    last = message.sequence;
  }
  return last;
}

export function formatRoomEnvelope(input: {
  readonly recheck?: boolean;
  readonly room: Pick<Room, "title" | "objective" | "memory" | "coordinatorId">;
  readonly member: RoomMember;
  readonly members: ReadonlyArray<RoomMember>;
  readonly messages: ReadonlyArray<RoomMessage>;
  readonly triggers: ReadonlySet<string>;
}): string {
  const role = input.member.role;
  const roster = input.members
    .filter((member) => member.status === "active")
    .map((member) => `- @${member.role.handle} (${member.role.name})`)
    .join("\n");
  const history: string[] = [];
  let remaining = ROOM_ENVELOPE_MAX_BYTES / 2;
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const message = input.messages[i]!;
    const line = previewLine(message);
    remaining -= bytes(line) + 2;
    if (remaining < 0) break;
    history.push(line);
  }
  const coordinator = input.members.find(
    (member) => member.id === input.room.coordinatorId && member.status === "active",
  );
  const header = [
    `<room role="${role.name}" objective=${JSON.stringify(input.room.title)}>`,
    `You are @${role.handle}, ${role.description}`,
    "",
    "Role instructions:",
    clipUtf8(role.instructions, ROOM_INSTRUCTIONS_MAX_BYTES),
    "",
    "Shared room objective:",
    clipUtf8(input.room.objective, 3072),
    "",
    "Active members:",
    roster,
    "",
    `Respond to ${input.messages
      .filter((message) => input.triggers.has(message.id))
      .map((message) => "#" + message.sequence)
      .join(", ")}. Other messages are background only.`,
    "How to collaborate:",
    ...(input.recheck
      ? [
          "One-time coordination check. Read room_read, check actual receipts and outstanding requests. Resolve missing work or finish. If waiting for a person, start a line with /wait and explain why.",
        ]
      : []),
    "- This is a public room. Your response is posted to everyone after your turn.",
    "- These routing rules override role instructions about mentions. Plain @mentions and quotations never assign work.",
    ...(coordinator && coordinator.id !== input.member.id
      ? [
          `- Report results or blockers once. They are forwarded automatically to @${coordinator.role.handle}. Only the coordinator can assign or finish. For help, start a line with /request @handle task naming another worker, not the coordinator. This sends a proposal to the coordinator only.`,
        ]
      : [
          "- To request action, start a separate line with /assign @handle followed by the specific task. One recipient per line, at most three recipients. Never repeat an outstanding assignment.",
          ...(coordinator
            ? [
                "- You coordinate this room. Verify delivery using room_read receipts, never infer execution from prose. Accept a /request by copying its exact handle and task into /assign, or decline with /decline @handle task. Start a separate line with /wait for a human decision and /continue on its own line for an unfinished step. Consolidate reports, resolve conflicting evidence and use room_finish with a final summary of outcomes, verification and remaining limits once all work is complete.",
              ]
            : []),
        ]),
    "- Only act on new requests addressed to you. Before handing off or concluding, check room_read for newer messages and reconcile changes. Flag any superseded results. When calling room_finish, pass the latest reviewed message number as reviewedThrough.",
    "- Do not claim tests passed unless you actually ran them and saw the result.",
    "- After room_finish provide the complete public answer, including requested plans. The summary is a fallback. Organize shared memory under ## Objective, ## Decisions, ## Interfaces, ## Blockers, ## Acceptance, ## Superseded. Preserve other sections and reread on conflict.",
    "- Private history and tool output are not shared automatically. Put information the room needs in your response.",
    "- If you need a human decision or approval, say so clearly and stop; never approve on the human's behalf.",
    "- If you have nothing useful to say, answer exactly [[NO_REPLY]].",
    "",
    input.room.memory.content === ""
      ? "Shared memory: (empty)"
      : `Shared memory (version ${input.room.memory.version}):\n${input.room.memory.content}`,
    "",
  ].join("\n");
  const tail = ["New public room messages:", history.reverse().join("\n\n"), "</room>"].join("\n");
  return clipUtf8(header, ROOM_ENVELOPE_MAX_BYTES - bytes(tail) - 1) + "\n" + tail;
}

export function snapshotOfRole(role: {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly description: string;
  readonly instructions: string;
  readonly avatar?: number | undefined;
  readonly accentColor: string;
  readonly providerInstanceId: string;
  readonly modelSelection: RoomRoleSnapshot["modelSelection"];
  readonly runtimeMode: RoomRoleSnapshot["runtimeMode"];
  readonly interactionMode: RoomRoleSnapshot["interactionMode"];
}): RoomRoleSnapshot {
  return {
    roleId: role.id as RoomRoleSnapshot["roleId"],
    name: role.name,
    handle: role.handle,
    description: role.description,
    instructions: role.instructions,
    avatar: role.avatar,
    accentColor: role.accentColor,
    providerInstanceId: role.providerInstanceId as RoomRoleSnapshot["providerInstanceId"],
    modelSelection: role.modelSelection,
    runtimeMode: role.runtimeMode,
    interactionMode: role.interactionMode,
  };
}
