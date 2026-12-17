import type { EnvironmentId, RoomId, RoomListResult, RoomSummary } from "@t3tools/contracts";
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
  /** Connected environments that advertise rooms, even when they have none yet. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly isPending: boolean;
  /** At least one connected environment advertises rooms. */
  readonly supported: boolean;
}

export function mergeRoomOverviews(inputs: ReadonlyArray<RoomOverviewInput>): RoomOverview {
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
    environmentIds: inputs.map((input) => input.environmentId),
    isPending,
    supported: inputs.length > 0,
  };
}
