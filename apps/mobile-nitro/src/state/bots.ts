import { createBotEnvironmentAtoms } from "@t3tools/client-runtime/state/bots";

import { connectionAtomRuntime } from "../connection/runtime.ts";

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
  saveBotItem,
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
