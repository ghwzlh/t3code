import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ROOM_INSTRUCTIONS_MAX_BYTES } from "@t3tools/contracts/rooms";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadListStatusInput } from "./threadStatus.ts";
import {
  ROOM_STARTER_ROLES,
  roomActivityStatus,
  roomGlyphLabel,
  roomMemberActivity,
  roomThreadKey,
} from "./roomVisuals.ts";

const statusInput = (patch: Partial<ThreadListStatusInput>): ThreadListStatusInput =>
  ({
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    blockedOnThreadWait: false,
    connectionPhase: "connected",
    remoteWorking: false,
    ...patch,
  }) as ThreadListStatusInput;

describe("room member activity", () => {
  it("maps thread status to room activity", () => {
    expect(
      roomMemberActivity({ status: "active" }, statusInput({ hasPendingApprovals: true })),
    ).toBe("needs-you");
    expect(
      roomMemberActivity({ status: "active" }, statusInput({ hasPendingUserInput: true })),
    ).toBe("needs-you");
    expect(
      roomMemberActivity(
        { status: "active" },
        statusInput({ runtime: { status: "running" } as never }),
      ),
    ).toBe("working");
    expect(roomMemberActivity({ status: "active" }, undefined)).toBe("idle");
    expect(
      roomMemberActivity(
        { status: "muted" },
        statusInput({ runtime: { status: "running" } as never }),
      ),
    ).toBe("muted");
    expect(
      roomMemberActivity(
        { status: "active" },
        statusInput({ runtime: { status: "failed" } as never }),
      ),
    ).toBe("failed");
  });

  it("aggregates room activity with needs-you first", () => {
    expect(
      roomActivityStatus([{ id: "a" }, { id: "b" }], (id) =>
        id === "b" ? "needs-you" : "working",
      ),
    ).toBe("needs-you");
    expect(
      roomActivityStatus([{ id: "a" }, { id: "b" }], (id) => (id === "a" ? "working" : "idle")),
    ).toBe("working");
    expect(roomActivityStatus([{ id: "a" }], () => "muted")).toBe("idle");
  });
});

it("keys member threads by environment and thread", () => {
  expect(roomThreadKey(EnvironmentId.make("env"), ThreadId.make("t"))).toBe("env:t");
});

it("labels glyphs for Latin and CJK names", () => {
  expect(roomGlyphLabel("Developer")).toBe("D");
  expect(roomGlyphLabel("开发者")).toBe("开发");
  expect(roomGlyphLabel("  ")).toBe("?");
});

it("keeps each starter role within the room instruction budget", () => {
  expect(ROOM_STARTER_ROLES.map((role) => role.handle)).toEqual([
    "developer",
    "dev",
    "tester",
    "reviewer",
    "frontend-designer",
    "lead",
  ]);
  for (const role of ROOM_STARTER_ROLES) {
    expect(new TextEncoder().encode(role.instructions).length).toBeLessThanOrEqual(
      ROOM_INSTRUCTIONS_MAX_BYTES,
    );
  }
  expect(ROOM_STARTER_ROLES.every((role) => role.description.length <= 500)).toBe(true);
});
