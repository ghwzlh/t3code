import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomListResult, RoomSummary } from "@t3tools/contracts/rooms";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { mergeRoomOverviews } from "./roomsOverview.ts";

const env = (id: string) => id as EnvironmentId;

function summary(id: string, updatedAt: string): RoomSummary {
  return {
    id: id as RoomSummary["id"],
    projectId: "p",
    title: id,
    status: "active",
    turnsUsed: 0,
    maxTurns: 40,
    members: [],
    updatedAt,
  } as RoomSummary;
}

describe("mergeRoomOverviews", () => {
  it("merges successful environments and skips failures", () => {
    const merged = mergeRoomOverviews([
      {
        environmentId: env("env-a"),
        result: AsyncResult.success<RoomListResult>({
          rooms: [summary("a1", "2026-12-13T00:00:00.000Z")],
        }),
      },
      {
        environmentId: env("env-b"),
        result: AsyncResult.failure(Cause.fail(new Error("offline"))),
      },
    ]);
    expect(merged.entries.map((entry) => entry.summary.id)).toEqual(["a1"]);
    expect(merged.isPending).toBe(false);
    expect(merged.supported).toBe(true);
    expect(merged.failedEnvironmentIds).toEqual(["env-b"]);
  });

  it("is unsupported when no environment advertises rooms", () => {
    expect(mergeRoomOverviews([]).supported).toBe(false);
  });

  it("reports pending while any environment is waiting", () => {
    const merged = mergeRoomOverviews([
      {
        environmentId: env("env-a"),
        result: AsyncResult.waiting(AsyncResult.success<RoomListResult>({ rooms: [] })),
      },
    ]);
    expect(merged.isPending).toBe(true);
  });

  it("sorts rooms by updatedAt descending across environments", () => {
    const merged = mergeRoomOverviews([
      {
        environmentId: env("env-a"),
        result: AsyncResult.success<RoomListResult>({
          rooms: [summary("old", "2026-12-12T00:00:00.000Z")],
        }),
      },
      {
        environmentId: env("env-b"),
        result: AsyncResult.success<RoomListResult>({
          rooms: [summary("new", "2026-12-13T00:00:00.000Z")],
        }),
      },
    ]);
    expect(merged.entries.map((entry) => entry.summary.id)).toEqual(["new", "old"]);
  });
});
