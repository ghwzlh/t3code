import { useAtomValue } from "@effect/atom-react";
import { botItemStatusLabels, localizeBotTemplate } from "@t3tools/client-runtime/state/bots";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { BotCreateInput, BotCreateTrigger, BotId } from "@t3tools/contracts/bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createModelSelection } from "@t3tools/shared/model";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { useSettingsScopeFilter } from "../settings/EnvironmentPicker.tsx";
import {
  answerBotItem,
  authorizeBotConnector,
  botConnectors,
  botDetail,
  botItems,
  botSuggestions,
  botTemplates,
  botTriggers,
  botsList,
  botSuggestionAction,
  chatWithBot,
  createBot,
  createBotConnector,
  deleteBotConnector,
  runBotMaintenance,
  setBotConnectorTargets,
  setBotTriggerEnabled,
  updateBot,
} from "../../state/bots.ts";
import { t3Platform } from "../../platform/native.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

const emptyBot = Atom.make(AsyncResult.initial<never, never>(false));

export function BotsScreen() {
  const m = useMessages();
  const theme = useTheme();
  const { selectedTargets } = useSettingsScopeFilter();
  const selectedEnvironmentId = selectedTargets[0]?.environmentId;
  if (selectedEnvironmentId === undefined) {
    return (
      <View layout={{ padding: 20 }}>
        <Text fontSize={16} color={theme.muted}>
          {m(msg("Select an environment in Settings to use bots."))}
        </Text>
      </View>
    );
  }
  return <Bots key={selectedEnvironmentId} environmentId={selectedEnvironmentId} />;
}

function Bots({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const bots = useAtomValue(botsList({ environmentId, input: {} }));
  const templates = useAtomValue(botTemplates({ environmentId, input: {} }));
  const provider = useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.find(
    (item) => item.enabled && item.installed && item.models.length > 0,
  );
  const model = provider?.models.find((item) => item.isDefault)?.slug ?? provider?.models[0]?.slug;
  const list = AsyncResult.getOrElse(bots, () => ({ bots: [] as const })).bots;
  const templateList = AsyncResult.getOrElse(templates, () => ({
    templates: [] as const,
  })).templates.map((item) => localizeBotTemplate(item, m));
  const [selectedBotId, setSelectedBotId] = useState<BotId | null>(null);
  const selectedId = selectedBotId ?? list[0]?.id ?? null;
  const detail = useAtomValue(
    selectedId === null ? emptyBot : botDetail({ environmentId, input: { botId: selectedId } }),
  );
  const items = useAtomValue(
    selectedId === null ? emptyBot : botItems({ environmentId, input: { botId: selectedId } }),
  );
  const triggers = useAtomValue(
    selectedId === null ? emptyBot : botTriggers({ environmentId, input: { botId: selectedId } }),
  );
  const connectors = useAtomValue(
    selectedId === null ? emptyBot : botConnectors({ environmentId, input: { botId: selectedId } }),
  );
  const suggestions = useAtomValue(
    selectedId === null
      ? emptyBot
      : botSuggestions({ environmentId, input: { botId: selectedId } }),
  );
  const bot = AsyncResult.getOrElse(detail, () => null);
  const itemList = AsyncResult.getOrElse(items, () => ({
    items: [] as const,
    events: [] as const,
  })).items;
  const triggerList = AsyncResult.getOrElse(triggers, () => ({ triggers: [] as const })).triggers;
  const connectorList = AsyncResult.getOrElse(connectors, () => ({
    connectors: [] as const,
  })).connectors;
  const suggestionList = AsyncResult.getOrElse(suggestions, () => ({
    suggestions: [] as const,
  })).suggestions;

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [triggerMode, setTriggerMode] = useState<"default" | "manual" | "custom">("default");
  const [customEnabled, setCustomEnabled] = useState(true);
  const [chatText, setChatText] = useState("");
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [connectorKind, setConnectorKind] = useState("webhook");
  const [connectorTargets, setConnectorTargets] = useState<Record<string, string>>({});
  const [connectorMessage, setConnectorMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const template = templateList.find((item) => item.id === templateId);
  const refresh = (botId: BotId) => {
    appAtomRegistry.refresh(botsList({ environmentId, input: {} }));
    appAtomRegistry.refresh(botItems({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botTriggers({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botConnectors({ environmentId, input: { botId } }));
    appAtomRegistry.refresh(botSuggestions({ environmentId, input: { botId } }));
  };
  const run = async (label: string, action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    void label;
  };

  const submit = () =>
    run("create bot", async () => {
      if (!provider || !model || name.trim() === "") return;
      let triggerInputs: BotCreateTrigger[] | undefined;
      if (triggerMode === "manual") triggerInputs = [];
      if (triggerMode === "custom") {
        triggerInputs = (template?.schedules ?? []).map((schedule) => ({
          kind: "schedule" as const,
          templateScheduleId: schedule.id,
          enabled: customEnabled,
        }));
      }
      const input: BotCreateInput = {
        name: name.trim(),
        ...(templateId === "" ? {} : { templateId }),
        providerInstanceId: provider.instanceId,
        modelSelection: createModelSelection(provider.instanceId, model),
        runtimeMode: "approval-required",
        interactionMode: "default",
        ...(triggerInputs === undefined ? {} : { triggers: triggerInputs }),
      };
      const result = await runAtomCommand(
        appAtomRegistry,
        createBot,
        { environmentId, input },
        { label: "create bot" },
      );
      if (result._tag !== "Success") throw result.cause;
      appAtomRegistry.refresh(botsList({ environmentId, input: {} }));
      setSelectedBotId(result.value.id);
      setCreating(false);
      setName("");
      setTemplateId("");
      setTriggerMode("default");
    });

  return (
    <ScrollPage gap={16} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      {error === null ? null : (
        <Text fontSize={13} color="#dc2626">
          {error}
        </Text>
      )}
      <GroupedSection title={m(msg("Bots"))}>
        <Button
          label={creating ? m(msg("Cancel")) : m(msg("New bot"))}
          compact
          onPress={() => setCreating((value) => !value)}
        />
        {list.map((entry) => (
          <Button
            key={entry.id}
            label={entry.paused ? `${entry.name} · ${m(msg("Paused"))}` : entry.name}
            tone={entry.id === selectedId ? "primary" : "secondary"}
            onPress={() => {
              setSelectedBotId(entry.id);
              setCreating(false);
            }}
          />
        ))}
      </GroupedSection>

      {creating ? (
        <GroupedSection title={m(msg("Create a bot"))}>
          <TextInput
            placeholder={m(msg("Name"))}
            onTextChanged={(change) => setName(change.text)}
            layout={{ minHeight: 36, margin: 16 }}
          />
          <Button
            label={m(msg("Blank bot"))}
            compact
            tone={templateId === "" ? "primary" : "secondary"}
            onPress={() => setTemplateId("")}
          />
          {templateList.map((item) => (
            <Button
              key={item.id}
              label={item.name}
              compact
              tone={templateId === item.id ? "primary" : "secondary"}
              onPress={() => setTemplateId(item.id)}
            />
          ))}
          {template === undefined ? null : (
            <Text fontSize={13} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
              {`${template.line} ${template.firstChat}`}
            </Text>
          )}
          <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16 }}>
            <Button
              label={m(msg("Default (like Orca)"))}
              compact
              tone={triggerMode === "default" ? "primary" : "secondary"}
              onPress={() => setTriggerMode("default")}
            />
            <Button
              label={m(msg("Manual only"))}
              compact
              tone={triggerMode === "manual" ? "primary" : "secondary"}
              onPress={() => setTriggerMode("manual")}
            />
            <Button
              label={m(msg("Custom"))}
              compact
              tone={triggerMode === "custom" ? "primary" : "secondary"}
              onPress={() => setTriggerMode("custom")}
            />
          </View>
          {triggerMode === "custom" ? (
            <View layout={{ paddingHorizontal: 16, gap: 8 }}>
              <Text fontSize={13} color="#6b7280">
                {m(msg("Template schedules will be created with their default cron expression."))}
              </Text>
              <Button
                label={
                  customEnabled
                    ? m(msg("Enable schedules now"))
                    : m(msg("Create schedules turned off"))
                }
                compact
                tone={customEnabled ? "primary" : "secondary"}
                onPress={() => setCustomEnabled((value) => !value)}
              />
              {(template?.schedules ?? []).map((schedule) => (
                <Text key={schedule.id} fontSize={13}>
                  {`${schedule.what} (${schedule.when})`}
                </Text>
              ))}
            </View>
          ) : null}
          <Button
            label={m(msg("Create bot"))}
            tone="primary"
            disabled={!provider || !model || name.trim() === ""}
            onPress={() => void submit()}
          />
        </GroupedSection>
      ) : null}

      {bot === null ? null : (
        <>
          <GroupedSection title={bot.name}>
            <View
              layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16 }}
            >
              <Button
                label={bot.paused ? m(msg("Resume")) : m(msg("Pause"))}
                compact
                onPress={() =>
                  void run("pause", async () => {
                    const result = await runAtomCommand(
                      appAtomRegistry,
                      updateBot,
                      { environmentId, input: { botId: bot.id, paused: !bot.paused } },
                      { label: "update bot" },
                    );
                    if (result._tag !== "Success") throw result.cause;
                    refresh(bot.id);
                  })
                }
              />
              <Button
                label={m(msg("Look around now"))}
                compact
                disabled={bot.paused}
                onPress={() =>
                  void run("look around", async () => {
                    const result = await runAtomCommand(
                      appAtomRegistry,
                      runBotMaintenance,
                      { environmentId, input: { botId: bot.id, kind: "look_around" } },
                      { label: "run look around" },
                    );
                    if (result._tag !== "Success") throw result.cause;
                  })
                }
              />
              <Button
                label={m(msg("Tidy memory now"))}
                compact
                disabled={bot.paused}
                onPress={() =>
                  void run("tidy", async () => {
                    const result = await runAtomCommand(
                      appAtomRegistry,
                      runBotMaintenance,
                      { environmentId, input: { botId: bot.id, kind: "tidy" } },
                      { label: "run tidy memory" },
                    );
                    if (result._tag !== "Success") throw result.cause;
                  })
                }
              />
            </View>
            {bot.setup.template === undefined ? null : (
              <Text fontSize={13} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
                {`${m(msg("Template"))}: ${bot.setup.template}`}
              </Text>
            )}
            <TextInput
              key={`chat-${bot.id}`}
              placeholder={m(msg("Message this bot"))}
              onTextChanged={(change) => setChatText(change.text)}
              layout={{ minHeight: 36, margin: 16 }}
            />
            <Button
              label={m(msg("Send"))}
              tone="primary"
              compact
              disabled={bot.paused}
              onPress={() =>
                void run("chat", async () => {
                  if (chatText.trim() === "") return;
                  const result = await runAtomCommand(
                    appAtomRegistry,
                    chatWithBot,
                    { environmentId, input: { botId: bot.id, text: chatText.trim() } },
                    { label: "send bot message" },
                  );
                  if (result._tag !== "Success") throw result.cause;
                  setChatText("");
                })
              }
            />
          </GroupedSection>

          <GroupedSection title={m(msg("Items"))}>
            {itemList.length === 0 ? (
              <Text fontSize={13} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
                {m(msg("No open items."))}
              </Text>
            ) : (
              itemList.map((item) => (
                <View key={item.id} layout={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}>
                  <Text fontSize={15} fontWeight="medium">
                    {`${item.title} · ${m(botItemStatusLabels[item.status])}`}
                  </Text>
                  {item.note === "" ? null : (
                    <Text fontSize={13} color="#6b7280">
                      {item.note}
                    </Text>
                  )}
                  {item.ask === undefined ? null : (
                    <>
                      <Text fontSize={14}>{item.ask.question}</Text>
                      <TextInput
                        key={`answer-${item.id}-${item.version}`}
                        placeholder={m(msg("Your answer"))}
                        onTextChanged={(change) =>
                          setAnswerDrafts((current) => ({ ...current, [item.id]: change.text }))
                        }
                        layout={{ minHeight: 36 }}
                      />
                      <Button
                        label={m(msg("Answer"))}
                        compact
                        onPress={() =>
                          void run("answer", async () => {
                            const answer = (answerDrafts[item.id] ?? "").trim();
                            if (answer === "") return;
                            const result = await runAtomCommand(
                              appAtomRegistry,
                              answerBotItem,
                              {
                                environmentId,
                                input: {
                                  botId: bot.id,
                                  itemId: item.id,
                                  answer,
                                  expectedVersion: item.version,
                                },
                              },
                              { label: "answer bot item" },
                            );
                            if (result._tag !== "Success") throw result.cause;
                            setAnswerDrafts((current) => ({ ...current, [item.id]: "" }));
                            refresh(bot.id);
                          })
                        }
                      />
                    </>
                  )}
                </View>
              ))
            )}
          </GroupedSection>

          {suggestionList.length === 0 ? null : (
            <GroupedSection title={m(msg("Suggestions"))}>
              {suggestionList.map((suggestion) => (
                <View
                  key={suggestion.id}
                  layout={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}
                >
                  <Text fontSize={15} fontWeight="medium">
                    {suggestion.title}
                  </Text>
                  {suggestion.why === "" ? null : (
                    <Text fontSize={13} color="#6b7280">
                      {suggestion.why}
                    </Text>
                  )}
                  <View layout={{ flexDirection: "row", gap: 8 }}>
                    <Button
                      label={m(msg("Start"))}
                      compact
                      onPress={() =>
                        void run("start suggestion", async () => {
                          const result = await runAtomCommand(
                            appAtomRegistry,
                            botSuggestionAction,
                            {
                              environmentId,
                              input: {
                                botId: bot.id,
                                suggestionId: suggestion.id,
                                action: "start",
                              },
                            },
                            { label: "start suggestion" },
                          );
                          if (result._tag !== "Success") throw result.cause;
                          refresh(bot.id);
                        })
                      }
                    />
                    <Button
                      label={m(msg("Dismiss"))}
                      compact
                      tone="secondary"
                      onPress={() =>
                        void run("dismiss suggestion", async () => {
                          const result = await runAtomCommand(
                            appAtomRegistry,
                            botSuggestionAction,
                            {
                              environmentId,
                              input: {
                                botId: bot.id,
                                suggestionId: suggestion.id,
                                action: "dismiss",
                              },
                            },
                            { label: "dismiss suggestion" },
                          );
                          if (result._tag !== "Success") throw result.cause;
                          refresh(bot.id);
                        })
                      }
                    />
                  </View>
                </View>
              ))}
            </GroupedSection>
          )}

          <GroupedSection title={m(msg("Triggers"))}>
            {triggerList.length === 0 ? (
              <Text fontSize={13} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
                {m(msg("No triggers."))}
              </Text>
            ) : (
              triggerList.map((trigger) => (
                <View
                  key={trigger.id}
                  layout={{ paddingHorizontal: 16, paddingVertical: 6, gap: 4 }}
                >
                  <Text fontSize={14} fontWeight="medium">
                    {trigger.title}
                  </Text>
                  <Text fontSize={12} color="#6b7280">
                    {trigger.kind === "event"
                      ? `${trigger.source ?? ""}.${trigger.event ?? ""}`
                      : (trigger.cron ?? m(msg("Schedule")))}{" "}
                    · {trigger.enabled ? m(msg("Enabled")) : m(msg("Off"))}
                  </Text>
                  <Button
                    label={trigger.enabled ? m(msg("Turn off")) : m(msg("Turn on"))}
                    compact
                    onPress={() =>
                      void run("toggle trigger", async () => {
                        const result = await runAtomCommand(
                          appAtomRegistry,
                          setBotTriggerEnabled,
                          {
                            environmentId,
                            input: {
                              botId: bot.id,
                              triggerId: trigger.id,
                              enabled: !trigger.enabled,
                            },
                          },
                          { label: "toggle bot trigger" },
                        );
                        if (result._tag !== "Success") throw result.cause;
                        refresh(bot.id);
                      })
                    }
                  />
                </View>
              ))
            )}
          </GroupedSection>

          <GroupedSection title={m(msg("Connectors"))}>
            {connectorMessage === null ? null : (
              <Text fontSize={12} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
                {connectorMessage}
              </Text>
            )}
            {connectorList.length === 0 ? (
              <Text fontSize={13} color="#6b7280" layout={{ paddingHorizontal: 16 }}>
                {m(msg("No connectors yet."))}
              </Text>
            ) : (
              connectorList.map((connector) => {
                const targetDraft =
                  connectorTargets[connector.id] ?? (connector.targets ?? []).join(", ");
                return (
                  <View
                    key={connector.id}
                    layout={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}
                  >
                    <Text fontSize={14} fontWeight="medium">
                      {`${connector.label} (${connector.kind}) · ${connector.authStatus ?? "relay"}${
                        connector.accountLabel === undefined ? "" : ` · ${connector.accountLabel}`
                      }`}
                    </Text>
                    <Text fontSize={12} color="#6b7280">
                      {connector.path}
                    </Text>
                    {connector.lastError === undefined ? null : (
                      <Text fontSize={12} color="#dc2626">
                        {connector.lastError}
                      </Text>
                    )}
                    <TextInput
                      key={`targets-${connector.id}-${(connector.targets ?? []).length}`}
                      placeholder={m(msg("repos, teams, channels or calendars"))}
                      onTextChanged={(change) =>
                        setConnectorTargets((current) => ({
                          ...current,
                          [connector.id]: change.text,
                        }))
                      }
                      layout={{ minHeight: 36 }}
                    />
                    <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Button
                        label={m(msg("Save targets"))}
                        compact
                        onPress={() =>
                          void run("save targets", async () => {
                            const targets = targetDraft
                              .split(/[\n,]/u)
                              .map((item) => item.trim())
                              .filter((item) => item.length > 0);
                            const result = await runAtomCommand(
                              appAtomRegistry,
                              setBotConnectorTargets,
                              {
                                environmentId,
                                input: { botId: bot.id, connectorId: connector.id, targets },
                              },
                              { label: "set bot connector targets" },
                            );
                            if (result._tag !== "Success") throw result.cause;
                            refresh(bot.id);
                          })
                        }
                      />
                      <Button
                        label={m(msg("Authorize"))}
                        compact
                        tone="primary"
                        onPress={() =>
                          void run("authorize connector", async () => {
                            const result = await runAtomCommand(
                              appAtomRegistry,
                              authorizeBotConnector,
                              {
                                environmentId,
                                input: { botId: bot.id, connectorId: connector.id },
                              },
                              { label: "authorize bot connector" },
                            );
                            if (result._tag !== "Success") throw result.cause;
                            const value = result.value;
                            if (value.authorizationUrl !== undefined) {
                              void t3Platform().openURL(value.authorizationUrl);
                            }
                            setConnectorMessage(
                              value.setupHint?.detail ??
                                value.message ??
                                (value.status === "connected" ? m(msg("Connected.")) : null),
                            );
                            refresh(bot.id);
                          })
                        }
                      />
                      <Button
                        label={m(msg("Remove"))}
                        compact
                        tone="secondary"
                        onPress={() =>
                          void run("remove connector", async () => {
                            const result = await runAtomCommand(
                              appAtomRegistry,
                              deleteBotConnector,
                              {
                                environmentId,
                                input: { botId: bot.id, connectorId: connector.id },
                              },
                              { label: "delete bot connector" },
                            );
                            if (result._tag !== "Success") throw result.cause;
                            refresh(bot.id);
                          })
                        }
                      />
                    </View>
                  </View>
                );
              })
            )}
            <View
              layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16 }}
            >
              {["webhook", "slack", "linear", "github", "gitlab", "google", "lark"].map((kind) => (
                <Button
                  key={kind}
                  label={kind}
                  compact
                  tone={connectorKind === kind ? "primary" : "secondary"}
                  onPress={() => setConnectorKind(kind)}
                />
              ))}
            </View>
            <Button
              label={m(msg("Add connector"))}
              compact
              onPress={() =>
                void run("add connector", async () => {
                  const result = await runAtomCommand(
                    appAtomRegistry,
                    createBotConnector,
                    { environmentId, input: { botId: bot.id, kind: connectorKind as never } },
                    { label: "create bot connector" },
                  );
                  if (result._tag !== "Success") throw result.cause;
                  refresh(bot.id);
                })
              }
            />
          </GroupedSection>
        </>
      )}
    </ScrollPage>
  );
}
