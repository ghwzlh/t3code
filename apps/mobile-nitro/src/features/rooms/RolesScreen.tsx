import { useAtomValue } from "@effect/atom-react";
import { ROOM_STARTER_ROLES, roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomRoleId } from "@t3tools/contracts/rooms";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { roomRoles, saveRoomRole } from "../../state/rooms.ts";
import { environmentServerConfigsAtom } from "../../state/threadList.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { RoomGlyph } from "./RoomGlyph.tsx";

/** Settings → Agent roles: the gallery of reusable room roles. */
export function RolesScreen() {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const environmentId = [...configs.entries()].find(
    ([, config]) => config.environment.capabilities.rooms === true,
  )?.[0];
  if (environmentId === undefined) {
    return (
      <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Connect an environment to manage agent roles."))}
        </Text>
      </ScrollPage>
    );
  }
  return (
    <RolesGallery
      key={environmentId}
      environmentId={environmentId}
      onEdit={(roleId) => navigation.push("SettingsRoleEditor", { environmentId, roleId })}
    />
  );
}

function RolesGallery({
  environmentId,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly onEdit: (roleId: RoomRoleId | null) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const rolesResult = useAtomValue(roomRoles({ environmentId, input: {} }));
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const providers = (providersByEnvironment.get(environmentId) ?? []).filter(
    (provider) => provider.enabled && provider.installed && provider.models.length > 0,
  );
  const canSave = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const [installing, setInstalling] = useState(false);
  const roles = AsyncResult.getOrElse(rolesResult, () => ({ roles: [] as const })).roles;
  const missingStarters = ROOM_STARTER_ROLES.filter(
    (starter) =>
      !roles.some((role) => role.handle === starter.handle || role.id === starter.handle),
  );

  const installStarters = async () => {
    const provider = providers[0];
    const model =
      provider?.models.find((item) => item.isDefault)?.slug ?? provider?.models[0]?.slug;
    if (provider === undefined || model === undefined || installing) return;
    setInstalling(true);
    for (const starter of missingStarters) {
      await runAtomCommand(
        appAtomRegistry,
        saveRoomRole,
        {
          environmentId,
          input: {
            ...starter,
            providerInstanceId: provider.instanceId,
            modelSelection: { instanceId: provider.instanceId, model },
            runtimeMode: "auto",
            interactionMode: "default",
          },
        },
        { label: "install starter role" },
      );
    }
    setInstalling(false);
  };

  return (
    <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <Text fontSize={20} fontWeight="semibold" color={theme.foreground}>
        {m(msg("Agent roles"))}
      </Text>
      <Text fontSize={14} color={theme.muted}>
        {m(msg("Reusable names, faces, and instructions for room members."))}
      </Text>

      {missingStarters.length === 0 || !canSave ? null : (
        <View layout={{ gap: 6 }}>
          <Button
            compact
            label={installing ? m(msg("Adding…")) : m(msg("Add starter roles"))}
            disabled={installing || providers.length === 0}
            onPress={() => void installStarters()}
          />
          <Text fontSize={12} color={theme.muted}>
            {missingStarters.map((starter) => m(starter.name)).join(" · ")}
          </Text>
        </View>
      )}

      {canSave ? (
        <Button compact icon="plus" label={m(msg("New role"))} onPress={() => onEdit(null)} />
      ) : null}

      {roles.length === 0 ? (
        <Text fontSize={14} color={theme.muted}>
          {m(msg("No roles yet. Add a starter set or write one from scratch."))}
        </Text>
      ) : (
        <GroupedSection>
          {roles.map((role) => {
            const display = roomRoleDisplay(role, m);
            return (
              <GroupedRow
                key={role.id}
                title={display.name}
                subtitle={`@${role.handle} · ${display.description}`}
                accessory={
                  <RoomGlyph name={display.name} accentColor={role.accentColor} size={28} />
                }
                chevron
                onPress={() => onEdit(role.id)}
              />
            );
          })}
        </GroupedSection>
      )}
    </ScrollPage>
  );
}
