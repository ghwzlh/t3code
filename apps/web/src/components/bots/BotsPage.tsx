import { useAtomValue } from "@effect/atom-react";
import { botItemStatusLabels } from "@t3tools/client-runtime/state/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import { BotId, type Bot, type BotItem } from "@t3tools/contracts/bots";
import { roomAccentHex } from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { BotIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  answerBotItem,
  authorizeBotConnector,
  botConnectors,
  botDetail,
  botItems,
  botMemory,
  botMemoryHistory,
  botSuggestions,
  botTriggers,
  botsList,
  botSuggestionAction,
  chatWithBot,
  createBotConnector,
  deleteBot,
  deleteBotConnector,
  deleteBotEventTrigger,
  runBotMaintenance,
  saveBotEventTrigger,
  setBotConnectorTargets,
  setBotTriggerEnabled,
  undoBotMemory,
  updateBot,
  updateBotMemory,
} from "../../state/bots";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isElectron } from "../../env";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotSelect } from "./BotSelect";
import { BotTemplateGallery } from "./BotTemplateGallery";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";

function errorText(cause: unknown): string {
  return thrownErrorMessage(cause) || String(cause);
}

function BotGlyph({ bot }: { bot: Pick<Bot, "name" | "accentColor"> }) {
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-xl text-sm font-semibold text-white"
      style={{ backgroundColor: roomAccentHex(bot.accentColor) }}
    >
      {roomGlyphLabel(bot.name)}
    </span>
  );
}

export function BotsPage({
  botId,
  environment,
}: {
  botId?: string | undefined;
  environment?: string | undefined;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const { environments } = useEnvironments();
  const connected = environments.filter((entry) => entry.connection.phase === "connected");
  const environmentId =
    connected.find((entry) => entry.environmentId === environment)?.environmentId ??
    connected.find((entry) => entry.environmentId === primary)?.environmentId ??
    connected[0]?.environmentId;
  const botsQuery = useEnvironmentQuery(
    environmentId ? botsList({ environmentId, input: {} }) : null,
  );
  if (!environmentId) {
    return (
      <SidebarInset>
        <WorkspacePageHeader electron={isElectron} />
        <p className="p-6 text-center text-sm text-muted-foreground">{gt`Connect an environment to use bots.`}</p>
      </SidebarInset>
    );
  }
  const bots = botsQuery.data?.bots ?? [];
  const openBot = (id?: string) => {
    void navigate({
      to: "/bots",
      search: { environment: environmentId, ...(id ? { bot: id } : {}) },
    });
  };
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b border-border/70">
        <div className="flex min-w-0 items-center gap-2 [&_button]:[-webkit-app-region:no-drag]">
          <BotIcon className="size-4 shrink-0 text-muted-foreground" />
          {bots.length ? (
            <div className="min-w-0 max-w-56">
              <BotSelect
                compact
                label={gt`Bots`}
                options={bots.map((item) => ({ label: item.name, value: item.id }))}
                value={botId ?? ""}
                onChange={openBot}
              />
            </div>
          ) : (
            <h1 className="text-sm font-semibold">{gt`Bots`}</h1>
          )}
          {connected.length > 1 && (
            <div className="min-w-0 max-w-44">
              <BotSelect
                compact
                label={gt`Environment`}
                value={environmentId}
                options={connected.map((entry) => ({
                  value: entry.environmentId,
                  label: entry.label,
                }))}
                onChange={(value) => void navigate({ to: "/bots", search: { environment: value } })}
              />
            </div>
          )}
        </div>
        {botId && (
          <div className="ml-auto [-webkit-app-region:no-drag]">
            <Button size="sm" variant="outline" onClick={() => openBot()}>
              <PlusIcon />
              {gt`New bot`}
            </Button>
          </div>
        )}
      </WorkspacePageHeader>
      {botId ? (
        <BotDetails
          key={environmentId + botId}
          environmentId={environmentId}
          botId={BotId.make(botId)}
          onDeleted={() => openBot()}
        />
      ) : (
        <BotTemplateGallery key={environmentId} environmentId={environmentId} onCreated={openBot} />
      )}
    </SidebarInset>
  );
}

function BotDetails({
  environmentId,
  botId,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const detailQuery = useEnvironmentQuery(botDetail({ environmentId, input: { botId } }));
  const bot: Bot | null = detailQuery.data ?? null;

  const [error, setError] = useState<string | null>(null);

  const update = useAtomCommand(updateBot);
  const remove = useAtomCommand(deleteBot);
  const chat = useAtomCommand(chatWithBot);
  const answer = useAtomCommand(answerBotItem);
  const setTriggerEnabled = useAtomCommand(setBotTriggerEnabled);
  const saveEventTrigger = useAtomCommand(saveBotEventTrigger);
  const deleteEventTrigger = useAtomCommand(deleteBotEventTrigger);
  const createConnector = useAtomCommand(createBotConnector);
  const deleteConnector = useAtomCommand(deleteBotConnector);
  const authorizeConnector = useAtomCommand(authorizeBotConnector);
  const saveConnectorTargets = useAtomCommand(setBotConnectorTargets);
  const updateMemory = useAtomCommand(updateBotMemory);
  const undoMemory = useAtomCommand(undoBotMemory);
  const suggestionAction = useAtomCommand(botSuggestionAction);
  const maintenance = useAtomCommand(runBotMaintenance);

  const [chatText, setChatText] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [memoryEdit, setMemoryEdit] = useState<string | null>(null);
  const [connectorKind, setConnectorKind] = useState("webhook");
  const [connectorTargets, setConnectorTargets] = useState<Record<string, string>>({});
  const [connectorMessage, setConnectorMessage] = useState<string | null>(null);
  const [eventSource, setEventSource] = useState("");
  const [eventName, setEventName] = useState("");
  const [eventPrompt, setEventPrompt] = useState("");
  const [eventTarget, setEventTarget] = useState("");
  const [eventTargets, setEventTargets] = useState<Record<string, string>>({});

  const itemsQuery = useEnvironmentQuery(botItems({ environmentId, input: { botId } }));
  const triggersQuery = useEnvironmentQuery(botTriggers({ environmentId, input: { botId } }));
  const connectorsQuery = useEnvironmentQuery(botConnectors({ environmentId, input: { botId } }));
  const memoryQuery = useEnvironmentQuery(botMemory({ environmentId, input: { botId } }));
  const memoryHistoryQuery = useEnvironmentQuery(
    botMemoryHistory({ environmentId, input: { botId } }),
  );
  const suggestionsQuery = useEnvironmentQuery(botSuggestions({ environmentId, input: { botId } }));
  const items = itemsQuery.data?.items ?? [];
  const triggers = triggersQuery.data?.triggers ?? [];
  const connectors = connectorsQuery.data?.connectors ?? [];
  const memory = memoryQuery.data ?? null;
  const memoryText = memoryEdit ?? memory?.memory ?? "";
  const history = memoryHistoryQuery.data?.entries ?? [];
  const suggestions = suggestionsQuery.data?.suggestions ?? [];

  const refreshBotData = () => {
    appAtomRegistry.refresh(botItems({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botTriggers({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botConnectors({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botMemory({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botMemoryHistory({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botSuggestions({ environmentId, input: { botId } }));
  };

  const runAction = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const saveMemory = () =>
    runAction(async () => {
      if (memory === null) return;
      const result = await updateMemory({
        environmentId,
        input: {
          botId,
          content: memoryText,
          expectedVersion: memory.version,
        },
      });
      if (result._tag !== "Success") throw result.cause;
      setMemoryEdit(null);
      refreshBotData();
    });

  const undo = (historyId: string) =>
    runAction(async () => {
      const result = await undoMemory({
        environmentId,
        input: { botId, historyId },
      });
      if (result._tag !== "Success") throw result.cause;
      setMemoryEdit(null);
      refreshBotData();
    });

  const addConnector = () =>
    runAction(async () => {
      const result = await createConnector({
        environmentId,
        input: { botId, kind: connectorKind as never },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const authorize = (connectorId: string) =>
    runAction(async () => {
      const result = await authorizeConnector({
        environmentId,
        input: { botId, connectorId },
      });
      if (result._tag !== "Success") throw result.cause;
      const value = result.value;
      if (value.authorizationUrl !== undefined) {
        window.open(value.authorizationUrl, "_blank", "noopener,noreferrer");
      }
      setConnectorMessage(
        value.setupHint?.detail ??
          value.message ??
          (value.status === "connected" ? gt`Connected.` : null),
      );
      refreshBotData();
    });

  const saveTargets = (connectorId: string, raw: string) =>
    runAction(async () => {
      const targets = raw
        .split(/[\n,]/u)
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const result = await saveConnectorTargets({
        environmentId,
        input: { botId, connectorId, targets },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const removeConnector = (connectorId: string) =>
    runAction(async () => {
      const result = await deleteConnector({
        environmentId,
        input: { botId, connectorId },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const addSuggestedEvent = (templateEventId: string | undefined, target: string) =>
    runAction(async () => {
      if (templateEventId === undefined) return;
      const result = await saveEventTrigger({
        environmentId,
        input: {
          botId,
          templateEventId,
          ...(target.trim() === "" ? {} : { target: target.trim() }),
          enabled: true,
        },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const addCustomEvent = () =>
    runAction(async () => {
      if (eventSource.trim() === "" || eventName.trim() === "") return;
      const result = await saveEventTrigger({
        environmentId,
        input: {
          botId,
          source: eventSource.trim(),
          event: eventName.trim(),
          ...(eventPrompt.trim() === "" ? {} : { prompt: eventPrompt.trim() }),
          ...(eventTarget.trim() === "" ? {} : { target: eventTarget.trim() }),
          enabled: true,
        },
      });
      if (result._tag !== "Success") throw result.cause;
      setEventSource("");
      setEventName("");
      setEventPrompt("");
      setEventTarget("");
      refreshBotData();
    });

  const removeEventTriggerRow = (triggerId: string) =>
    runAction(async () => {
      const result = await deleteEventTrigger({
        environmentId,
        input: { botId, triggerId },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const actOnSuggestion = (suggestionId: string, action: "start" | "dismiss") =>
    runAction(async () => {
      const result = await suggestionAction({
        environmentId,
        input: { botId, suggestionId, action },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    });

  const runMaintenanceNow = (kind: "look_around" | "tidy") =>
    runAction(async () => {
      const result = await maintenance({ environmentId, input: { botId, kind } });
      if (result._tag !== "Success") throw result.cause;
    });

  const sendChat = async () => {
    if (chatText.trim() === "") return;
    const text = chatText.trim();
    setChatText("");
    setError(null);
    try {
      const result = await chat({ environmentId, input: { botId, text } });
      if (result._tag !== "Success") throw result.cause;
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const sendAnswer = async (item: BotItem) => {
    const text = (answers[item.id] ?? "").trim();
    if (text === "") return;
    setError(null);
    try {
      const result = await answer({
        environmentId,
        input: { botId, itemId: item.id, answer: text, expectedVersion: item.version },
      });
      if (result._tag !== "Success") throw result.cause;
      setAnswers((current) => ({ ...current, [item.id]: "" }));
      refreshBotData();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const toggleTrigger = async (triggerId: string, enabled: boolean) => {
    setError(null);
    try {
      const result = await setTriggerEnabled({
        environmentId,
        input: { botId, triggerId: triggerId as never, enabled },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const togglePaused = async () => {
    if (bot === null) return;
    setError(null);
    try {
      const result = await update({
        environmentId,
        input: { botId, paused: !bot.paused },
      });
      if (result._tag !== "Success") throw result.cause;
      refreshBotData();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const deleteSelected = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setError(null);
    try {
      const result = await remove({ environmentId, input: { botId } });
      if (result._tag !== "Success") throw result.cause;
      setConfirmDelete(false);
      onDeleted();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="@container mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
        {error || detailQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            {error ?? detailQuery.error}
          </p>
        ) : null}
        {bot === null ? (
          detailQuery.error ? null : (
            <section className="rounded-xl border border-border/70 bg-card/40 p-4 text-sm text-muted-foreground">
              {gt`Loading bot...`}
            </section>
          )
        ) : (
          <>
            <section className="flex flex-wrap items-center gap-4 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <BotGlyph bot={bot} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-semibold tracking-tight">{bot.name}</h2>
                  {bot.paused ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground">
                      {gt`Paused`}
                    </span>
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {bot.setup.template ?? gt`Blank bot`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void togglePaused()}>
                  {bot.paused ? gt`Resume` : gt`Pause`}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  render={
                    <Link
                      to="/$environmentId/$threadId"
                      params={{ environmentId, threadId: bot.homeThreadId }}
                    />
                  }
                >
                  {gt`Open Home Chat`}
                </Button>
                <Button
                  size="sm"
                  variant={confirmDelete ? "destructive" : "ghost-destructive"}
                  onClick={() => void deleteSelected()}
                >
                  {confirmDelete ? gt`Confirm delete` : gt`Delete`}
                </Button>
              </div>
            </section>

            {bot.setup.firstSteps === undefined &&
            bot.setup.connectors.length === 0 &&
            bot.setup.eventsSuggested.length === 0 &&
            bot.setup.needsSetup === undefined &&
            bot.setup.schedulesOff.length === 0 ? null : (
              <section className="grid min-w-0 gap-3 rounded-xl border border-border/70 bg-card/40 p-4 text-xs sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">{gt`Setup`}</h3>
                  {bot.setup.connectors.length === 0 ? null : (
                    <span className="rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-2xs text-muted-foreground">
                      {gt`Connectors`}: {bot.setup.connectors.join(", ")}
                    </span>
                  )}
                  {bot.setup.schedulesOff.length === 0 ? null : (
                    <span className="rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-2xs text-muted-foreground">
                      {gt`Schedules turned off`}: {bot.setup.schedulesOff.join("; ")}
                    </span>
                  )}
                </div>
                {bot.setup.firstSteps === undefined ? null : (
                  <p className="max-w-3xl leading-5 text-muted-foreground">
                    {bot.setup.firstSteps}
                  </p>
                )}
                {bot.setup.needsSetup === undefined ? null : (
                  <p className="max-w-3xl rounded-lg border border-border/70 bg-muted/30 px-3 py-2 leading-5 text-muted-foreground">
                    {bot.setup.needsSetup}
                  </p>
                )}
                {bot.setup.eventsSuggested.length === 0 ? null : (
                  <div className="grid gap-2">
                    <p className="font-medium">{gt`Event automations suggested in the first chat`}</p>
                    {bot.setup.eventsSuggested.map((event) => {
                      const key = `${event.id ?? event.source}:${event.event}:${event.name}`;
                      return (
                        <div
                          key={key}
                          className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background/40 p-2"
                        >
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {event.name} ({event.source}.{event.event})
                          </span>
                          <Input
                            aria-label={gt`Repo, channel or calendar`}
                            className="h-8 w-52"
                            placeholder={gt`Repo, channel or calendar`}
                            value={eventTargets[key] ?? ""}
                            onChange={(input) =>
                              setEventTargets((current) => ({
                                ...current,
                                [key]: input.currentTarget.value,
                              }))
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={event.id === undefined}
                            onClick={() =>
                              void addSuggestedEvent(event.id, eventTargets[key] ?? "")
                            }
                          >
                            {gt`Add automation`}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            <div className="grid min-w-0 items-start gap-4 @min-[52rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              <section className="grid min-w-0 content-start gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
                <div className="grid gap-1">
                  <h3 className="text-sm font-semibold">{gt`Home Chat`}</h3>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {gt`Send a message to the bot's Home thread. The reply appears in the thread.`}
                  </p>
                </div>
                <div className="flex items-end gap-2">
                  <Textarea
                    rows={3}
                    value={chatText}
                    placeholder={gt`Ask this bot anything...`}
                    onChange={(event) => setChatText(event.currentTarget.value)}
                  />
                  <Button
                    disabled={bot.paused || chatText.trim() === ""}
                    onClick={() => void sendChat()}
                  >
                    {gt`Send`}
                  </Button>
                </div>
              </section>

              <section className="grid min-w-0 content-start gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
                <h3 className="text-sm font-semibold">{gt`Items`}</h3>
                {items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                    {gt`No open items.`}
                  </p>
                ) : (
                  <div className="grid gap-2">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        className="grid gap-1.5 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate font-medium">{item.title}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-2xs">
                            {m(botItemStatusLabels[item.status])}
                          </span>
                        </div>
                        {item.note === "" ? null : (
                          <p className="whitespace-pre-wrap text-muted-foreground">{item.note}</p>
                        )}
                        {item.ask === undefined ? null : (
                          <div className="grid gap-1.5 rounded-md bg-muted/50 p-2">
                            <p className="font-medium">{item.ask.question}</p>
                            {item.ask.options === undefined ? null : (
                              <p className="text-muted-foreground">
                                {item.ask.options.join(" · ")}
                                {item.ask.recommended === undefined
                                  ? ""
                                  : ` (${gt`Recommended`}: ${item.ask.recommended})`}
                              </p>
                            )}
                            <div className="flex gap-2">
                              <Input
                                aria-label={gt`Answer`}
                                value={answers[item.id] ?? ""}
                                placeholder={gt`Your answer`}
                                onChange={(event) =>
                                  setAnswers((current) => ({
                                    ...current,
                                    [item.id]: event.currentTarget.value,
                                  }))
                                }
                              />
                              <Button size="sm" onClick={() => void sendAnswer(item)}>
                                {gt`Answer`}
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {suggestions.length === 0 ? null : (
              <section className="grid min-w-0 gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
                <h3 className="text-sm font-semibold">{gt`Suggestions`}</h3>
                <div className="grid gap-2 @min-[48rem]:grid-cols-2">
                  {suggestions.map((suggestion) => (
                    <div
                      key={suggestion.id}
                      className="grid content-start gap-1.5 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">{suggestion.title}</span>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            size="sm"
                            onClick={() => void actOnSuggestion(suggestion.id, "start")}
                          >
                            {gt`Start`}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void actOnSuggestion(suggestion.id, "dismiss")}
                          >
                            {gt`Dismiss`}
                          </Button>
                        </div>
                      </div>
                      {suggestion.why === "" ? null : (
                        <p className="text-muted-foreground">{suggestion.why}</p>
                      )}
                      {suggestion.ask === "" ? null : <p>{suggestion.ask}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="grid min-w-0 gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid gap-1">
                  <h3 className="text-sm font-semibold">{gt`Memory`}</h3>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {gt`MEMORY.md notes are included in every wake and protected at turn end.`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={bot.paused}
                    onClick={() => void runMaintenanceNow("look_around")}
                  >
                    {gt`Look around now`}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={bot.paused}
                    onClick={() => void runMaintenanceNow("tidy")}
                  >
                    {gt`Tidy memory now`}
                  </Button>
                </div>
              </div>
              <div
                className={
                  history.length === 0
                    ? "grid gap-2"
                    : "grid min-w-0 items-start gap-4 @min-[52rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"
                }
              >
                <div className="grid gap-2">
                  <Textarea
                    aria-label={gt`Memory`}
                    rows={6}
                    value={memoryText}
                    onChange={(input) => setMemoryEdit(input.currentTarget.value)}
                  />
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={memoryEdit === null}
                      onClick={() => setMemoryEdit(null)}
                    >
                      {gt`Reset`}
                    </Button>
                    <Button
                      size="sm"
                      disabled={memoryEdit === null || memory === null}
                      onClick={() => void saveMemory()}
                    >
                      {gt`Save memory`}
                    </Button>
                  </div>
                </div>
                {history.length === 0 ? null : (
                  <div className="grid content-start gap-1 text-xs">
                    <p className="pb-1 font-medium">{gt`Recent memory changes`}</p>
                    {history.slice(0, 8).map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
                      >
                        <span className="truncate text-muted-foreground">
                          {entry.action} · {entry.actor} · {entry.createdAt}
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => void undo(entry.id)}>
                          {gt`Undo`}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="grid min-w-0 gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <h3 className="text-sm font-semibold">{gt`Connectors`}</h3>
              {connectorMessage === null ? null : (
                <p className="text-xs text-muted-foreground">{connectorMessage}</p>
              )}
              {connectors.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                  {gt`No connectors yet.`}
                </p>
              ) : (
                <div className="grid gap-2">
                  {connectors.map((connector) => (
                    <div
                      key={connector.id}
                      className="grid gap-2 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
                    >
                      <div className="grid min-w-0 gap-0.5">
                        <p className="truncate font-medium">
                          {connector.label} ({connector.kind}) · {connector.authStatus ?? "relay"}
                          {connector.accountLabel === undefined
                            ? ""
                            : ` · ${connector.accountLabel}`}
                        </p>
                        <p className="truncate font-mono text-muted-foreground">{connector.path}</p>
                        {connector.lastError === undefined ? null : (
                          <p className="truncate text-destructive">{connector.lastError}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Input
                          aria-label={gt`Targets`}
                          className="h-8 w-56"
                          placeholder={gt`repos, teams, channels or calendars`}
                          value={
                            connectorTargets[connector.id] ?? (connector.targets ?? []).join(", ")
                          }
                          onChange={(input) =>
                            setConnectorTargets((current) => ({
                              ...current,
                              [connector.id]: input.currentTarget.value,
                            }))
                          }
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void saveTargets(
                              connector.id,
                              connectorTargets[connector.id] ??
                                (connector.targets ?? []).join(", "),
                            )
                          }
                        >
                          {gt`Save targets`}
                        </Button>
                        <Button size="sm" onClick={() => void authorize(connector.id)}>
                          {gt`Authorize`}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void removeConnector(connector.id)}
                        >
                          {gt`Remove`}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid gap-2 border-t border-border/70 pt-3 text-xs">
                <div className="flex flex-wrap items-end gap-2">
                  <BotSelect
                    compact
                    label={gt`Connector type`}
                    value={connectorKind}
                    options={[
                      "webhook",
                      "slack",
                      "linear",
                      "github",
                      "gitlab",
                      "google",
                      "lark",
                    ].map((kind) => ({
                      value: kind,
                      label: kind,
                    }))}
                    onChange={setConnectorKind}
                  />
                  <Button size="sm" variant="outline" onClick={() => void addConnector()}>
                    {gt`Add connector`}
                  </Button>
                </div>
                <p className="max-w-4xl leading-5 text-muted-foreground">
                  {gt`Post events to the connector URL with ?event=<name> and optional payload fields source, from, target, text. GitHub, GitLab, Slack, Lark and Linear connectors are inbound event relays. Google events are local triggers when available.`}
                </p>
              </div>
            </section>

            <section className="grid min-w-0 gap-3 rounded-xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <h3 className="text-sm font-semibold">{gt`Triggers`}</h3>
              {triggers.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                  {gt`No scheduled triggers.`}
                </p>
              ) : (
                <div className="grid gap-2">
                  {triggers.map((trigger) => (
                    <div
                      key={trigger.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/40 p-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{trigger.title}</p>
                        <p className="text-muted-foreground">
                          {trigger.kind === "event"
                            ? `${trigger.source ?? ""}.${trigger.event ?? ""}${trigger.target ? ` · ${trigger.target}` : ""}`
                            : (trigger.cron ?? gt`Event`)}{" "}
                          · {trigger.enabled ? gt`Enabled` : gt`Off`}
                          {trigger.nextRunAt === null
                            ? ""
                            : ` · ${gt`Next run`}: ${trigger.nextRunAt}`}
                          {trigger.lastRunError === null ? "" : ` · ${trigger.lastRunError}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void toggleTrigger(trigger.id, !trigger.enabled)}
                        >
                          {trigger.enabled ? gt`Turn off` : gt`Turn on`}
                        </Button>
                        {trigger.kind === "event" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void removeEventTriggerRow(trigger.id)}
                          >
                            {gt`Delete`}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid gap-1 rounded-lg border border-dashed border-border/70 p-3 text-xs @min-[52rem]:grid-cols-[8rem_8rem_1fr_8rem_auto] @min-[52rem]:items-center">
                <Input
                  aria-label={gt`Event source`}
                  placeholder={gt`source (slack)`}
                  value={eventSource}
                  onChange={(input) => setEventSource(input.currentTarget.value)}
                />
                <Input
                  aria-label={gt`Event name`}
                  placeholder={gt`event (message)`}
                  value={eventName}
                  onChange={(input) => setEventName(input.currentTarget.value)}
                />
                <Input
                  aria-label={gt`Event prompt`}
                  placeholder={gt`What should the bot do?`}
                  value={eventPrompt}
                  onChange={(input) => setEventPrompt(input.currentTarget.value)}
                />
                <Input
                  aria-label={gt`Event target`}
                  placeholder={gt`repo or channel`}
                  value={eventTarget}
                  onChange={(input) => setEventTarget(input.currentTarget.value)}
                />
                <Button
                  size="sm"
                  disabled={eventSource.trim() === "" || eventName.trim() === ""}
                  onClick={() => void addCustomEvent()}
                >
                  {gt`Add event trigger`}
                </Button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
