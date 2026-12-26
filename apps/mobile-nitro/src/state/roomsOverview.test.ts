import { RoomId, type RoomListResult, type RoomSummary } from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "@effect/vitest";

import { mergeRoomOverviews, roomOverviewKey } from "./roomsOverview.ts";

function summary(id: string, updatedAt: string): RoomSummary {
  return {
    id: RoomId.make(id),
    projectId: "project-1",
    title: id,
    status: "active",
    turnsUsed: 0,
    maxTurns: 40,
    members: [],
    updatedAt,
  };
}

function roomsResult(rooms: ReadonlyArray<RoomSummary>): RoomListResult {
  return { rooms };
}

describe("mergeRoomOverviews", () => {
  it("sorts rooms by recency across environments and reports support", () => {
    const local = "local" as EnvironmentId;
    const remote = "remote" as EnvironmentId;
    const overview = mergeRoomOverviews([
      {
        environmentId: local,
        result: AsyncResult.success(roomsResult([summary("older", "2026-03-01T00:00:00.000Z")])),
      },
      {
        environmentId: remote,
        result: AsyncResult.success(roomsResult([summary("newer", "2026-03-02T00:00:00.000Z")])),
      },
    ]);

    expect(overview.supported).toBe(true);
    expect(overview.environmentIds).toEqual([local, remote]);
    expect(overview.entries.map((entry) => entry.summary.id)).toEqual(["newer", "older"]);
    expect(overview.entries[0]?.environmentId).toBe(remote);
    expect(roomOverviewKey(local, RoomId.make("room"))).toBe("local:room");
  });

  it("is unsupported when no environment advertises rooms", () => {
    expect(mergeRoomOverviews([])).toEqual({
      entries: [],
      environmentIds: [],
      isPending: false,
      supported: false,
    });
  });
});
