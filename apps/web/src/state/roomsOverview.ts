import {
  mergeRoomEntries,
  type RoomOverview as BaseRoomOverview,
  type RoomOverviewInput,
} from "@t3tools/client-runtime/state/room-overview";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";

export {
  roomOverviewKey,
  type RoomOverviewEntry,
  type RoomOverviewInput,
} from "@t3tools/client-runtime/state/room-overview";

export interface RoomOverview extends BaseRoomOverview {
  /** Environments whose room list failed without any earlier answer to show. */
  readonly failedEnvironmentIds: ReadonlyArray<EnvironmentId>;
}

export function mergeRoomOverviews(inputs: ReadonlyArray<RoomOverviewInput>): RoomOverview {
  const failedEnvironmentIds: EnvironmentId[] = [];
  for (const { result, environmentId } of inputs) {
    if (result._tag === "Failure" && Option.isNone(result.previousSuccess))
      failedEnvironmentIds.push(environmentId);
  }
  return { ...mergeRoomEntries(inputs), failedEnvironmentIds };
}
