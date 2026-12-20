import * as Schema from "effect/Schema";
import { IsoDateTime, ProjectId, RunId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;
export const BotItemId = TrimmedNonEmptyString.pipe(Schema.brand("BotItemId"));
export type BotItemId = typeof BotItemId.Type;
export const BotItemEventId = TrimmedNonEmptyString.pipe(Schema.brand("BotItemEventId"));
export type BotItemEventId = typeof BotItemEventId.Type;

const BOT_MAX_NAME_LENGTH = 80;
const BOT_MAX_TRIGGERS = 10;
const BOT_AVATAR_COUNT = 20;
export const BOT_ACCENT_COLORS = ["stone", "rose", "mist", "sage", "amber", "aqua"] as const;
export type BotAccentColor = (typeof BOT_ACCENT_COLORS)[number];

export const BotHandle = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/u),
);

/** The provider thread a bot runs in. Bot threads never join a room as a member. */
export function botHomeThreadId(botId: BotId): ThreadId {
  return ThreadId.make(`thread:${botId}:home`);
}

/** A new bot conversation, distinct from the bot's Home Chat. */
export function botChatThreadId(botId: BotId, suffix: string): ThreadId {
  return ThreadId.make(`thread:${botId}:chat:${suffix}`);
}

/** True for threads minted for a bot, so they can be hidden from the ordinary thread list. */
export function isBotThreadId(threadId: string): boolean {
  return /^thread:bot:[^:]+:(?:home|chat(?::.+)?)$/u.test(threadId);
}

export const BotTemplateCategory = Schema.Literals([
  "coding",
  "releases",
  "support",
  "planning",
  "ops",
  "personal",
]);
export type BotTemplateCategory = typeof BotTemplateCategory.Type;

export const BotTemplateScheduleSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  when: TrimmedNonEmptyString,
  cron: TrimmedNonEmptyString,
  what: TrimmedNonEmptyString,
});
export type BotTemplateScheduleSummary = typeof BotTemplateScheduleSummary.Type;

export const BotTemplateEventSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  source: TrimmedNonEmptyString,
  event: TrimmedNonEmptyString,
});
export type BotTemplateEventSummary = typeof BotTemplateEventSummary.Type;

export const BotTemplateSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  category: BotTemplateCategory,
  name: TrimmedNonEmptyString,
  line: TrimmedNonEmptyString,
  firstChat: Schema.String,
  watches: Schema.String,
  does: Schema.String,
  reports: Schema.String,
  connectors: Schema.Array(TrimmedNonEmptyString),
  schedules: Schema.Array(BotTemplateScheduleSummary),
  events: Schema.Array(BotTemplateEventSummary),
  skills: Schema.Array(TrimmedNonEmptyString),
  needsSetup: Schema.optional(Schema.String),
  example: Schema.Array(Schema.String),
});
export type BotTemplateSummary = typeof BotTemplateSummary.Type;

export const BotSetup = Schema.Struct({
  template: Schema.optional(Schema.String),
  firstSteps: Schema.optional(Schema.String),
  connectors: Schema.Array(Schema.String),
  schedulesOff: Schema.Array(Schema.String),
  eventsSuggested: Schema.Array(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      name: Schema.String,
      source: Schema.String,
      event: Schema.String,
      prompt: Schema.optional(Schema.String),
    }),
  ),
  needsSetup: Schema.optional(Schema.String),
});
export type BotSetup = typeof BotSetup.Type;

export const emptyBotSetup = (): BotSetup => ({
  connectors: [],
  schedulesOff: [],
  eventsSuggested: [],
});

const BotAvatarIndex = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: BOT_AVATAR_COUNT - 1 }),
);

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_MAX_NAME_LENGTH)),
  handle: BotHandle,
  description: Schema.String,
  avatar: Schema.optional(BotAvatarIndex),
  accentColor: Schema.String,
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  homeProjectId: ProjectId,
  homeThreadId: ThreadId,
  folderPath: Schema.String,
  paused: Schema.Boolean,
  templateId: Schema.optional(Schema.String),
  setup: BotSetup,
  memoryVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Bot = typeof Bot.Type;

export const BotSummary = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString,
  handle: BotHandle,
  description: Schema.String,
  avatar: Schema.optional(BotAvatarIndex),
  accentColor: Schema.String,
  paused: Schema.Boolean,
  templateId: Schema.optional(Schema.String),
  homeThreadId: ThreadId,
  homeProjectId: ProjectId,
  updatedAt: IsoDateTime,
});
export type BotSummary = typeof BotSummary.Type;

export const BotCreateTrigger = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("schedule"),
    /** Materialize this template schedule. Omit for a custom schedule. */
    templateScheduleId: Schema.optional(TrimmedNonEmptyString),
    /** Overrides the template's cron expression. */
    cron: Schema.optional(TrimmedNonEmptyString),
    /** Required for a custom schedule; a template schedule keeps its prompt. */
    prompt: Schema.optional(TrimmedNonEmptyString),
    what: Schema.optional(TrimmedNonEmptyString),
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("event"),
    /** Materialize this template event automation. */
    templateEventId: Schema.optional(TrimmedNonEmptyString),
    name: Schema.optional(TrimmedNonEmptyString),
    source: Schema.optional(TrimmedNonEmptyString),
    event: Schema.optional(TrimmedNonEmptyString),
    prompt: Schema.optional(TrimmedNonEmptyString),
    /** The repo, channel or calendar the owner picked. */
    target: Schema.optional(TrimmedNonEmptyString),
    enabled: Schema.Boolean,
  }),
]);
export type BotCreateTrigger = typeof BotCreateTrigger.Type;

export const BotCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_MAX_NAME_LENGTH)),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  templateId: Schema.optional(TrimmedNonEmptyString),
  /** Template skills to keep. Defaults to every skill the template ships with. */
  skills: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  avatar: Schema.optional(BotAvatarIndex),
  accentColor: Schema.optional(Schema.String.check(Schema.isMaxLength(32))),
  /**
   * Omitted: Orca's default — the template's schedules are created turned off and its event
   * automations are left as first-chat suggestions. An empty array means manual only.
   */
  triggers: Schema.optional(
    Schema.Array(BotCreateTrigger).check(Schema.isMaxLength(BOT_MAX_TRIGGERS)),
  ),
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotUpdateInput = Schema.Struct({
  botId: BotId,
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_MAX_NAME_LENGTH))),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  avatar: Schema.optional(Schema.NullOr(BotAvatarIndex)),
  accentColor: Schema.optional(Schema.String.check(Schema.isMaxLength(32))),
  paused: Schema.optional(Schema.Boolean),
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotDeleteInput = Schema.Struct({ botId: BotId });
export type BotDeleteInput = typeof BotDeleteInput.Type;
export const BotGetInput = Schema.Struct({ botId: BotId });
export type BotGetInput = typeof BotGetInput.Type;
export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;
export const BotListResult = Schema.Struct({ bots: Schema.Array(BotSummary) });
export type BotListResult = typeof BotListResult.Type;
export const BotTemplateListResult = Schema.Struct({ templates: Schema.Array(BotTemplateSummary) });
export type BotTemplateListResult = typeof BotTemplateListResult.Type;

export const BotFrame = Schema.Struct({ snapshot: Bot });
export type BotFrame = typeof BotFrame.Type;

export const BotChatSendInput = Schema.Struct({
  botId: BotId,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type BotChatSendInput = typeof BotChatSendInput.Type;
export const BotChatSendResult = Schema.Struct({ runId: Schema.NullOr(RunId) });
export type BotChatSendResult = typeof BotChatSendResult.Type;

export const BotItemStatus = Schema.Literals([
  "planned",
  "working",
  "waiting",
  "needs_you",
  "done",
  "canceled",
]);
export type BotItemStatus = typeof BotItemStatus.Type;
export const BOT_ITEM_OPEN_STATUSES = ["planned", "working", "waiting", "needs_you"] as const;

export const BotItemLinkKind = Schema.Literals([
  "thread",
  "task",
  "pull_request",
  "issue",
  "scheduled_task",
  "url",
  "file",
]);
export type BotItemLinkKind = typeof BotItemLinkKind.Type;

export const BotItemLink = Schema.Struct({
  kind: BotItemLinkKind,
  ref: TrimmedNonEmptyString,
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});
export type BotItemLink = typeof BotItemLink.Type;

export const BotItemAsk = Schema.Struct({
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  options: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(8)),
  ),
  recommended: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type BotItemAsk = typeof BotItemAsk.Type;

export const BotItem = Schema.Struct({
  id: BotItemId,
  botId: BotId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  status: BotItemStatus,
  note: Schema.String,
  ask: Schema.optional(BotItemAsk),
  links: Schema.Array(BotItemLink),
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotItem = typeof BotItem.Type;

export const BotItemEvent = Schema.Struct({
  id: BotItemEventId,
  itemId: BotItemId,
  kind: Schema.Literals(["created", "updated", "comment", "answered", "closed", "reopened"]),
  actor: Schema.Literals(["owner", "bot", "system"]),
  text: Schema.String,
  createdAt: IsoDateTime,
});
export type BotItemEvent = typeof BotItemEvent.Type;

export const BotItemListInput = Schema.Struct({
  botId: BotId,
  includeClosed: Schema.optional(Schema.Boolean),
});
export type BotItemListInput = typeof BotItemListInput.Type;
export const BotItemListResult = Schema.Struct({
  items: Schema.Array(BotItem),
  events: Schema.Array(BotItemEvent),
});
export type BotItemListResult = typeof BotItemListResult.Type;

export const BotItemSaveInput = Schema.Struct({
  botId: BotId,
  itemId: Schema.optional(BotItemId),
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  status: Schema.optional(BotItemStatus),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  ask: Schema.optional(Schema.NullOr(BotItemAsk)),
  links: Schema.optional(Schema.Array(BotItemLink).check(Schema.isMaxLength(20))),
  expectedVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Closing an item whose linked work is still active needs this plus a reason. */
  closeForce: Schema.optional(Schema.Boolean),
  /** Why the item is being closed or canceled; required to force close or cancel. */
  closeReason: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});
export type BotItemSaveInput = typeof BotItemSaveInput.Type;

export const BotItemAnswerInput = Schema.Struct({
  botId: BotId,
  itemId: BotItemId,
  answer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000)),
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type BotItemAnswerInput = typeof BotItemAnswerInput.Type;

export const BotTriggerSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  enabled: Schema.Boolean,
  kind: Schema.optional(Schema.Literals(["schedule", "event"])),
  source: Schema.optional(Schema.String),
  event: Schema.optional(Schema.String),
  target: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
  cron: Schema.NullOr(Schema.String),
  nextRunAt: Schema.NullOr(Schema.String),
  lastRunAt: Schema.NullOr(Schema.String),
  lastRunStatus: Schema.String,
  lastRunError: Schema.NullOr(Schema.String),
});
export type BotTriggerSummary = typeof BotTriggerSummary.Type;
export const BotTriggerListInput = Schema.Struct({ botId: BotId });
export type BotTriggerListInput = typeof BotTriggerListInput.Type;
export const BotTriggerListResult = Schema.Struct({ triggers: Schema.Array(BotTriggerSummary) });
export type BotTriggerListResult = typeof BotTriggerListResult.Type;
export const BotTriggerSetEnabledInput = Schema.Struct({
  botId: BotId,
  triggerId: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
});
export type BotTriggerSetEnabledInput = typeof BotTriggerSetEnabledInput.Type;

export const BotEventTriggerFilters = Schema.Struct({
  from: Schema.optional(TrimmedNonEmptyString),
  textContains: Schema.optional(TrimmedNonEmptyString),
  target: Schema.optional(TrimmedNonEmptyString),
  label: Schema.optional(TrimmedNonEmptyString),
});
export type BotEventTriggerFilters = typeof BotEventTriggerFilters.Type;

export const BotEventTriggerSaveInput = Schema.Struct({
  botId: BotId,
  triggerId: Schema.optional(TrimmedNonEmptyString),
  templateEventId: Schema.optional(TrimmedNonEmptyString),
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  source: Schema.optional(TrimmedNonEmptyString),
  event: Schema.optional(TrimmedNonEmptyString),
  prompt: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(20_000))),
  target: Schema.optional(Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(500)))),
  filters: Schema.optional(BotEventTriggerFilters),
  enabled: Schema.optional(Schema.Boolean),
});
export type BotEventTriggerSaveInput = typeof BotEventTriggerSaveInput.Type;

export const BotEventTriggerDeleteInput = Schema.Struct({
  botId: BotId,
  triggerId: TrimmedNonEmptyString,
});
export type BotEventTriggerDeleteInput = typeof BotEventTriggerDeleteInput.Type;

export const BotConnectorKind = Schema.Literals([
  "slack",
  "linear",
  "github",
  "gitlab",
  "google",
  "lark",
  "webhook",
]);
export type BotConnectorKind = typeof BotConnectorKind.Type;

export const BotConnector = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: BotId,
  kind: BotConnectorKind,
  label: TrimmedNonEmptyString,
  path: TrimmedNonEmptyString,
  authStatus: Schema.optional(
    Schema.Literals(["relay", "unconfigured", "pending", "connected", "error"]),
  ),
  accountLabel: Schema.optional(Schema.String),
  targets: Schema.optional(Schema.Array(Schema.String)),
  lastError: Schema.optional(Schema.String),
  createdAt: IsoDateTime,
});
export type BotConnector = typeof BotConnector.Type;

export const BotConnectorListInput = Schema.Struct({ botId: BotId });
export type BotConnectorListInput = typeof BotConnectorListInput.Type;
export const BotConnectorListResult = Schema.Struct({ connectors: Schema.Array(BotConnector) });
export type BotConnectorListResult = typeof BotConnectorListResult.Type;

export const BotConnectorCreateInput = Schema.Struct({
  botId: BotId,
  kind: BotConnectorKind,
  label: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
});
export type BotConnectorCreateInput = typeof BotConnectorCreateInput.Type;

export const BotConnectorDeleteInput = Schema.Struct({
  botId: BotId,
  connectorId: TrimmedNonEmptyString,
});
export type BotConnectorDeleteInput = typeof BotConnectorDeleteInput.Type;

export const BotConnectorAuthorizeInput = Schema.Struct({
  botId: BotId,
  connectorId: TrimmedNonEmptyString,
});
export type BotConnectorAuthorizeInput = typeof BotConnectorAuthorizeInput.Type;
export const BotConnectorAuthorizeResult = Schema.Struct({
  status: Schema.Literals(["unconfigured", "pending", "connected", "error", "relay"]),
  authorizationUrl: Schema.optional(Schema.String),
  prompt: Schema.optional(
    Schema.Struct({
      userCode: Schema.String,
      verificationUri: Schema.String,
      expiresAt: Schema.Number,
    }),
  ),
  setupHint: Schema.optional(
    Schema.Struct({
      provider: Schema.String,
      missing: Schema.Array(Schema.String),
      detail: Schema.String,
    }),
  ),
  message: Schema.optional(Schema.String),
});
export type BotConnectorAuthorizeResult = typeof BotConnectorAuthorizeResult.Type;

export const BotConnectorSetTargetsInput = Schema.Struct({
  botId: BotId,
  connectorId: TrimmedNonEmptyString,
  targets: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
    Schema.isMaxLength(50),
  ),
});
export type BotConnectorSetTargetsInput = typeof BotConnectorSetTargetsInput.Type;

export const BotMemory = Schema.Struct({
  soul: Schema.String,
  memory: Schema.String,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type BotMemory = typeof BotMemory.Type;
export const BotMemoryGetInput = Schema.Struct({ botId: BotId });
export type BotMemoryGetInput = typeof BotMemoryGetInput.Type;
export const BotMemoryUpdateInput = Schema.Struct({
  botId: BotId,
  content: Schema.String.check(Schema.isMaxLength(64 * 1024)),
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type BotMemoryUpdateInput = typeof BotMemoryUpdateInput.Type;
export const BotMemoryHistoryEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  action: Schema.Literals(["recorded", "forgotten", "updated", "tidy", "undo"]),
  actor: Schema.Literals(["owner", "bot", "orca"]),
  content: Schema.String,
  previousContent: Schema.String,
  createdAt: IsoDateTime,
});
export type BotMemoryHistoryEntry = typeof BotMemoryHistoryEntry.Type;
export const BotMemoryHistoryInput = Schema.Struct({ botId: BotId });
export type BotMemoryHistoryInput = typeof BotMemoryHistoryInput.Type;
export const BotMemoryHistoryResult = Schema.Struct({
  entries: Schema.Array(BotMemoryHistoryEntry),
});
export type BotMemoryHistoryResult = typeof BotMemoryHistoryResult.Type;
export const BotMemoryUndoInput = Schema.Struct({
  botId: BotId,
  historyId: TrimmedNonEmptyString,
});
export type BotMemoryUndoInput = typeof BotMemoryUndoInput.Type;

export const BotSuggestion = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: BotId,
  title: TrimmedNonEmptyString,
  why: Schema.String,
  ask: Schema.String,
  link: Schema.optional(Schema.String),
  status: Schema.Literals(["open", "started", "dismissed"]),
  createdAt: IsoDateTime,
});
export type BotSuggestion = typeof BotSuggestion.Type;
export const BotSuggestionListInput = Schema.Struct({ botId: BotId });
export type BotSuggestionListInput = typeof BotSuggestionListInput.Type;
export const BotSuggestionListResult = Schema.Struct({
  suggestions: Schema.Array(BotSuggestion),
});
export type BotSuggestionListResult = typeof BotSuggestionListResult.Type;
export const BotSuggestionActionInput = Schema.Struct({
  botId: BotId,
  suggestionId: TrimmedNonEmptyString,
  action: Schema.Literals(["start", "dismiss"]),
});
export type BotSuggestionActionInput = typeof BotSuggestionActionInput.Type;

export const BotMaintenanceRunInput = Schema.Struct({
  botId: BotId,
  kind: Schema.Literals(["look_around", "tidy"]),
});
export type BotMaintenanceRunInput = typeof BotMaintenanceRunInput.Type;
export const BotMaintenanceRunResult = Schema.Struct({
  threadId: ThreadId,
});
export type BotMaintenanceRunResult = typeof BotMaintenanceRunResult.Type;

export const BOT_WS_METHODS = {
  list: "bots.list",
  get: "bots.get",
  subscribe: "bots.subscribe",
  templates: "bots.templates",
  create: "bots.create",
  update: "bots.update",
  delete: "bots.delete",
  chatSend: "bots.chatSend",
  itemsList: "bots.items.list",
  itemSave: "bots.items.save",
  itemAnswer: "bots.items.answer",
  triggersList: "bots.triggers.list",
  triggerSetEnabled: "bots.triggers.setEnabled",
  eventTriggerSave: "bots.triggers.saveEvent",
  eventTriggerDelete: "bots.triggers.deleteEvent",
  connectorsList: "bots.connectors.list",
  connectorCreate: "bots.connectors.create",
  connectorDelete: "bots.connectors.delete",
  connectorAuthorize: "bots.connectors.authorize",
  connectorSetTargets: "bots.connectors.setTargets",
  memoryGet: "bots.memory.get",
  memoryUpdate: "bots.memory.update",
  memoryHistory: "bots.memory.history",
  memoryUndo: "bots.memory.undo",
  suggestionsList: "bots.suggestions.list",
  suggestionAction: "bots.suggestions.action",
  maintenanceRun: "bots.maintenance.run",
} as const;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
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

/** Whether a room member thread and a bot thread identity could collide. */
export function isBotRoomOverlap(input: {
  readonly threadId: string;
  readonly roomMemberThreadIds: ReadonlySet<string>;
}): boolean {
  return input.roomMemberThreadIds.has(input.threadId) && isBotThreadId(input.threadId);
}
