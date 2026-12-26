import { turnItemOutputText } from "../work-log/itemDetail.ts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { commandDisplayText } from "../work-log/commandLabel.ts";
import { summarizeToolGroup, type WorkLogPresentationEntry } from "../work-log/presentation.ts";
import { toolCountLabel } from "../work-log/toolCount.ts";
import { type M, msg } from "gt-i18n";
import {
  ROOM_WS_METHODS,
  type Room,
  type RoomActivity,
  type RoomFrame,
  type RoomRun,
  type RoomReceipt,
  type RoomGetInput,
  type RoomStorageReport,
  type RoomMessage,
  type RoomRoleSaveInput,
} from "@t3tools/contracts/rooms";
import { type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";

export function createRoomEnvironmentAtoms<R, E>(
  connectionAtomRuntime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const roomStorage = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:rooms:storage",
    tag: ROOM_WS_METHODS.storage,
    staleTimeMs: 30_000,
    idleTtlMs: 60_000,
  });
  const manageRoomStorage = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:manage-storage",
    tag: ROOM_WS_METHODS.manageStorage,
    onSettled: ({ environmentId }, registry) =>
      Effect.sync(() => registry.refresh(roomStorage({ environmentId, input: {} }))),
  });
  const roomHistory = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "rooms:history",
    tag: ROOM_WS_METHODS.get,
  });

  const roomsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:rooms:list",
    tag: ROOM_WS_METHODS.list,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  // Room writes are not pushed as list changes, so a successful mutation rereads the list.
  const refreshList = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
    Effect.sync(() => {
      registry.refresh(roomsList({ environmentId, input: {} }));
    });
  const refreshListOnSettled = (
    {
      environmentId,
    }: {
      readonly environmentId: EnvironmentId;
    },
    registry: AtomRegistry.AtomRegistry,
  ) => refreshList(registry, environmentId);

  const roomDetail = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:rooms:subscribe",
    tag: ROOM_WS_METHODS.subscribe,
    idleTtlMs: 60_000,
    transform: (frames) =>
      frames.pipe(Stream.mapAccum(initialRoomDetailState, reduceRoomDetailFrame)),
  });

  const roomRoles = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:rooms:roles",
    tag: ROOM_WS_METHODS.roleList,
    staleTimeMs: 30_000,
    idleTtlMs: 60_000,
  });

  const createRoom = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:create",
    tag: ROOM_WS_METHODS.create,
    onSettled: refreshListOnSettled,
  });
  const scheduleRoomMessage = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:schedule",
    tag: ROOM_WS_METHODS.schedule,
  });
  const postRoomMessage = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:post",
    tag: ROOM_WS_METHODS.post,
    onSettled: refreshListOnSettled,
  });
  const updateRoom = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:update",
    tag: ROOM_WS_METHODS.update,
    onSettled: refreshListOnSettled,
  });
  const roomLifecycle = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:lifecycle",
    tag: ROOM_WS_METHODS.lifecycle,
    onSettled: refreshListOnSettled,
  });
  const deleteRoom = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:delete",
    tag: ROOM_WS_METHODS.delete,
    onSettled: refreshListOnSettled,
  });
  const addRoomMember = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:member-add",
    tag: ROOM_WS_METHODS.memberAdd,
    onSettled: refreshListOnSettled,
  });
  const roomMemberAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:member-action",
    tag: ROOM_WS_METHODS.memberAction,
    onSettled: refreshListOnSettled,
  });
  const updateRoomMemory = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:memory",
    tag: ROOM_WS_METHODS.memoryUpdate,
  });
  const refreshRolesOnSettled = (
    {
      environmentId,
    }: {
      readonly environmentId: EnvironmentId;
    },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() => {
      registry.refresh(roomRoles({ environmentId, input: {} }));
    });
  const saveRoomRole = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:role-save",
    tag: ROOM_WS_METHODS.roleSave,
    onSettled: refreshRolesOnSettled,
  });
  const deleteRoomRole = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:role-delete",
    tag: ROOM_WS_METHODS.roleDelete,
    onSettled: refreshRolesOnSettled,
  });
  return {
    roomStorage,
    manageRoomStorage,
    roomHistory,
    roomsList,
    roomDetail,
    roomRoles,
    createRoom,
    postRoomMessage,
    scheduleRoomMessage,
    updateRoom,
    roomLifecycle,
    deleteRoom,
    addRoomMember,
    roomMemberAction,
    updateRoomMemory,
    saveRoomRole,
    deleteRoomRole,
  };
}

export function newRoomRole(
  providerInstanceId: ProviderInstanceId,
  model: string,
  handle: string,
  name: string,
  instructions: string,
): RoomRoleSaveInput {
  return {
    name: name.trim(),
    handle: handle.trim().toLowerCase(),
    description: instructions.trim().split("\n", 1)[0]?.slice(0, 500) ?? "",
    instructions,
    accentColor: "sage",
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model },
    runtimeMode: "auto",
    interactionMode: "default",
  };
}

export function roomTurnCount(room: Pick<Room, "turnsUsed" | "maxTurns">) {
  return room.maxTurns > 0 ? `${room.turnsUsed}/${room.maxTurns}` : String(room.turnsUsed);
}

export const roomStorageLabels = {
  cancel: msg("Cancel"),
  title: msg("Room storage"),
  warning: msg("Room storage has reached 1 GB. Review it in Settings under Maintenance."),
  estimate: msg(
    "Estimated size of messages, activity, local member threads and attachments. Remote member threads are excluded.",
  ),
  automatic: msg("Automatic cleanup"),
  retention: msg(
    "Keep reasoning summaries for 30 days and tool details for 7 days. Messages, final replies and attachments are kept.",
  ),
  clean: msg("Clean expired activity"),
  confirm: msg(
    "Permanently remove expired activity and matching details from local member threads?",
  ),
  none: msg("No expired activity"),
  archive: msg("Archive room"),
  restore: msg("Restore room"),
  busy: msg("Finish pending work and resolve scheduled messages before archiving."),
  summary: msg("History highlights"),
  files: msg("Delete attachments"),
  confirmFiles: msg(
    "Permanently delete this archived room’s local member attachments? Their links will stop working. Files shared with forks are kept.",
  ),
  failed: msg("Could not update room storage. Refresh and try again."),
  refresh: msg("Refresh"),
  messages: msg("Messages"),
  activity: msg("Activity"),
  threads: msg("Local member threads"),
  attachments: msg("Attachments"),
  empty: msg("No rooms in this environment."),
};

export function roomStorageBytes(room: RoomStorageReport["rooms"][number]) {
  return room.messageBytes + room.activityBytes + room.threadBytes + room.attachmentBytes;
}

export const roomStatusLabels = {
  active: msg("Active"),
  paused: msg("Paused"),
  stopping: msg("Waiting for stop confirmation"),
  stopped: msg("Stopped"),
  completed: msg("Completed"),
  archived: msg("Archived"),
  muted: msg("Muted"),
  removed: msg("Removed"),
};

function mergeRoomEntries<T>(
  previous: readonly T[] | undefined,
  current: readonly T[],
  key: (item: T) => string,
) {
  const map = new Map(previous?.map((item) => [key(item), item]));
  for (const item of current) map.set(key(item), item);
  return [...map.values()];
}
function receiptKey(item: RoomReceipt) {
  return item.messageId + ":" + item.ordinal;
}

export type RoomWorkGroup = {
  run?: RoomRun;
  readonly kind: "work";
  readonly id: string;
  readonly createdAt: string;
  readonly items: RoomActivity[];
  toolCount: number;
  running: boolean;
};

function appendActivity(row: RoomTimelineRow, item: RoomActivity) {
  const blocks = row.blocks;
  let group = blocks.at(-1);
  if (group?.kind !== "work") {
    group = {
      kind: "work",
      id: row.id,
      createdAt: item.createdAt,
      items: [],
      toolCount: 0,
      running: false,
    };
    blocks.push(group);
  }
  group.items.push(item);
  if (item.kind === "tool") group.toolCount++;
  if (item.status === "running") group.running = true;
}

export function roomWorkEntry(item: RoomActivity): WorkLogPresentationEntry {
  return {
    id: item.id,
    createdAt: item.createdAt,
    tone: "tool",
    label: item.text,
    toolLifecycleStatus:
      item.status === "running"
        ? "inProgress"
        : item.status === "interrupted"
          ? "stopped"
          : item.status,
    ...(item.itemType ? { itemType: item.itemType } : {}),
    ...(item.itemType === "command_execution" ? { command: item.text } : {}),
    ...(item.itemType === "file_change" ? { changedFiles: item.changedFiles ?? [item.text] } : {}),
    ...(item.itemType === "dynamic_tool" ? { toolTitle: item.text } : {}),
  };
}

export function roomWorkNeedsHistory(group: RoomWorkGroup) {
  const run = group.run;
  if (!run) return false;
  if (run.thoughts === undefined) return true;
  const loaded = group.items.filter((item) => item.kind !== "message").length;
  return loaded < run.tools - run.removed + run.thoughts;
}

export function roomWorkItems(group: RoomWorkGroup, page?: RoomToolPage) {
  if (!page) return group.items;
  const items = mergeRoomEntries(page.items, group.items, (item) => item.id);
  return items
    .filter((item) =>
      page.failuresOnly
        ? item.kind === "tool" && item.status === "failed"
        : item.kind !== "reasoning" || !!item.text.trim(),
    )
    .sort((a, b) => Number(a.id) - Number(b.id));
}

export function roomWorkSummary(
  group: RoomWorkGroup,
  m: M,
  items: readonly RoomActivity[] = group.items,
  locale?: string,
) {
  const tools = items.filter((item) => item.kind === "tool");
  const label =
    tools.length === group.toolCount && tools.some((item) => item.itemType)
      ? summarizeToolGroup(tools.map(roomWorkEntry), m, locale).summary
      : group.toolCount
        ? toolCountLabel(group.toolCount, m)
        : group.running
          ? m(roomWorkLabels.reasoning)
          : m(roomStorageLabels.activity);
  const run = group.run;
  const duration =
    run && !group.running
      ? Math.max(0, Math.round((Date.parse(run.updatedAt) - Date.parse(run.startedAt)) / 1000))
      : 0;
  return [
    label,
    group.running && group.toolCount > 0 && m(roomWorkLabels.running),
    run?.failures ? `${m(msg("Failed calls"))} ${run.failures}` : null,
    duration ? `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function roomWorkDetail(item: RoomActivity, m: M) {
  if (item.kind !== "tool") return item.text;
  const label =
    item.commandDescription ||
    (item.itemType === "command_execution" ? commandDisplayText(item.text) : item.text);
  return [
    label || m(roomWorkLabels.tool),
    item.status === "completed" ? null : m(roomWorkLabels[item.status]),
  ]
    .filter(Boolean)
    .join(" · ");
}

export type RoomTimelineRow = {
  readonly id: string;
  readonly sender: RoomMessage["sender"];
  readonly createdAt: string;
  readonly runId?: string | undefined;
  readonly blocks: RoomWorkGroup[];
  readonly throughSequence?: number | undefined;
  draft?: string;
  readonly message?: RoomMessage;
  readonly task?: NonNullable<Room["tasks"]>[number];
  readonly context?: string;
  readonly newer?: number;
  readonly summary?: boolean;
  run?: RoomRun;
  receipts?: readonly RoomReceipt[] | undefined;
  reportPreview?: string;
};

export const roomCoordinationLabels = {
  coordinator: msg("Coordinator"),
  free: msg("Free discussion"),
  summary: msg("Final summary"),
  queued: msg("Queued"),
  newer: msg("New messages during this task"),
};

export function roomRowLabel(row: RoomTimelineRow, m: M) {
  const task = row.task;
  return [
    row.summary && m(roomCoordinationLabels.summary),
    row.run?.status === "waiting" && m(deliveryLabels.waiting),
    row.run?.stoppedByUser && m(msg("Stopped by user")),
    row.run?.recheck && m(msg("Coordination check")),
    task?.runId && m(roomWorkLabels.running),
    task?.pending ? `${m(roomCoordinationLabels.queued)} · ${task.pending}` : undefined,
    row.newer ? `${m(roomCoordinationLabels.newer)} · ${row.newer}` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function roomMessagePreview(message: RoomMessage) {
  const text = message.text.trim() || message.attachments?.[0]?.name || "";
  return [
    `#${message.sequence}`,
    message.sender.memberName,
    text.length > 90 ? text.slice(0, 90) + "…" : text,
  ]
    .filter(Boolean)
    .join(" · ")
    .replace(/\s+/gu, " ");
}

export function roomTimeline(room: Room) {
  const byId = new Map(room.messages.map((message) => [message.id, message]));
  const bySequence = new Map(room.messages.map((message) => [message.sequence, message]));
  const byRun = new Map<string, RoomTimelineRow>();
  const runKey = (memberId: string, runId: string) => `${memberId}:${runId}`;
  const rows: RoomTimelineRow[] = [];
  const memberOrder = new Map<string, number>(
    room.members.map((member, index) => [member.id, index]),
  );
  const deliveries = new Map<string, RoomRun>();
  for (const run of room.runs ?? []) {
    if (run.runId) deliveries.set(runKey(run.memberId, run.runId), run);
  }
  const replyId = (memberId: string, sequence: number) => `reply:${memberId}:${sequence}`;
  for (const message of room.messages) {
    const sources = message.sourceMessageIds ?? [];
    const last = sources.at(-1);
    const source = last && byId.get(last);
    const context = source
      ? [
          ...sources
            .slice(0, -1)
            .map((id) => byId.get(id)?.sequence)
            .filter(Boolean)
            .map((n) => `#${n}`),
          roomMessagePreview(source),
        ].join(", ")
      : undefined;
    const throughSequence =
      message.sender.kind === "agent" ? (message.throughSequence ?? source?.sequence) : undefined;
    const memberId =
      message.sender.memberId ??
      (message.sourceThreadId &&
        room.members.find((m) => m.threadId === message.sourceThreadId)?.id);
    const key = memberId && message.sourceRunId ? runKey(memberId, message.sourceRunId) : undefined;
    const delivery = key ? deliveries.get(key) : undefined;
    const row: RoomTimelineRow = {
      id:
        delivery?.id ??
        (memberId && throughSequence !== undefined
          ? replyId(memberId, throughSequence)
          : message.id),
      receipts: room.receipts?.filter((item) => item.messageId === message.id),
      ...(message.sender.kind === "agent" &&
      room.coordinatorId &&
      message.sender.memberId !== room.coordinatorId &&
      !message.finishSummary &&
      source?.sender.kind === "agent" &&
      message.text.length > 1200
        ? { reportPreview: roomReportPreview(message.text) }
        : {}),
      throughSequence: delivery?.throughSequence ?? throughSequence,
      sender: message.sender,
      createdAt: message.createdAt,
      message,
      blocks: [],
      ...(context ? { context } : {}),
      newer:
        source && message.sender.kind === "agent"
          ? Math.max(0, message.sequence - source.sequence - 1)
          : 0,
      summary:
        !!message.finishSummary ||
        (room.status === "completed" &&
          !!room.finishRequestedBy &&
          message.sequence === room.nextSequence - 1 &&
          message.sender.memberId === room.finishRequestedBy),
    };
    rows.push(row);
    if (key) byRun.set(key, row);
  }
  for (const task of room.tasks ?? []) {
    const member = room.members.find((m) => m.id === task.memberId);
    if (!member || (task.runId && byRun.has(runKey(task.memberId, task.runId)))) continue;
    const source = bySequence.get(task.throughSequence);
    const delivery = task.runId
      ? deliveries.get(runKey(task.memberId, task.runId))
      : room.runs?.find(
          (run) =>
            run.memberId === task.memberId &&
            run.throughSequence === task.throughSequence &&
            (run.status === "pending" || run.status === "uncertain"),
        );
    const row: RoomTimelineRow = {
      id: delivery?.id ?? replyId(task.memberId, task.throughSequence),
      throughSequence: task.throughSequence,
      sender: { kind: "agent", memberId: task.memberId, memberName: member.role.name },
      createdAt: source?.createdAt ?? room.updatedAt,
      task,
      blocks: [],
      context: source ? roomMessagePreview(source) : `#${task.throughSequence}`,
    };
    rows.push(row);
    if (task.runId) byRun.set(runKey(task.memberId, task.runId), row);
  }
  for (const run of room.runs ?? []) {
    const key = runKey(run.memberId, run.runId ?? run.id);
    let row = byRun.get(key);
    if (
      !row &&
      (["interrupted", "interrupting", "failed", "cancelled"].includes(run.status) ||
        (run.status === "silent" && run.tools))
    ) {
      const source = bySequence.get(run.throughSequence);
      row = {
        id: run.id,
        createdAt: run.updatedAt,
        runId: run.runId,
        throughSequence: run.throughSequence,
        sender: { kind: "agent", memberId: run.memberId },
        blocks: [],
        context: source ? roomMessagePreview(source) : `#${run.throughSequence}`,
      };
      rows.push(row);
      byRun.set(key, row);
    }
    if (row) row.run = run;
  }
  for (const item of room.activities ?? []) {
    if (item.kind === "reasoning" && !item.text.trim()) continue;
    const key = runKey(item.memberId, item.runId);
    let row = byRun.get(key);
    if (!row) {
      if (room.tasks !== undefined && item.status !== "interrupted") continue;
      row = {
        id: "activity:" + item.id,
        throughSequence: item.afterSequence,
        createdAt: item.createdAt,
        runId: item.runId,
        sender: { kind: "agent", memberId: item.memberId },
        blocks: [],
      };
      rows.push(row);
      byRun.set(key, row);
    }
    appendActivity(row, item);
  }
  for (const row of rows) {
    if (row.run && (row.run.tools || row.run.thoughts || row.blocks.length)) {
      if (!row.blocks.length)
        row.blocks.push({
          kind: "work",
          id: row.run.id,
          createdAt: row.run.startedAt,
          items: [],
          running: false,
          toolCount: 0,
        });
      const work = row.blocks[0]!;
      work.toolCount = row.run.tools;
      work.run = row.run;
      work.running = row.run.status === "accepted";
    }
    if (!row.task) continue;
    const group = row.blocks[0];
    const draftIndex = group?.items.findLastIndex((item) => item.kind === "message") ?? -1;
    if (group && draftIndex >= 0) {
      row.draft = group.items[draftIndex]!.text;
      group.items.splice(draftIndex, 1);
      if (!group.items.length && !group.toolCount && !group.run?.thoughts) row.blocks.pop();
    }
  }
  // A delivery keeps its place after the triggering message, even if another member finishes first.
  const anchor = (row: RoomTimelineRow) => row.throughSequence ?? row.message!.sequence;
  const position = (row: RoomTimelineRow) =>
    row.throughSequence === undefined
      ? -1
      : (memberOrder.get(row.sender.memberId ?? "") ?? room.members.length);
  return rows.sort(
    (a, b) => anchor(a) - anchor(b) || position(a) - position(b) || a.id.localeCompare(b.id),
  );
}

function roomReportPreview(text: string) {
  const lines = text
    .split(/\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const highlights = lines.filter((line) =>
    /^(?:[-*#\s]+)?(?:结论|已完成|阻塞|风险|问题|需要|验证|协作|summary|blocker|risk|verification|result|\/request)/iu.test(
      line,
    ),
  );
  return (
    [...new Set([lines[0] ?? "", ...highlights, ...lines.slice(1, 4)])]
      .slice(0, 5)
      .map((line) => line.slice(0, 140))
      .join("\n") + "…"
  );
}

const deliveryLabels = {
  pending: msg("Queued"),
  accepted: msg("Running"),
  completed: msg("Completed"),
  invalid: msg("Invalid assignment"),
  undelivered: msg("Not delivered"),
  cancelled: msg("Cancelled"),
  failed: msg("Failed"),
  requested: msg("Awaiting coordinator"),
  declined: msg("Declined"),
  duplicate: msg("Duplicate"),
  superseded: msg("Superseded"),
  interrupted: msg("Interrupted"),
  interrupting: msg("Stopping"),
  stopping: msg("Stopping"),
  silent: msg("No reply yet."),
  waiting: msg("Waiting for your answer"),
  ignored: msg("Ignored"),
  uncertain: msg("Awaiting receipt"),
  rolled_back: msg("Rolled back"),
};
export function roomDeliveryLabel(status: string | undefined, m: M) {
  return m(deliveryLabels[status as keyof typeof deliveryLabels] ?? msg("Idle"));
}
export function memberRun(room: Room, id: string) {
  const runs = room.runs?.filter((run) => run.memberId === id && run.status !== "ignored");
  return (
    runs?.find((run) => run.status === "accepted") ??
    runs?.find((run) => run.status === "pending" || run.status === "uncertain") ??
    runs?.at(-1)
  );
}
export function roomToolOutput(item: OrchestrationV2TurnItem) {
  const input =
    item.type === "command_execution"
      ? item.input
      : item.type === "dynamic_tool"
        ? JSON.stringify(item.input, null, 2)
        : item.type === "file_change"
          ? JSON.stringify(item.changes, null, 2)
          : undefined;
  return [input, turnItemOutputText(item)].filter(Boolean).join("\n");
}
export const roomPanelLabels = {
  outputButton: msg("Show output"),
  tasks: msg("Tasks"),
  members: msg("Members"),
  memory: msg("Shared memory"),
  activity: msg("Activity"),
  details: msg("Collaboration"),
  request: msg("Collaboration request"),
  assignment: msg("Assignment"),
  retry: msg("Reassign"),
  full: msg("View full report"),
  collapse: msg("Collapse report"),
  earlier: msg("Load earlier messages"),
  more: msg("Load earlier calls"),
  failed: msg("Failures only"),
  all: msg("All calls"),
  cleaned: msg("Older activity was cleaned up."),
  error: msg("Could not load tool calls."),
  output: msg("Output is no longer available."),
  loading: msg("Loading…"),
  previous: msg("Previous version"),
  current: msg("Current version"),
  save: msg("Save memory"),
  document: msg("Full document"),
  stale: msg("Shared memory changed. Copy your edits before reloading."),
  unavailable: msg("Version unavailable."),
  reload: msg("Reload"),
  you: msg("You"),
  refresh: msg("Refresh"),
  continue: msg("Continue unfinished work"),
  empty: msg("No assignments yet."),
  noFailed: msg("No failed calls."),
};
export type RoomToolPage = { items: readonly RoomActivity[]; failuresOnly: boolean; more: boolean };
export async function readRoomTools(
  read: ReadRoomPage,
  roomId: Room["id"],
  deliveryId: string,
  failuresOnly: boolean,
  previous?: RoomToolPage,
): Promise<RoomToolPage> {
  const beforeId = previous?.items[0]?.id;
  const result = await read({
    roomId,
    tools: {
      deliveryId,
      failuresOnly,
      includeReasoning: true,
      ...(beforeId ? { beforeId: Number(beforeId) } : {}),
    },
  });
  return {
    items: [...(result.activities ?? []), ...(previous?.items ?? [])],
    failuresOnly,
    more: !!result.moreTools,
  };
}
export type ReadRoomPage = (input: RoomGetInput) => Promise<Room>;
export function roomRetryText(room: Room, run: RoomRun, m: M) {
  const member = room.members.find((item) => item.id === run.memberId);
  const task = room.receipts?.find((item) => item.deliveryId === run.id)?.task;
  return `@${member?.role.handle ?? ""} ${m(msg("Continue unfinished work"))} #${run.throughSequence} ${task ?? ""}`.trim();
}
export const memorySections = [
  "Objective",
  "Decisions",
  "Interfaces",
  "Blockers",
  "Acceptance",
  "Superseded",
] as const;
export const memoryTitles = [
  msg("Objective"),
  msg("Decisions"),
  msg("Interfaces"),
  msg("Blockers"),
  msg("Acceptance criteria"),
  msg("Superseded"),
];
export function memoryParts(content: string) {
  const sections = content.split(
    /^## (Objective|Decisions|Interfaces|Blockers|Acceptance|Superseded)[ \t]*\r?$/gmu,
  );
  const parts = new Map<string, string>();
  for (let i = 1; i < sections.length; i += 2) {
    const key = sections[i]!;
    const body = (sections[i + 1] ?? "").replace(/^\r?\n/u, "");
    const value = i + 2 < sections.length ? body.replace(/(?:\r?\n){1,2}$/u, "") : body;
    parts.set(key, parts.has(key) ? parts.get(key) + "\n" + value : value);
  }
  return { intro: sections[0] ?? "", parts };
}
export function setMemoryPart(content: string, section: string, value: string) {
  const { intro, parts } = memoryParts(content);
  parts.set(section, value);
  return [
    intro.trimEnd(),
    ...memorySections
      .filter((name) => parts.has(name))
      .map((name) => `## ${name}\n${parts.get(name)}`),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const roomWorkLabels = {
  reasoning: msg("Thinking"),
  tool: msg("Tool call"),
  running: msg("Running"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  interrupted: msg("Interrupted"),
};

const REMOVED_RUN_IDS = Symbol("roomRemovedRunIds");
type RoomWithRemovedRuns = Room & { readonly [REMOVED_RUN_IDS]?: ReadonlySet<string> };

export interface RoomDetailAccumulator {
  readonly room: Room | null;
  readonly removedRunIds: ReadonlySet<string>;
}

export function initialRoomDetailState(): RoomDetailAccumulator {
  return { room: null, removedRunIds: new Set() };
}

export function reduceRoomDetailFrame(
  state: RoomDetailAccumulator,
  frame: RoomFrame,
): readonly [RoomDetailAccumulator, ReadonlyArray<Room>] {
  if ("snapshot" in frame) {
    let nextRemovedRunIds: ReadonlySet<string> = new Set();
    if (state.room?.id === frame.snapshot.id && state.removedRunIds.size > 0) {
      const updated = new Set(state.removedRunIds);
      for (const run of frame.snapshot.runs ?? []) updated.delete(run.id);
      nextRemovedRunIds = updated;
    }
    const next: RoomWithRemovedRuns =
      nextRemovedRunIds.size > 0
        ? { ...frame.snapshot, [REMOVED_RUN_IDS]: nextRemovedRunIds }
        : frame.snapshot;
    return [{ room: next, removedRunIds: nextRemovedRunIds }, [next]];
  }
  const previous = state.room;
  const { removedRunIds, removedActivityIds, activities, ...current } = frame.delta;
  if (!previous || previous.id !== current.id) return [state, []];
  const items = new Map(previous.activities?.map((item) => [item.id, item]));
  for (const id of removedActivityIds ?? []) items.delete(id);
  for (const item of activities ?? []) items.set(item.id, item);
  let nextRemovedRunIds = state.removedRunIds;
  if (removedRunIds?.length || (nextRemovedRunIds.size > 0 && current.runs?.length)) {
    const updated = new Set(nextRemovedRunIds);
    for (const id of removedRunIds ?? []) updated.add(id);
    for (const run of current.runs ?? []) updated.delete(run.id);
    nextRemovedRunIds = updated;
  }
  const next: RoomWithRemovedRuns = {
    activities: [...items.values()],
    ...current,
    runs: current.runs
      ? mergeRoomEntries(
          previous.runs?.filter((run) => !removedRunIds?.includes(run.id)),
          current.runs,
          (run) => run.id,
        ).slice(-400)
      : previous.runs?.filter((run) => !removedRunIds?.includes(run.id)),
    receipts: current.receipts
      ? mergeRoomEntries(
          previous.receipts?.filter((receipt) => receipt.status !== "requested"),
          current.receipts,
          receiptKey,
        ).slice(-600)
      : previous.receipts,
    scheduled: current.scheduled ?? previous.scheduled ?? [],
    memory: current.memory ?? previous.memory,
    members: current.members ?? previous.members,
    objective: current.objective ?? previous.objective,
    messages: current.messages.length
      ? mergeRoomEntries(previous.messages, current.messages, (message) => message.id).slice(-200)
      : previous.messages,
    ...(nextRemovedRunIds.size > 0 ? { [REMOVED_RUN_IDS]: nextRemovedRunIds } : {}),
  };
  return [{ room: next, removedRunIds: nextRemovedRunIds }, [next]];
}

export type RoomHistoryPage = Pick<Room, "id" | "messages" | "activities" | "runs" | "receipts">;

function coalesceHistoryPair(older: RoomHistoryPage, newer: RoomHistoryPage): RoomHistoryPage {
  return {
    id: newer.id,
    messages: mergeRoomEntries(older.messages, newer.messages, (message) => message.id).sort(
      (left, right) => left.sequence - right.sequence,
    ),
    activities: mergeRoomEntries(
      older.activities,
      newer.activities ?? [],
      (activity) => activity.id,
    ),
    runs: mergeRoomEntries(older.runs, newer.runs ?? [], (run) => run.id),
    receipts: mergeRoomEntries(older.receipts, newer.receipts ?? [], receiptKey),
  };
}

export function mergeHistoryPages(
  older: readonly RoomHistoryPage[],
  added: RoomHistoryPage,
): readonly RoomHistoryPage[] {
  const sameRoom = older.filter((page) => page.id === added.id && page.messages.length > 0);
  if (added.messages.length === 0) return sameRoom;
  const sorted = [...sameRoom, added].sort((left, right) => {
    const firstDiff = left.messages[0]!.sequence - right.messages[0]!.sequence;
    if (firstDiff !== 0) return firstDiff;
    return left.messages.at(-1)!.sequence - right.messages.at(-1)!.sequence;
  });
  const merged: RoomHistoryPage[] = [];
  for (const page of sorted) {
    const previous = merged.at(-1);
    if (previous && previous.messages.at(-1)!.sequence >= page.messages[0]!.sequence - 1) {
      merged[merged.length - 1] = coalesceHistoryPair(previous, page);
    } else {
      merged.push(page);
    }
  }
  return merged;
}

export function preserveDisplacedHistory(
  previousRoom: Room | null | undefined,
  currentRoom: Room | null | undefined,
  older: readonly RoomHistoryPage[],
  preserveWhenEmpty = false,
): readonly RoomHistoryPage[] {
  if (
    !previousRoom ||
    !currentRoom ||
    previousRoom.id !== currentRoom.id ||
    (!preserveWhenEmpty && older.length === 0) ||
    previousRoom.messages.length === 0
  ) {
    return older;
  }
  const currentFirst = currentRoom.messages[0]?.sequence ?? currentRoom.nextSequence;
  const displaced = previousRoom.messages.filter((message) => message.sequence < currentFirst);
  if (displaced.length === 0) return older;
  return mergeHistoryPages(older, {
    id: previousRoom.id,
    messages: displaced,
    activities: previousRoom.activities,
    runs: previousRoom.runs,
    receipts: previousRoom.receipts,
  });
}

export function roomHistoryPage(
  room: Room | null | undefined,
  older: readonly RoomHistoryPage[],
  removedRunIdsOverride?: ReadonlySet<string>,
) {
  if (!room) return { messages: [], activities: [] };
  const candidates = older.filter((page) => page.id === room.id && page.messages.length > 0);
  if (candidates.length === 0) {
    return {
      messages: room.messages,
      activities: room.activities,
      runs: room.runs,
      receipts: room.receipts,
    };
  }

  let first = room.messages[0]?.sequence ?? room.nextSequence;
  const used = new Set<number>();
  const history: RoomHistoryPage[] = [];

  for (;;) {
    let bestIndex = -1;
    let bestFirst = first;
    for (let index = 0; index < candidates.length; index++) {
      if (used.has(index)) continue;
      const page = candidates[index]!;
      const pageFirst = page.messages[0]!.sequence;
      const pageLast = page.messages.at(-1)!.sequence;
      if (pageLast >= first - 1 && pageFirst < bestFirst) {
        bestIndex = index;
        bestFirst = pageFirst;
      }
    }
    if (bestIndex < 0) break;
    used.add(bestIndex);
    history.push(candidates[bestIndex]!);
    first = bestFirst;
  }

  if (history.length === 0) {
    return {
      messages: room.messages,
      activities: room.activities,
      runs: room.runs,
      receipts: room.receipts,
    };
  }

  const removedRunIds = removedRunIdsOverride ?? (room as RoomWithRemovedRuns)[REMOVED_RUN_IDS];
  const historicalPages = history.reverse();
  const pages = [...historicalPages, room];
  return {
    runs: mergeRoomEntries(
      undefined,
      [
        ...historicalPages.flatMap((page) =>
          (page.runs ?? []).filter((run) => !removedRunIds?.has(run.id)),
        ),
        ...(room.runs ?? []),
      ],
      (run) => run.id,
    ),
    receipts: mergeRoomEntries(
      undefined,
      pages.flatMap((page) => page.receipts ?? []),
      receiptKey,
    ),
    messages: mergeRoomEntries(
      undefined,
      pages.flatMap((page) => page.messages),
      (message) => message.id,
    ).sort((left, right) => left.sequence - right.sequence),
    activities: mergeRoomEntries(
      undefined,
      pages.flatMap((page) => page.activities ?? []),
      (activity) => activity.id,
    ),
  };
}

import type { EnvironmentProject } from "./models.ts";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
export function roomProjectOptions(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
  environments: readonly { environmentId: EnvironmentId; label: string }[],
  selectedId: string | null,
) {
  const local: EnvironmentProject[] = [];
  const remote = [];
  for (const project of projects) {
    if (project.archivedAt != null) continue;
    const label = `${project.title} · ${project.workspaceRoot}`;
    if (project.environmentId === environmentId) {
      local.push(project);
      continue;
    }
    const target = environments.find((item) => item.environmentId === project.environmentId);
    if (target)
      remote.push({
        key: JSON.stringify([project.environmentId, project.id]),
        project,
        label: `${target.label} · ${label}`,
      });
  }
  return {
    local,
    remote,
    selected:
      local.find((project) => project.id === selectedId) ??
      (selectedId === null && local.length === 1 ? local[0] : undefined),
  };
}
