import { toolCountLabel } from "../work-log/toolCount.ts";
import { type M, msg } from "gt-i18n";
import {
  ROOM_WS_METHODS,
  type Room,
  type RoomActivity,
  type RoomStorageReport,
  type RoomMessage,
  type RoomRoleSaveInput,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { Atom, AtomRegistry } from "effect/reactivity";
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
      frames.pipe(
        Stream.mapAccum(
          (): Room | null => null,
          (previous, frame): readonly [Room | null, ReadonlyArray<Room>] => {
            if ("snapshot" in frame) return [frame.snapshot, [frame.snapshot]];
            const { removedActivityIds, activities, ...current } = frame.delta;
            if (!previous || previous.id !== current.id) return [previous, []];
            const items = new Map(previous.activities?.map((item) => [item.id, item]));
            for (const id of removedActivityIds ?? []) items.delete(id);
            for (const item of activities ?? []) items.set(item.id, item);
            const next: Room = {
              activities: [...items.values()],
              ...current,
              scheduled: current.scheduled ?? previous.scheduled ?? [],
              memory: current.memory ?? previous.memory,
              members: current.members ?? previous.members,
              objective: current.objective ?? previous.objective,
              messages: current.messages.length
                ? [...previous.messages, ...current.messages].slice(-200)
                : previous.messages,
            };
            return [next, [next]];
          },
        ),
      ),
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
  const saveRoomRole = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:role-save",
    tag: ROOM_WS_METHODS.roleSave,
  });
  const deleteRoomRole = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:rooms:role-delete",
    tag: ROOM_WS_METHODS.roleDelete,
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

export type RoomWorkGroup = {
  readonly kind: "work";
  readonly id: string;
  readonly createdAt: string;
  readonly items: RoomActivity[];
  toolCount: number;
  running: boolean;
  issue?: "failed" | "interrupted";
};

type RoomActivityBlock = RoomWorkGroup | { kind: "message"; id: string; text: string };

function appendActivity(blocks: RoomActivityBlock[], item: RoomActivity) {
  if (item.kind === "message") {
    blocks.push({ kind: "message", id: item.id, text: item.text });
    return;
  }
  let group = blocks.at(-1);
  if (group?.kind !== "work") {
    group = {
      kind: "work",
      id: item.id,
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
  if (item.status === "failed") group.issue = "failed";
  if (item.status === "interrupted") group.issue ??= "interrupted";
}

export function roomWorkSummary(group: RoomWorkGroup, m: M) {
  const label = group.toolCount
    ? toolCountLabel(group.toolCount, m)
    : group.running
      ? m(roomWorkLabels.reasoning)
      : m(msg({ context: "noun, a reasoning step" })`Thought`);
  return group.running && group.toolCount ? [label, m(roomWorkLabels.running)].join(" · ") : label;
}

export function roomWorkDetail(item: RoomActivity, m: M) {
  const label = item.kind === "reasoning" ? m(roomWorkLabels.reasoning) : m(roomWorkLabels.tool);
  return [label, item.status === "completed" ? null : m(roomWorkLabels[item.status]), item.text]
    .filter(Boolean)
    .join(" · ");
}

export type RoomTimelineRow = {
  readonly id: string;
  readonly sender: RoomMessage["sender"];
  readonly createdAt: string;
  readonly runId?: string | undefined;
  readonly blocks: RoomActivityBlock[];
  message?: RoomMessage;
};

export function roomTimeline(room: Room) {
  const rows: RoomTimelineRow[] = [];
  const bySequence = new Map<number, RoomActivity[]>();
  for (const item of room.activities ?? []) {
    const items = bySequence.get(item.afterSequence);
    if (items) items.push(item);
    else bySequence.set(item.afterSequence, [item]);
  }
  for (const message of room.messages) {
    const last = rows.at(-1);
    if (
      last &&
      message.sourceRunId &&
      last.runId === message.sourceRunId &&
      last.sender.memberId === message.sender.memberId
    ) {
      last.message = message;
    } else {
      rows.push({
        id: message.id,
        sender: message.sender,
        createdAt: message.createdAt,
        message,
        blocks: [],
      });
    }
    for (const activity of bySequence.get(message.sequence) ?? []) {
      const previous = rows.at(-1);
      if (
        previous &&
        !previous.message &&
        previous.runId === activity.runId &&
        previous.sender.memberId === activity.memberId
      ) {
        appendActivity(previous.blocks, activity);
      } else {
        const member = room.members.find((candidate) => candidate.id === activity.memberId);
        const blocks: RoomActivityBlock[] = [];
        appendActivity(blocks, activity);
        rows.push({
          id: "activity:" + activity.id,
          createdAt: activity.createdAt,
          runId: activity.runId,
          sender: { kind: "agent", memberId: activity.memberId, memberName: member?.role.name },
          blocks,
        });
      }
    }
  }
  return rows;
}

export const roomWorkLabels = {
  reasoning: msg("Thinking"),
  tool: msg("Tool call"),
  running: msg("Running"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  interrupted: msg("Interrupted"),
};

export type RoomHistoryPage = Pick<Room, "id" | "messages" | "activities">;

export function roomHistoryPage(room: Room | null | undefined, older: readonly RoomHistoryPage[]) {
  if (!room) return { messages: [], activities: [] };
  let first = room.messages[0]?.sequence ?? room.nextSequence;
  const history: RoomHistoryPage[] = [];
  for (const page of older) {
    if (page.id !== room.id || page.messages.at(-1)?.sequence !== first - 1) break;
    history.push(page);
    first = page.messages[0]!.sequence;
  }
  if (!history.length) return { messages: room.messages, activities: room.activities };
  const pages = [...history.reverse(), room];
  return {
    messages: pages.flatMap((page) => page.messages),
    activities: pages.flatMap((page) => page.activities ?? []),
  };
}

import type { EnvironmentProject } from "./models.ts";
import type { EnvironmentId } from "@t3tools/contracts";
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
