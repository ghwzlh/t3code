import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomRoleId } from "@t3tools/contracts/rooms";
import { ROOM_STARTER_ROLES, roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { roomRoles, saveRoomRole } from "../../state/rooms";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { RoomGlyph } from "./RoomGlyph";

function usePrimaryRoomsEnvironment(): EnvironmentId | null {
  const environments = useWorkspaceEnvironments();
  const configs = useServerConfigs();
  const capable = environments.find(
    (environment) =>
      environment.isEnabled &&
      environment.connectionState === "connected" &&
      configs.get(environment.environmentId)?.environment.capabilities.rooms === true,
  );
  return capable?.environmentId ?? null;
}

/** Settings → Agent roles: the gallery of reusable room roles. */
export function SettingsRolesRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = usePrimaryRoomsEnvironment();
  if (environmentId === null) {
    return (
      <SettingsScreen title={gt`Agent roles`}>
        <View className="flex-1 items-center justify-center bg-screen p-6">
          <AppText className="text-center text-foreground-muted">
            {gt`Connect an environment to manage agent roles.`}
          </AppText>
        </View>
      </SettingsScreen>
    );
  }
  return (
    <SettingsScreen title={gt`Agent roles`}>
      <RolesGallery
        key={environmentId}
        environmentId={environmentId}
        onEdit={(roleId) => navigation.navigate("SettingsRoleEditor", { environmentId, roleId })}
      />
    </SettingsScreen>
  );
}

function RolesGallery({
  environmentId,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly onEdit: (roleId: RoomRoleId) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const m = useMessages();
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.filter(
      (provider) => provider.enabled && provider.installed && provider.models.length > 0,
    ) ?? [];
  const canSave = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const save = useAtomCommand(saveRoomRole);
  const roles = rolesQuery.data?.roles ?? [];
  const missingStarters = ROOM_STARTER_ROLES.filter(
    (starter) =>
      !roles.some((role) => role.handle === starter.handle || role.id === starter.handle),
  );

  const installStarters = async () => {
    const provider = providers[0];
    const model =
      provider?.models.find((item) => item.isDefault)?.slug ?? provider?.models[0]?.slug;
    if (provider === undefined || model === undefined) return;
    for (const starter of missingStarters) {
      await save({
        environmentId,
        input: {
          ...starter,
          providerInstanceId: provider.instanceId,
          modelSelection: { instanceId: provider.instanceId, model },
          runtimeMode: "auto",
          interactionMode: "default",
        },
      });
    }
    rolesQuery.refresh();
  };

  return (
    <ScrollView className="flex-1 bg-screen" contentContainerClassName="gap-3 p-4">
      <View className="flex-row items-center justify-between gap-3">
        <AppText className="text-lg font-t3-semibold">{gt`Agent roles`}</AppText>
        <Button
          size="compact"
          label={gt`New role`}
          icon="plus"
          disabled={!canSave}
          onPress={() => navigation.navigate("SettingsRoleEditor", { environmentId, roleId: null })}
        />
      </View>
      <AppText className="text-sm text-foreground-muted">
        {gt`Reusable names, faces, and instructions for room members.`}
      </AppText>

      {missingStarters.length === 0 || !canSave ? null : (
        <View className="flex-row items-center justify-between gap-3 rounded-xl border border-dashed border-border p-3">
          <AppText className="shrink text-sm text-foreground-muted">
            {missingStarters.map((starter) => m(starter.name)).join(" · ")}
          </AppText>
          <Button
            size="compact"
            label={gt`Add starter roles`}
            onPress={() => void installStarters()}
          />
        </View>
      )}

      {roles.length === 0 ? (
        <AppText className="py-8 text-center text-foreground-muted">
          {gt`No roles yet. Add a starter set or write one from scratch.`}
        </AppText>
      ) : (
        roles.map((role) => {
          const display = roomRoleDisplay(role, m);
          return (
            <Pressable
              key={role.id}
              accessibilityRole="button"
              accessibilityLabel={gt`Edit ${{ name: display.name }}`}
              onPress={() => onEdit(role.id)}
              className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-3 py-3 active:opacity-70"
            >
              <RoomGlyph name={display.name} accentColor={role.accentColor} size={36} />
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText className="font-t3-medium" numberOfLines={1}>
                  {display.name}
                </AppText>
                <AppText className="text-xs text-foreground-muted">@{role.handle}</AppText>
                <AppText className="text-xs text-foreground-muted" numberOfLines={2}>
                  {display.description}
                </AppText>
              </View>
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}
