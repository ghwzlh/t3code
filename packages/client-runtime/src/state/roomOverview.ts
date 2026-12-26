import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomId, RoomListResult, RoomSummary } from "@t3tools/contracts/rooms";
import * as Atom from "effect/reactivity/Atom";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type { EnvironmentThreadShell } from "./models.ts";
import type { ThreadListStatusInput } from "./threadStatus.ts";
import {
  roomActivityStatus,
  roomMemberActivity,
  roomThreadKey,
  type RoomMemberActivity,
} from "./roomVisuals.ts";

export function roomOverviewKey(environmentId: EnvironmentId, roomId: RoomId): string {
  return `${environmentId}:${roomId}`;
}

export interface RoomOverviewInput {
  readonly environmentId: EnvironmentId;
  readonly result: AsyncResult.AsyncResult<RoomListResult, unknown>;
}

export interface RoomOverviewEntry {
  readonly environmentId: EnvironmentId;
  readonly summary: RoomSummary;
}

export interface RoomOverview {
  readonly entries: ReadonlyArray<RoomOverviewEntry>;
  readonly isPending: boolean;
  /** At least one connected environment advertises rooms. */
  readonly supported: boolean;
}

export function mergeRoomEntries(inputs: ReadonlyArray<RoomOverviewInput>): RoomOverview {
  const entries: RoomOverviewEntry[] = [];
  let isPending = false;
  for (const input of inputs) {
    if (input.result.waiting) isPending = true;
    if (input.result._tag !== "Success") continue;
    for (const summary of input.result.value.rooms) {
      entries.push({ environmentId: input.environmentId, summary });
    }
  }
  entries.sort(
    (left, right) => Date.parse(right.summary.updatedAt) - Date.parse(left.summary.updatedAt),
  );
  return {
    entries,
    isPending,
    supported: inputs.length > 0,
  };
}

export interface MobileRoomOverview extends RoomOverview {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}

export function mergeMobileRoomOverviews(
  inputs: ReadonlyArray<RoomOverviewInput>,
): MobileRoomOverview {
  return {
    ...mergeRoomEntries(inputs),
    environmentIds: inputs.map((input) => input.environmentId),
  };
}

function statusInputOf(thread: EnvironmentThreadShell): ThreadListStatusInput {
  return {
    hasPendingApprovals: thread.hasPendingApprovals,
    hasPendingUserInput: thread.hasPendingUserInput,
    runtime: thread.runtime,
    ...(thread.pendingSubagentRequest === undefined
      ? {}
      : { pendingSubagentRequest: thread.pendingSubagentRequest }),
    ...(thread.pendingGuestMessageCount === undefined
      ? {}
      : { pendingGuestMessageCount: thread.pendingGuestMessageCount }),
    ...(thread.blockedOnThreadWait === undefined
      ? {}
      : { blockedOnThreadWait: thread.blockedOnThreadWait }),
    ...(thread.connectionPhase === undefined ? {} : { connectionPhase: thread.connectionPhase }),
    ...(thread.remoteWorking === undefined ? {} : { remoteWorking: thread.remoteWorking }),
    ...(thread.pendingBackgroundTasks === undefined
      ? {}
      : { pendingBackgroundTasks: thread.pendingBackgroundTasks }),
  };
}

export function createRoomOverviewAtoms(
  roomOverviewAtom: Atom.Atom<RoomOverview>,
  threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>,
  isLocalMember?: (id: EnvironmentThreadShell["id"]) => boolean,
) {
  const threadStatusByKeyAtom = Atom.make((get) => {
    const statuses = new Map<string, ThreadListStatusInput>();
    for (const thread of get(threadShellsAtom)) {
      statuses.set(roomThreadKey(thread.environmentId, thread.id), statusInputOf(thread));
    }
    return statuses;
  });

  const roomActivityByRoomAtom = Atom.make((get) => {
    const overview = get(roomOverviewAtom);
    const statuses = get(threadStatusByKeyAtom);
    const activities = new Map<string, RoomMemberActivity>();
    for (const entry of overview.entries) {
      const members = entry.summary.members.filter((member) => member.status !== "removed");
      activities.set(
        roomOverviewKey(entry.environmentId, entry.summary.id),
        roomActivityStatus(members, (_, member) => {
          return roomMemberActivity(
            member,
            statuses.get(
              roomThreadKey(member.environmentId ?? entry.environmentId, member.threadId),
            ),
          );
        }),
      );
    }
    return activities;
  });

  const roomMemberThreadKeysAtom = Atom.make((get) => {
    const keys = new Set<string>();
    // Web also hides local members while the room list is loading or failed.
    if (isLocalMember) {
      for (const thread of get(threadShellsAtom)) {
        if (isLocalMember(thread.id)) keys.add(roomThreadKey(thread.environmentId, thread.id));
      }
    }
    for (const entry of get(roomOverviewAtom).entries) {
      for (const member of entry.summary.members) {
        if (member.status === "removed") continue;
        keys.add(roomThreadKey(member.environmentId ?? entry.environmentId, member.threadId));
      }
    }
    return keys;
  });

  const roomByMemberThreadKeyAtom = Atom.make((get) => {
    const overview = get(roomOverviewAtom);
    const rooms = new Map<
      string,
      { environmentId: EnvironmentId; roomId: RoomId; title: string }
    >();
    for (const entry of overview.entries) {
      for (const member of entry.summary.members) {
        if (member.status === "removed") continue;
        rooms.set(roomThreadKey(member.environmentId ?? entry.environmentId, member.threadId), {
          environmentId: entry.environmentId,
          roomId: entry.summary.id,
          title: entry.summary.title,
        });
      }
    }
    return rooms;
  });

  return {
    threadStatusByKeyAtom,
    roomActivityByRoomAtom,
    roomMemberThreadKeysAtom,
    roomByMemberThreadKeyAtom,
  };
}
