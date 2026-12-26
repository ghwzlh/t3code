import { NonNegativeInt, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  SwarmChannel,
  SwarmChannelName,
  SwarmMember,
  SwarmMessage,
  SwarmModelOption,
  SwarmNewWorkerWorkspace,
  SwarmPlan,
  SwarmStatus,
} from "@t3tools/contracts/swarm";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Schema from "effect/Schema";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const SwarmTool = Tool.make("swarm", {
  description:
    'Manage a Swarm of collaborating agents on a shared message board. Actions: `title` (name the swarm), `add` (spawn 1 worker, `n` copies, or `tasks` sharded group with `brief`, optional `model`, `workspace`, `fork`, `channels`; workers share your checkout unless `workspace: "branch"` gives each its own Git worktree and branch, for workers editing or building in parallel), `status` (list roster and channels), `models` (list available models; `all: true` for full catalog), `model` (live-switch a worker, group, `all`, or yourself to another model keeping conversation), `kill` (permanently stop a worker or group; deletes its own worktree with any uncommitted changes, and its branch once merged), `channel` (`create`/`list`/`subscribe`/`unsubscribe`/`archive` topic channels via `op` or `channelAction` and `channel` or `channelName`), `plan` (update structured swarm goal/tasks/threads).',
  parameters: Schema.Struct({
    action: Schema.Literals([
      "title",
      "add",
      "status",
      "models",
      "model",
      "kill",
      "channel",
      "plan",
    ]),
    title: Schema.optional(TrimmedNonEmptyString),
    name: Schema.optional(TrimmedNonEmptyString),
    brief: Schema.optional(TrimmedNonEmptyString),
    model: Schema.optional(Schema.String),
    workspace: Schema.optional(SwarmNewWorkerWorkspace),
    fork: Schema.optional(Schema.String),
    n: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(12)),
    ),
    tasks: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    channels: Schema.optional(Schema.Array(SwarmChannelName)),
    all: Schema.optional(Schema.Boolean),
    reason: Schema.optional(Schema.String),
    op: Schema.optional(Schema.Literals(["create", "list", "subscribe", "unsubscribe", "archive"])),
    channel: Schema.optional(SwarmChannelName),
    channelAction: Schema.optional(
      Schema.Literals(["create", "list", "subscribe", "unsubscribe", "archive"]),
    ),
    channelName: Schema.optional(SwarmChannelName),
    topic: Schema.optional(Schema.String),
    plan: Schema.optional(Schema.NullOr(SwarmPlan)),
  }),
  success: Schema.Struct({
    ok: Schema.Boolean,
    swarmId: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
    status: Schema.optional(SwarmStatus),
    latestSeq: Schema.optional(NonNegativeInt),
    members: Schema.optional(Schema.Array(SwarmMember)),
    member: Schema.optional(SwarmMember),
    channels: Schema.optional(Schema.Array(SwarmChannel)),
    channel: Schema.optional(SwarmChannel),
    models: Schema.optional(Schema.Array(SwarmModelOption)),
    plan: Schema.optional(Schema.NullOr(SwarmPlan)),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Manage swarm")
  .annotate(Tool.Strict, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PostMessageTool = Tool.make("post_message", {
  description:
    "Post a message to the swarm message board. Use `@name` or `@all` to wake sleeping teammates, `[done]` after the `@mention` for final results, `#seq` to reference earlier posts, and `Screenshot: <path> | <caption>` lines to attach visual progress.",
  parameters: Schema.Struct({
    text: TrimmedNonEmptyString,
    channel: Schema.optional(SwarmChannelName),
  }),
  success: Schema.Struct({
    message: SwarmMessage,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Post swarm message")
  .annotate(Tool.Strict, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ReadBoardTool = Tool.make("read_board", {
  description:
    "Read messages from the swarm message board (oldest first), or pass `status: true` to inspect the roster and channels. Pass `since` for messages after a sequence number, `seqs` for exact sequence numbers, or `channel` to filter by topic channel (`*` for all channels).",
  parameters: Schema.Struct({
    since: Schema.optional(NonNegativeInt),
    limit: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(200)),
    ),
    seqs: Schema.optional(Schema.Array(NonNegativeInt)),
    channel: Schema.optional(Schema.Union([SwarmChannelName, Schema.Literal("*")])),
    status: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    mode: Schema.Literals(["status", "messages"]),
    swarmId: Schema.String,
    title: Schema.optional(Schema.String),
    status: Schema.optional(SwarmStatus),
    latestSeq: NonNegativeInt,
    plan: Schema.optional(Schema.NullOr(SwarmPlan)),
    members: Schema.optional(Schema.Array(SwarmMember)),
    channels: Schema.optional(Schema.Array(SwarmChannel)),
    messages: Schema.optional(Schema.Array(SwarmMessage)),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Read swarm board")
  .annotate(Tool.Strict, true)
  .annotate(Tool.Readonly, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const SwarmWaitTool = Tool.make("swarm_wait", {
  description:
    "Park silently until another swarm member posts a message that wakes you. Pass the highest `#seq` you have read as `since`. If unseen matching messages already exist after `since`, they are returned immediately without parking.",
  parameters: Schema.Struct({
    since: NonNegativeInt,
    mentions_only: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    parked: Schema.Boolean,
    latestSeq: NonNegativeInt,
    messages: Schema.Array(SwarmMessage),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Wait for swarm board messages")
  .annotate(Tool.Strict, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const SwarmToolkit = Toolkit.make(SwarmTool, PostMessageTool, ReadBoardTool, SwarmWaitTool);
