import { useAtomValue } from "@effect/atom-react";
import { botItemStatusLabels, localizeBotTemplate } from "@t3tools/client-runtime/state/bots";
import { roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import type { BotCreateInput, BotCreateTrigger } from "@t3tools/contracts/bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createModelSelection } from "@t3tools/shared/model";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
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
} from "../../state/bots";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { RoomGlyph } from "../rooms/RoomGlyph";

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function BotsRouteScreen() {
  const gt = useGT();
  const environments = useWorkspaceEnvironments();
  const connected = environments.filter(
    (environment) => environment.isEnabled && environment.connectionState === "connected",
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const first = connected[0];
  if (first === undefined) {
    return (
      <SettingsScreen title={gt`Bots`}>
        <View className="flex-1 items-center justify-center bg-screen p-6">
          <AppText className="text-center text-foreground-muted">
            {gt`Connect an environment to use bots.`}
          </AppText>
        </View>
      </SettingsScreen>
    );
  }
  const environmentId: EnvironmentId =
    connected.find((environment) => environment.environmentId === selectedEnvironmentId)
      ?.environmentId ?? first.environmentId;
  return (
    <SettingsScreen title={gt`Bots`}>
      <Bots
        key={environmentId}
        environmentId={environmentId}
        environments={connected.map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
        }))}
        onSelectEnvironment={setSelectedEnvironmentId}
      />
    </SettingsScreen>
  );
}

function Bots({
  environmentId,
  environments,
  onSelectEnvironment,
}: {
  readonly environmentId: EnvironmentId;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const botsQuery = useEnvironmentQuery(botsList({ environmentId, input: {} }));
  const templatesQuery = useEnvironmentQuery(botTemplates({ environmentId, input: {} }));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.filter(
      (provider) => provider.enabled && provider.installed && provider.models.length > 0,
    ) ?? [];
  const provider = providers[0];
  const model = provider?.models.find((item) => item.isDefault)?.slug ?? provider?.models[0]?.slug;
  const bots = botsQuery.data?.bots ?? [];
  const templates = (templatesQuery.data?.templates ?? []).map((item) =>
    localizeBotTemplate(item, m),
  );

  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const selected = bots.find((bot) => bot.id === selectedBotId) ?? bots[0] ?? null;
  const detail = useEnvironmentQuery(
    selected === null ? null : botDetail({ environmentId, input: { botId: selected.id } }),
  );
  const bot = detail.data ?? null;
  const itemsQuery = useEnvironmentQuery(
    selected === null ? null : botItems({ environmentId, input: { botId: selected.id } }),
  );
  const triggersQuery = useEnvironmentQuery(
    selected === null ? null : botTriggers({ environmentId, input: { botId: selected.id } }),
  );
  const connectorsQuery = useEnvironmentQuery(
    selected === null ? null : botConnectors({ environmentId, input: { botId: selected.id } }),
  );
  const suggestionsQuery = useEnvironmentQuery(
    selected === null ? null : botSuggestions({ environmentId, input: { botId: selected.id } }),
  );
  const items = itemsQuery.data?.items ?? [];
  const triggers = triggersQuery.data?.triggers ?? [];
  const connectors = connectorsQuery.data?.connectors ?? [];
  const suggestions = suggestionsQuery.data?.suggestions ?? [];

  const create = useAtomCommand(createBot);
  const update = useAtomCommand(updateBot);
  const chat = useAtomCommand(chatWithBot);
  const answer = useAtomCommand(answerBotItem);
  const setTriggerEnabled = useAtomCommand(setBotTriggerEnabled);
  const addConnector = useAtomCommand(createBotConnector);
  const removeConnector = useAtomCommand(deleteBotConnector);
  const authorizeConnector = useAtomCommand(authorizeBotConnector);
  const saveConnectorTargets = useAtomCommand(setBotConnectorTargets);
  const suggestionAction = useAtomCommand(botSuggestionAction);
  const maintenance = useAtomCommand(runBotMaintenance);

  const [creating, setCreating] = useState(bots.length === 0);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [triggerMode, setTriggerMode] = useState<"default" | "manual" | "custom">("default");
  const [customRows, setCustomRows] = useState<
    Record<string, { readonly include: boolean; readonly enabled: boolean; readonly cron: string }>
  >({});
  const [customCron, setCustomCron] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [chatText, setChatText] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [connectorKind, setConnectorKind] = useState("webhook");
  const [connectorTargets, setConnectorTargets] = useState<Record<string, string>>({});
  const [connectorMessage, setConnectorMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const template = templates.find((item) => item.id === templateId);
  const refresh = () => {
    if (selected === null) return;
    itemsQuery.refresh();
    triggersQuery.refresh();
    connectorsQuery.refresh();
    suggestionsQuery.refresh();
  };
  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const submit = () =>
    run(async () => {
      if (provider === undefined || model === undefined || name.trim() === "") return;
      let triggers: BotCreateTrigger[] | undefined;
      if (triggerMode === "manual") triggers = [];
      if (triggerMode === "custom") {
        triggers = [];
        for (const schedule of template?.schedules ?? []) {
          const row = customRows[schedule.id] ?? {
            include: true,
            enabled: false,
            cron: schedule.cron,
          };
          if (!row.include) continue;
          triggers.push({
            kind: "schedule",
            templateScheduleId: schedule.id,
            cron: row.cron.trim() || schedule.cron,
            enabled: row.enabled,
          });
        }
        if (customCron.trim() !== "" && customPrompt.trim() !== "") {
          triggers.push({
            kind: "schedule",
            cron: customCron.trim(),
            prompt: customPrompt.trim(),
            what: "Custom schedule",
            enabled: false,
          });
        }
      }
      const input: BotCreateInput = {
        name: name.trim(),
        ...(templateId === "" ? {} : { templateId }),
        providerInstanceId: provider.instanceId,
        modelSelection: createModelSelection(provider.instanceId, model),
        runtimeMode: "approval-required",
        interactionMode: "default",
        ...(triggers === undefined ? {} : { triggers }),
      };
      const result = await create({ environmentId, input });
      if (result._tag !== "Success") throw result.cause;
      botsQuery.refresh();
      setSelectedBotId(result.value.id);
      setCreating(false);
      setName("");
      setTemplateId("");
      setTriggerMode("default");
      setCustomRows({});
      setCustomCron("");
      setCustomPrompt("");
    });

  return (
    <ScrollView
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 p-4"
      contentInsetAdjustmentBehavior="automatic"
    >
      {environments.length > 1 ? (
        <View className="flex-row flex-wrap gap-2">
          {environments.map((environment) => (
            <Button
              key={environment.environmentId}
              size="compact"
              tone={environment.environmentId === environmentId ? "primary" : "secondary"}
              label={environment.label}
              onPress={() => onSelectEnvironment(environment.environmentId)}
            />
          ))}
        </View>
      ) : null}
      {error === null ? null : (
        <AppText accessibilityRole="alert" className="text-destructive">
          {error}
        </AppText>
      )}
      <View className="flex-row items-center justify-between gap-2">
        <AppText className="text-lg font-t3-semibold">{gt`Bots`}</AppText>
        <Button
          size="compact"
          label={creating ? gt`Cancel` : gt`New bot`}
          onPress={() => setCreating((value) => !value)}
        />
      </View>

      {creating ? (
        <View className="gap-3 rounded-xl border border-border p-4">
          <TextInput
            accessibilityLabel={gt`Name`}
            className="rounded-lg border border-border px-3 py-2 text-foreground"
            placeholder={gt`Bot name`}
            value={name}
            onChangeText={setName}
          />
          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              tone={templateId === "" ? "primary" : "secondary"}
              label={gt`Blank bot`}
              onPress={() => setTemplateId("")}
            />
            {templates.map((item) => (
              <Button
                key={item.id}
                size="compact"
                tone={templateId === item.id ? "primary" : "secondary"}
                label={item.name}
                onPress={() => setTemplateId(item.id)}
              />
            ))}
          </View>
          {template === undefined ? null : (
            <View className="gap-1 rounded-lg bg-subtle p-3">
              <AppText className="text-foreground">{template.line}</AppText>
              <AppText className="text-xs text-foreground-muted">{template.firstChat}</AppText>
            </View>
          )}
          <View className="gap-2">
            <AppText className="font-t3-medium">{gt`Trigger timing`}</AppText>
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="compact"
                tone={triggerMode === "default" ? "primary" : "secondary"}
                label={gt`Default (like Orca)`}
                onPress={() => setTriggerMode("default")}
              />
              <Button
                size="compact"
                tone={triggerMode === "manual" ? "primary" : "secondary"}
                label={gt`Manual only`}
                onPress={() => setTriggerMode("manual")}
              />
              <Button
                size="compact"
                tone={triggerMode === "custom" ? "primary" : "secondary"}
                label={gt`Custom`}
                onPress={() => setTriggerMode("custom")}
              />
            </View>
            <AppText className="text-xs text-foreground-muted">
              {gt`Default matches Orca: template schedules start turned off, and event automations are suggested in the first chat.`}
            </AppText>
          </View>
          {triggerMode === "custom" ? (
            <View className="gap-2">
              {(template?.schedules ?? []).map((schedule) => {
                const row = customRows[schedule.id] ?? {
                  include: true,
                  enabled: false,
                  cron: schedule.cron,
                };
                const setRow = (next: typeof row) =>
                  setCustomRows((current) => ({ ...current, [schedule.id]: next }));
                return (
                  <View key={schedule.id} className="gap-2 rounded-lg border border-border p-3">
                    <AppText>
                      {schedule.what} ({schedule.when})
                    </AppText>
                    <TextInput
                      accessibilityLabel={gt`Cron`}
                      className="rounded-lg border border-border px-3 py-2 text-foreground"
                      value={row.cron}
                      onChangeText={(cron) => setRow({ ...row, cron })}
                    />
                    <View className="flex-row gap-2">
                      <Button
                        size="compact"
                        tone={row.include ? "primary" : "secondary"}
                        label={gt`Add`}
                        onPress={() => setRow({ ...row, include: !row.include })}
                      />
                      <Button
                        size="compact"
                        tone={row.enabled ? "primary" : "secondary"}
                        label={gt`Enable now`}
                        onPress={() => setRow({ ...row, enabled: !row.enabled })}
                      />
                    </View>
                  </View>
                );
              })}
              <TextInput
                accessibilityLabel={gt`Custom cron`}
                className="rounded-lg border border-border px-3 py-2 text-foreground"
                placeholder="0 9 * * 1-5"
                value={customCron}
                onChangeText={setCustomCron}
              />
              <TextInput
                accessibilityLabel={gt`Custom prompt`}
                className="rounded-lg border border-border px-3 py-2 text-foreground"
                placeholder={gt`What should it do?`}
                value={customPrompt}
                onChangeText={setCustomPrompt}
              />
            </View>
          ) : null}
          <Button
            tone="primary"
            label={gt`Create bot`}
            disabled={provider === undefined || model === undefined || name.trim() === ""}
            onPress={() => void submit()}
          />
        </View>
      ) : null}

      {bots.map((entry) => (
        <Pressable
          key={entry.id}
          accessibilityRole="button"
          className={`flex-row items-center gap-2 rounded-xl border p-3 ${
            entry.id === selected?.id ? "border-foreground/40 bg-subtle" : "border-border"
          }`}
          onPress={() => {
            setSelectedBotId(entry.id);
            setCreating(false);
          }}
        >
          <RoomGlyph name={coreName(entry.name)} accentColor={entry.accentColor} />
          <View className="min-w-0 flex-1">
            <AppText className="font-t3-semibold">{entry.name}</AppText>
            <AppText className="text-xs text-foreground-muted">
              {entry.paused ? gt`Paused` : entry.description || gt`Idle`}
            </AppText>
          </View>
        </Pressable>
      ))}

      {selected === null || bot === null ? null : (
        <View className="gap-4">
          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              label={bot.paused ? gt`Resume` : gt`Pause`}
              onPress={() =>
                void run(async () => {
                  const result = await update({
                    environmentId,
                    input: { botId: bot.id, paused: !bot.paused },
                  });
                  if (result._tag !== "Success") throw result.cause;
                  botsQuery.refresh();
                })
              }
            />
            <Button
              size="compact"
              label={gt`Open Home Chat`}
              onPress={() =>
                navigation.navigate({
                  name: "Thread",
                  params: {
                    environmentId,
                    threadId: bot.homeThreadId,
                    title: bot.name,
                    subtitle: gt`Bot Home Chat`,
                  },
                } as never)
              }
            />
            <Button
              size="compact"
              tone="secondary"
              label={gt`Look around now`}
              disabled={bot.paused}
              onPress={() =>
                void run(async () => {
                  const result = await maintenance({
                    environmentId,
                    input: { botId: bot.id, kind: "look_around" },
                  });
                  if (result._tag !== "Success") throw result.cause;
                })
              }
            />
            <Button
              size="compact"
              tone="secondary"
              label={gt`Tidy memory now`}
              disabled={bot.paused}
              onPress={() =>
                void run(async () => {
                  const result = await maintenance({
                    environmentId,
                    input: { botId: bot.id, kind: "tidy" },
                  });
                  if (result._tag !== "Success") throw result.cause;
                })
              }
            />
          </View>

          <View className="gap-2 rounded-xl border border-border p-4">
            <AppText className="font-t3-semibold">{gt`Home Chat`}</AppText>
            <TextInput
              accessibilityLabel={gt`Message`}
              className="rounded-lg border border-border px-3 py-2 text-foreground"
              placeholder={gt`Message this bot`}
              value={chatText}
              onChangeText={setChatText}
            />
            <Button
              size="compact"
              tone="primary"
              label={gt`Send`}
              disabled={bot.paused || chatText.trim() === ""}
              onPress={() =>
                void run(async () => {
                  const text = chatText.trim();
                  setChatText("");
                  const result = await chat({ environmentId, input: { botId: bot.id, text } });
                  if (result._tag !== "Success") throw result.cause;
                })
              }
            />
          </View>

          <View className="gap-2 rounded-xl border border-border p-4">
            <AppText className="font-t3-semibold">{gt`Items`}</AppText>
            {items.length === 0 ? (
              <AppText className="text-xs text-foreground-muted">{gt`No open items.`}</AppText>
            ) : (
              items.map((item) => (
                <View key={item.id} className="gap-1 rounded-lg border border-border p-3">
                  <View className="flex-row items-center justify-between gap-2">
                    <AppText className="font-t3-medium">{item.title}</AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {m(botItemStatusLabels[item.status])}
                    </AppText>
                  </View>
                  {item.note === "" ? null : (
                    <AppText className="text-xs text-foreground-muted">{item.note}</AppText>
                  )}
                  {item.ask === undefined ? null : (
                    <View className="gap-1">
                      <AppText>{item.ask.question}</AppText>
                      <TextInput
                        accessibilityLabel={gt`Answer`}
                        className="rounded-lg border border-border px-3 py-2 text-foreground"
                        placeholder={gt`Your answer`}
                        value={answers[item.id] ?? ""}
                        onChangeText={(value) =>
                          setAnswers((current) => ({ ...current, [item.id]: value }))
                        }
                      />
                      <Button
                        size="compact"
                        label={gt`Answer`}
                        onPress={() =>
                          void run(async () => {
                            const text = (answers[item.id] ?? "").trim();
                            if (text === "") return;
                            const result = await answer({
                              environmentId,
                              input: {
                                botId: bot.id,
                                itemId: item.id,
                                answer: text,
                                expectedVersion: item.version,
                              },
                            });
                            if (result._tag !== "Success") throw result.cause;
                            setAnswers((current) => ({ ...current, [item.id]: "" }));
                            refresh();
                          })
                        }
                      />
                    </View>
                  )}
                </View>
              ))
            )}
          </View>

          {suggestions.length === 0 ? null : (
            <View className="gap-2 rounded-xl border border-border p-4">
              <AppText className="font-t3-semibold">{gt`Suggestions`}</AppText>
              {suggestions.map((suggestion) => (
                <View key={suggestion.id} className="gap-1 rounded-lg border border-border p-3">
                  <AppText className="font-t3-medium">{suggestion.title}</AppText>
                  {suggestion.why === "" ? null : (
                    <AppText className="text-xs text-foreground-muted">{suggestion.why}</AppText>
                  )}
                  <View className="flex-row gap-2">
                    <Button
                      size="compact"
                      label={gt`Start`}
                      onPress={() =>
                        void run(async () => {
                          const result = await suggestionAction({
                            environmentId,
                            input: { botId: bot.id, suggestionId: suggestion.id, action: "start" },
                          });
                          if (result._tag !== "Success") throw result.cause;
                          refresh();
                        })
                      }
                    />
                    <Button
                      size="compact"
                      tone="secondary"
                      label={gt`Dismiss`}
                      onPress={() =>
                        void run(async () => {
                          const result = await suggestionAction({
                            environmentId,
                            input: {
                              botId: bot.id,
                              suggestionId: suggestion.id,
                              action: "dismiss",
                            },
                          });
                          if (result._tag !== "Success") throw result.cause;
                          refresh();
                        })
                      }
                    />
                  </View>
                </View>
              ))}
            </View>
          )}

          <View className="gap-2 rounded-xl border border-border p-4">
            <AppText className="font-t3-semibold">{gt`Triggers`}</AppText>
            {triggers.length === 0 ? (
              <AppText className="text-xs text-foreground-muted">{gt`No triggers.`}</AppText>
            ) : (
              triggers.map((trigger) => (
                <View key={trigger.id} className="gap-1 rounded-lg border border-border p-3">
                  <AppText className="font-t3-medium">{trigger.title}</AppText>
                  <AppText className="text-xs text-foreground-muted">
                    {trigger.kind === "event"
                      ? `${trigger.source ?? ""}.${trigger.event ?? ""}`
                      : (trigger.cron ?? gt`Schedule`)}{" "}
                    · {trigger.enabled ? gt`Enabled` : gt`Off`}
                  </AppText>
                  <Button
                    size="compact"
                    tone="secondary"
                    label={trigger.enabled ? gt`Turn off` : gt`Turn on`}
                    onPress={() =>
                      void run(async () => {
                        const result = await setTriggerEnabled({
                          environmentId,
                          input: {
                            botId: bot.id,
                            triggerId: trigger.id,
                            enabled: !trigger.enabled,
                          },
                        });
                        if (result._tag !== "Success") throw result.cause;
                        refresh();
                      })
                    }
                  />
                </View>
              ))
            )}
          </View>

          <View className="gap-2 rounded-xl border border-border p-4">
            <AppText className="font-t3-semibold">{gt`Connectors`}</AppText>
            {connectorMessage === null ? null : (
              <AppText className="text-xs text-foreground-muted">{connectorMessage}</AppText>
            )}
            {connectors.length === 0 ? (
              <AppText className="text-xs text-foreground-muted">{gt`No connectors yet.`}</AppText>
            ) : (
              connectors.map((connector) => {
                const targetDraft =
                  connectorTargets[connector.id] ?? (connector.targets ?? []).join(", ");
                return (
                  <View key={connector.id} className="gap-1 rounded-lg border border-border p-3">
                    <AppText className="font-t3-medium">
                      {connector.label} ({connector.kind}) · {connector.authStatus ?? "relay"}
                      {connector.accountLabel === undefined ? "" : ` · ${connector.accountLabel}`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">{connector.path}</AppText>
                    {connector.lastError === undefined ? null : (
                      <AppText className="text-xs text-destructive">{connector.lastError}</AppText>
                    )}
                    <TextInput
                      accessibilityLabel={gt`Targets`}
                      className="rounded-lg border border-border px-3 py-2 text-foreground"
                      placeholder={gt`repos, teams, channels or calendars`}
                      value={targetDraft}
                      onChangeText={(value) =>
                        setConnectorTargets((current) => ({
                          ...current,
                          [connector.id]: value,
                        }))
                      }
                    />
                    <View className="flex-row flex-wrap gap-2">
                      <Button
                        size="compact"
                        tone="secondary"
                        label={gt`Save targets`}
                        onPress={() =>
                          void run(async () => {
                            const targets = targetDraft
                              .split(/[\n,]/u)
                              .map((item) => item.trim())
                              .filter((item) => item.length > 0);
                            const result = await saveConnectorTargets({
                              environmentId,
                              input: { botId: bot.id, connectorId: connector.id, targets },
                            });
                            if (result._tag !== "Success") throw result.cause;
                            refresh();
                          })
                        }
                      />
                      <Button
                        size="compact"
                        label={gt`Authorize`}
                        onPress={() =>
                          void run(async () => {
                            const result = await authorizeConnector({
                              environmentId,
                              input: { botId: bot.id, connectorId: connector.id },
                            });
                            if (result._tag !== "Success") throw result.cause;
                            const value = result.value;
                            if (value.authorizationUrl !== undefined) {
                              void Linking.openURL(value.authorizationUrl);
                            }
                            setConnectorMessage(
                              value.setupHint?.detail ??
                                value.message ??
                                (value.status === "connected" ? gt`Connected.` : null),
                            );
                            refresh();
                          })
                        }
                      />
                      <Button
                        size="compact"
                        tone="secondary"
                        label={gt`Remove`}
                        onPress={() =>
                          void run(async () => {
                            const result = await removeConnector({
                              environmentId,
                              input: { botId: bot.id, connectorId: connector.id },
                            });
                            if (result._tag !== "Success") throw result.cause;
                            refresh();
                          })
                        }
                      />
                    </View>
                  </View>
                );
              })
            )}
            <View className="flex-row flex-wrap gap-2">
              {["webhook", "slack", "linear", "github", "google"].map((kind) => (
                <Button
                  key={kind}
                  size="compact"
                  tone={connectorKind === kind ? "primary" : "secondary"}
                  label={kind}
                  onPress={() => setConnectorKind(kind)}
                />
              ))}
            </View>
            <Button
              size="compact"
              label={gt`Add connector`}
              onPress={() =>
                void run(async () => {
                  const result = await addConnector({
                    environmentId,
                    input: { botId: bot.id, kind: connectorKind as never },
                  });
                  if (result._tag !== "Success") throw result.cause;
                  refresh();
                })
              }
            />
          </View>
        </View>
      )}
    </ScrollView>
  );
}

function coreName(name: string): string {
  return roomGlyphLabel(name);
}
