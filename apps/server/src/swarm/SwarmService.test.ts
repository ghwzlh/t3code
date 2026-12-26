import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  SWARM_WS_METHODS,
  type SwarmModelOption,
} from "@t3tools/contracts/swarm";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import { RPC_REQUIRED_SCOPES } from "../auth/RpcAuthorization.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as SwarmGateway from "./SwarmGateway.ts";
import * as SwarmService from "./SwarmService.ts";
import * as SwarmStore from "./SwarmStore.ts";
import { prepareSwarmTurnPrompt } from "./swarmTurnPrompt.ts";

const PROJECT_ID = ProjectId.make("proj:test");
const COORD_THREAD_ID = ThreadId.make("thread:coord-1");
const DEFAULT_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("claude-code"),
  model: "claude-sonnet-4-6",
};
const ALT_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
};

interface GatewayRecorder {
  readonly launched: Array<SwarmGateway.SwarmLaunchWorkerInput>;
  readonly forked: Array<SwarmGateway.SwarmForkWorkerInput>;
  readonly sent: Array<SwarmGateway.SwarmSendMessageInput>;
  readonly interrupted: Array<ThreadId>;
  readonly modelSwitches: Array<{
    readonly threadId: ThreadId;
    readonly modelSelection: ModelSelection;
  }>;
  readonly removedWorkspaces: Array<{
    readonly worktreePath: string | null;
    readonly branch: string | null;
  }>;
  readonly boundWorktrees: Map<ThreadId, string>;
  readonly unmergedBranches: Set<string>;
  readonly usageLimited: Set<ThreadId>;
}

const makeTestLayer = () => {
  const recorder: GatewayRecorder = {
    launched: [],
    forked: [],
    sent: [],
    interrupted: [],
    modelSwitches: [],
    removedWorkspaces: [],
    boundWorktrees: new Map(),
    unmergedBranches: new Set(),
    usageLimited: new Set(),
  };

  const models: ReadonlyArray<SwarmModelOption> = [
    {
      instanceId: DEFAULT_MODEL.instanceId,
      provider: "claude-code",
      model: DEFAULT_MODEL.model,
      displayName: "Claude Sonnet 4.6",
      suggested: true,
    },
    {
      instanceId: ALT_MODEL.instanceId,
      provider: "codex",
      model: ALT_MODEL.model,
      displayName: "GPT-5.4",
      suggested: true,
    },
  ];

  const gatewayLayer = Layer.succeed(
    SwarmGateway.SwarmGateway,
    SwarmGateway.SwarmGateway.of({
      getThreadContext: (threadId) =>
        Effect.succeed({
          projectId: PROJECT_ID,
          title: threadId === COORD_THREAD_ID ? "Coordinate feature" : `Thread ${threadId}`,
          modelSelection: DEFAULT_MODEL,
          runtimeMode: "full-access",
          interactionMode: "default",
          worktreePath: recorder.boundWorktrees.get(threadId) ?? "/repo/main",
          branch: "main",
          lastError: recorder.usageLimited.has(threadId) ? "You've hit your usage limit." : null,
          lastErrorClass: recorder.usageLimited.has(threadId) ? "usage_limit" : null,
        }),
      launchWorkerThread: (input) =>
        Effect.sync(() => {
          recorder.launched.push(input);
          if (input.workspace === "inherit") {
            return { worktreePath: input.parentWorktreePath, branch: input.parentBranch };
          }
          // Like a real launch, the new worktree is bound to the thread after this returns.
          recorder.boundWorktrees.set(
            input.threadId,
            `/repo/worktrees/${input.branchName.replaceAll("/", "-")}`,
          );
          return { worktreePath: null, branch: input.branchName };
        }),
      forkWorkerThread: (input) =>
        Effect.sync(() => {
          recorder.forked.push(input);
          return { worktreePath: input.parentWorktreePath, branch: input.parentBranch };
        }),
      sendMessage: (input) =>
        Effect.sync(() => {
          recorder.sent.push(input);
        }),
      interruptThread: (input) =>
        Effect.sync(() => {
          recorder.interrupted.push(input.threadId);
        }),
      setModelSelection: (input) =>
        Effect.sync(() => {
          recorder.modelSwitches.push(input);
        }),
      removeWorkerWorkspace: (input) =>
        Effect.sync(() => {
          recorder.removedWorkspaces.push({
            worktreePath: input.worktreePath,
            branch: input.branch,
          });
          return {
            keptBranch:
              input.branch !== null && recorder.unmergedBranches.has(input.branch)
                ? input.branch
                : null,
          };
        }),
      listModels: () => Effect.succeed(models),
    }),
  );

  const sqliteLayer = NodeSqliteClient.layer({ filename: ":memory:" });
  const migratedLayer = Layer.effectDiscard(runMigrations()).pipe(Layer.provideMerge(sqliteLayer));
  const serviceLayer = SwarmService.layer.pipe(
    Layer.provideMerge(SwarmStore.layer),
    Layer.provideMerge(gatewayLayer),
    Layer.provideMerge(migratedLayer),
    Layer.provideMerge(NodeCrypto.layer),
  );

  return { serviceLayer, recorder };
};

describe("SwarmService", () => {
  it.effect("enables swarm idempotently and initializes default main channel & coordinator", () => {
    const { serviceLayer } = makeTestLayer();
    return Effect.gen(function* () {
      const service = yield* SwarmService.SwarmService;
      const first = yield* service.enable({
        threadId: COORD_THREAD_ID,
        title: "Launch Swarm",
        goal: "Ship Swarm Mode",
      });
      expect(first.title).toBe("Launch Swarm");
      expect(first.plan?.goal).toBe("Ship Swarm Mode");
      expect(first.channels.map((c) => c.name)).toEqual([SWARM_DEFAULT_CHANNEL]);
      expect(first.members.map((m) => m.name)).toEqual([SWARM_COORDINATOR_NAME]);

      const second = yield* service.enable({ threadId: COORD_THREAD_ID });
      expect(second.id).toBe(first.id);
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect(
    "supports board post metadata extraction, reactive wakeup, and immediate swarm_wait return",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({ threadId: COORD_THREAD_ID, title: "Demo" });
        const { members } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "builder",
          brief: "Build API",
        });
        const builder = members[0]!;
        expect(recorder.launched).toHaveLength(1);

        // Park builder after seq 1 (the assignment post).
        const parked = yield* service.wait({
          swarmId: swarm.id,
          memberName: builder.name,
          since: 1,
          mentionsOnly: true,
        });
        expect(parked.parked).toBe(true);

        // Posting @builder wakes builder and extracts tags, refs, and screenshots.
        const msg = yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          text: [
            "@builder [done] Verified #1, please check screenshot.",
            "Screenshot: /tmp/preview.png | After layout polish",
          ].join("\n"),
        });
        expect(msg.mentions).toContain("builder");
        expect(msg.tags).toContain("done");
        expect(msg.refs).toEqual([1]);
        expect(msg.screenshots).toHaveLength(1);
        expect(msg.screenshots[0]?.path).toBe("/tmp/preview.png");
        expect(msg.screenshots[0]?.caption).toBe("After layout polish");

        expect(recorder.sent.some((s) => s.threadId === builder.threadId)).toBe(true);

        // If builder calls swarm_wait with an older seq, it returns unseen matching messages immediately.
        const immediate = yield* service.wait({
          swarmId: swarm.id,
          memberName: builder.name,
          since: 1,
          mentionsOnly: true,
        });
        expect(immediate.parked).toBe(false);
        expect(immediate.messages.some((m) => m.seq === msg.seq)).toBe(true);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "spawns n copies, sharded tasks groups, nested helpers, and enforces member permissions",
    () => {
      const { serviceLayer } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({ threadId: COORD_THREAD_ID, title: "Sharded" });

        const sharded = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "shard",
          brief: "Fix tests",
          tasks: ["auth.test.ts", "rpc.test.ts"],
        });
        expect(sharded.members.map((m) => m.name)).toEqual(["shard-1", "shard-2"]);
        expect(sharded.members.every((m) => m.groupName === "shard")).toBe(true);

        const copies = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "reviewer",
          brief: "Audit diff",
          n: 2,
        });
        expect(copies.members.map((m) => m.name)).toEqual(["reviewer-1", "reviewer-2"]);

        // Nested helper added by shard-1
        const helper = yield* service.memberAdd(
          {
            swarmId: swarm.id,
            name: "helper",
            brief: "Check fixtures",
          },
          { addedBy: "shard-1" },
        );
        expect(helper.members[0]?.addedBy).toBe("shard-1");

        // shard-2 cannot kill shard-1's helper
        const forbidden = yield* service
          .memberAction(
            { swarmId: swarm.id, name: "helper", action: "kill" },
            { actorName: "shard-2" },
          )
          .pipe(Effect.flip);
        expect(forbidden.code).toBe("forbidden");

        // shard-1 can kill its own helper
        const killed = yield* service.memberAction(
          { swarmId: swarm.id, name: "helper", action: "kill" },
          { actorName: "shard-1" },
        );
        expect(killed.member.state).toBe("killed");
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "routes custom channels, switches models live, cleans up worktree on kill, and detects stalls",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({
          threadId: COORD_THREAD_ID,
          title: "Full Lifecycle",
          stallMonitorEnabled: true,
        });

        const { members } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "worker-a",
          brief: "Implement backend",
          workspace: "branch",
        });
        const workerA = members[0]!;
        expect(workerA.worktreePath).toBeNull();
        expect(workerA.branch).toBe(`swarm/${swarm.id.slice(0, 8)}/worker-a`);

        // Create channel and subscribe worker-a
        yield* service.channel({
          swarmId: swarm.id,
          action: "create",
          name: "backend",
          topic: "Backend work",
          memberName: "worker-a",
        });

        // Park coordinator so stall monitor wakes it
        yield* service.wait({
          swarmId: swarm.id,
          memberName: SWARM_COORDINATOR_NAME,
          since: 1,
          mentionsOnly: true,
        });

        // Park worker-a -> triggers stall monitor posting [stall] @coordinator
        yield* service.wait({
          swarmId: swarm.id,
          memberName: "worker-a",
          since: 1,
          mentionsOnly: true,
        });

        const board = yield* service.readBoard({ swarmId: swarm.id });
        expect(board.mode).toBe("messages");
        if (board.mode === "messages") {
          expect(board.messages.some((m) => m.tags.includes("stall"))).toBe(true);
        }
        expect(recorder.sent.some((s) => s.threadId === COORD_THREAD_ID)).toBe(true);

        // Live model switch wakes waiting worker-a
        const switched = yield* service.memberAction({
          swarmId: swarm.id,
          name: "worker-a",
          action: "switch_model",
          modelSelection: ALT_MODEL,
          text: "quota exhausted",
        });
        expect(switched.member.modelSelection).toEqual(ALT_MODEL);
        expect(switched.member.state).toBe("working");
        expect(recorder.modelSwitches).toHaveLength(1);

        // Update structured plan
        const updated = yield* service.update({
          swarmId: swarm.id,
          plan: {
            goal: "Ship Swarm Mode",
            tasks: [{ id: "t1", title: "Server engine", status: "done", owner: "worker-a" }],
            threads: [
              {
                id: "g1",
                title: "Backend",
                members: ["worker-a"],
                status: "done",
              },
            ],
            updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
          },
        });
        expect(updated.plan?.tasks).toHaveLength(1);

        // Kill worker-a finds its late-bound worktree and removes it with its branch
        const killed = yield* service.memberAction({
          swarmId: swarm.id,
          name: "worker-a",
          action: "kill",
        });
        expect(killed.member.state).toBe("killed");
        expect(recorder.interrupted).toContain(workerA.threadId);
        expect(recorder.removedWorkspaces).toEqual([
          {
            worktreePath: recorder.boundWorktrees.get(workerA.threadId),
            branch: workerA.branch,
          },
        ]);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "pauses a failed worker without waking it, tells the coordinator once, and counts it as quiet",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({ threadId: COORD_THREAD_ID, title: "Quota" });
        const { members } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "fixer",
          brief: "Fix tests",
        });
        const fixer = members[0]!;
        yield* service.wait({ swarmId: swarm.id, memberName: SWARM_COORDINATOR_NAME, since: 1 });

        recorder.usageLimited.add(fixer.threadId);
        const sentBefore = recorder.sent.length;
        yield* service.onWorkerRunStatus(fixer.threadId, "failed");

        const status = yield* service.readBoard({ swarmId: swarm.id, status: true });
        const paused =
          status.mode === "status" ? status.members.find((m) => m.name === "fixer") : undefined;
        expect(paused?.state).toBe("stopped");
        const board = yield* service.readBoard({ swarmId: swarm.id });
        const notices =
          board.mode === "messages" ? board.messages.filter((m) => m.sender === "system") : [];
        expect(notices).toHaveLength(1);
        expect(notices[0]?.text).toContain("usage limit");
        expect(notices[0]?.mentions).toEqual([SWARM_COORDINATOR_NAME]);
        const newlySent = recorder.sent.slice(sentBefore);
        expect(newlySent.map((s) => s.threadId)).toEqual([COORD_THREAD_ID]);

        yield* service.wait({
          swarmId: swarm.id,
          memberName: SWARM_COORDINATOR_NAME,
          since: notices[0]!.seq,
        });
        const afterQuiet = yield* service.readBoard({ swarmId: swarm.id });
        expect(
          afterQuiet.mode === "messages" &&
            afterQuiet.messages.some((m) => m.tags.includes("stall")),
        ).toBe(true);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "shares the checkout by default, records a late-bound worktree, and keeps unmerged branches",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({ threadId: COORD_THREAD_ID, title: "Workspaces" });

        const { members: shared } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "scout",
          brief: "Investigate imports",
        });
        expect(shared[0]?.workspace).toBe("inherit");
        expect(shared[0]?.worktreePath).toBe("/repo/main");
        expect(recorder.launched[0]?.initialMessage).toContain("you share this checkout");

        const { members: editors } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "editor",
          brief: "Edit parser",
          workspace: "branch",
        });
        const editor = editors[0]!;
        expect(recorder.launched[1]?.initialMessage).toContain(
          `your own Git worktree on branch \`${editor.branch}\``,
        );

        yield* service.onWorkerRunStatus(editor.threadId, "running");
        const status = yield* service.readBoard({ swarmId: swarm.id, status: true });
        const recorded =
          status.mode === "status" ? status.members.find((m) => m.name === "editor") : undefined;
        expect(recorded?.worktreePath).toBe(recorder.boundWorktrees.get(editor.threadId));

        yield* service.memberAction({ swarmId: swarm.id, name: "scout", action: "kill" });
        expect(recorder.removedWorkspaces).toEqual([]);

        recorder.unmergedBranches.add(editor.branch!);
        yield* service.memberAction({ swarmId: swarm.id, name: "editor", action: "kill" });
        expect(recorder.removedWorkspaces).toEqual([
          { worktreePath: recorded?.worktreePath, branch: editor.branch },
        ]);
        const board = yield* service.readBoard({ swarmId: swarm.id });
        const notice =
          board.mode === "messages"
            ? board.messages.find((m) => m.sender === "system" && m.tags.includes("system"))
            : undefined;
        expect(notice?.text).toContain(editor.branch!);

        const forkedBranch = yield* service
          .memberAdd({
            swarmId: swarm.id,
            name: "clone",
            brief: "Continue",
            fork: SWARM_COORDINATOR_NAME,
            workspace: "branch",
          })
          .pipe(Effect.flip);
        expect(forkedBranch.code).toBe("invalid_request");
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "auto-enables Swarm Mode on /swarm <prompt> and injects coordinator instructions",
    () => {
      const { serviceLayer } = makeTestLayer();
      return Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        const thread = {
          id: COORD_THREAD_ID,
          projectId: PROJECT_ID,
          title: "Explore repo",
          modelSelection: DEFAULT_MODEL,
          worktreePath: "/repo/main",
          branch: "main",
        };

        // Ordinary prompt on non-swarm thread stays untouched.
        const plain = yield* prepareSwarmTurnPrompt({
          store,
          thread,
          promptText: "hello world",
        });
        expect(plain).toBe("hello world");
        expect(yield* store.getByCoordinatorThreadId(COORD_THREAD_ID)).toBeNull();

        // /swarm <prompt> auto-enables Swarm and injects coordinator instructions.
        const triggered = yield* prepareSwarmTurnPrompt({
          store,
          thread,
          promptText: "/swarm 看一下这个项目实现了什么",
        });
        expect(triggered.startsWith("看一下这个项目实现了什么\n\n<swarm_coordinator>")).toBe(true);
        expect(triggered).toContain("Swarm Coordinator");

        const enabled = yield* store.getByCoordinatorThreadId(COORD_THREAD_ID);
        expect(enabled).not.toBeNull();
        expect(enabled?.title).toBe("看一下这个项目实现了什么");
        expect(enabled?.plan?.goal).toBe("看一下这个项目实现了什么");

        // Follow-up normal message on active coordinator thread also injects coordinator instructions idempotently.
        const followUp = yield* prepareSwarmTurnPrompt({
          store,
          thread,
          promptText: "继续补充架构图",
        });
        expect(followUp.startsWith("继续补充架构图\n\n<swarm_coordinator>")).toBe(true);
        const afterFollowUp = yield* store.getByCoordinatorThreadId(COORD_THREAD_ID);
        expect(afterFollowUp?.id).toBe(enabled?.id);

        // Worker threads never receive coordinator instructions.
        const workerPrompt = yield* prepareSwarmTurnPrompt({
          store,
          thread: {
            ...thread,
            id: ThreadId.make(`thread:swarm:${enabled!.id}:member:researcher`),
          },
          promptText: "/swarm do something",
        });
        expect(workerPrompt).toBe("/swarm do something");
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "streams live snapshot and message frames to a subscriber attached before /swarm enables",
    () => {
      const { serviceLayer } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const store = yield* SwarmStore.SwarmStore;

        // Every SWARM_WS_METHODS entry must be authorized in RPC_REQUIRED_SCOPES.
        for (const method of Object.values(SWARM_WS_METHODS)) {
          expect(RPC_REQUIRED_SCOPES[method]).toBeDefined();
        }

        // Subscribe BEFORE swarm exists (initial frame will be snapshot: null).
        const framesFiber = yield* service
          .subscribe(COORD_THREAD_ID)
          .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);

        // Give the fiber a microtask tick to subscribe to the PubSub before creating the swarm.
        yield* Effect.yieldNow;

        yield* prepareSwarmTurnPrompt({
          store,
          thread: {
            id: COORD_THREAD_ID,
            projectId: PROJECT_ID,
            title: "Live sync",
            modelSelection: DEFAULT_MODEL,
            worktreePath: "/repo/main",
            branch: "main",
          },
          promptText: "/swarm inspect architecture",
        });

        const created = yield* store.getByCoordinatorThreadId(COORD_THREAD_ID);
        expect(created).not.toBeNull();

        yield* service.post({
          swarmId: created!.id,
          sender: SWARM_COORDINATOR_NAME,
          text: "Board is live",
        });

        const frames = [...(yield* Fiber.join(framesFiber))];
        expect(frames).toHaveLength(3);
        expect(frames[0]).toEqual({ type: "snapshot", swarm: null });
        expect(frames[1]?.type).toBe("snapshot");
        if (frames[1]?.type === "snapshot") {
          expect(frames[1].swarm?.id).toBe(created!.id);
          expect(frames[1].swarm?.title).toBe("inspect architecture");
        }
        expect(frames[2]?.type).toBe("message");
        if (frames[2]?.type === "message") {
          expect(frames[2].message.text).toBe("Board is live");
        }
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "reuses persistent worker thread across turns, delivers mid-turn mentions on completion, and revives stopped workers",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({
          threadId: COORD_THREAD_ID,
          title: "Worker Reuse",
          stallMonitorEnabled: true,
        });

        const { members } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "parser",
          brief: "Implement lexer",
        });
        const parser = members[0]!;
        expect(parser.lastReadSeq).toBe(1);

        // Completing initial turn with no new mentions parks cleanly without re-sending startup brief.
        yield* service.onWorkerRunStatus(parser.threadId, "completed");
        expect(recorder.sent.filter((s) => s.threadId === parser.threadId)).toHaveLength(0);

        // Reuse waiting worker by @mention -> wakes on the same persistent threadId.
        yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          text: "@parser now implement AST",
        });
        expect(recorder.sent.filter((s) => s.threadId === parser.threadId)).toHaveLength(1);

        // While parser is working, coordinator posts a follow-up @parser mention.
        yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          text: "@parser also handle comments",
        });
        // Not double-sent mid-turn:
        expect(recorder.sent.filter((s) => s.threadId === parser.threadId)).toHaveLength(1);

        // When parser completes its turn, the mid-turn mention is immediately delivered (not dropped).
        yield* service.onWorkerRunStatus(parser.threadId, "completed");
        const parserMessages = recorder.sent.filter((s) => s.threadId === parser.threadId);
        expect(parserMessages).toHaveLength(2);
        expect(parserMessages[1]?.text).toContain("also handle comments");

        // Failed run transitions worker to stopped; @mention revives it on the same threadId.
        yield* service.onWorkerRunStatus(parser.threadId, "failed");
        const stoppedSnapshot = yield* service.get(COORD_THREAD_ID);
        expect(stoppedSnapshot.swarm?.members.find((m) => m.name === "parser")?.state).toBe(
          "stopped",
        );

        yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          text: "@parser retry comments",
        });
        expect(recorder.sent.filter((s) => s.threadId === parser.threadId)).toHaveLength(3);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "routes channel-scoped workers, inherits helper channels, wakes cross-channel @#channel, and enforces channel permissions",
    () => {
      const { serviceLayer, recorder } = makeTestLayer();
      return Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const swarm = yield* service.enable({ threadId: COORD_THREAD_ID, title: "Channels" });

        yield* service.channel({
          swarmId: swarm.id,
          action: "create",
          name: "parser",
          topic: "Parser area",
        });
        yield* service.channel({
          swarmId: swarm.id,
          action: "create",
          name: "ui",
          topic: "UI area",
        });

        const { members: parserMembers } = yield* service.memberAdd({
          swarmId: swarm.id,
          name: "lexer",
          brief: "Build lexer",
          channels: ["parser"],
        });
        const lexer = parserMembers[0]!;

        // Helper added by lexer inherits #parser channel.
        const { members: helperMembers } = yield* service.memberAdd(
          {
            swarmId: swarm.id,
            name: "lexer-helper",
            brief: "Check tokens",
          },
          { addedBy: "lexer" },
        );
        const helper = helperMembers[0]!;

        // Worker default post goes to its primary channel (#parser).
        const lexerPost = yield* service.post({
          swarmId: swarm.id,
          sender: "lexer",
          text: "Tokens ready",
        });
        expect(lexerPost.channel).toBe("parser");

        // Post in #ui is hidden from lexer's default readBoard, but visible with channel "*".
        yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          channel: "ui",
          text: "UI-only chatter",
        });
        const lexerView = yield* service.readBoard({
          swarmId: swarm.id,
          readerName: "lexer",
        });
        expect(lexerView.mode).toBe("messages");
        if (lexerView.mode === "messages") {
          expect(lexerView.messages.some((m) => m.text === "UI-only chatter")).toBe(false);
        }
        const allView = yield* service.readBoard({
          swarmId: swarm.id,
          readerName: "lexer",
          channel: "*",
        });
        if (allView.mode === "messages") {
          expect(allView.messages.some((m) => m.text === "UI-only chatter")).toBe(true);
        }

        // Park both lexer & helper, then call @#parser from main -> wakes both cross-channel.
        yield* service.onWorkerRunStatus(lexer.threadId, "completed");
        yield* service.onWorkerRunStatus(helper.threadId, "completed");

        yield* service.post({
          swarmId: swarm.id,
          sender: SWARM_COORDINATOR_NAME,
          channel: "main",
          text: "@#parser is the AST stable?",
        });
        expect(recorder.sent.some((s) => s.threadId === lexer.threadId)).toBe(true);
        expect(recorder.sent.some((s) => s.threadId === helper.threadId)).toBe(true);

        // Non-owner worker cannot unsubscribe another worker.
        const denied = yield* service
          .channel(
            { swarmId: swarm.id, action: "unsubscribe", name: "parser", memberName: "lexer" },
            { actorName: "lexer-helper" },
          )
          .pipe(Effect.flip);
        expect(denied.code).toBe("forbidden");
      }).pipe(Effect.provide(serviceLayer));
    },
  );
});
