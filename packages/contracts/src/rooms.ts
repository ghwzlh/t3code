import * as Schema from "effect/Schema";
import { IsoDateTime, ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { ChatAttachment } from "./chatAttachment.ts";
import { EnvironmentId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const RoomId = TrimmedNonEmptyString.pipe(Schema.brand("RoomId"));
export type RoomId = typeof RoomId.Type;
export const RoomRoleId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/u),
).pipe(Schema.brand("RoomRoleId"));
export type RoomRoleId = typeof RoomRoleId.Type;
export const RoomMemberId = TrimmedNonEmptyString.pipe(Schema.brand("RoomMemberId"));
export type RoomMemberId = typeof RoomMemberId.Type;
export const RoomMessageId = TrimmedNonEmptyString.pipe(Schema.brand("RoomMessageId"));
export type RoomMessageId = typeof RoomMessageId.Type;

/** Zero means no cumulative turn limit. Relay depth still bounds each automatic handoff chain. */
export const ROOM_DEFAULT_MAX_TURNS = 0;
const RoomTurnLimit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export function roomTurnLimitReached(limit: number, used: number) {
  return limit > 0 && used >= limit;
}
export const ROOM_DEFAULT_MAX_DEPTH = 12;
export const ROOM_MAX_TARGETS = 3;
export const ROOM_MAX_MEMBERS = 8;
const ROOM_MEMORY_MAX_BYTES = 64 * 1024;
export const ROOM_ENVELOPE_MAX_BYTES = 24 * 1024;
export const ROOM_MESSAGE_PREVIEW_MAX_BYTES = 4 * 1024;

export const ROOM_AVATAR_COUNT = 20;
const RoomAvatarIndex = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: ROOM_AVATAR_COUNT - 1 }),
);
export const ROOM_INSTRUCTIONS_MAX_BYTES = 4096;

/** The provider thread a locally created room member runs in. */
export function roomMemberThreadId(roomId: RoomId, index: number): ThreadId {
  return ThreadId.make(`thread:${roomId}:member:${index}`);
}

/** True for threads minted by a room, so they can be hidden from the ordinary thread list. */
export function isRoomMemberThreadId(threadId: string): boolean {
  return /^thread:room:[^:]+:member:\d+$/u.test(threadId);
}

export const ROOM_ACCENT_COLORS = ["stone", "rose", "mist", "sage", "amber", "aqua"] as const;
export type RoomAccentColor = (typeof ROOM_ACCENT_COLORS)[number];
const ROOM_ACCENT_HEX: Readonly<Record<RoomAccentColor, string>> = {
  stone: "#78716c",
  rose: "#c98a93",
  mist: "#7d95b5",
  sage: "#8aa58a",
  amber: "#c9a06a",
  aqua: "#7fb3b0",
};
export function roomAccentHex(color: string): string {
  return ROOM_ACCENT_HEX[color as RoomAccentColor] ?? ROOM_ACCENT_HEX.stone;
}

export const RoomStatus = Schema.Literals([
  "active",
  "stopping",
  "paused",
  "stopped",
  "completed",
  "archived",
]);
export type RoomStatus = typeof RoomStatus.Type;

export const RoomMemberStatus = Schema.Literals(["active", "muted", "removed"]);
export type RoomMemberStatus = typeof RoomMemberStatus.Type;

export const RoomUnmentionedPolicy = Schema.Literals(["none", "last_speaker", "member", "all"]);
export type RoomUnmentionedPolicy = typeof RoomUnmentionedPolicy.Type;

export const RoomRole = Schema.Struct({
  id: RoomRoleId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  handle: TrimmedNonEmptyString.check(
    Schema.isMaxLength(32),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/u),
  ),
  description: Schema.String.check(Schema.isMaxLength(500)),
  instructions: Schema.String,
  avatar: Schema.optional(RoomAvatarIndex),
  accentColor: Schema.String.check(Schema.isMaxLength(32)),
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  builtIn: Schema.Boolean,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type RoomRole = typeof RoomRole.Type;

export const RoomRoleSnapshot = Schema.Struct({
  roleId: RoomRoleId,
  name: Schema.String,
  handle: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  avatar: Schema.optional(RoomAvatarIndex),
  accentColor: Schema.String,
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
});
export type RoomRoleSnapshot = typeof RoomRoleSnapshot.Type;

export const RoomMember = Schema.Struct({
  id: RoomMemberId,
  roomId: RoomId,
  threadId: ThreadId,
  /** Absent for a member on this environment; set for a member on a linked one. */
  environmentId: Schema.optional(EnvironmentId),
  role: RoomRoleSnapshot,
  status: RoomMemberStatus,
  generation: Schema.Int.check(Schema.isGreaterThan(0)),
  unreadFrom: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lastSpokeAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type RoomMember = typeof RoomMember.Type;

export const RoomMessageSender = Schema.Struct({
  kind: Schema.Literals(["human", "agent", "system"]),
  memberId: Schema.optional(RoomMemberId),
  memberName: Schema.optional(Schema.String),
  roleName: Schema.optional(Schema.String),
  generation: Schema.optional(Schema.Int),
});
export type RoomMessageSender = typeof RoomMessageSender.Type;

export const RoomMessage = Schema.Struct({
  id: RoomMessageId,
  roomId: RoomId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  sender: RoomMessageSender,
  text: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(ChatAttachment)),
  sourceThreadId: Schema.optional(ThreadId),
  sourceRunId: Schema.optional(Schema.String),
  finishSummary: Schema.optional(Schema.String),
  finalAnswer: Schema.optional(Schema.String),
  throughSequence: Schema.optional(Schema.Int),
  sourceMessageIds: Schema.Array(RoomMessageId),
  depth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  createdAt: IsoDateTime,
});
export type RoomMessage = typeof RoomMessage.Type;

export const RoomMemory = Schema.Struct({
  content: Schema.String,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  updatedAt: IsoDateTime,
  updatedBy: Schema.optional(RoomMemberId),
});
export type RoomMemory = typeof RoomMemory.Type;

export const RoomActivity = Schema.Struct({
  id: Schema.String,
  sourceItemId: Schema.optional(TurnItemId),
  commandDescription: Schema.optional(Schema.String),
  changedFiles: Schema.optional(Schema.Array(Schema.String)),
  itemType: Schema.optional(
    Schema.Literals([
      "command_execution",
      "file_change",
      "file_search",
      "web_search",
      "dynamic_tool",
      "subagent",
    ]),
  ),
  memberId: RoomMemberId,
  runId: Schema.String,
  afterSequence: Schema.Int,
  kind: Schema.Literals(["reasoning", "tool", "message"]),
  text: Schema.String,
  status: Schema.Literals(["running", "completed", "failed", "interrupted"]),
  createdAt: IsoDateTime,
});
export type RoomActivity = typeof RoomActivity.Type;

const RoomMessageContent = Schema.Struct({
  replyTo: Schema.optional(RoomMessageId),
  text: Schema.String.check(Schema.isMaxLength(100_000)),
  attachments: Schema.optionalKey(Schema.Array(ChatAttachment)),
}).check(
  Schema.makeFilter(
    (input) =>
      input.text.trim().length > 0 ||
      (input.attachments?.length ?? 0) > 0 ||
      "Write a message or attach a file.",
  ),
);

export const RoomScheduleInput = Schema.Union([
  Schema.Struct({ roomId: RoomId, cancelId: TrimmedNonEmptyString }),
  Schema.Struct({
    roomId: RoomId,
    ...RoomMessageContent.fields,
    halfHours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 17520 })),
  }),
]);
export type RoomScheduleInput = typeof RoomScheduleInput.Type;

export const RoomRun = Schema.Struct({
  id: Schema.String,
  memberId: RoomMemberId,
  runId: Schema.optional(Schema.String),
  throughSequence: Schema.Int,
  sourceMessageIds: Schema.Array(RoomMessageId),
  status: Schema.String,
  startedAt: IsoDateTime,
  updatedAt: IsoDateTime,
  tools: Schema.Int,
  thoughts: Schema.optional(Schema.Int),
  failures: Schema.Int,
  removed: Schema.Int,
  recheck: Schema.Boolean,
  stoppedByUser: Schema.optional(Schema.Boolean),
});
export type RoomRun = typeof RoomRun.Type;
export const RoomReceipt = Schema.Struct({
  messageId: RoomMessageId,
  sequence: Schema.optional(Schema.Int),
  ordinal: Schema.Int,
  handle: Schema.String,
  task: Schema.String,
  kind: Schema.Literals(["assign", "request"]),
  status: Schema.String,
  deliveryId: Schema.optional(Schema.String),
});
export type RoomReceipt = typeof RoomReceipt.Type;

export const Room = Schema.Struct({
  runs: Schema.optional(Schema.Array(RoomRun)),
  receipts: Schema.optional(Schema.Array(RoomReceipt)),
  memoryRevision: Schema.optional(RoomMemory),
  moreTools: Schema.optional(Schema.Boolean),
  coordinatorId: Schema.optional(Schema.NullOr(RoomMemberId)),
  tasks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        memberId: RoomMemberId,
        runId: Schema.optional(Schema.String),
        throughSequence: Schema.Int,
        pending: Schema.Int,
      }),
    ),
  ),
  scheduled: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        preview: Schema.String,
        sendAt: IsoDateTime,
        failed: Schema.Boolean,
      }),
    ),
  ),
  activities: Schema.optional(Schema.Array(RoomActivity)),
  id: RoomId,
  projectId: Schema.String,
  /** The worktree this room's local members share; omitted when the project has no worktree. */
  worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  worktreeBranch: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  title: TrimmedNonEmptyString,
  objective: Schema.String,

  status: RoomStatus,
  epoch: Schema.Int.check(Schema.isGreaterThan(0)),
  turnsUsed: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxTurns: RoomTurnLimit,
  hasWork: Schema.optional(Schema.Boolean),
  storageWarning: Schema.optional(Schema.Boolean),
  maxDepth: Schema.Int.check(Schema.isGreaterThan(0)),
  maxTargets: Schema.Int.check(Schema.isGreaterThan(0)),
  unmentionedPolicy: RoomUnmentionedPolicy,
  defaultMemberId: Schema.optional(RoomMemberId),
  lastSpeakerMemberId: Schema.optional(RoomMemberId),
  pauseReason: Schema.optional(Schema.String),
  finishRequestedBy: Schema.optional(RoomMemberId),
  members: Schema.Array(RoomMember),
  memory: RoomMemory,
  messages: Schema.Array(RoomMessage),
  nextSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Room = typeof Room.Type;

export const RoomMemberSpec = Schema.Struct({
  roleId: RoomRoleId,
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  handle: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(32), Schema.isPattern(/^[a-z][a-z0-9_-]*$/u)),
  ),
});
export type RoomMemberSpec = typeof RoomMemberSpec.Type;

export const RoomCreateInput = Schema.Struct({
  coordinatorHandle: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectId: Schema.String,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  objective: Schema.String,
  members: Schema.Array(RoomMemberSpec).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(ROOM_MAX_MEMBERS),
  ),
  maxTurns: Schema.optional(RoomTurnLimit),
  maxDepth: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  unmentionedPolicy: Schema.optional(RoomUnmentionedPolicy),
});
export type RoomCreateInput = typeof RoomCreateInput.Type;

export const RoomUpdateInput = Schema.Struct({
  coordinatorId: Schema.optional(Schema.NullOr(RoomMemberId)),
  roomId: RoomId,
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  objective: Schema.optional(Schema.String),
  maxTurns: Schema.optional(RoomTurnLimit),
  maxDepth: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  unmentionedPolicy: Schema.optional(RoomUnmentionedPolicy),
  defaultMemberId: Schema.optional(Schema.NullOr(RoomMemberId)),
});
export type RoomUpdateInput = typeof RoomUpdateInput.Type;

export const RoomPostInput = Schema.Struct({
  roomId: RoomId,
  ...RoomMessageContent.fields,
  /** An explicit new objective. Ordinary follow-ups keep the current epoch and remaining budget. */
  startNewEpoch: Schema.optional(Schema.Boolean),
});
export type RoomPostInput = typeof RoomPostInput.Type;

export const RoomMemberAddInput = Schema.Struct({
  roomId: RoomId,
  roleId: RoomRoleId,
  environmentId: Schema.optional(EnvironmentId),
  projectId: Schema.optional(TrimmedNonEmptyString),
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  handle: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(32), Schema.isPattern(/^[a-z][a-z0-9_-]*$/u)),
  ),
});
export type RoomMemberAddInput = typeof RoomMemberAddInput.Type;

export const RoomMemberAction = Schema.Literals(["mute", "unmute", "remove", "resume", "takeover"]);
export type RoomMemberAction = typeof RoomMemberAction.Type;

export const RoomMemberActionInput = Schema.Struct({
  roomId: RoomId,
  memberId: RoomMemberId,
  action: RoomMemberAction,
});
export type RoomMemberActionInput = typeof RoomMemberActionInput.Type;

export const RoomLifecycleAction = Schema.Literals([
  "pause",
  "resume",
  "interrupt",
  "stop",
  "archive",
  "restore",
]);
export type RoomLifecycleAction = typeof RoomLifecycleAction.Type;

export const RoomLifecycleInput = Schema.Struct({
  roomId: RoomId,
  action: RoomLifecycleAction,
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});
export type RoomLifecycleInput = typeof RoomLifecycleInput.Type;

export const RoomDeleteInput = Schema.Struct({ roomId: RoomId });
export type RoomDeleteInput = typeof RoomDeleteInput.Type;

export const RoomMemoryUpdateInput = Schema.Struct({
  roomId: RoomId,
  content: Schema.String.check(Schema.isMaxLength(ROOM_MEMORY_MAX_BYTES)),
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type RoomMemoryUpdateInput = typeof RoomMemoryUpdateInput.Type;

export const RoomFinishInput = Schema.Struct({
  roomId: RoomId,
  summary: Schema.String.check(Schema.isMaxLength(20_000)),
});
export type RoomFinishInput = typeof RoomFinishInput.Type;

export const RoomRoleSaveInput = Schema.Struct({
  roleId: Schema.optional(RoomRoleId),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  handle: TrimmedNonEmptyString.check(
    Schema.isMaxLength(32),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/u),
  ),
  description: Schema.String.check(Schema.isMaxLength(500)),
  instructions: Schema.String,
  avatar: Schema.optional(RoomAvatarIndex),
  accentColor: Schema.String.check(Schema.isMaxLength(32)),
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
});
export type RoomRoleSaveInput = typeof RoomRoleSaveInput.Type;

export const RoomListInput = Schema.Struct({ projectId: Schema.optional(Schema.String) });
export type RoomListInput = typeof RoomListInput.Type;
export const RoomGetInput = Schema.Struct({
  roomId: RoomId,
  beforeSequence: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  tools: Schema.optional(
    Schema.Struct({
      deliveryId: TrimmedNonEmptyString,
      beforeId: Schema.optional(Schema.Int),
      failuresOnly: Schema.optional(Schema.Boolean),
      includeReasoning: Schema.optional(Schema.Boolean),
    }),
  ),
  memoryVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});
export type RoomGetInput = typeof RoomGetInput.Type;
export const RoomSummaryMember = Schema.Struct({
  id: RoomMemberId,
  threadId: ThreadId,
  name: Schema.String,
  handle: Schema.String,
  avatar: Schema.optional(RoomAvatarIndex),
  accentColor: Schema.String,
  providerInstanceId: ProviderInstanceId,
  status: RoomMemberStatus,
  environmentId: Schema.optional(EnvironmentId),
});
export type RoomSummaryMember = typeof RoomSummaryMember.Type;

export const RoomSummary = Schema.Struct({
  id: RoomId,
  projectId: Schema.String,
  title: Room.fields.title,
  status: RoomStatus,
  turnsUsed: Room.fields.turnsUsed,
  maxTurns: Room.fields.maxTurns,
  members: Schema.Array(RoomSummaryMember),
  updatedAt: IsoDateTime,
});
export type RoomSummary = typeof RoomSummary.Type;
export const RoomListResult = Schema.Struct({ rooms: Schema.Array(RoomSummary) });
export const RoomFrame = Schema.Union([
  Schema.Struct({ snapshot: Room }),
  Schema.Struct({
    delta: Schema.Struct({
      ...Room.fields,
      removedRunIds: Schema.optional(Schema.Array(Schema.String)),
      removedActivityIds: Schema.optional(Schema.Array(Schema.String)),
      memory: Schema.optional(RoomMemory),
      members: Schema.optional(Room.fields.members),
      objective: Schema.optional(Schema.String),
    }),
  }),
]);
export type RoomFrame = typeof RoomFrame.Type;
export type RoomListResult = typeof RoomListResult.Type;
export const RoomRoleDeleteInput = Schema.Struct({ roleId: RoomRoleId });
export type RoomRoleDeleteInput = typeof RoomRoleDeleteInput.Type;
export const RoomRoleListResult = Schema.Struct({ roles: Schema.Array(RoomRole) });
export type RoomRoleListResult = typeof RoomRoleListResult.Type;

export const ROOM_STORAGE_WARNING_BYTES = 1024 ** 3;
export const RoomStorageAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("automatic"), enabled: Schema.Boolean }),
  Schema.Struct({ action: Schema.Literal("clean") }),
  Schema.Struct({ action: Schema.Literal("attachments"), roomId: RoomId }),
]);
export type RoomStorageAction = typeof RoomStorageAction.Type;
export const RoomStorageReport = Schema.Struct({
  automatic: Schema.Boolean,
  bytes: Schema.Int,
  expired: Schema.Int,
  rooms: Schema.Array(
    Schema.Struct({
      id: RoomId,
      title: Schema.String,
      status: RoomStatus,
      busy: Schema.Boolean,
      messages: Schema.Int,
      messageBytes: Schema.Int,
      activityBytes: Schema.Int,
      threadBytes: Schema.Int,
      attachmentBytes: Schema.Int,
      removableBytes: Schema.Int,
      summary: Schema.String,
    }),
  ),
});
export type RoomStorageReport = typeof RoomStorageReport.Type;

export const ROOM_WS_METHODS = {
  storage: "rooms.storage",
  manageStorage: "rooms.manageStorage",
  list: "rooms.list",
  get: "rooms.get",
  subscribe: "rooms.subscribe",
  create: "rooms.create",
  post: "rooms.post",
  schedule: "rooms.schedule",
  update: "rooms.update",
  lifecycle: "rooms.lifecycle",
  delete: "rooms.delete",
  memberAdd: "rooms.memberAdd",
  memberAction: "rooms.memberAction",
  memoryUpdate: "rooms.memoryUpdate",
  roleList: "rooms.roleList",
  roleSave: "rooms.roleSave",
  roleDelete: "rooms.roleDelete",
} as const;

export class RoomError extends Schema.TaggedError<RoomError>()("RoomError", {
  code: Schema.Literals([
    "not_found",
    "invalid_request",
    "forbidden",
    "conflict",
    "unavailable",
    "limit_exceeded",
  ]),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface RoomMentionMember {
  readonly id: string;
  readonly threadId: string;
  readonly name: string;
  readonly handle: string;
  readonly status: RoomMemberStatus;
}

export interface RoomMentions {
  readonly targets: ReadonlyArray<string>;
  readonly mentionAll: boolean;
  readonly noReply: boolean;
}

const FENCED_CODE = /```[\s\S]*?```|~~~[\s\S]*?~~~/gu;
const INLINE_CODE = /`+[^`\n]*`+/gu;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Mentions are parsed from prose only; code examples never wake an agent. */
function maskRoomMentions(text: string): string {
  return text
    .replace(FENCED_CODE, (code) => " ".repeat(code.length))
    .replace(INLINE_CODE, (code) => " ".repeat(code.length));
}

export function roomAssignments(text: string) {
  return roomDirectives(text)
    .filter((d) => d.kind === "assign")
    .map(({ handle, task }) => ({ handle, task }));
}

export function roomCoordinationSignal(text: string) {
  const prose = maskRoomMentions(text);
  return /^\/wait(?:\s|$)/mu.test(prose)
    ? "wait"
    : /^\/continue\s*$/mu.test(prose)
      ? "continue"
      : undefined;
}
export function declinedRoomRequests(text: string) {
  return [
    ...text
      .replace(FENCED_CODE, " ")
      .matchAll(/^\/decline[ \t]+[@＠]([a-z][a-z0-9_-]*)[ \t]+(\S.*)$/gimu),
  ].map((match) => ({
    handle: match[1]!.toLowerCase(),
    task: match[2]!.trim().replace(/\s+/gu, " "),
  }));
}
export function roomDirectives(text: string) {
  const assignments = [];
  const prose = text.replace(FENCED_CODE, " ");
  for (const match of prose.matchAll(
    /^\/(assign|request)[ \t]+[@＠]([^\s]+)(?:[ \t]+(.*))?$/gimu,
  )) {
    assignments.push({
      kind: match[1]!.toLowerCase() === "request" ? ("request" as const) : ("assign" as const),
      handle: match[2]!.toLowerCase(),
      task: (match[3] ?? "").trim().replace(/\s+/gu, " "),
    });
  }
  return assignments;
}

export function parseRoomMentions(
  text: string,
  members: ReadonlyArray<RoomMentionMember>,
  sender: { readonly kind: "human" | "agent"; readonly memberId?: string },
): RoomMentions {
  const noReply = text.trim() === "[[NO_REPLY]]";
  if (noReply) return { targets: [], mentionAll: false, noReply };
  const active = members.filter(
    (member) => member.status === "active" && member.id !== sender.memberId,
  );
  if (sender.kind === "agent") {
    const targets = new Set(
      roomAssignments(text)
        .filter((d) => d.task)
        .map(({ handle }) => handle),
    );
    return {
      targets: active.filter((member) => targets.has(member.handle)).map((member) => member.id),
      mentionAll: false,
      noReply,
    };
  }
  const prose = maskRoomMentions(text).replace(/^[ \t]*>.*$/gmu, "");
  const allPattern = /(^|[^\p{L}\p{N}_.%+-])[@＠](all|所有人)(?![\p{L}\p{N}_-])/giu;
  const mentionAll = allPattern.test(prose);
  const mentioned = new Set<string>();
  for (const member of [...active].sort(
    (left, right) => right.handle.length - left.handle.length,
  )) {
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_.%+\\-])[@＠]${escapeRegex(member.handle)}(?![\\p{L}\\p{N}_-])`,
      "iu",
    );
    if (pattern.test(prose)) mentioned.add(member.id);
  }
  return {
    targets: active.filter((member) => mentioned.has(member.id)).map((member) => member.id),
    mentionAll,
    noReply,
  };
}

export interface RoomMentionRenderMember {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
}

export type RoomMentionSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "mention"; readonly target: string; readonly label: string };

const ALL_MENTION = /(^|[^\p{L}\p{N}_.%+-])[@＠](all|所有人)(?![\p{L}\p{N}_-])/giu;

/** Splits prose into text runs and mention chips for rendering; code stays text. */
export function splitRoomMentions(
  text: string,
  members: ReadonlyArray<RoomMentionRenderMember>,
): ReadonlyArray<RoomMentionSegment> {
  const prose = maskRoomMentions(text);
  const candidates: Array<{
    readonly start: number;
    readonly end: number;
    readonly target: string;
    readonly label: string;
  }> = [];
  const handles = [...members].sort((left, right) => right.handle.length - left.handle.length);
  for (const member of handles) {
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_.%+\\-])[@＠]${escapeRegex(member.handle)}(?![\\p{L}\\p{N}_-])`,
      "giu",
    );
    for (const match of prose.matchAll(pattern)) {
      const start = match.index + (match[1]?.length ?? 0);
      candidates.push({
        start,
        end: start + 1 + member.handle.length,
        target: member.handle,
        label: member.name,
      });
    }
  }
  for (const match of prose.matchAll(ALL_MENTION)) {
    const start = match.index + (match[1]?.length ?? 0);
    const token = match[2]!;
    candidates.push({
      start,
      end: start + 1 + token.length,
      target: "all",
      label: `@${token}`,
    });
  }
  candidates.sort((left, right) => left.start - right.start || right.end - left.end);
  const segments: RoomMentionSegment[] = [];
  let cursor = 0;
  const pushText = (value: string) => {
    if (value === "") return;
    const previous = segments.at(-1);
    if (previous?.kind === "text") {
      segments[segments.length - 1] = { kind: "text", text: previous.text + value };
    } else {
      segments.push({ kind: "text", text: value });
    }
  };
  for (const candidate of candidates) {
    if (candidate.start < cursor) continue;
    pushText(text.slice(cursor, candidate.start));
    segments.push({ kind: "mention", target: candidate.target, label: candidate.label });
    cursor = candidate.end;
  }
  pushText(text.slice(cursor));
  return segments;
}

export interface RoomRoutingInput {
  readonly sender: "human" | "member";
  readonly status: RoomStatus;
  readonly turnsUsed: number;
  readonly maxTurns: number;
  readonly depth: number;
  readonly maxDepth: number;
  readonly mentionedIds: ReadonlyArray<string>;
  readonly mentionAll: boolean;
  readonly unmentionedPolicy: RoomUnmentionedPolicy;
  readonly defaultMemberId?: string;
  readonly lastSpeakerMemberId?: string;
  readonly activeMemberIds: ReadonlyArray<string>;
  readonly maxTargets: number;
}

export type RoomRoutingDecision =
  | { readonly ok: true; readonly targets: ReadonlyArray<string>; readonly nextDepth: number }
  | { readonly ok: false; readonly reason: string };

/** Pure loop guard: mentions only choose who wakes; they cannot reset the epoch budget. */
export function decideRoomRouting(input: RoomRoutingInput): RoomRoutingDecision {
  if (input.status === "stopping" || input.status === "paused" || input.status === "stopped") {
    return { ok: false, reason: `Room is ${input.status}.` };
  }
  if (input.status === "completed" || input.status === "archived") {
    return { ok: false, reason: `Room is ${input.status}.` };
  }
  if (roomTurnLimitReached(input.maxTurns, input.turnsUsed)) {
    return { ok: false, reason: "The room's autonomous turn budget is exhausted." };
  }
  if (input.depth >= input.maxDepth) {
    return { ok: false, reason: "The room's relay depth limit is exhausted." };
  }
  const active = new Set(input.activeMemberIds);
  let targets = [...new Set(input.mentionedIds)].filter((id) => active.has(id));
  if (input.sender === "member" && targets.length > input.maxTargets) {
    return {
      ok: false,
      reason: `An agent may address at most ${input.maxTargets} members in one response.`,
    };
  }
  if (targets.length === 0 && !(input.sender === "human" && input.mentionAll)) {
    if (input.unmentionedPolicy === "all" && input.sender === "human") {
      targets = [...active];
    } else if (input.unmentionedPolicy === "last_speaker" && input.sender === "human") {
      targets =
        input.lastSpeakerMemberId !== undefined && active.has(input.lastSpeakerMemberId)
          ? [input.lastSpeakerMemberId]
          : [];
    } else if (
      input.unmentionedPolicy === "member" &&
      input.sender === "human" &&
      input.defaultMemberId !== undefined &&
      active.has(input.defaultMemberId)
    ) {
      targets = [input.defaultMemberId];
    }
  }
  if (input.sender === "human" && input.mentionAll) targets = [...active];
  return { ok: true, targets, nextDepth: input.depth + 1 };
}
