import { pickModelSelection } from "@t3tools/shared/model";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { ROOM_ACCENT_COLORS, roomAccentHex, type RoomRole } from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerProvider } from "@t3tools/contracts/server";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { deleteRoomRole, roomRoles, saveRoomRole } from "../../state/rooms.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirm } from "../../ui/uikit.ts";
import { RoomGlyph } from "./RoomGlyph.tsx";

/** Settings → Agent roles → editor: a live preview above the fields it reflects. */
export function RoleEditorScreen() {
  const params = useRoute().params as SettingsRoutes["SettingsRoleEditor"];
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const { environmentId, roleId } = params;
  const rolesAtom = roomRoles({ environmentId, input: {} });
  const rolesResult = useAtomValue(rolesAtom);
  const refreshRoles = useAtomRefresh(rolesAtom);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const providers = (providersByEnvironment.get(environmentId) ?? []).filter(
    (provider) => provider.enabled && provider.installed && provider.models.length > 0,
  );
  const role =
    roleId === null
      ? undefined
      : AsyncResult.getOrElse(rolesResult, () => ({ roles: [] as const })).roles.find(
          (candidate) => candidate.id === roleId,
        );
  if (roleId !== null && role === undefined) {
    if (AsyncResult.isInitial(rolesResult)) {
      return (
        <View layout={{ padding: 20 }}>
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Loading…"))}
          </Text>
        </View>
      );
    }
    const loadError =
      rolesResult._tag === "Failure"
        ? (errorDisplayMessage(Cause.squash(rolesResult.cause), m) ??
          m(msg("The environment request failed.")))
        : m(msg("The environment request failed."));
    return (
      <View layout={{ padding: 20, gap: 12 }}>
        <Text fontSize={14} color={theme.muted}>
          {loadError}
        </Text>
        <View layout={{ flexDirection: "row", gap: 8 }}>
          <Button label={m(msg("Cancel"))} onPress={() => navigation.goBack()} />
          <Button tone="primary" label={m(msg("Retry"))} onPress={refreshRoles} />
        </View>
      </View>
    );
  }
  return (
    <RoleEditorForm
      key={role?.id ?? "new"}
      environmentId={environmentId}
      role={role}
      providers={providers}
    />
  );
}

function RoleEditorForm({
  environmentId,
  role,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly role: RoomRole | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const display = role && roomRoleDisplay(role, m);
  const [editedName, setName] = useState<string>();
  const name = editedName ?? display?.name ?? "";
  const [handle, setHandle] = useState(role?.handle ?? "");
  const [editedDescription, setDescription] = useState<string>();
  const description = editedDescription ?? display?.description ?? "";
  const [instructions, setInstructions] = useState(role?.instructions ?? "");
  const [accentColor, setAccentColor] = useState(role?.accentColor ?? "sage");
  const [providerInstanceId, setProviderInstanceId] = useState(
    role?.providerInstanceId ?? providers[0]?.instanceId ?? "",
  );
  const [model, setModel] = useState(
    role?.modelSelection.model ?? providers[0]?.models[0]?.slug ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider =
    providers.find((candidate) => candidate.instanceId === providerInstanceId) ?? providers[0];
  const selectedModel =
    provider?.models.some((candidate) => candidate.slug === model) === true
      ? model
      : (provider?.models[0]?.slug ?? "");
  const canSave = !saving && name.trim() !== "" && handle.trim() !== "" && provider !== undefined;

  const submit = async () => {
    if (!canSave || provider === undefined) return;
    setSaving(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      saveRoomRole,
      {
        environmentId,
        input: {
          ...(role ? { roleId: role.id } : {}),
          name: (editedName ?? role?.name ?? "").trim(),
          handle: handle.trim().toLowerCase(),
          description: editedDescription ?? role?.description ?? "",
          instructions,
          accentColor,
          providerInstanceId: provider.instanceId,
          modelSelection: pickModelSelection(
            role?.modelSelection,
            provider.instanceId,
            selectedModel,
          ),
          runtimeMode: role?.runtimeMode ?? "auto",
          interactionMode: role?.interactionMode ?? "default",
        },
      },
      { label: "save role" },
    );
    setSaving(false);
    if (result._tag === "Success") {
      navigation.goBack();
      return;
    }
    setError(
      errorDisplayMessage(Cause.squash(result.cause), m) ??
        m(msg("The environment request failed.")),
    );
  };

  const remove = async () => {
    if (!role || role.builtIn) return;
    const confirmed = await confirm({
      title: m(msg("Delete role")),
      message: m(msg("Existing room members keep their role snapshot.")),
      confirmText: m(msg("Delete")),
      destructive: true,
    });
    if (!confirmed) return;
    const result = await runAtomCommand(
      appAtomRegistry,
      deleteRoomRole,
      { environmentId, input: { roleId: role.id } },
      { label: "delete role" },
    );
    if (result._tag === "Success") navigation.goBack();
    else {
      setError(
        errorDisplayMessage(Cause.squash(result.cause), m) ??
          m(msg("The environment request failed.")),
      );
    }
  };

  return (
    <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <View
        layout={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}
        style={{ background: theme.card, cornerRadius: 16 }}
      >
        <RoomGlyph name={name.trim() || m(msg("Role"))} accentColor={accentColor} size={44} />
        <View layout={{ flex: 1, gap: 2 }}>
          <Text fontSize={16} fontWeight="semibold" color={theme.foreground} numberOfLines={1}>
            {name.trim() || m(msg("Untitled role"))}
          </Text>
          <Text fontSize={12} color={theme.muted} numberOfLines={1}>
            @{handle.trim() || "handle"}
          </Text>
          <Text fontSize={12} color={theme.muted} numberOfLines={2}>
            {description.trim() || m(msg("What this role is for."))}
          </Text>
          <Text fontSize={12} color={theme.muted} numberOfLines={1}>
            {provider?.instanceId ?? m(msg("No provider"))} · {selectedModel}
          </Text>
        </View>
      </View>

      <Text fontSize={13} color={theme.muted}>
        {m(msg("Accent"))}
      </Text>
      <View layout={{ flexDirection: "row", gap: 8 }}>
        {ROOM_ACCENT_COLORS.map((color) => (
          <Pressable key={color} onPress={() => setAccentColor(color)}>
            <View
              layout={{
                width: 28,
                height: 28,
                borderWidth: color === accentColor ? 3 : 0,
              }}
              style={{
                background: roomAccentHex(color),
                cornerRadius: 14,
                borderColor: "#ffffff",
              }}
            />
          </Pressable>
        ))}
      </View>

      <TextInput
        defaultValue={display?.name ?? ""}
        placeholder={m(msg("Name"))}
        onTextChanged={(change) => setName(change.text)}
        layout={{ minHeight: 32, margin: 16 }}
      />
      <TextInput
        defaultValue={role?.handle ?? ""}
        placeholder={m(msg("handle"))}
        onTextChanged={(change) => setHandle(change.text)}
        layout={{ minHeight: 32, margin: 16 }}
      />
      <TextInput
        multiline
        defaultValue={display?.description ?? ""}
        placeholder={m(msg("What this role is for."))}
        onTextChanged={(change) => setDescription(change.text)}
        layout={{ minHeight: 64, margin: 16 }}
      />
      <TextInput
        multiline
        defaultValue={role?.instructions ?? ""}
        placeholder={m(msg("What this role should do, and when to mention another member."))}
        onTextChanged={(change) => setInstructions(change.text)}
        layout={{ minHeight: 140, margin: 16 }}
      />

      <GroupedSection title={m(msg("Provider"))}>
        {providers.map((candidate) => (
          <Button
            key={candidate.instanceId}
            compact
            tone={candidate.instanceId === provider?.instanceId ? "primary" : "secondary"}
            label={candidate.displayName ?? candidate.instanceId}
            onPress={() => {
              setProviderInstanceId(candidate.instanceId);
              setModel(candidate.models[0]?.slug ?? "");
            }}
          />
        ))}
      </GroupedSection>
      {provider === undefined ? (
        <Text fontSize={13} color={theme.muted}>
          {m(msg("Connect a provider before saving a role."))}
        </Text>
      ) : (
        <GroupedSection title={m(msg("Model"))}>
          {provider.models.map((candidate) => (
            <Button
              key={candidate.slug}
              compact
              tone={candidate.slug === selectedModel ? "primary" : "secondary"}
              label={candidate.name}
              onPress={() => setModel(candidate.slug)}
            />
          ))}
        </GroupedSection>
      )}

      {error === null ? null : (
        <Text fontSize={13} color={theme.danger}>
          {error}
        </Text>
      )}

      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        {role && !role.builtIn ? (
          <Button tone="danger" label={m(msg("Delete"))} onPress={() => void remove()} />
        ) : (
          <View />
        )}
        <View layout={{ flexDirection: "row", gap: 8 }}>
          <Button label={m(msg("Cancel"))} onPress={() => navigation.goBack()} />
          <Button
            tone="primary"
            label={saving ? m(msg("Saving…")) : m(msg("Save role"))}
            disabled={!canSave}
            onPress={() => void submit()}
          />
        </View>
      </View>
    </ScrollPage>
  );
}
