import { createRoomEnvironmentAtoms } from "@t3tools/client-runtime/state/rooms";
import {
  roomActivityStatus,
  roomMemberActivity,
  roomThreadKey,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadListStatusInput } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, RoomId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { mergeRoomOverviews, roomOverviewKey, type RoomOverviewInput } from "./roomsOverview";
import { environmentThreadShells } from "./threads";

export const {
  roomStorage,
  manageRoomStorage,
  roomHistory,
  roomsList,
  roomDetail,
  roomRoles,
  createRoom,
  postRoomMessage,
  updateRoom,
  roomLifecycle,
  addRoomMember,
  roomMemberAction,
  updateRoomMemory,
  saveRoomRole,
  deleteRoomRole,
} = createRoomEnvironmentAtoms(connectionAtomRuntime);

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

/** One cross-environment rooms read; no per-room detail subscriptions in a list. */
export const roomOverviewAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsAtom);
  const inputs: RoomOverviewInput[] = [];
  for (const [environmentId, presentation] of presentations) {
    if (presentation.connection.phase !== "connected") continue;
    const capabilities = presentation.serverConfig?.environment.capabilities;
    if (capabilities?.rooms !== true) continue;
    inputs.push({
      environmentId,
      result: get(roomsList({ environmentId, input: {} })),
    });
  }
  return mergeRoomOverviews(inputs);
});

export const threadStatusByKeyAtom = Atom.make((get) => {
  const statuses = new Map<string, ThreadListStatusInput>();
  for (const thread of get(environmentThreadShells.threadShellsAtom)) {
    statuses.set(roomThreadKey(thread.environmentId, thread.id), statusInputOf(thread));
  }
  return statuses;
});

export const roomActivityByRoomAtom = Atom.make((get) => {
  const overview = get(roomOverviewAtom);
  const statuses = get(threadStatusByKeyAtom);
  const activities = new Map<string, RoomMemberActivity>();
  for (const entry of overview.entries) {
    const members = entry.summary.members.filter((member) => member.status !== "removed");
    activities.set(
      roomOverviewKey(entry.environmentId, entry.summary.id),
      roomActivityStatus(members, (memberId: string) => {
        const member = members.find((candidate) => candidate.id === memberId);
        if (member === undefined) return "idle";
        return roomMemberActivity(
          member,
          statuses.get(roomThreadKey(entry.environmentId, member.threadId)),
        );
      }),
    );
  }
  return activities;
});

export const roomMemberThreadKeysAtom = Atom.map(roomOverviewAtom, (overview) => {
  const keys = new Set<string>();
  for (const entry of overview.entries) {
    for (const member of entry.summary.members) {
      if (member.status === "removed") continue;
      keys.add(roomThreadKey(entry.environmentId, member.threadId));
    }
  }
  return keys;
});

export const roomByMemberThreadKeyAtom = Atom.make((get) => {
  const overview = get(roomOverviewAtom);
  const rooms = new Map<string, { environmentId: EnvironmentId; roomId: RoomId; title: string }>();
  for (const entry of overview.entries) {
    for (const member of entry.summary.members) {
      if (member.status === "removed") continue;
      rooms.set(roomThreadKey(entry.environmentId, member.threadId), {
        environmentId: entry.environmentId,
        roomId: entry.summary.id,
        title: entry.summary.title,
      });
    }
  }
  return rooms;
});
