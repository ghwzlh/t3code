import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  SWARM_COORDINATOR_NAME,
  type SwarmError,
  type SwarmMemberName,
} from "@t3tools/contracts/swarm";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as SwarmService from "../../../swarm/SwarmService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { SwarmToolkit } from "./tools.ts";

const toMcpFailure = (error: SwarmError): OrchestratorMcpFailure =>
  new OrchestratorMcpFailure({
    code: error.code === "forbidden" ? "capability_denied" : "invalid_request",
    message: error.message,
  });

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const requireSwarmService = Effect.serviceOption(SwarmService.SwarmService).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () =>
        Effect.fail(
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Swarm mode is unavailable on this environment.",
          }),
        ),
      onSome: Effect.succeed,
    }),
  ),
);

const requireCallerThreadId = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) {
    return yield* invalid("Swarm tools can only be called from an active thread.");
  }
  return scope.thread.threadId;
});

const resolveModelSelection = Effect.fn("SwarmMcp.resolveModelSelection")(function* (
  swarms: SwarmService.SwarmService["Service"],
  spec: string,
): Effect.fn.Return<ModelSelection, OrchestratorMcpFailure> {
  const trimmed = spec.trim();
  const { models } = yield* swarms.models({ all: true }).pipe(Effect.mapError(toMcpFailure));
  const lowered = trimmed.toLowerCase();

  const exact = models.find(
    (m) =>
      `${m.instanceId}/${m.model}`.toLowerCase() === lowered ||
      `${m.provider}/${m.model}`.toLowerCase() === lowered ||
      m.model.toLowerCase() === lowered ||
      m.displayName.toLowerCase() === lowered,
  );
  if (exact) {
    return {
      instanceId: exact.instanceId,
      model: exact.model,
    };
  }
  return yield* invalid(
    `Unknown model "${trimmed}". Call \`swarm\` with \`action: "models"\` to list available models.`,
  );
});

const resolveOrAutoEnable = Effect.fn("SwarmMcp.resolveOrAutoEnable")(function* (
  swarms: SwarmService.SwarmService["Service"],
  threadId: ThreadId,
  autoEnable: boolean,
) {
  const existing = yield* swarms.resolveCaller(threadId).pipe(Effect.mapError(toMcpFailure));
  if (existing !== null) return existing;
  if (!autoEnable) {
    return yield* invalid(
      "Swarm mode is not enabled for this thread. Call `swarm` first or enable Swarm Mode.",
    );
  }
  const swarm = yield* swarms.enable({ threadId }).pipe(Effect.mapError(toMcpFailure));
  const coordinator = swarm.members.find((m) => m.name === SWARM_COORDINATOR_NAME);
  if (!coordinator) {
    return yield* invalid("Swarm coordinator member is missing.");
  }
  return { swarm, member: coordinator };
});

export const layer = McpToolAccess.toLayer(SwarmToolkit, {
  swarm: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const swarms = yield* requireSwarmService;
      const threadId = yield* requireCallerThreadId;

      if (input.action === "models") {
        const result = yield* swarms
          .models(input.all === undefined ? {} : { all: input.all })
          .pipe(Effect.mapError(toMcpFailure));
        return { ok: true, models: result.models };
      }

      const { swarm, member } = yield* resolveOrAutoEnable(swarms, threadId, true);

      switch (input.action) {
        case "title": {
          if (member.role !== "coordinator") {
            return yield* new OrchestratorMcpFailure({
              code: "capability_denied",
              message: "Only the coordinator can set the swarm title.",
            });
          }
          if (input.title === undefined) {
            return yield* invalid("`title` is required for action `title`.");
          }
          const updated = yield* swarms
            .update({ swarmId: swarm.id, title: input.title })
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, swarmId: updated.id, title: updated.title, status: updated.status };
        }

        case "status": {
          const result = yield* swarms
            .readBoard({ swarmId: swarm.id, status: true })
            .pipe(Effect.mapError(toMcpFailure));
          if (result.mode !== "status") {
            return { ok: true, swarmId: swarm.id };
          }
          return {
            ok: true,
            swarmId: result.swarmId,
            title: result.title,
            status: result.status,
            latestSeq: result.latestSeq,
            members: result.members,
            channels: result.channels,
            plan: result.plan,
          };
        }

        case "add": {
          if (input.name === undefined) {
            return yield* invalid("`name` is required for action `add`.");
          }
          if (input.brief === undefined) {
            return yield* invalid("`brief` is required for action `add`.");
          }
          const modelSelection =
            input.model === undefined
              ? undefined
              : yield* resolveModelSelection(swarms, input.model);
          const result = yield* swarms
            .memberAdd(
              {
                swarmId: swarm.id,
                name: input.name as SwarmMemberName,
                brief: input.brief,
                ...(modelSelection === undefined ? {} : { modelSelection }),
                ...(input.workspace === undefined ? {} : { workspace: input.workspace }),
                ...(input.fork === undefined ? {} : { fork: input.fork }),
                ...(input.n === undefined ? {} : { n: input.n }),
                ...(input.tasks === undefined ? {} : { tasks: input.tasks }),
                ...(input.channels === undefined ? {} : { channels: input.channels }),
              },
              { addedBy: member.name },
            )
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, swarmId: swarm.id, members: result.members };
        }

        case "model": {
          const modelSelection =
            input.model === undefined
              ? (member.modelSelection ?? undefined)
              : yield* resolveModelSelection(swarms, input.model);
          if (modelSelection === undefined) {
            return yield* invalid("`model` is required when no default model is set.");
          }
          const targetSpec = input.name ?? member.name;
          const targets =
            targetSpec === "all"
              ? swarm.members.filter(
                  (m) =>
                    m.state !== "killed" &&
                    (member.role === "coordinator"
                      ? m.role !== "coordinator"
                      : m.addedBy === member.name),
                )
              : swarm.members.filter(
                  (m) =>
                    m.name === targetSpec || (m.groupName === targetSpec && m.state !== "killed"),
                );
          if (targets.length === 0) {
            return yield* invalid(`No swarm member or group matched "${targetSpec}".`);
          }
          const updatedMembers = [];
          for (const target of targets) {
            const { member: updated } = yield* swarms
              .memberAction(
                {
                  swarmId: swarm.id,
                  name: target.name,
                  action: "switch_model",
                  modelSelection,
                  ...(input.reason === undefined ? {} : { text: input.reason }),
                },
                { actorName: member.name },
              )
              .pipe(Effect.mapError(toMcpFailure));
            updatedMembers.push(updated);
          }
          return { ok: true, swarmId: swarm.id, members: updatedMembers };
        }

        case "kill": {
          if (input.name === undefined) {
            return yield* invalid("`name` is required for action `kill`.");
          }
          const targets = swarm.members.filter(
            (m) => m.name === input.name || (m.groupName === input.name && m.state !== "killed"),
          );
          if (targets.length === 0) {
            return yield* invalid(`No swarm member or group matched "${input.name}".`);
          }
          const killedMembers = [];
          for (const target of targets) {
            const { member: killed } = yield* swarms
              .memberAction(
                {
                  swarmId: swarm.id,
                  name: target.name,
                  action: "kill",
                },
                { actorName: member.name },
              )
              .pipe(Effect.mapError(toMcpFailure));
            killedMembers.push(killed);
          }
          return {
            ok: true,
            swarmId: swarm.id,
            ...(killedMembers[0] === undefined ? {} : { member: killedMembers[0] }),
            members: killedMembers,
          };
        }

        case "channel": {
          const channelAction = input.channelAction ?? input.op ?? "list";
          if (channelAction === "list") {
            return { ok: true, swarmId: swarm.id, channels: swarm.channels };
          }
          const channelName = input.channelName ?? input.channel;
          if (channelName === undefined) {
            return yield* invalid(
              "`channel` (or `channelName`) is required for this channel action.",
            );
          }
          const { channel } = yield* swarms
            .channel(
              {
                swarmId: swarm.id,
                action: channelAction,
                name: channelName,
                ...(input.topic === undefined ? {} : { topic: input.topic }),
                ...(input.name === undefined ? {} : { memberName: input.name }),
              },
              { actorName: member.name },
            )
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, swarmId: swarm.id, channel };
        }

        case "plan": {
          if (input.plan === undefined) {
            return { ok: true, swarmId: swarm.id, plan: swarm.plan };
          }
          const updated = yield* swarms
            .update({ swarmId: swarm.id, plan: input.plan })
            .pipe(Effect.mapError(toMcpFailure));
          return { ok: true, swarmId: updated.id, plan: updated.plan };
        }
      }
    }),
  ),

  post_message: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const swarms = yield* requireSwarmService;
      const threadId = yield* requireCallerThreadId;
      const { swarm, member } = yield* resolveOrAutoEnable(swarms, threadId, false);
      const message = yield* swarms
        .post(
          {
            swarmId: swarm.id,
            text: input.text,
            ...(input.channel === undefined ? {} : { channel: input.channel }),
            sender: member.name,
          },
          { callerThreadId: threadId },
        )
        .pipe(Effect.mapError(toMcpFailure));
      return { message };
    }),
  ),

  read_board: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const swarms = yield* requireSwarmService;
      const threadId = yield* requireCallerThreadId;
      const { swarm, member } = yield* resolveOrAutoEnable(swarms, threadId, false);
      const result = yield* swarms
        .readBoard({
          swarmId: swarm.id,
          readerName: member.name,
          ...(input.since === undefined ? {} : { since: input.since }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.seqs === undefined ? {} : { seqs: input.seqs }),
          ...(input.channel === undefined ? {} : { channel: input.channel }),
          ...(input.status === undefined ? {} : { status: input.status }),
        })
        .pipe(Effect.mapError(toMcpFailure));

      if (result.mode === "status") {
        return {
          mode: result.mode,
          swarmId: result.swarmId,
          title: result.title,
          status: result.status,
          latestSeq: result.latestSeq,
          plan: result.plan,
          members: result.members,
          channels: result.channels,
        };
      }
      return {
        mode: result.mode,
        swarmId: result.swarmId,
        latestSeq: result.latestSeq,
        messages: result.messages,
      };
    }),
  ),

  swarm_wait: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const swarms = yield* requireSwarmService;
      const threadId = yield* requireCallerThreadId;
      const { swarm, member } = yield* resolveOrAutoEnable(swarms, threadId, false);
      return yield* swarms
        .wait({
          swarmId: swarm.id,
          memberName: member.name,
          since: input.since,
          ...(input.mentions_only === undefined ? {} : { mentionsOnly: input.mentions_only }),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),
});
