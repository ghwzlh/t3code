import type { EnvironmentId, RoomId, RoomListResult, RoomSummary } from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { AsyncResult } from "effect/reactivity";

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
  /** Environments whose room list failed without any earlier answer to show. */
  readonly failedEnvironmentIds: ReadonlyArray<EnvironmentId>;
}

export function mergeRoomOverviews(inputs: ReadonlyArray<RoomOverviewInput>): RoomOverview {
  const entries: RoomOverviewEntry[] = [];
  const failedEnvironmentIds: EnvironmentId[] = [];
  let isPending = false;
  for (const input of inputs) {
    if (input.result.waiting) isPending = true;
    if (input.result._tag === "Failure" && Option.isNone(input.result.previousSuccess)) {
      failedEnvironmentIds.push(input.environmentId);
      continue;
    }
    if (input.result._tag !== "Success") continue;
    for (const summary of input.result.value.rooms) {
      entries.push({ environmentId: input.environmentId, summary });
    }
  }
  entries.sort(
    (left, right) => Date.parse(right.summary.updatedAt) - Date.parse(left.summary.updatedAt),
  );
  return { entries, isPending, supported: inputs.length > 0, failedEnvironmentIds };
}
