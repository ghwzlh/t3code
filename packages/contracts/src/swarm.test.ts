import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "./baseSchemas.ts";
import {
  deriveSwarmGraph,
  doesMessageWakeMember,
  isSwarmWorkerThreadId,
  isValidSwarmWorkerName,
  parseSwarmMessageMeta,
  SwarmId,
  swarmWorkerThreadId,
  type SwarmMember,
  type SwarmMessage,
} from "./swarm.ts";

describe("swarm contracts helpers", () => {
  it("validates worker names and rejects reserved names", () => {
    expect(isValidSwarmWorkerName("architect")).toBe(true);
    expect(isValidSwarmWorkerName("worker-1")).toBe(true);
    expect(isValidSwarmWorkerName("qa_verifier")).toBe(true);
    expect(isValidSwarmWorkerName("all")).toBe(false);
    expect(isValidSwarmWorkerName("coordinator")).toBe(false);
    expect(isValidSwarmWorkerName("coordinator-1")).toBe(false);
    expect(isValidSwarmWorkerName("BadCase")).toBe(false);
  });

  it("identifies swarm worker thread IDs", () => {
    const swarmId = SwarmId.make("swarm_123");
    const workerThread = swarmWorkerThreadId(swarmId, "backend");
    expect(isSwarmWorkerThreadId(workerThread)).toBe(true);
    expect(isSwarmWorkerThreadId("thread:normal-123")).toBe(false);
  });

  it("parses mentions, tags, seq refs, and screenshot lines", () => {
    const meta = parseSwarmMessageMeta(
      [
        "@coordinator [done] Finished #4 and #12 with @frontend and @#ui-review.",
        "Also notifying @all.",
        "Screenshot: /tmp/preview.png | After layout polish",
        "Screenshot: /tmp/raw.png",
      ].join("\n"),
    );

    expect(meta.mentions).toEqual(["coordinator", "frontend", "#ui-review", "all"]);
    expect(meta.tags).toEqual(["done"]);
    expect(meta.refs).toEqual([4, 12]);
    expect(meta.screenshots).toEqual([
      { path: "/tmp/preview.png", caption: "After layout polish" },
      { path: "/tmp/raw.png", caption: "" },
    ]);
  });

  it("computes reactive wakeup rules for swarm_wait", () => {
    const channels = [
      { name: "backend", subscribers: ["api", "db"], archived: false },
      { name: "old", subscribers: ["api"], archived: true },
    ];
    const apiMember = {
      name: "api",
      role: "worker" as const,
      groupName: "worker",
      waitingMentionsOnly: true,
    };
    const uiMember = {
      name: "ui",
      role: "worker" as const,
      groupName: null,
      waitingMentionsOnly: false,
    };
    const coordMember = {
      name: "coordinator",
      role: "coordinator" as const,
      groupName: null,
      waitingMentionsOnly: true,
    };

    expect(
      doesMessageWakeMember(
        { sender: "api", channel: "main", mentions: ["api"] },
        apiMember,
        channels,
      ),
    ).toBe(false);

    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "main", mentions: ["worker"] },
        apiMember,
        channels,
      ),
    ).toBe(true);

    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "backend", mentions: ["#backend"] },
        apiMember,
        channels,
      ),
    ).toBe(true);

    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "backend", mentions: [] },
        uiMember,
        channels,
      ),
    ).toBe(false);

    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "main", mentions: [] },
        uiMember,
        channels,
      ),
    ).toBe(true);

    // Cross-channel @#backend posted in main wakes subscribed worker & coordinator, not unsubscribed ui
    expect(
      doesMessageWakeMember(
        { sender: "ui", channel: "main", mentions: ["#backend"] },
        apiMember,
        channels,
      ),
    ).toBe(true);
    expect(
      doesMessageWakeMember(
        { sender: "ui", channel: "main", mentions: ["#backend"] },
        coordMember,
        channels,
      ),
    ).toBe(true);
    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "main", mentions: ["#backend"] },
        uiMember,
        channels,
      ),
    ).toBe(true); // ui has waitingMentionsOnly: false on main
    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "backend", mentions: ["#backend"] },
        { ...uiMember, waitingMentionsOnly: true },
        channels,
      ),
    ).toBe(false);

    // @#main and archived @#old call nobody
    expect(
      doesMessageWakeMember(
        { sender: "coordinator", channel: "main", mentions: ["#main", "#old"] },
        apiMember,
        channels,
      ),
    ).toBe(false);
  });

  it("derives spawn hierarchy and mention flow graph", () => {
    const now = "2026-12-19T14:00:00.000Z";
    const swarmId = SwarmId.make("swarm_g1");
    const members: SwarmMember[] = [
      {
        name: "coordinator",
        role: "coordinator",
        state: "working",
        threadId: ThreadId.make("thread_root"),
        addedBy: null,
        groupName: null,
        modelSelection: null,
        workspace: "inherit",
        worktreePath: null,
        branch: null,
        brief: "",
        waitingSinceSeq: null,
        waitingMentionsOnly: true,
        lastReadSeq: 2,
        lastPostSeq: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "server",
        role: "worker",
        state: "working",
        threadId: swarmWorkerThreadId(swarmId, "server"),
        addedBy: "coordinator",
        groupName: null,
        modelSelection: null,
        workspace: "share",
        worktreePath: null,
        branch: null,
        brief: "Build server",
        waitingSinceSeq: null,
        waitingMentionsOnly: true,
        lastReadSeq: 2,
        lastPostSeq: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "helper",
        role: "worker",
        state: "waiting",
        threadId: swarmWorkerThreadId(swarmId, "helper"),
        addedBy: "server",
        groupName: null,
        modelSelection: null,
        workspace: "inherit",
        worktreePath: null,
        branch: null,
        brief: "Help server",
        waitingSinceSeq: 2,
        waitingMentionsOnly: true,
        lastReadSeq: 2,
        lastPostSeq: 0,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const messages: SwarmMessage[] = [
      {
        seq: 1,
        swarmId,
        channel: "main",
        sender: "coordinator",
        text: "@server please start",
        mentions: ["server"],
        tags: [],
        refs: [],
        screenshots: [],
        createdAt: now,
      },
      {
        seq: 2,
        swarmId,
        channel: "main",
        sender: "server",
        text: "@helper check migrations, @coordinator on it",
        mentions: ["helper", "coordinator"],
        tags: [],
        refs: [],
        screenshots: [],
        createdAt: now,
      },
      {
        seq: 3,
        swarmId,
        channel: "main",
        sender: "coordinator",
        text: "@#backend sync status",
        mentions: ["#backend"],
        tags: [],
        refs: [],
        screenshots: [],
        createdAt: now,
      },
    ];

    const graph = deriveSwarmGraph({
      members,
      messages,
      channels: [{ name: "backend", subscribers: ["server"], archived: false }],
    });
    expect(graph.nodes.map((n) => [n.name, n.depth, n.postCount])).toEqual([
      ["coordinator", 0, 2],
      ["server", 1, 1],
      ["helper", 2, 0],
    ]);
    expect(
      graph.edges.filter((e) => e.kind === "spawn").map((e) => `${e.source}->${e.target}`),
    ).toEqual(["coordinator->server", "server->helper"]);
    expect(
      graph.edges
        .filter((e) => e.kind === "mention")
        .map((e) => `${e.source}->${e.target}:${e.count}`),
    ).toEqual(["coordinator->server:2", "server->helper:1", "server->coordinator:1"]);
  });
});
