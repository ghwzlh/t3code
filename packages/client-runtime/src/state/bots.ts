import { msg } from "gt-i18n";
import { BOT_WS_METHODS, type Bot } from "@t3tools/contracts/bots";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";

export { localizeBotTemplate } from "./botTemplateCopy.ts";

export function createBotEnvironmentAtoms<R, E>(
  connectionAtomRuntime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const botsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:list",
    tag: BOT_WS_METHODS.list,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botTemplates = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:templates",
    tag: BOT_WS_METHODS.templates,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  });

  const botDetail = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:subscribe",
    tag: BOT_WS_METHODS.subscribe,
    idleTtlMs: 60_000,
    transform: (frames) => frames.pipe(Stream.map((frame): Bot => frame.snapshot)),
  });

  const botItems = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:items",
    tag: BOT_WS_METHODS.itemsList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botTriggers = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:triggers",
    tag: BOT_WS_METHODS.triggersList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botConnectors = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:connectors",
    tag: BOT_WS_METHODS.connectorsList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botMemory = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:memory",
    tag: BOT_WS_METHODS.memoryGet,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botMemoryHistory = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:memory-history",
    tag: BOT_WS_METHODS.memoryHistory,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  const botSuggestions = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:bots:suggestions",
    tag: BOT_WS_METHODS.suggestionsList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  });

  // Mutation results are not pushed as list changes, so a successful write rereads the list.
  const refreshListOnSettled = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() => {
      registry.refresh(botsList({ environmentId, input: {} }));
    });

  const createBot = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:create",
    tag: BOT_WS_METHODS.create,
    onSettled: refreshListOnSettled,
  });
  const updateBot = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:update",
    tag: BOT_WS_METHODS.update,
    onSettled: refreshListOnSettled,
  });
  const deleteBot = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:delete",
    tag: BOT_WS_METHODS.delete,
    onSettled: refreshListOnSettled,
  });
  const chatWithBot = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:chat",
    tag: BOT_WS_METHODS.chatSend,
  });
  const saveBotItem = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:item-save",
    tag: BOT_WS_METHODS.itemSave,
  });
  const answerBotItem = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:item-answer",
    tag: BOT_WS_METHODS.itemAnswer,
  });
  const setBotTriggerEnabled = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:trigger-set-enabled",
    tag: BOT_WS_METHODS.triggerSetEnabled,
  });
  const saveBotEventTrigger = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:event-trigger-save",
    tag: BOT_WS_METHODS.eventTriggerSave,
  });
  const deleteBotEventTrigger = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:event-trigger-delete",
    tag: BOT_WS_METHODS.eventTriggerDelete,
  });
  const createBotConnector = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:connector-create",
    tag: BOT_WS_METHODS.connectorCreate,
  });
  const deleteBotConnector = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:connector-delete",
    tag: BOT_WS_METHODS.connectorDelete,
  });
  const authorizeBotConnector = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:connector-authorize",
    tag: BOT_WS_METHODS.connectorAuthorize,
  });
  const setBotConnectorTargets = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:connector-targets",
    tag: BOT_WS_METHODS.connectorSetTargets,
  });
  const updateBotMemory = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:memory-update",
    tag: BOT_WS_METHODS.memoryUpdate,
  });
  const undoBotMemory = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:memory-undo",
    tag: BOT_WS_METHODS.memoryUndo,
  });
  const botSuggestionAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:suggestion-action",
    tag: BOT_WS_METHODS.suggestionAction,
  });
  const runBotMaintenance = createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-command:bots:maintenance",
    tag: BOT_WS_METHODS.maintenanceRun,
  });

  return {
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
  };
}

export const botItemStatusLabels = {
  planned: msg("Planned"),
  working: msg("Working"),
  waiting: msg("Waiting"),
  needs_you: msg("Needs you"),
  done: msg("Done"),
  canceled: msg("Canceled"),
};
