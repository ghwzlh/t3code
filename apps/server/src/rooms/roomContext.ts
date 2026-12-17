import type { Room, RoomMember, RoomMessage, RoomRoleSnapshot } from "@t3tools/contracts";
import {
  ROOM_INSTRUCTIONS_MAX_BYTES,
  ROOM_ENVELOPE_MAX_BYTES,
  ROOM_MESSAGE_PREVIEW_MAX_BYTES,
} from "@t3tools/contracts";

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
    message.text,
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
  readonly room: Pick<Room, "title" | "objective" | "memory">;
  readonly member: RoomMember;
  readonly members: ReadonlyArray<RoomMember>;
  readonly messages: ReadonlyArray<RoomMessage>;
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
    "How to collaborate:",
    "- This is a public room. Your response is posted to everyone after your turn.",
    "- Mention active members with @handle when you need them to act or answer. Mentioning is what wakes them.",
    "- Do not use @all. Address at most three members in one response.",
    "- Do not claim tests passed unless you actually ran them and saw the result.",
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
