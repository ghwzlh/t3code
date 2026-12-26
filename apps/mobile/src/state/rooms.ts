import { createRoomEnvironmentAtoms } from "@t3tools/client-runtime/state/rooms";
import { createRoomOverviewAtoms } from "@t3tools/client-runtime/state/room-overview";
import { isRoomMemberThreadId } from "@t3tools/contracts/rooms";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { mergeRoomOverviews, type RoomOverviewInput } from "./roomsOverview";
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

export const {
  threadStatusByKeyAtom,
  roomActivityByRoomAtom,
  roomByMemberThreadKeyAtom,
  roomMemberThreadKeysAtom,
} = createRoomOverviewAtoms(
  roomOverviewAtom,
  environmentThreadShells.threadShellsAtom,
  isRoomMemberThreadId,
);
