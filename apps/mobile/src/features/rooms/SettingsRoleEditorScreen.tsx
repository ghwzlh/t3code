import { pickModelSelection } from "@t3tools/shared/model";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  ROOM_ACCENT_COLORS,
  roomAccentHex,
  type EnvironmentId,
  type RoomRole,
  type RoomRoleId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { deleteRoomRole, roomRoles, saveRoomRole } from "../../state/rooms";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { RoomGlyph } from "./RoomGlyph";

export type SettingsRoleEditorParams = {
  readonly environmentId: EnvironmentId;
  readonly roleId: RoomRoleId | null;
};

/** Settings → Agent roles → editor: fields on the left, live preview above them. */
export function SettingsRoleEditorScreen({ route }: StaticScreenProps<SettingsRoleEditorParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, roleId } = route.params;
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.filter(
      (provider) => provider.enabled && provider.installed && provider.models.length > 0,
    ) ?? [];
  const role =
    roleId === null
      ? undefined
      : rolesQuery.data?.roles.find((candidate) => candidate.id === roleId);
  if (roleId !== null && role === undefined) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-sheet p-6">
        <NativeStackScreenOptions options={{ title: gt`Edit role` }} />
        {rolesQuery.isPending ? (
          <AppText className="text-foreground-muted">{gt`Loading…`}</AppText>
        ) : (
          <>
            <AppText className="text-center text-foreground-muted">
              {rolesQuery.error ?? gt`The environment request failed.`}
            </AppText>
            <View className="flex-row gap-2">
              <Button label={gt`Cancel`} onPress={() => navigation.goBack()} />
              <Button tone="primary" label={gt`Retry`} onPress={rolesQuery.refresh} />
            </View>
          </>
        )}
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
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const save = useAtomCommand(saveRoomRole);
  const remove = useAtomCommand(deleteRoomRole);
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
    const input = {
      ...(role ? { roleId: role.id } : {}),
      name: (editedName ?? role?.name ?? "").trim(),
      handle: handle.trim().toLowerCase(),
      description: editedDescription ?? role?.description ?? "",
      instructions,
      accentColor,
      providerInstanceId: provider.instanceId,
      modelSelection: pickModelSelection(role?.modelSelection, provider.instanceId, selectedModel),
      runtimeMode: role?.runtimeMode ?? "auto",
      interactionMode: role?.interactionMode ?? "default",
    };
    try {
      const result = await save({ environmentId, input });
      if (result._tag === "Success") {
        setSaving(false);
        navigation.dispatch(StackActions.pop());
        return;
      }
      setError(
        errorDisplayMessage(Cause.squash(result.cause), m) ??
          formatEnvironmentQueryError(result.cause, m),
      );
    } catch (cause) {
      setError(
        errorDisplayMessage(cause, m) ?? (cause instanceof Error ? cause.message : String(cause)),
      );
    }
    setSaving(false);
  };

  const confirmDelete = () => {
    if (!role || role.builtIn) return;
    Alert.alert(gt`Delete role`, gt`Existing room members keep their role snapshot.`, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Delete`,
        style: "destructive",
        onPress: () => {
          void (async () => {
            const result = await remove({ environmentId, input: { roleId: role.id } });
            if (result._tag === "Success") navigation.dispatch(StackActions.pop());
            else {
              setError(
                errorDisplayMessage(Cause.squash(result.cause), m) ??
                  formatEnvironmentQueryError(result.cause, m),
              );
            }
          })();
        },
      },
    ]);
  };

  return (
    <View className="flex-1 bg-sheet">
      <NativeStackScreenOptions options={{ title: role ? gt`Edit role` : gt`New role` }} />
      <ScrollView contentContainerClassName="gap-3 p-4" keyboardShouldPersistTaps="handled">
        <View className="flex-row items-center gap-3 rounded-xl border border-border bg-card p-4">
          <RoomGlyph name={name.trim() || gt`Role`} accentColor={accentColor} size={44} />
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText className="font-t3-semibold" numberOfLines={1}>
              {name.trim() || gt`Untitled role`}
            </AppText>
            <AppText className="text-xs text-foreground-muted">
              @{handle.trim() || "handle"}
            </AppText>
            <AppText className="text-xs text-foreground-muted" numberOfLines={2}>
              {description.trim() || gt`What this role is for.`}
            </AppText>
            <AppText className="text-xs text-foreground-muted">
              {provider?.instanceId ?? gt`No provider`} · {selectedModel}
            </AppText>
          </View>
        </View>

        <AppText className="text-xs text-foreground-muted">{gt`Accent`}</AppText>
        <View className="flex-row gap-2">
          {ROOM_ACCENT_COLORS.map((color) => (
            <Pressable
              key={color}
              accessibilityRole="button"
              accessibilityLabel={color}
              accessibilityState={{ selected: color === accentColor }}
              onPress={() => setAccentColor(color)}
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: roomAccentHex(color),
                borderWidth: color === accentColor ? 3 : 0,
                borderColor: "#ffffff",
              }}
            />
          ))}
        </View>

        <AppTextInput
          accessibilityLabel={gt`Name`}
          placeholder={gt`Name`}
          value={name}
          onChangeText={setName}
        />
        <AppTextInput
          accessibilityLabel={gt`Handle`}
          placeholder={gt`handle`}
          value={handle}
          onChangeText={setHandle}
          autoCapitalize="none"
        />
        <AppTextInput
          accessibilityLabel={gt`Description`}
          placeholder={gt`What this role is for.`}
          value={description}
          onChangeText={setDescription}
          multiline
        />
        <AppTextInput
          accessibilityLabel={gt`Instructions`}
          placeholder={gt`What this role should do, and when to mention another member.`}
          value={instructions}
          onChangeText={setInstructions}
          multiline
          className="min-h-40"
        />

        <AppText className="text-xs text-foreground-muted">{gt`Provider`}</AppText>
        <View className="flex-row flex-wrap gap-2">
          {providers.map((candidate) => (
            <Button
              key={candidate.instanceId}
              size="compact"
              tone={candidate.instanceId === provider?.instanceId ? "primary" : "secondary"}
              label={candidate.displayName ?? candidate.instanceId}
              onPress={() => {
                setProviderInstanceId(candidate.instanceId);
                setModel(candidate.models[0]?.slug ?? "");
              }}
            />
          ))}
          {providers.length === 0 ? (
            <AppText className="text-sm text-foreground-muted">
              {gt`Connect a provider before saving a role.`}
            </AppText>
          ) : null}
        </View>
        {provider === undefined ? null : (
          <View className="flex-row flex-wrap gap-2">
            {provider.models.map((candidate) => (
              <Button
                key={candidate.slug}
                size="compact"
                tone={candidate.slug === selectedModel ? "primary" : "secondary"}
                label={candidate.name}
                onPress={() => setModel(candidate.slug)}
              />
            ))}
          </View>
        )}

        {error === null ? null : <AppText className="text-sm text-danger">{error}</AppText>}

        <View className="flex-row justify-between gap-2 pt-2">
          {role && !role.builtIn ? (
            <Button tone="danger" label={gt`Delete`} onPress={confirmDelete} />
          ) : (
            <View />
          )}
          <View className="flex-row gap-2">
            <Button label={gt`Cancel`} onPress={() => navigation.goBack()} />
            <Button
              tone="primary"
              label={saving ? gt`Saving…` : gt`Save role`}
              disabled={!canSave}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
