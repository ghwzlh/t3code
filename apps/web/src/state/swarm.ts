import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  isSwarmWorkerThreadId,
  SWARM_WS_METHODS,
  type EnvironmentId,
  type Swarm,
  type SwarmFrame,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

export function initialSwarmState(): Swarm | null {
  return null;
}

export function reduceSwarmFrame(
  prev: Swarm | null,
  frame: SwarmFrame,
): readonly [Swarm | null, ReadonlyArray<Swarm | null>] {
  switch (frame.type) {
    case "snapshot":
      return [frame.swarm, [frame.swarm]];
    case "message": {
      if (prev === null || prev.id !== frame.swarmId) return [prev, [prev]];
      const existingIndex = prev.messages.findIndex((msg) => msg.seq === frame.message.seq);
      const messages =
        existingIndex >= 0
          ? prev.messages.map((msg, idx) => (idx === existingIndex ? frame.message : msg))
          : [...prev.messages, frame.message].sort((a, b) => a.seq - b.seq);
      const next: Swarm = {
        ...prev,
        messages,
        latestSeq: Math.max(prev.latestSeq, frame.message.seq),
        updatedAt: frame.message.createdAt,
      };
      return [next, [next]];
    }
    case "member": {
      if (prev === null || prev.id !== frame.swarmId) return [prev, [prev]];
      const existingIndex = prev.members.findIndex((m) => m.name === frame.member.name);
      const members =
        existingIndex >= 0
          ? prev.members.map((m, idx) => (idx === existingIndex ? frame.member : m))
          : [...prev.members, frame.member];
      const next: Swarm = {
        ...prev,
        members,
        updatedAt: frame.member.updatedAt,
      };
      return [next, [next]];
    }
    case "channel": {
      if (prev === null || prev.id !== frame.swarmId) return [prev, [prev]];
      const existingIndex = prev.channels.findIndex((c) => c.name === frame.channel.name);
      const channels =
        existingIndex >= 0
          ? prev.channels.map((c, idx) => (idx === existingIndex ? frame.channel : c))
          : [...prev.channels, frame.channel];
      const next: Swarm = {
        ...prev,
        channels,
      };
      return [next, [next]];
    }
    case "meta": {
      if (prev === null || prev.id !== frame.swarmId) return [prev, [prev]];
      const next: Swarm = {
        ...prev,
        title: frame.title,
        status: frame.status,
        plan: frame.plan,
        stallMonitorEnabled: frame.stallMonitorEnabled,
        updatedAt: frame.updatedAt,
      };
      return [next, [next]];
    }
  }
}

export const swarmSubscription = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:swarm:subscribe",
  tag: SWARM_WS_METHODS.subscribe,
  idleTtlMs: 60_000,
  transform: (frames) => frames.pipe(Stream.mapAccum(initialSwarmState, reduceSwarmFrame)),
});

export function swarmAtom(environmentId: EnvironmentId, threadId: ThreadId) {
  return swarmSubscription({ environmentId, input: { threadId } });
}

export const swarmModelsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:swarm:models",
  tag: SWARM_WS_METHODS.models,
  staleTimeMs: 30_000,
  idleTtlMs: 60_000,
});

export function swarmModelsAtom(environmentId: EnvironmentId, all = false) {
  return swarmModelsQuery({ environmentId, input: all ? { all: true } : {} });
}

export const swarmSupportedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    return presentation?.serverConfig?.environment.capabilities?.swarm === true;
  }).pipe(Atom.withLabel(`swarm:supported:${environmentId}`)),
);

export const enableSwarm = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:enable",
  tag: SWARM_WS_METHODS.enable,
  onSettled: ({ environmentId, input }, registry) =>
    Effect.sync(() => {
      registry.refresh(swarmAtom(environmentId, input.threadId));
    }),
});

export const updateSwarm = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:update",
  tag: SWARM_WS_METHODS.update,
});

export const postSwarmMessage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:post",
  tag: SWARM_WS_METHODS.post,
});

export const addSwarmMember = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:member-add",
  tag: SWARM_WS_METHODS.memberAdd,
});

export const swarmMemberAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:member-action",
  tag: SWARM_WS_METHODS.memberAction,
});

export const swarmChannelAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:swarm:channel",
  tag: SWARM_WS_METHODS.channel,
});

/** Swarm worker threads stay out of the ordinary sidebar thread list. */
export const swarmWorkerThreadKeysAtom = Atom.make((get) => {
  const keys = new Set<string>();
  for (const thread of get(environmentThreadShells.threadShellsAtom)) {
    if (isSwarmWorkerThreadId(thread.id)) {
      keys.add(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
    }
  }
  return keys;
});

export const ZERO_SWARM_COUNT_ATOM = Atom.make(0);

export const swarmActiveWorkerCountAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const sep = key.indexOf(":");
    if (sep <= 0) return 0;
    const environmentId = key.slice(0, sep) as EnvironmentId;
    const threadId = key.slice(sep + 1) as ThreadId;
    const result = get(swarmAtom(environmentId, threadId));
    if (result._tag !== "Success" || result.value === null) return 0;
    return result.value.members.filter(
      (m) => m.role !== "coordinator" && (m.state === "working" || m.state === "waiting"),
    ).length;
  }).pipe(Atom.withLabel(`swarm:active-workers:${key}`)),
);
