import { IsoDateTime, NonNegativeInt, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  type Swarm,
  type SwarmChannel,
  type SwarmChannelInput,
  type SwarmChannelName,
  type SwarmChannelResult,
  type SwarmEnableInput,
  SwarmError,
  type SwarmFrame,
  SwarmId,
  type SwarmMember,
  type SwarmMemberActionInput,
  type SwarmMemberActionResult,
  type SwarmMemberAddInput,
  type SwarmMemberAddResult,
  type SwarmMessage,
  type SwarmModelsInput,
  type SwarmModelsResult,
  type SwarmPlan,
  type SwarmPostInput,
  type SwarmUpdateInput,
  doesMessageWakeMember,
  isValidSwarmWorkerName,
  parseSwarmMessageMeta,
  swarmWorkerBranchName,
  swarmWorkerThreadId,
  swarmWorkspaceHasOwnWorktree,
} from "@t3tools/contracts/swarm";
import { type OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as SwarmGateway from "./SwarmGateway.ts";
import * as SwarmStore from "./SwarmStore.ts";

export interface SwarmReadBoardInput {
  readonly swarmId: SwarmId;
  readonly readerName?: string;
  readonly since?: number;
  readonly limit?: number;
  readonly seqs?: ReadonlyArray<number>;
  readonly channel?: SwarmChannelName | "*";
  readonly status?: boolean;
}

export type SwarmReadBoardResult =
  | {
      readonly mode: "status";
      readonly swarmId: SwarmId;
      readonly title: string;
      readonly status: Swarm["status"];
      readonly latestSeq: typeof NonNegativeInt.Type;
      readonly plan: SwarmPlan | null;
      readonly members: ReadonlyArray<SwarmMember>;
      readonly channels: ReadonlyArray<SwarmChannel>;
    }
  | {
      readonly mode: "messages";
      readonly swarmId: SwarmId;
      readonly latestSeq: typeof NonNegativeInt.Type;
      readonly messages: ReadonlyArray<SwarmMessage>;
    };

export interface SwarmWaitInput {
  readonly swarmId: SwarmId;
  readonly memberName: string;
  readonly since: number;
  readonly mentionsOnly?: boolean;
}

export interface SwarmWaitResult {
  readonly parked: boolean;
  readonly latestSeq: typeof NonNegativeInt.Type;
  readonly messages: ReadonlyArray<SwarmMessage>;
}

export class SwarmService extends Context.Service<
  SwarmService,
  {
    readonly get: (
      threadId: ThreadId,
    ) => Effect.Effect<{ readonly swarm: Swarm | null }, SwarmError>;
    readonly subscribe: (threadId: ThreadId) => Stream.Stream<SwarmFrame, SwarmError>;
    readonly enable: (
      input: SwarmEnableInput & { readonly stallMonitorEnabled?: boolean },
    ) => Effect.Effect<Swarm, SwarmError>;
    readonly update: (input: SwarmUpdateInput) => Effect.Effect<Swarm, SwarmError>;
    readonly post: (
      input: SwarmPostInput,
      options?: { readonly callerThreadId?: ThreadId },
    ) => Effect.Effect<SwarmMessage, SwarmError>;
    readonly readBoard: (
      input: SwarmReadBoardInput,
    ) => Effect.Effect<SwarmReadBoardResult, SwarmError>;
    readonly wait: (input: SwarmWaitInput) => Effect.Effect<SwarmWaitResult, SwarmError>;
    readonly memberAdd: (
      input: SwarmMemberAddInput,
      options?: { readonly addedBy?: string },
    ) => Effect.Effect<SwarmMemberAddResult, SwarmError>;
    readonly memberAction: (
      input: SwarmMemberActionInput,
      options?: { readonly actorName?: string },
    ) => Effect.Effect<SwarmMemberActionResult, SwarmError>;
    readonly channel: (
      input: SwarmChannelInput,
      options?: { readonly actorName?: string },
    ) => Effect.Effect<SwarmChannelResult, SwarmError>;
    readonly models: (input?: SwarmModelsInput) => Effect.Effect<SwarmModelsResult, SwarmError>;
    readonly resolveCaller: (
      threadId: ThreadId,
    ) => Effect.Effect<{ readonly swarm: Swarm; readonly member: SwarmMember } | null, SwarmError>;
    readonly onWorkerRunStatus: (
      threadId: ThreadId,
      status: OrchestrationV2Run["status"],
    ) => Effect.Effect<void, SwarmError>;
  }
>()("t3/swarm/SwarmService") {}

const ACTIVE_RUN_STATUSES = new Set<OrchestrationV2Run["status"]>([
  "queued",
  "preparing",
  "starting",
  "running",
]);

const TERMINAL_RUN_STATUSES = new Set<OrchestrationV2Run["status"]>([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);

const formatBoardMessages = (messages: ReadonlyArray<SwarmMessage>): string =>
  messages.map((msg) => `#${msg.seq} [${msg.channel}] ${msg.sender}: ${msg.text}`).join("\n\n");

const isMessageVisibleToMember = (
  message: Pick<SwarmMessage, "sender" | "channel" | "mentions">,
  member: Pick<SwarmMember, "name" | "role" | "groupName" | "waitingMentionsOnly">,
  channels: ReadonlyArray<Pick<SwarmChannel, "name" | "subscribers" | "archived">>,
): boolean => {
  if (member.role === "coordinator" || member.role === "monitor") return true;
  if (message.sender === member.name) return true;
  if (message.channel === SWARM_DEFAULT_CHANNEL) return true;
  if (
    channels.some(
      (channel) => channel.name === message.channel && channel.subscribers.includes(member.name),
    )
  ) {
    return true;
  }
  return doesMessageWakeMember(message, { ...member, waitingMentionsOnly: true }, channels);
};

const getMemberPrimaryChannel = (
  memberName: string,
  channels: ReadonlyArray<SwarmChannel>,
): SwarmChannelName => {
  const subscribed = channels.find(
    (channel) =>
      channel.name !== SWARM_DEFAULT_CHANNEL &&
      !channel.archived &&
      channel.subscribers.includes(memberName),
  );
  return subscribed?.name ?? SWARM_DEFAULT_CHANNEL;
};

const buildWorkerBootstrapPrompt = (input: {
  readonly swarmTitle: string;
  readonly memberName: string;
  readonly addedBy: string;
  readonly brief: string;
  readonly role: "worker" | "monitor";
  readonly primaryChannel: SwarmChannelName;
  readonly channels: ReadonlyArray<SwarmChannelName>;
  readonly boardHeadSeq: number;
  readonly ownBranch: string | null;
}): string => {
  const channelLine =
    input.channels.length > 0
      ? `- Subscribed channels: ${input.channels.map((c) => `#${c}`).join(", ")} (default post channel: #${input.primaryChannel}; you always see #${SWARM_DEFAULT_CHANNEL}).`
      : `- Default post channel: #${SWARM_DEFAULT_CHANNEL}.`;
  const workspaceLine =
    input.ownBranch === null
      ? "- Workspace: you share this checkout with other members. Change only what your assignment gives you, and do not switch branches, stash, reset, or commit unless the assignment asks you to."
      : `- Workspace: you have your own Git worktree on branch \`${input.ownBranch}\`. Commit finished work to that branch and name the branch and commit in your \`[done]\` post. Your worktree is deleted when you are removed, so anything uncommitted is lost.`;
  return [
    `You are "${input.memberName}" (${input.role}) in Swarm "${input.swarmTitle}", added by @${input.addedBy}.`,
    `Your thread persists across tasks: when you park via \`swarm_wait\`, you sleep until woken by \`@${input.memberName}\`, \`@all\`, or \`@#channel\`, keeping your full conversation history.`,
    "Use `read_board`, `post_message`, `swarm_wait`, and `swarm` MCP tools to coordinate on the shared swarm message board.",
    channelLine,
    workspaceLine,
    `- Current board head at spawn: #${input.boardHeadSeq} (your assignment will be recorded as the next post). Refer to earlier posts by \`#seq\` rather than copy-pasting.`,
    `- Address only the peer(s) who should act next with \`@name\` (or \`@#channel\` / \`@all\`). Prefix your final result with \`[done]\` after the \`@mention\` (e.g. \`@${input.addedBy} [done] <summary>\`).`,
    '- You may spawn helpers with `swarm` (`action: "add"`) for independent sub-tasks; kill your helpers before finishing.',
    "- When you have no remaining work, call `post_message` with your result and `swarm_wait` with the highest `#seq` you have seen.",
    "",
    "Assignment:",
    input.brief,
  ].join("\n");
};

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const gateway = yield* SwarmGateway.SwarmGateway;
  const random = yield* SecureRandom.SecureRandom;

  const nowIso = Effect.map(DateTime.now, (now) => IsoDateTime.make(DateTime.formatIso(now)));

  const requireSwarm = Effect.fn("SwarmService.requireSwarm")(function* (swarmId: SwarmId) {
    const swarm = yield* store.getById(swarmId);
    if (swarm === null) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Swarm ${swarmId} was not found.`,
      });
    }
    return swarm;
  });

  const resolveCaller: SwarmService["Service"]["resolveCaller"] = Effect.fn(
    "SwarmService.resolveCaller",
  )(function* (threadId) {
    const membership = yield* store.findMembershipByThreadId(threadId);
    if (membership !== null) {
      const swarm = yield* store.getById(membership.swarmId);
      if (swarm === null) return null;
      return { swarm, member: membership.member };
    }
    const swarm = yield* store.getByCoordinatorThreadId(threadId);
    if (swarm === null) return null;
    const coordinator = swarm.members.find((m) => m.name === SWARM_COORDINATOR_NAME);
    if (!coordinator) return null;
    return { swarm, member: coordinator };
  });

  const get: SwarmService["Service"]["get"] = Effect.fn("SwarmService.get")(function* (threadId) {
    const direct = yield* store.getByCoordinatorThreadId(threadId);
    if (direct !== null) return { swarm: direct };
    const membership = yield* store.findMembershipByThreadId(threadId);
    if (membership === null) return { swarm: null };
    const swarm = yield* store.getById(membership.swarmId);
    return { swarm };
  });

  const subscribe: SwarmService["Service"]["subscribe"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const membership = yield* store.findMembershipByThreadId(threadId);
        const coordinatorThreadId = membership?.coordinatorThreadId ?? threadId;
        return store.subscribe(coordinatorThreadId);
      }),
    );

  const enable: SwarmService["Service"]["enable"] = Effect.fn("SwarmService.enable")(
    function* (input) {
      const existing = yield* store.getByCoordinatorThreadId(input.threadId);
      const now = yield* nowIso;
      if (existing !== null) {
        if (
          input.title === undefined &&
          input.goal === undefined &&
          input.stallMonitorEnabled === undefined
        ) {
          return existing;
        }
        const nextPlan: SwarmPlan | null =
          input.goal === undefined
            ? existing.plan
            : {
                goal: input.goal,
                tasks: existing.plan?.tasks ?? [],
                threads: existing.plan?.threads ?? [],
                updatedAt: now,
              };
        return yield* store.updateSwarmMeta({
          swarmId: existing.id,
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.stallMonitorEnabled === undefined
            ? {}
            : { stallMonitorEnabled: input.stallMonitorEnabled }),
          plan: nextPlan,
          now,
        });
      }

      const ctx = yield* gateway.getThreadContext(input.threadId);
      const swarmId = SwarmId.make(
        yield* random.uuidV4().pipe(
          Effect.tapError((cause) => Effect.logWarning("Failed to allocate swarm id", { cause })),
          Effect.mapError(
            () => new SwarmError({ code: "unavailable", message: "Failed to allocate swarm id." }),
          ),
        ),
      );
      const plan: SwarmPlan | null =
        input.goal === undefined
          ? null
          : {
              goal: input.goal,
              tasks: [],
              threads: [],
              updatedAt: now,
            };

      return yield* store.createSwarm({
        id: swarmId,
        coordinatorThreadId: input.threadId,
        projectId: ctx.projectId,
        title: input.title ?? (ctx.title.trim() || "Swarm"),
        stallMonitorEnabled: input.stallMonitorEnabled ?? true,
        plan,
        coordinatorModelSelection: ctx.modelSelection,
        coordinatorWorktreePath: ctx.worktreePath,
        coordinatorBranch: ctx.branch,
        now,
      });
    },
  );

  const update: SwarmService["Service"]["update"] = Effect.fn("SwarmService.update")(
    function* (input) {
      const now = yield* nowIso;
      return yield* store.updateSwarmMeta({
        swarmId: input.swarmId,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.stallMonitorEnabled === undefined
          ? {}
          : { stallMonitorEnabled: input.stallMonitorEnabled }),
        ...(input.plan === undefined ? {} : { plan: input.plan }),
        now,
      });
    },
  );

  const deliverWakeup = Effect.fn("SwarmService.deliverWakeup")(function* (
    swarm: Swarm,
    member: SwarmMember,
    messages: ReadonlyArray<SwarmMessage>,
    now: IsoDateTime,
  ) {
    const latestSeq = messages[messages.length - 1]?.seq ?? swarm.latestSeq;
    const previousState = member.state;
    const previousWaitingSinceSeq = member.waitingSinceSeq;

    yield* store.updateMember({
      swarmId: swarm.id,
      coordinatorThreadId: swarm.coordinatorThreadId,
      name: member.name,
      patch: {
        state: "working",
        waitingSinceSeq: null,
        lastReadSeq: Math.max(member.lastReadSeq, latestSeq),
        updatedAt: now,
      },
    });

    const wakeupText = [
      `[Swarm board update: latest #${latestSeq}]`,
      formatBoardMessages(messages),
    ].join("\n\n");

    yield* gateway
      .sendMessage({
        projectId: swarm.projectId,
        threadId: member.threadId,
        text: wakeupText,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("Failed to deliver swarm wakeup message", {
              swarmId: swarm.id,
              member: member.name,
              seq: latestSeq,
              cause,
            });
            const rollbackState = previousState === "working" ? "stopped" : previousState;
            yield* store
              .updateMember({
                swarmId: swarm.id,
                coordinatorThreadId: swarm.coordinatorThreadId,
                name: member.name,
                patch: {
                  state: rollbackState,
                  waitingSinceSeq: rollbackState === "waiting" ? previousWaitingSinceSeq : null,
                  updatedAt: now,
                },
              })
              .pipe(Effect.ignoreCause);
          }),
        ),
      );
  });

  const wakeMembersForMessage = Effect.fn("SwarmService.wakeMembersForMessage")(function* (
    swarm: Swarm,
    message: SwarmMessage,
    now: IsoDateTime,
  ) {
    for (const member of swarm.members) {
      if (member.name === message.sender) continue;
      if (member.state !== "waiting" && member.state !== "stopped") continue;
      if (!doesMessageWakeMember(message, member, swarm.channels)) continue;

      const sinceSeq = member.waitingSinceSeq ?? member.lastReadSeq;
      const unseen = yield* store.listMessages({
        swarmId: swarm.id,
        since: Math.min(sinceSeq, Math.max(0, message.seq - 1)),
        limit: 50,
      });
      const visibleUnseen = unseen.filter(
        (msg) => msg.seq === message.seq || isMessageVisibleToMember(msg, member, swarm.channels),
      );
      const toDeliver = visibleUnseen.length > 0 ? visibleUnseen : [message];

      yield* deliverWakeup(swarm, member, toDeliver, now);
    }
  });

  const postInternal = Effect.fn("SwarmService.postInternal")(function* (
    swarm: Swarm,
    input: {
      readonly channel: SwarmChannelName;
      readonly sender: string;
      readonly text: string;
    },
  ) {
    const channel = swarm.channels.find((c) => c.name === input.channel);
    if (!channel) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Swarm channel "#${input.channel}" does not exist.`,
      });
    }
    if (channel.archived) {
      return yield* new SwarmError({
        code: "invalid_request",
        message: `Swarm channel "#${input.channel}" is archived.`,
      });
    }

    const now = yield* nowIso;
    const meta = parseSwarmMessageMeta(input.text);
    const { message } = yield* store.appendMessage({
      swarmId: swarm.id,
      channel: input.channel,
      sender: input.sender,
      text: input.text,
      mentions: meta.mentions,
      tags: meta.tags,
      refs: meta.refs,
      screenshots: meta.screenshots,
      now,
    });

    // Reload latest member states before evaluating wakeups.
    const latestSwarm = (yield* store.getById(swarm.id)) ?? swarm;
    yield* wakeMembersForMessage(latestSwarm, message, now);
    return message;
  });

  const post: SwarmService["Service"]["post"] = Effect.fn("SwarmService.post")(
    function* (input, options) {
      const swarm = yield* requireSwarm(input.swarmId);
      let sender = input.sender;
      if (sender === undefined && options?.callerThreadId !== undefined) {
        const caller = swarm.members.find((m) => m.threadId === options.callerThreadId);
        sender = caller?.name;
      }
      sender ??= SWARM_COORDINATOR_NAME;

      const channelName =
        input.channel ??
        (sender === SWARM_COORDINATOR_NAME
          ? SWARM_DEFAULT_CHANNEL
          : getMemberPrimaryChannel(sender, swarm.channels));
      return yield* postInternal(swarm, {
        channel: channelName,
        sender,
        text: input.text,
      });
    },
  );

  const checkStall = Effect.fn("SwarmService.checkStall")(function* (swarmId: SwarmId) {
    const swarm = yield* store.getById(swarmId);
    if (swarm === null) return;
    if (swarm.status !== "active" || !swarm.stallMonitorEnabled) return;

    const coordinator = swarm.members.find((member) => member.role === "coordinator");
    if (coordinator?.state === "working") return;

    const activeWorkers = swarm.members.filter(
      (member) => member.role === "worker" && member.state !== "killed",
    );
    if (activeWorkers.length === 0) return;
    if (
      !activeWorkers.every((member) => member.state === "waiting" || member.state === "stopped")
    ) {
      return;
    }

    const lastMainMessage = [...swarm.messages]
      .reverse()
      .find((msg) => msg.channel === SWARM_DEFAULT_CHANNEL);
    if (
      lastMainMessage &&
      (lastMainMessage.tags.includes("stall") || lastMainMessage.tags.includes("done"))
    ) {
      return;
    }

    const names = activeWorkers.map((member) => member.name).join(", ");
    yield* postInternal(swarm, {
      channel: SWARM_DEFAULT_CHANNEL,
      sender: "system",
      text: `[stall] @${SWARM_COORDINATOR_NAME} Every active worker has gone quiet (${names}). Review the board and assign next steps or complete the swarm.`,
    });
  });

  const readBoard: SwarmService["Service"]["readBoard"] = Effect.fn("SwarmService.readBoard")(
    function* (input) {
      const swarm = yield* requireSwarm(input.swarmId);
      if (input.status === true) {
        return {
          mode: "status" as const,
          swarmId: swarm.id,
          title: swarm.title,
          status: swarm.status,
          latestSeq: swarm.latestSeq,
          plan: swarm.plan,
          members: swarm.members,
          channels: swarm.channels,
        };
      }

      const reader =
        input.readerName !== undefined
          ? swarm.members.find((m) => m.name === input.readerName)
          : undefined;
      const rawMessages = yield* store.listMessages({
        swarmId: swarm.id,
        ...(input.channel === undefined || input.channel === "*" ? {} : { channel: input.channel }),
        ...(input.since === undefined ? {} : { since: input.since }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.seqs === undefined ? {} : { seqs: input.seqs }),
      });

      const messages =
        input.channel === undefined &&
        input.seqs === undefined &&
        reader !== undefined &&
        reader.role === "worker"
          ? rawMessages.filter((msg) => isMessageVisibleToMember(msg, reader, swarm.channels))
          : rawMessages;

      if (reader !== undefined && messages.length > 0) {
        const maxSeq = messages[messages.length - 1]?.seq ?? 0;
        if (maxSeq > reader.lastReadSeq) {
          const now = yield* nowIso;
          yield* store.updateMember({
            swarmId: swarm.id,
            coordinatorThreadId: swarm.coordinatorThreadId,
            name: reader.name,
            patch: {
              lastReadSeq: maxSeq,
              updatedAt: now,
            },
          });
        }
      }

      return {
        mode: "messages" as const,
        swarmId: swarm.id,
        latestSeq: swarm.latestSeq,
        messages,
      };
    },
  );

  const wait: SwarmService["Service"]["wait"] = Effect.fn("SwarmService.wait")(function* (input) {
    const swarm = yield* requireSwarm(input.swarmId);
    const member = swarm.members.find((m) => m.name === input.memberName);
    if (!member) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Swarm member "${input.memberName}" was not found.`,
      });
    }
    if (member.state === "killed") {
      return yield* new SwarmError({
        code: "invalid_request",
        message: `Swarm member "${input.memberName}" has been killed.`,
      });
    }

    const mentionsOnly = input.mentionsOnly ?? true;
    const candidateMessages = yield* store.listMessages({
      swarmId: swarm.id,
      since: input.since,
      limit: 100,
    });
    const matching = candidateMessages.filter((msg) =>
      doesMessageWakeMember(msg, { ...member, waitingMentionsOnly: mentionsOnly }, swarm.channels),
    );
    const now = yield* nowIso;

    if (matching.length > 0) {
      const maxSeq = matching[matching.length - 1]?.seq ?? swarm.latestSeq;
      yield* store.updateMember({
        swarmId: swarm.id,
        coordinatorThreadId: swarm.coordinatorThreadId,
        name: member.name,
        patch: {
          lastReadSeq: Math.max(member.lastReadSeq, maxSeq),
          updatedAt: now,
        },
      });
      return {
        parked: false,
        latestSeq: swarm.latestSeq,
        messages: matching,
      };
    }

    yield* store.updateMember({
      swarmId: swarm.id,
      coordinatorThreadId: swarm.coordinatorThreadId,
      name: member.name,
      patch: {
        state: "waiting",
        waitingSinceSeq: input.since,
        waitingMentionsOnly: mentionsOnly,
        lastReadSeq: Math.max(member.lastReadSeq, input.since),
        updatedAt: now,
      },
    });

    yield* checkStall(swarm.id);

    return {
      parked: true,
      latestSeq: swarm.latestSeq,
      messages: [],
    };
  });

  const memberAdd: SwarmService["Service"]["memberAdd"] = Effect.fn("SwarmService.memberAdd")(
    function* (input, options) {
      const swarm = yield* requireSwarm(input.swarmId);
      const addedBy = options?.addedBy ?? SWARM_COORDINATOR_NAME;
      const parentMember =
        swarm.members.find((m) => m.name === addedBy) ??
        swarm.members.find((m) => m.name === SWARM_COORDINATOR_NAME);
      if (!parentMember) {
        return yield* new SwarmError({
          code: "not_found",
          message: `Parent member "${addedBy}" was not found.`,
        });
      }

      const targets: Array<{
        readonly name: string;
        readonly groupName: string | null;
        readonly brief: string;
      }> = [];

      if (input.tasks !== undefined && input.tasks.length > 0) {
        for (const [index, task] of input.tasks.entries()) {
          targets.push({
            name: `${input.name}-${index + 1}`,
            groupName: input.name,
            brief: `${input.brief}\n\nAssigned slice: ${task}`,
          });
        }
      } else if (input.n !== undefined && input.n > 1) {
        for (let i = 1; i <= input.n; i++) {
          targets.push({
            name: `${input.name}-${i}`,
            groupName: input.name,
            brief: input.brief,
          });
        }
      } else {
        targets.push({
          name: input.name,
          groupName: null,
          brief: input.brief,
        });
      }

      const existingNames = new Set(swarm.members.map((m) => m.name));
      for (const target of targets) {
        if (!isValidSwarmWorkerName(target.name)) {
          return yield* new SwarmError({
            code: "invalid_request",
            message: `Invalid swarm worker name "${target.name}".`,
          });
        }
        if (existingNames.has(target.name)) {
          return yield* new SwarmError({
            code: "conflict",
            message: `Swarm member "${target.name}" already exists.`,
          });
        }
      }

      let forkSourceMember: SwarmMember | undefined;
      if (input.fork !== undefined) {
        if (input.workspace === "branch") {
          return yield* new SwarmError({
            code: "invalid_request",
            message: "A forked worker shares its source's workspace; omit `workspace` or `fork`.",
          });
        }
        forkSourceMember = swarm.members.find((m) => m.name === input.fork);
        if (!forkSourceMember) {
          return yield* new SwarmError({
            code: "not_found",
            message: `Fork source member "${input.fork}" was not found.`,
          });
        }
      }

      const requestedChannels: ReadonlyArray<SwarmChannelName> =
        input.channels !== undefined
          ? [...new Set(input.channels)]
          : addedBy !== SWARM_COORDINATOR_NAME
            ? swarm.channels
                .filter(
                  (channel) =>
                    channel.name !== SWARM_DEFAULT_CHANNEL &&
                    !channel.archived &&
                    channel.subscribers.includes(addedBy),
                )
                .map((channel) => channel.name)
            : [];

      for (const chName of requestedChannels) {
        if (chName === SWARM_DEFAULT_CHANNEL) continue;
        const found = swarm.channels.find((c) => c.name === chName);
        if (!found) {
          return yield* new SwarmError({
            code: "not_found",
            message: `Swarm channel "#${chName}" does not exist.`,
          });
        }
        if (found.archived) {
          return yield* new SwarmError({
            code: "invalid_request",
            message: `Swarm channel "#${chName}" is archived.`,
          });
        }
      }

      const customChannels = requestedChannels.filter((c) => c !== SWARM_DEFAULT_CHANNEL);
      const primaryChannel: SwarmChannelName = customChannels[0] ?? SWARM_DEFAULT_CHANNEL;

      const parentCtx = yield* gateway.getThreadContext(parentMember.threadId);
      const modelSelection = input.modelSelection ?? parentCtx.modelSelection;
      const workspace = input.workspace ?? "inherit";
      const role = input.role ?? "worker";
      const now = yield* nowIso;

      const createdMembers: Array<SwarmMember> = [];
      for (const target of targets) {
        const currentSwarm = (yield* store.getById(swarm.id)) ?? swarm;
        const workerThreadId = swarmWorkerThreadId(swarm.id, target.name);
        const branchName = swarmWorkerBranchName(swarm.id, target.name);
        const initialMessage = buildWorkerBootstrapPrompt({
          swarmTitle: swarm.title,
          memberName: target.name,
          addedBy,
          brief: target.brief,
          role,
          primaryChannel,
          channels: customChannels,
          boardHeadSeq: currentSwarm.latestSeq,
          ownBranch: swarmWorkspaceHasOwnWorktree(workspace) ? branchName : null,
        });

        const launched =
          forkSourceMember !== undefined
            ? yield* gateway.forkWorkerThread({
                sourceThreadId: forkSourceMember.threadId,
                threadId: workerThreadId,
                projectId: swarm.projectId,
                title: `${swarm.title} · @${target.name}`,
                modelSelection,
                runtimeMode: parentCtx.runtimeMode,
                interactionMode: parentCtx.interactionMode,
                workspace,
                parentWorktreePath: parentMember.worktreePath ?? parentCtx.worktreePath,
                parentBranch: parentMember.branch ?? parentCtx.branch,
                branchName,
                initialMessage,
              })
            : yield* gateway.launchWorkerThread({
                threadId: workerThreadId,
                projectId: swarm.projectId,
                title: `${swarm.title} · @${target.name}`,
                modelSelection,
                runtimeMode: parentCtx.runtimeMode,
                interactionMode: parentCtx.interactionMode,
                workspace,
                parentWorktreePath: parentMember.worktreePath ?? parentCtx.worktreePath,
                parentBranch: parentMember.branch ?? parentCtx.branch,
                branchName,
                initialMessage,
              });

        const member: SwarmMember = {
          name: target.name,
          role,
          state: "working",
          threadId: workerThreadId,
          addedBy,
          groupName: target.groupName,
          modelSelection,
          workspace,
          worktreePath: launched.worktreePath,
          branch: swarmWorkspaceHasOwnWorktree(workspace) ? branchName : launched.branch,
          brief: target.brief,
          waitingSinceSeq: null,
          waitingMentionsOnly: true,
          lastReadSeq: currentSwarm.latestSeq,
          lastPostSeq: NonNegativeInt.make(0),
          createdAt: now,
          updatedAt: now,
        };

        yield* store.upsertMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          member,
        });

        for (const chName of customChannels) {
          const latestForChannel = (yield* store.getById(swarm.id)) ?? currentSwarm;
          const existingChannel = latestForChannel.channels.find((c) => c.name === chName);
          if (existingChannel && !existingChannel.subscribers.includes(target.name)) {
            yield* store.upsertChannel({
              swarmId: swarm.id,
              coordinatorThreadId: swarm.coordinatorThreadId,
              channel: {
                ...existingChannel,
                subscribers: [...existingChannel.subscribers, target.name],
              },
            });
          }
        }

        // Post public assignment on primary channel; worker is already "working" so won't double-wake.
        const latest = (yield* store.getById(swarm.id)) ?? swarm;
        const briefMessage = yield* postInternal(latest, {
          channel: primaryChannel,
          sender: addedBy,
          text: `@${target.name} ${target.brief}`,
        });

        // Advance cursor past the startup brief so the worker doesn't re-receive it on turn end.
        const saved = yield* store.updateMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          name: target.name,
          patch: {
            lastReadSeq: Math.max(member.lastReadSeq, briefMessage.seq),
            updatedAt: now,
          },
        });
        createdMembers.push(saved);
      }

      return { members: createdMembers };
    },
  );

  const assertCanManageMember = (actorName: string, target: SwarmMember) => {
    if (actorName === SWARM_COORDINATOR_NAME) return Effect.void;
    if (target.name === actorName || target.addedBy === actorName) return Effect.void;
    return Effect.fail(
      new SwarmError({
        code: "forbidden",
        message: `Member "${actorName}" is not allowed to manage "${target.name}".`,
      }),
    );
  };

  const memberAction: SwarmService["Service"]["memberAction"] = Effect.fn(
    "SwarmService.memberAction",
  )(function* (input, options) {
    const swarm = yield* requireSwarm(input.swarmId);
    const actorName = options?.actorName ?? SWARM_COORDINATOR_NAME;
    const target = swarm.members.find((m) => m.name === input.name);
    if (!target) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Swarm member "${input.name}" was not found.`,
      });
    }

    yield* assertCanManageMember(actorName, target);
    const now = yield* nowIso;

    switch (input.action) {
      case "poke": {
        if (target.state === "killed") {
          return yield* new SwarmError({
            code: "invalid_request",
            message: `Cannot poke killed member "${target.name}".`,
          });
        }
        const updated = yield* store.updateMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          name: target.name,
          patch: {
            state: "working",
            waitingSinceSeq: null,
            updatedAt: now,
          },
        });
        yield* gateway.sendMessage({
          projectId: swarm.projectId,
          threadId: target.threadId,
          text: input.text?.trim() || "Check the swarm board and continue your task.",
        });
        return { member: updated };
      }

      case "stop": {
        if (target.state === "killed") {
          return { member: target };
        }
        yield* gateway
          .interruptThread({
            projectId: swarm.projectId,
            threadId: target.threadId,
          })
          .pipe(Effect.ignoreCause);
        const updated = yield* store.updateMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          name: target.name,
          patch: {
            state: "stopped",
            waitingSinceSeq: null,
            updatedAt: now,
          },
        });
        return { member: updated };
      }

      case "kill": {
        if (target.role === "coordinator") {
          return yield* new SwarmError({
            code: "forbidden",
            message: "Cannot kill the swarm coordinator.",
          });
        }
        yield* gateway
          .interruptThread({
            projectId: swarm.projectId,
            threadId: target.threadId,
          })
          .pipe(Effect.ignoreCause);

        if (swarmWorkspaceHasOwnWorktree(target.workspace)) {
          const coordinator = swarm.members.find((m) => m.role === "coordinator");
          const worktreePath =
            target.worktreePath ??
            (yield* gateway.getThreadContext(target.threadId).pipe(
              Effect.map((ctx) => ctx.worktreePath),
              Effect.orElseSucceed(() => null),
            ));
          const branch = target.branch ?? swarmWorkerBranchName(swarm.id, target.name);
          const { keptBranch } = yield* gateway.removeWorkerWorkspace({
            projectId: swarm.projectId,
            worktreePath: worktreePath === coordinator?.worktreePath ? null : worktreePath,
            branch: branch === coordinator?.branch ? null : branch,
          });
          if (keptBranch !== null) {
            yield* postInternal(swarm, {
              channel: SWARM_DEFAULT_CHANNEL,
              sender: "system",
              text: `[system] Removed worker \`${target.name}\`'s worktree. Its branch \`${keptBranch}\` has commits that are not merged, so it was kept.`,
            }).pipe(Effect.ignoreCause({ log: true }));
          }
        }

        const updated = yield* store.updateMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          name: target.name,
          patch: {
            state: "killed",
            waitingSinceSeq: null,
            updatedAt: now,
          },
        });
        return { member: updated };
      }

      case "switch_model": {
        if (target.state === "killed") {
          return yield* new SwarmError({
            code: "invalid_request",
            message: `Cannot switch model on killed member "${target.name}".`,
          });
        }
        if (input.modelSelection === undefined) {
          return yield* new SwarmError({
            code: "invalid_request",
            message: "modelSelection is required for switch_model.",
          });
        }
        yield* gateway.setModelSelection({
          threadId: target.threadId,
          modelSelection: input.modelSelection,
        });
        const wasIdle = target.state === "waiting" || target.state === "stopped";
        const updated = yield* store.updateMember({
          swarmId: swarm.id,
          coordinatorThreadId: swarm.coordinatorThreadId,
          name: target.name,
          patch: {
            modelSelection: input.modelSelection,
            ...(wasIdle ? { state: "working", waitingSinceSeq: null } : {}),
            updatedAt: now,
          },
        });
        if (wasIdle) {
          const reason = input.text?.trim();
          yield* gateway
            .sendMessage({
              projectId: swarm.projectId,
              threadId: target.threadId,
              text: reason
                ? `[System] Your model was switched to ${input.modelSelection.instanceId}/${input.modelSelection.model} (${reason}). Resume any unfinished work.`
                : `[System] Your model was switched to ${input.modelSelection.instanceId}/${input.modelSelection.model}. Resume any unfinished work.`,
            })
            .pipe(Effect.ignoreCause);
        }
        return { member: updated };
      }
    }
  });

  const channel: SwarmService["Service"]["channel"] = Effect.fn("SwarmService.channel")(
    function* (input, options) {
      const swarm = yield* requireSwarm(input.swarmId);
      const actorName = options?.actorName ?? SWARM_COORDINATOR_NAME;
      const existing = swarm.channels.find((c) => c.name === input.name);
      const now = yield* nowIso;

      switch (input.action) {
        case "create": {
          if (existing) {
            return yield* new SwarmError({
              code: "conflict",
              message: `Channel "#${input.name}" already exists.`,
            });
          }
          const subscribers = new Set<string>([actorName]);
          if (input.memberName) subscribers.add(input.memberName);
          const created: SwarmChannel = {
            name: input.name,
            ...(input.topic === undefined ? {} : { topic: input.topic }),
            createdBy: actorName,
            subscribers: [...subscribers],
            archived: false,
            createdAt: now,
          };
          const saved = yield* store.upsertChannel({
            swarmId: swarm.id,
            coordinatorThreadId: swarm.coordinatorThreadId,
            channel: created,
          });
          return { channel: saved };
        }

        case "archive": {
          if (input.name === SWARM_DEFAULT_CHANNEL) {
            return yield* new SwarmError({
              code: "invalid_request",
              message: `Cannot archive the default "#${SWARM_DEFAULT_CHANNEL}" channel.`,
            });
          }
          if (!existing) {
            return yield* new SwarmError({
              code: "not_found",
              message: `Channel "#${input.name}" was not found.`,
            });
          }
          if (actorName !== SWARM_COORDINATOR_NAME && existing.createdBy !== actorName) {
            return yield* new SwarmError({
              code: "forbidden",
              message: `Member "${actorName}" is not allowed to archive "#${input.name}".`,
            });
          }
          const saved = yield* store.upsertChannel({
            swarmId: swarm.id,
            coordinatorThreadId: swarm.coordinatorThreadId,
            channel: { ...existing, archived: true },
          });
          return { channel: saved };
        }

        case "subscribe": {
          if (!existing) {
            return yield* new SwarmError({
              code: "not_found",
              message: `Channel "#${input.name}" was not found.`,
            });
          }
          const targetMember = input.memberName ?? actorName;
          const target = swarm.members.find((m) => m.name === targetMember);
          if (target) {
            yield* assertCanManageMember(actorName, target);
          }
          const subscribers = existing.subscribers.includes(targetMember)
            ? existing.subscribers
            : [...existing.subscribers, targetMember];
          const saved = yield* store.upsertChannel({
            swarmId: swarm.id,
            coordinatorThreadId: swarm.coordinatorThreadId,
            channel: { ...existing, subscribers },
          });
          return { channel: saved };
        }

        case "unsubscribe": {
          if (!existing) {
            return yield* new SwarmError({
              code: "not_found",
              message: `Channel "#${input.name}" was not found.`,
            });
          }
          const targetMember = input.memberName ?? actorName;
          const target = swarm.members.find((m) => m.name === targetMember);
          if (target) {
            yield* assertCanManageMember(actorName, target);
          }
          const subscribers = existing.subscribers.filter((s) => s !== targetMember);
          const saved = yield* store.upsertChannel({
            swarmId: swarm.id,
            coordinatorThreadId: swarm.coordinatorThreadId,
            channel: { ...existing, subscribers },
          });
          return { channel: saved };
        }
      }
    },
  );

  const models: SwarmService["Service"]["models"] = Effect.fn("SwarmService.models")(
    function* (input) {
      const list = yield* gateway.listModels(input?.all);
      return { models: list };
    },
  );

  const reportPausedMember = Effect.fn("SwarmService.reportPausedMember")(function* (
    swarm: Swarm,
    member: SwarmMember,
  ) {
    const ctx = yield* gateway
      .getThreadContext(member.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    const reason =
      ctx?.lastErrorClass === "usage_limit"
        ? "hit its usage limit"
        : ctx?.lastError
          ? `stopped on an error: ${ctx.lastError.split("\n")[0]?.slice(0, 200)}`
          : "stopped on an error";
    yield* postInternal(swarm, {
      channel: SWARM_DEFAULT_CHANNEL,
      sender: "system",
      text: `[system] @${SWARM_COORDINATOR_NAME} Worker \`${member.name}\` ${reason} and is paused. It does not retry on its own; mention it, switch its model, or message it to resume.`,
    });
  });

  const onWorkerRunStatus: SwarmService["Service"]["onWorkerRunStatus"] = Effect.fn(
    "SwarmService.onWorkerRunStatus",
  )(function* (threadId, status) {
    const membership = yield* store.findMembershipByThreadId(threadId);
    if (membership === null) return;
    const { swarmId, coordinatorThreadId, member } = membership;
    if (member.state === "killed") return;

    const now = yield* nowIso;
    if (ACTIVE_RUN_STATUSES.has(status)) {
      // An own worktree is bound to the thread only after the launch returns.
      const worktreePath =
        member.worktreePath === null && swarmWorkspaceHasOwnWorktree(member.workspace)
          ? yield* gateway.getThreadContext(threadId).pipe(
              Effect.map((ctx) => ctx.worktreePath),
              Effect.orElseSucceed(() => null),
            )
          : null;
      const wakes = member.state === "waiting" || member.state === "stopped";
      if (wakes || worktreePath !== null) {
        yield* store.updateMember({
          swarmId,
          coordinatorThreadId,
          name: member.name,
          patch: {
            ...(wakes ? { state: "working", waitingSinceSeq: null } : {}),
            ...(worktreePath === null ? {} : { worktreePath }),
            updatedAt: now,
          },
        });
      }
      return;
    }

    if (TERMINAL_RUN_STATUSES.has(status)) {
      if (member.state === "working") {
        const swarm = yield* store.getById(swarmId);
        if (status === "completed" && swarm !== null) {
          const unseen = yield* store.listMessages({
            swarmId,
            since: member.lastReadSeq,
            limit: 50,
          });
          const hasWakingMessage = unseen.some((msg) =>
            doesMessageWakeMember(msg, member, swarm.channels),
          );
          if (hasWakingMessage) {
            const visibleUnseen = unseen.filter((msg) =>
              isMessageVisibleToMember(msg, member, swarm.channels),
            );
            if (visibleUnseen.length > 0) {
              yield* deliverWakeup(swarm, member, visibleUnseen, now);
              return;
            }
          }
        }
        const nextState = status === "completed" ? "waiting" : "stopped";
        yield* store.updateMember({
          swarmId,
          coordinatorThreadId,
          name: member.name,
          patch: {
            state: nextState,
            waitingSinceSeq: nextState === "waiting" ? (swarm?.latestSeq ?? 0) : null,
            updatedAt: now,
          },
        });
        if (status === "failed" && swarm !== null) {
          yield* reportPausedMember(swarm, member);
          return;
        }
      }
      yield* checkStall(swarmId);
    }
  });

  return SwarmService.of({
    get,
    subscribe,
    enable,
    update,
    post,
    readBoard,
    wait,
    memberAdd,
    memberAction,
    channel,
    models,
    resolveCaller,
    onWorkerRunStatus,
  });
});

export const layer = Layer.effect(SwarmService, make);
