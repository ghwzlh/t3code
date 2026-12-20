import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const SwarmId = TrimmedNonEmptyString.pipe(Schema.brand("SwarmId"));
export type SwarmId = typeof SwarmId.Type;

export const SWARM_DEFAULT_CHANNEL = "main" as const;
export const SWARM_COORDINATOR_NAME = "coordinator" as const;

export const SwarmMemberName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(24),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/u),
);
export type SwarmMemberName = typeof SwarmMemberName.Type;

export const SwarmChannelName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(32),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/u),
);
export type SwarmChannelName = typeof SwarmChannelName.Type;

export function isValidSwarmWorkerName(name: string): boolean {
  if (!/^[a-z0-9][a-z0-9_-]{0,23}$/u.test(name)) return false;
  if (name === "all" || name === SWARM_COORDINATOR_NAME) return false;
  if (name.startsWith(`${SWARM_COORDINATOR_NAME}-`)) return false;
  return true;
}

/** Deterministic thread ID for a swarm worker so it stays out of the ordinary thread list. */
export function swarmWorkerThreadId(swarmId: SwarmId, memberName: string): ThreadId {
  return ThreadId.make(`thread:swarm:${swarmId}:member:${memberName}`);
}

/** True for threads minted for swarm workers/helpers. */
export function isSwarmWorkerThreadId(threadId: string): boolean {
  return /^thread:swarm:[^:]+:member:[^:]+$/u.test(threadId);
}

export const SwarmStatus = Schema.Literals(["active", "paused", "completed", "archived"]);
export type SwarmStatus = typeof SwarmStatus.Type;

export const SwarmMemberRole = Schema.Literals(["coordinator", "worker", "monitor"]);
export type SwarmMemberRole = typeof SwarmMemberRole.Type;

export const SwarmMemberState = Schema.Literals(["working", "waiting", "stopped", "killed"]);
export type SwarmMemberState = typeof SwarmMemberState.Type;

/** `share` is no longer offered for new workers; a stored member with it owns a worktree. */
export const SwarmWorkspaceMode = Schema.Literals(["inherit", "share", "branch"]);
export type SwarmWorkspaceMode = typeof SwarmWorkspaceMode.Type;

/** `inherit` works in the adding member's checkout; `branch` gets its own Git worktree and branch. */
export const SwarmNewWorkerWorkspace = Schema.Literals(["inherit", "branch"]);
export type SwarmNewWorkerWorkspace = typeof SwarmNewWorkerWorkspace.Type;

export function swarmWorkspaceHasOwnWorktree(mode: SwarmWorkspaceMode): boolean {
  return mode !== "inherit";
}

export function swarmWorkerBranchName(swarmId: SwarmId, memberName: string): string {
  return `swarm/${swarmId.slice(0, 8)}/${memberName}`;
}

export const SwarmMessageTag = Schema.Literals(["done", "stall", "plan", "system"]);
export type SwarmMessageTag = typeof SwarmMessageTag.Type;

export const SwarmPlanTaskStatus = Schema.Literals(["pending", "in_progress", "done", "blocked"]);
export type SwarmPlanTaskStatus = typeof SwarmPlanTaskStatus.Type;

export const SwarmPlanTask = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  status: SwarmPlanTaskStatus,
  owner: Schema.optional(Schema.String),
  threadGroup: Schema.optional(Schema.String),
});
export type SwarmPlanTask = typeof SwarmPlanTask.Type;

export const SwarmPlanThreadGroup = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  members: Schema.Array(Schema.String),
  status: SwarmPlanTaskStatus,
});
export type SwarmPlanThreadGroup = typeof SwarmPlanThreadGroup.Type;

export const SwarmPlan = Schema.Struct({
  goal: Schema.optional(Schema.String),
  tasks: Schema.Array(SwarmPlanTask),
  threads: Schema.Array(SwarmPlanThreadGroup),
  updatedAt: IsoDateTime,
});
export type SwarmPlan = typeof SwarmPlan.Type;

export const SwarmScreenshot = Schema.Struct({
  seq: NonNegativeInt,
  sender: Schema.String,
  path: TrimmedNonEmptyString,
  caption: Schema.String,
  createdAt: IsoDateTime,
});
export type SwarmScreenshot = typeof SwarmScreenshot.Type;

export const SwarmChannel = Schema.Struct({
  name: SwarmChannelName,
  topic: Schema.optional(Schema.String),
  createdBy: Schema.String,
  subscribers: Schema.Array(Schema.String),
  archived: Schema.Boolean,
  createdAt: IsoDateTime,
});
export type SwarmChannel = typeof SwarmChannel.Type;

export const SwarmMessage = Schema.Struct({
  seq: NonNegativeInt,
  swarmId: SwarmId,
  channel: SwarmChannelName,
  sender: Schema.String,
  text: Schema.String,
  mentions: Schema.Array(Schema.String),
  tags: Schema.Array(SwarmMessageTag),
  refs: Schema.Array(NonNegativeInt),
  screenshots: Schema.Array(SwarmScreenshot),
  createdAt: IsoDateTime,
});
export type SwarmMessage = typeof SwarmMessage.Type;

export const SwarmMember = Schema.Struct({
  name: Schema.String,
  role: SwarmMemberRole,
  state: SwarmMemberState,
  threadId: ThreadId,
  addedBy: Schema.NullOr(Schema.String),
  groupName: Schema.NullOr(Schema.String),
  modelSelection: Schema.NullOr(ModelSelection),
  workspace: SwarmWorkspaceMode,
  worktreePath: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  brief: Schema.String,
  waitingSinceSeq: Schema.NullOr(NonNegativeInt),
  waitingMentionsOnly: Schema.Boolean,
  lastReadSeq: NonNegativeInt,
  lastPostSeq: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type SwarmMember = typeof SwarmMember.Type;

export const Swarm = Schema.Struct({
  id: SwarmId,
  coordinatorThreadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  status: SwarmStatus,
  stallMonitorEnabled: Schema.Boolean,
  plan: Schema.NullOr(SwarmPlan),
  members: Schema.Array(SwarmMember),
  channels: Schema.Array(SwarmChannel),
  messages: Schema.Array(SwarmMessage),
  latestSeq: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Swarm = typeof Swarm.Type;

export const SwarmModelOption = Schema.Struct({
  instanceId: ProviderInstanceId,
  provider: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  displayName: TrimmedNonEmptyString,
  suggested: Schema.Boolean,
});
export type SwarmModelOption = typeof SwarmModelOption.Type;

export const SwarmFrame = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    swarm: Schema.NullOr(Swarm),
  }),
  Schema.Struct({
    type: Schema.Literal("message"),
    swarmId: SwarmId,
    message: SwarmMessage,
  }),
  Schema.Struct({
    type: Schema.Literal("member"),
    swarmId: SwarmId,
    member: SwarmMember,
  }),
  Schema.Struct({
    type: Schema.Literal("channel"),
    swarmId: SwarmId,
    channel: SwarmChannel,
  }),
  Schema.Struct({
    type: Schema.Literal("meta"),
    swarmId: SwarmId,
    title: Schema.String,
    status: SwarmStatus,
    plan: Schema.NullOr(SwarmPlan),
    stallMonitorEnabled: Schema.Boolean,
    updatedAt: IsoDateTime,
  }),
]);
export type SwarmFrame = typeof SwarmFrame.Type;

export const SwarmGetInput = Schema.Struct({
  threadId: ThreadId,
});
export type SwarmGetInput = typeof SwarmGetInput.Type;

export const SwarmGetResult = Schema.Struct({
  swarm: Schema.NullOr(Swarm),
});
export type SwarmGetResult = typeof SwarmGetResult.Type;

export const SwarmEnableInput = Schema.Struct({
  threadId: ThreadId,
  title: Schema.optional(TrimmedNonEmptyString),
  goal: Schema.optional(Schema.String),
});
export type SwarmEnableInput = typeof SwarmEnableInput.Type;

export const SwarmUpdateInput = Schema.Struct({
  swarmId: SwarmId,
  title: Schema.optional(TrimmedNonEmptyString),
  status: Schema.optional(SwarmStatus),
  stallMonitorEnabled: Schema.optional(Schema.Boolean),
  plan: Schema.optional(Schema.NullOr(SwarmPlan)),
});
export type SwarmUpdateInput = typeof SwarmUpdateInput.Type;

export const SwarmPostInput = Schema.Struct({
  swarmId: SwarmId,
  text: TrimmedNonEmptyString,
  channel: Schema.optional(SwarmChannelName),
  sender: Schema.optional(Schema.String),
});
export type SwarmPostInput = typeof SwarmPostInput.Type;

export const SwarmMemberAddInput = Schema.Struct({
  swarmId: SwarmId,
  name: SwarmMemberName,
  brief: TrimmedNonEmptyString,
  modelSelection: Schema.optional(ModelSelection),
  workspace: Schema.optional(SwarmNewWorkerWorkspace),
  fork: Schema.optional(Schema.String),
  n: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(12)),
  ),
  tasks: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  channels: Schema.optional(Schema.Array(SwarmChannelName)),
  role: Schema.optional(Schema.Literals(["worker", "monitor"])),
});
export type SwarmMemberAddInput = typeof SwarmMemberAddInput.Type;

export const SwarmMemberAddResult = Schema.Struct({
  members: Schema.Array(SwarmMember),
});
export type SwarmMemberAddResult = typeof SwarmMemberAddResult.Type;

export const SwarmMemberActionKind = Schema.Literals(["poke", "stop", "kill", "switch_model"]);
export type SwarmMemberActionKind = typeof SwarmMemberActionKind.Type;

export const SwarmMemberActionInput = Schema.Struct({
  swarmId: SwarmId,
  name: TrimmedNonEmptyString,
  action: SwarmMemberActionKind,
  text: Schema.optional(Schema.String),
  modelSelection: Schema.optional(ModelSelection),
});
export type SwarmMemberActionInput = typeof SwarmMemberActionInput.Type;

export const SwarmMemberActionResult = Schema.Struct({
  member: SwarmMember,
});
export type SwarmMemberActionResult = typeof SwarmMemberActionResult.Type;

export const SwarmChannelActionKind = Schema.Literals([
  "create",
  "archive",
  "subscribe",
  "unsubscribe",
]);
export type SwarmChannelActionKind = typeof SwarmChannelActionKind.Type;

export const SwarmChannelInput = Schema.Struct({
  swarmId: SwarmId,
  action: SwarmChannelActionKind,
  name: SwarmChannelName,
  topic: Schema.optional(Schema.String),
  memberName: Schema.optional(Schema.String),
});
export type SwarmChannelInput = typeof SwarmChannelInput.Type;

export const SwarmChannelResult = Schema.Struct({
  channel: SwarmChannel,
});
export type SwarmChannelResult = typeof SwarmChannelResult.Type;

export const SwarmModelsInput = Schema.Struct({
  all: Schema.optional(Schema.Boolean),
});
export type SwarmModelsInput = typeof SwarmModelsInput.Type;

export const SwarmModelsResult = Schema.Struct({
  models: Schema.Array(SwarmModelOption),
});
export type SwarmModelsResult = typeof SwarmModelsResult.Type;

export class SwarmError extends Schema.TaggedError<SwarmError>()("SwarmError", {
  code: Schema.Literals(["not_found", "invalid_request", "forbidden", "conflict", "unavailable"]),
  message: Schema.String,
}) {}

export const SWARM_WS_METHODS = {
  get: "swarm.get",
  subscribe: "swarm.subscribe",
  enable: "swarm.enable",
  update: "swarm.update",
  post: "swarm.post",
  memberAdd: "swarm.memberAdd",
  memberAction: "swarm.memberAction",
  channel: "swarm.channel",
  models: "swarm.models",
} as const;

export interface ParsedSwarmMessageMeta {
  readonly mentions: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<SwarmMessageTag>;
  readonly refs: ReadonlyArray<number>;
  readonly screenshots: ReadonlyArray<{ readonly path: string; readonly caption: string }>;
}

const MENTION_PATTERN =
  /(?:^|[\s([{"'`])@(all|#[a-z0-9][a-z0-9_-]{0,31}|[a-z0-9][a-z0-9_-]{0,23})(?=$|[\s.,:;!?)\]}"'`])/giu;
const TAG_PATTERN = /\[(done|stall|plan|system)\]/giu;
const SEQ_REF_PATTERN = /(?:^|[\s([{"'`])#([1-9][0-9]*)(?=$|[\s.,:;!?)\]}"'`])/gu;
const SCREENSHOT_LINE_PATTERN = /^Screenshot:\s*(.+?)(?:\s*\|\s*(.*))?$/iu;

export function parseSwarmMessageMeta(text: string): ParsedSwarmMessageMeta {
  const mentions = new Set<string>();
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const raw = match[1]?.toLowerCase();
    if (raw) mentions.add(raw);
  }

  const tags = new Set<SwarmMessageTag>();
  for (const match of text.matchAll(TAG_PATTERN)) {
    const raw = match[1]?.toLowerCase() as SwarmMessageTag | undefined;
    if (raw) tags.add(raw);
  }

  const refs = new Set<number>();
  for (const match of text.matchAll(SEQ_REF_PATTERN)) {
    const num = Number(match[1]);
    if (Number.isSafeInteger(num) && num > 0) refs.add(num);
  }

  const screenshots: Array<{ readonly path: string; readonly caption: string }> = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    const match = SCREENSHOT_LINE_PATTERN.exec(line);
    if (!match) continue;
    const path = match[1]?.trim() ?? "";
    if (!path) continue;
    const caption = match[2]?.trim() ?? "";
    screenshots.push({ path, caption });
  }

  return {
    mentions: [...mentions],
    tags: [...tags],
    refs: [...refs].sort((a, b) => a - b),
    screenshots,
  };
}

export function doesMessageWakeMember(
  message: Pick<SwarmMessage, "sender" | "channel" | "mentions">,
  member: Pick<SwarmMember, "name" | "groupName" | "waitingMentionsOnly"> & {
    readonly role?: SwarmMemberRole;
  },
  channels: ReadonlyArray<
    Pick<SwarmChannel, "name" | "subscribers"> & { readonly archived?: boolean }
  >,
): boolean {
  if (message.sender === member.name) return false;

  const seesAllChannels = member.role === "coordinator" || member.role === "monitor";
  const isSubscribedToChannel =
    seesAllChannels ||
    message.channel === SWARM_DEFAULT_CHANNEL ||
    channels.some(
      (channel) =>
        channel.name === message.channel &&
        !channel.archived &&
        channel.subscribers.includes(member.name),
    );

  const mentionedViaChannel = message.mentions.some((mention) => {
    if (!mention.startsWith("#")) return false;
    const channelName = mention.slice(1);
    if (channelName === SWARM_DEFAULT_CHANNEL) return false;
    const channel = channels.find((c) => c.name === channelName && !c.archived);
    if (!channel) return false;
    return seesAllChannels || channel.subscribers.includes(member.name);
  });

  const directlyMentioned =
    message.mentions.includes(member.name) ||
    message.mentions.includes("all") ||
    (member.groupName !== null && message.mentions.includes(member.groupName)) ||
    mentionedViaChannel;

  if (directlyMentioned) return true;
  if (!member.waitingMentionsOnly && isSubscribedToChannel) return true;
  return false;
}

export interface SwarmGraphNode {
  readonly id: string;
  readonly name: string;
  readonly role: SwarmMemberRole;
  readonly state: SwarmMemberState;
  readonly addedBy: string | null;
  readonly threadId: ThreadId;
  readonly modelLabel: string | null;
  readonly workspace: SwarmWorkspaceMode;
  readonly postCount: number;
  readonly mentionInCount: number;
  readonly mentionOutCount: number;
  readonly depth: number;
}

export interface SwarmGraphEdge {
  readonly id: string;
  readonly kind: "spawn" | "mention";
  readonly source: string;
  readonly target: string;
  readonly count: number;
  readonly lastSeq: number;
  readonly channels: ReadonlyArray<string>;
}

export interface SwarmGraph {
  readonly nodes: ReadonlyArray<SwarmGraphNode>;
  readonly edges: ReadonlyArray<SwarmGraphEdge>;
}

export function deriveSwarmGraph(
  swarm: Pick<Swarm, "members" | "messages"> & {
    readonly channels?: ReadonlyArray<Pick<SwarmChannel, "name" | "subscribers" | "archived">>;
  },
): SwarmGraph {
  const memberByName = new Map(swarm.members.map((member) => [member.name, member]));
  const postCount = new Map<string, number>();
  const mentionInCount = new Map<string, number>();
  const mentionOutCount = new Map<string, number>();
  const mentionEdgeMap = new Map<
    string,
    { source: string; target: string; count: number; lastSeq: number; channels: Set<string> }
  >();

  for (const message of swarm.messages) {
    if (memberByName.has(message.sender)) {
      postCount.set(message.sender, (postCount.get(message.sender) ?? 0) + 1);
    }
    if (!memberByName.has(message.sender)) continue;

    const resolvedTargets = new Set<string>();
    for (const mention of message.mentions) {
      if (mention === "all") {
        for (const member of swarm.members) {
          if (member.name !== message.sender && member.state !== "killed") {
            resolvedTargets.add(member.name);
          }
        }
        continue;
      }
      if (mention.startsWith("#")) {
        const channelName = mention.slice(1);
        if (channelName !== SWARM_DEFAULT_CHANNEL) {
          const channel = swarm.channels?.find((c) => c.name === channelName && !c.archived);
          if (channel) {
            for (const member of swarm.members) {
              if (
                member.name !== message.sender &&
                member.state !== "killed" &&
                (member.role === "coordinator" ||
                  member.role === "monitor" ||
                  channel.subscribers.includes(member.name))
              ) {
                resolvedTargets.add(member.name);
              }
            }
          }
        }
        continue;
      }
      if (memberByName.has(mention) && mention !== message.sender) {
        resolvedTargets.add(mention);
        continue;
      }
      for (const member of swarm.members) {
        if (member.groupName === mention && member.name !== message.sender) {
          resolvedTargets.add(member.name);
        }
      }
    }

    for (const target of resolvedTargets) {
      mentionOutCount.set(message.sender, (mentionOutCount.get(message.sender) ?? 0) + 1);
      mentionInCount.set(target, (mentionInCount.get(target) ?? 0) + 1);
      const key = `${message.sender}->${target}`;
      const existing = mentionEdgeMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.lastSeq = Math.max(existing.lastSeq, message.seq);
        existing.channels.add(message.channel);
      } else {
        mentionEdgeMap.set(key, {
          source: message.sender,
          target,
          count: 1,
          lastSeq: message.seq,
          channels: new Set([message.channel]),
        });
      }
    }
  }

  const depthCache = new Map<string, number>();
  const computeDepth = (name: string, visiting = new Set<string>()): number => {
    const cached = depthCache.get(name);
    if (cached !== undefined) return cached;
    const member = memberByName.get(name);
    if (
      !member ||
      member.addedBy === null ||
      !memberByName.has(member.addedBy) ||
      visiting.has(name)
    ) {
      depthCache.set(name, 0);
      return 0;
    }
    visiting.add(name);
    const depth = computeDepth(member.addedBy, visiting) + 1;
    depthCache.set(name, depth);
    return depth;
  };

  const nodes: SwarmGraphNode[] = swarm.members.map((member) => ({
    id: member.name,
    name: member.name,
    role: member.role,
    state: member.state,
    addedBy: member.addedBy,
    threadId: member.threadId,
    modelLabel: member.modelSelection
      ? `${member.modelSelection.instanceId}/${member.modelSelection.model}`
      : null,
    workspace: member.workspace,
    postCount: postCount.get(member.name) ?? 0,
    mentionInCount: mentionInCount.get(member.name) ?? 0,
    mentionOutCount: mentionOutCount.get(member.name) ?? 0,
    depth: computeDepth(member.name),
  }));

  const spawnEdges: SwarmGraphEdge[] = swarm.members
    .filter((member) => member.addedBy !== null && memberByName.has(member.addedBy))
    .map((member) => ({
      id: `spawn:${member.addedBy}->${member.name}`,
      kind: "spawn" as const,
      source: member.addedBy!,
      target: member.name,
      count: 1,
      lastSeq: 0,
      channels: [],
    }));

  const mentionEdges: SwarmGraphEdge[] = [...mentionEdgeMap.values()].map((edge) => ({
    id: `mention:${edge.source}->${edge.target}`,
    kind: "mention" as const,
    source: edge.source,
    target: edge.target,
    count: edge.count,
    lastSeq: edge.lastSeq,
    channels: [...edge.channels].sort(),
  }));

  return {
    nodes,
    edges: [...spawnEdges, ...mentionEdges],
  };
}
