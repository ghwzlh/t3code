import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { RoomRoleId } from "@t3tools/contracts/rooms";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { TabStackRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { createRoom, roomRoles } from "../../state/rooms.ts";
import { environmentProjects } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

/** The create-room page, opened from the Rooms tab. */
export function RoomCreateScreen() {
  const params = useRoute().params as TabStackRoutes["RoomCreate"];
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<TabStackRoutes>>();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const canCreate = useAtomValue(createRoom.permissionAtom(params.environmentId));
  const roles = AsyncResult.getOrElse(
    useAtomValue(roomRoles({ environmentId: params.environmentId, input: {} })),
    () => ({ roles: [] as const }),
  ).roles;
  const projectOptions = projects.filter(
    (project) => project.environmentId === params.environmentId && project.archivedAt == null,
  );
  const [projectId, setProjectId] = useState(projectOptions[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [roleIds, setRoleIds] = useState<ReadonlyArray<RoomRoleId>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedProjectId =
    projectOptions.find((project) => project.id === projectId)?.id ?? projectOptions[0]?.id ?? "";
  const disabled =
    !canCreate || saving || title.trim() === "" || roleIds.length === 0 || selectedProjectId === "";

  const submit = async () => {
    if (disabled) return;
    setSaving(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      createRoom,
      {
        environmentId: params.environmentId,
        input: {
          projectId: selectedProjectId,
          title: title.trim(),
          objective,
          members: roleIds.map((roleId) => ({ roleId })),
        },
      },
      { label: "create room" },
    );
    setSaving(false);
    if (result._tag !== "Success") {
      setError(
        errorDisplayMessage(Cause.squash(result.cause), m) ??
          m(msg("The environment request failed.")),
      );
      return;
    }
    navigation.replace("Room", {
      environmentId: params.environmentId,
      roomId: result.value.id,
    });
  };

  return (
    <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <Text fontSize={20} fontWeight="semibold" color={theme.foreground}>
        {m(msg("New room"))}
      </Text>
      <Text fontSize={14} color={theme.muted}>
        {m(msg("Pick a project and the roles that work on it together."))}
      </Text>
      <GroupedSection title={m(msg("Project"))}>
        {projectOptions.map((project) => (
          <Button
            key={project.id}
            compact
            tone={project.id === selectedProjectId ? "primary" : "secondary"}
            label={project.title}
            onPress={() => setProjectId(project.id)}
          />
        ))}
        {projectOptions.length === 0 ? (
          <Text fontSize={14} color={theme.muted}>
            {m(msg("No projects"))}
          </Text>
        ) : null}
      </GroupedSection>
      <TextInput
        placeholder={m(msg("Room title"))}
        onTextChanged={(change) => setTitle(change.text)}
        layout={{ minHeight: 32, margin: 16 }}
      />
      <TextInput
        multiline
        placeholder={m(msg("Objective"))}
        onTextChanged={(change) => setObjective(change.text)}
        layout={{ minHeight: 96, margin: 16 }}
      />
      <GroupedSection title={m(msg("Roles"))}>
        {roles.map((role) => {
          const display = roomRoleDisplay(role, m);
          return (
            <Button
              key={role.id}
              compact
              icon="person.2"
              tone={roleIds.includes(role.id) ? "primary" : "secondary"}
              label={`@${role.handle} · ${display.name}`}
              onPress={() =>
                setRoleIds((current) =>
                  current.includes(role.id)
                    ? current.filter((id) => id !== role.id)
                    : [...current, role.id],
                )
              }
            />
          );
        })}
        {roles.length === 0 ? (
          <Text fontSize={14} color={theme.muted}>
            {m(msg("No roles yet. Add them under Settings → Agent roles."))}
          </Text>
        ) : null}
      </GroupedSection>
      {error === null ? null : (
        <Text fontSize={14} color={theme.danger}>
          {error}
        </Text>
      )}
      <View layout={{ flexDirection: "row", gap: 8 }}>
        <Button label={m(msg("Cancel"))} onPress={() => navigation.goBack()} />
        <Button
          tone="primary"
          label={saving ? m(msg("Creating…")) : m(msg("Create room"))}
          disabled={disabled}
          onPress={() => void submit()}
        />
      </View>
    </ScrollPage>
  );
}
