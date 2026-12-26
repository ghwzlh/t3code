import { createBotEnvironmentAtoms } from "@t3tools/client-runtime/state/bots";
import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import { isBotThreadId, type BotSummary } from "@t3tools/contracts/bots";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

export const {
  botsList,
  botTemplates,
  botDetail,
  botItems,
  botTriggers,
  botConnectors,
  botMemory,
  botMemoryHistory,
  botSuggestions,
  createBot,
  updateBot,
  deleteBot,
  chatWithBot,
  answerBotItem,
  setBotTriggerEnabled,
  saveBotEventTrigger,
  deleteBotEventTrigger,
  createBotConnector,
  deleteBotConnector,
  authorizeBotConnector,
  setBotConnectorTargets,
  updateBotMemory,
  undoBotMemory,
  botSuggestionAction,
  runBotMaintenance,
} = createBotEnvironmentAtoms(connectionAtomRuntime);

export interface BotOverviewEntry {
  readonly environmentId: EnvironmentId;
  readonly bot: BotSummary;
}

/** One cross-environment bots read; no per-bot detail subscriptions in the sidebar. */
export const botsOverviewAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsAtom);
  let supported = false;
  const entries: BotOverviewEntry[] = [];
  const failedEnvironmentIds: EnvironmentId[] = [];
  for (const [environmentId, presentation] of presentations) {
    if (presentation.connection.phase !== "connected") continue;
    const capabilities = presentation.serverConfig?.environment.capabilities;
    if (capabilities?.bots !== true) continue;
    supported = true;
    const result = get(botsList({ environmentId, input: {} }));
    if (result._tag === "Failure" && Option.isNone(result.previousSuccess)) {
      failedEnvironmentIds.push(environmentId);
      continue;
    }
    if (result._tag !== "Success") continue;
    for (const bot of result.value.bots) entries.push({ environmentId, bot });
  }
  return { supported, entries, failedEnvironmentIds };
});

/** Bot threads (Home and side chats) stay out of the ordinary thread list. */
export const botThreadKeysAtom = Atom.make((get) => {
  const keys = new Set<string>();
  for (const thread of get(environmentThreadShells.threadShellsAtom)) {
    if (isBotThreadId(thread.id)) keys.add(roomThreadKey(thread.environmentId, thread.id));
  }
  return keys;
});
