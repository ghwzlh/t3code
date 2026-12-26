import type { Room, RoomActivity, RoomFrame, RoomMessage } from "@t3tools/contracts/rooms";
import { describe, expect, it } from "vite-plus/test";

import {
  initialRoomDetailState,
  memoryParts,
  mergeHistoryPages,
  preserveDisplacedHistory,
  reduceRoomDetailFrame,
  roomHistoryPage,
  roomTimeline,
  roomWorkItems,
  setMemoryPart,
  type RoomHistoryPage,
} from "./rooms.ts";

function activity(
  id: string,
  memberId: string,
  runId: string,
  kind: RoomActivity["kind"],
  afterSequence: number,
): RoomActivity {
  return {
    id,
    memberId,
    runId,
    kind,
    text: id,
    status: "completed",
    afterSequence,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as unknown as RoomActivity;
}

function message(
  id: string,
  sequence: number,
  sender: { kind: string; memberId?: string },
  sourceRunId?: string,
): RoomMessage {
  return {
    id,
    roomId: "room",
    sequence,
    sender,
    text: id,
    sourceMessageIds: [],
    depth: 0,
    sourceRunId,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as unknown as RoomMessage;
}

function room(messages: RoomMessage[], activities: RoomActivity[]): Room {
  return {
    id: "room",
    members: [
      { id: "member-a", role: { name: "A", handle: "a" } },
      { id: "member-b", role: { name: "B", handle: "b" } },
    ],
    messages,
    activities,
  } as unknown as Room;
}

describe("roomTimeline", () => {
  it("keeps whitespace while editing a memory section and preserves legacy notes", () => {
    const raw = "Legacy record\n\n## Interfaces\nContract v1";
    const next = setMemoryPart(raw, "Decisions", "First line  \n");
    expect(memoryParts(next).parts.get("Decisions")).toBe("First line  \n");
    expect(memoryParts(next).parts.get("Interfaces")).toBe("Contract v1");
    expect(memoryParts(next).intro).toContain("Legacy record");
  });
  it("keeps publication order when a slow member starts first and activity expires", () => {
    const messages = [
      message("human", 1, { kind: "human" }),
      message("fast", 2, { kind: "agent", memberId: "member-b" }, "b"),
      message("slow", 3, { kind: "agent", memberId: "member-a" }, "a"),
    ];
    const items = [
      activity("start", "member-a", "a", "tool", 1),
      activity("quick", "member-b", "b", "tool", 1),
    ];
    for (const activities of [items, items.slice(1), []]) {
      const rows = roomTimeline(room(messages, activities));
      expect(rows.map((row) => row.message?.id)).toEqual(["human", "fast", "slow"]);
    }
  });

  it("keeps concurrently running members in one row each", () => {
    const rows = roomTimeline(
      room(
        [
          message("human", 1, { kind: "human" }),
          message("reply-a", 2, { kind: "agent", memberId: "member-a" }, "run-a"),
          message("reply-b", 3, { kind: "agent", memberId: "member-b" }, "run-b"),
        ],
        [
          activity("a-think", "member-a", "run-a", "reasoning", 1),
          activity("b-tool", "member-b", "run-b", "tool", 1),
          activity("a-tool", "member-a", "run-a", "tool", 1),
          activity("b-think", "member-b", "run-b", "reasoning", 1),
        ],
      ),
    );

    expect(rows.map((row) => row.id)).toEqual(["human", "reply-a", "reply-b"]);
    expect(rows[1]?.sender.memberId).toBe("member-a");
    expect(rows[1]?.blocks.map((block) => block.kind)).toEqual(["work"]);
    expect(rows[1]?.message?.id).toBe("reply-a");
    expect(rows[2]?.sender.memberId).toBe("member-b");
    expect(rows[2]?.blocks.map((block) => block.kind)).toEqual(["work"]);
    expect(rows[2]?.message?.id).toBe("reply-b");
  });

  it("starts a new row for work after another member's message", () => {
    const rows = roomTimeline(
      room(
        [
          message("human", 1, { kind: "human" }),
          message("reply-a", 2, { kind: "agent", memberId: "member-a" }, "run-a"),
        ],
        [
          activity("a-tool-1", "member-a", "run-a", "tool", 1),
          activity("b-tool", "member-b", "run-b", "tool", 2),
        ],
      ),
    );

    expect(rows.map((row) => row.id)).toEqual(["human", "reply-a", "activity:b-tool"]);
  });

  it("keeps replies after their trigger and in the same slots when members finish out of order", () => {
    const human = message("human", 1, { kind: "human" });
    const a = {
      ...message("a", 3, { kind: "agent", memberId: "member-a" }, "a"),
      throughSequence: 1,
    };
    const b = {
      ...message("b", 2, { kind: "agent", memberId: "member-b" }, "b"),
      throughSequence: 1,
    };
    const tasks = room([], []).members.map(({ id }) => ({
      memberId: id,
      pending: 1,
      throughSequence: 1,
    }));
    const queued = roomTimeline({ ...room([human], []), tasks });
    const active = roomTimeline({
      ...room(
        [human, b],
        [
          { ...activity("command", "member-a", "a", "tool", 1), status: "failed" },
          activity("progress", "member-a", "a", "message", 1),
          activity("next-command", "member-a", "a", "tool", 2),
        ],
      ),
      tasks: [{ ...tasks[0]!, pending: 0, runId: "a" }],
    });
    const followUp = message("follow-up", 3, { kind: "human" });
    const done = roomTimeline(room([human, b, followUp, { ...a, sequence: 4 }], []));
    expect(queued.map((row) => !!row.task)).toEqual([false, true, true]);
    expect(active[1]?.draft).toBe("progress");
    expect(active[1]?.blocks[0]?.items[0]?.status).toBe("failed");
    expect(done.map((row) => row.message?.id)).toEqual(["human", "a", "b", "follow-up"]);
    expect(active.map((row) => row.id)).toEqual(queued.map((row) => row.id));
    expect(done.slice(0, 3).map((row) => row.id)).toEqual(queued.map((row) => row.id));
  });
  it("interleaves paged thoughts and commands with live updates without reviving stale failures", () => {
    const tool = activity("10", "member-a", "run-a", "tool", 1);
    const failed = { ...tool, id: "12", status: "failed" as const };
    const thought = { ...tool, id: "11", kind: "reasoning" as const };
    const rows = roomTimeline(
      room(
        [
          message("human", 1, { kind: "human" }),
          message("reply-a", 2, { kind: "agent", memberId: "member-a" }, "run-a"),
        ],
        [tool, thought, failed, { ...thought, id: "13", text: "" }],
      ),
    );
    const group = rows[1]!.blocks[0]!;
    const page = {
      items: [{ ...thought, id: "9" }, { ...tool, status: "failed" as const }, thought],
      failuresOnly: false,
      more: false,
    };
    expect(roomWorkItems(group, page)).toEqual([page.items[0], tool, thought, failed]);
    expect(roomWorkItems(group, { ...page, failuresOnly: true })).toEqual([failed]);
  });
});

describe("roomHistoryPage", () => {
  function historyPage(
    id: string,
    sequences: readonly number[],
    activities: RoomActivity[] = [],
  ): RoomHistoryPage {
    return {
      id: id as Room["id"],
      messages: sequences.map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
      activities,
      runs: [],
      receipts: [],
    };
  }

  it("stitches overlapping pages and bridges gaps after live window slides without stranding older pages", () => {
    const older1 = historyPage(
      "room",
      [1, 2, 3],
      [activity("act-1", "member-a", "run-1", "tool", 1)],
    );
    const liveInitial = room(
      [4, 5, 6].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
      [activity("act-2", "member-a", "run-2", "tool", 4)],
    );

    expect(roomHistoryPage(liveInitial, [older1]).messages.map((item) => item.sequence)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);

    // If a reconnect snapshot shifts the live window to 5..7, older1 (1..3) waits for the gap.
    const liveSlid = room(
      [5, 6, 7].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
      [activity("act-2", "member-a", "run-2", "tool", 5)],
    );
    expect(roomHistoryPage(liveSlid, [older1]).messages.map((item) => item.sequence)).toEqual([
      5, 6, 7,
    ]);

    // Loading a bridging page (2..4) reconnects older1 (1..3) and deduplicates overlaps.
    const bridge = historyPage(
      "room",
      [2, 3, 4],
      [activity("act-1", "member-a", "run-1", "tool", 1)],
    );
    const merged = roomHistoryPage(liveSlid, [older1, bridge]);
    expect(merged.messages.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(merged.activities?.map((item) => item.id)).toEqual(["act-1", "act-2"]);
  });

  it("preserves displaced live messages into coalesced older pages without resurrecting removed runs", () => {
    const older1: RoomHistoryPage = {
      ...historyPage("room", [1, 2, 3]),
      runs: [{ id: "run-removed" }, { id: "run-kept" }] as unknown as Room["runs"],
    };
    const liveInitial = {
      ...room(
        [4, 5, 6].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
        [],
      ),
      runs: [{ id: "run-live" }] as unknown as Room["runs"],
    };
    const liveSlid = {
      ...room(
        [5, 6, 7].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
        [],
      ),
      runs: [{ id: "run-live" }] as unknown as Room["runs"],
    };

    const preserved = preserveDisplacedHistory(liveInitial, liveSlid, [older1]);
    expect(preserved).toHaveLength(1);
    expect(preserved[0]?.messages.map((item) => item.sequence)).toEqual([1, 2, 3, 4]);

    const coalesced = mergeHistoryPages(preserved, historyPage("room", [2, 3, 4]));
    expect(coalesced).toHaveLength(1);

    const merged = roomHistoryPage(liveSlid, coalesced, new Set(["run-removed"]));
    expect(merged.messages.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(merged.runs?.map((run) => run.id)).toEqual(["run-kept", "run-live"]);
  });

  it("preserves displaced messages while the first history page is in flight", () => {
    const liveInitial = room(
      [4, 5, 6].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
      [],
    );
    const liveSlid = room(
      [5, 6, 7].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
      [],
    );

    const buffered = preserveDisplacedHistory(liveInitial, liveSlid, [], true);
    expect(buffered).toHaveLength(1);
    expect(buffered[0]?.messages.map((item) => item.sequence)).toEqual([4]);

    const afterFetch = mergeHistoryPages(buffered, historyPage("room", [1, 2, 3]));
    const merged = roomHistoryPage(liveSlid, afterFetch);
    expect(merged.messages.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("retains removedRunIds across same-room reconnect snapshots so removed runs do not reappear", () => {
    const older1: RoomHistoryPage = {
      ...historyPage("room", [1, 2]),
      runs: [{ id: "run-removed" }, { id: "run-kept" }] as unknown as Room["runs"],
    };
    const snapshot1 = {
      ...room(
        [3, 4].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
        [],
      ),
      runs: [{ id: "run-removed" }, { id: "run-live" }] as unknown as Room["runs"],
    };
    const [afterSnap1] = reduceRoomDetailFrame(initialRoomDetailState(), {
      snapshot: snapshot1,
    });
    const [afterDelta] = reduceRoomDetailFrame(afterSnap1, {
      delta: {
        id: "room",
        messages: [],
        removedRunIds: ["run-removed"],
      },
    } as unknown as RoomFrame);
    const reconnectSnapshot = {
      ...room(
        [3, 4, 5].map((seq) => message(`m-${seq}`, seq, { kind: "human" })),
        [],
      ),
      runs: [{ id: "run-live" }] as unknown as Room["runs"],
    };
    const [, [reconnectedRoom]] = reduceRoomDetailFrame(afterDelta, {
      snapshot: reconnectSnapshot,
    });

    const merged = roomHistoryPage(reconnectedRoom, [older1]);
    expect(merged.runs?.map((run) => run.id)).toEqual(["run-kept", "run-live"]);
  });
});
