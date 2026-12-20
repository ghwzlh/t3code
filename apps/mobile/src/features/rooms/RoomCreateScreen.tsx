import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, RoomRoleId } from "@t3tools/contracts";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import * as Cause from "effect/Cause";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useProjects } from "../../state/entities";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { createRoom, roomRoles } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { RoomGlyph } from "./RoomGlyph";

/** The create-room sheet, opened from the Rooms tab. */
export function RoomCreateScreen({ route }: StaticScreenProps<{ environmentId: EnvironmentId }>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId: EnvironmentId = route.params.environmentId;
  const projects = useProjects();
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const create = useAtomCommand(createRoom);
  const canCreate = useAtomValue(createRoom.permissionAtom(environmentId));
  const projectOptions = projects.filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const [projectId, setProjectId] = useState(projectOptions[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [roleIds, setRoleIds] = useState<ReadonlyArray<RoomRoleId>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedProjectId =
    projectOptions.find((project) => project.id === projectId)?.id ?? projectOptions[0]?.id ?? "";
  const roles = rolesQuery.data?.roles ?? [];
  const disabled =
    !canCreate || saving || title.trim() === "" || roleIds.length === 0 || selectedProjectId === "";

  const submit = async () => {
    if (disabled) return;
    setSaving(true);
    setError(null);
    try {
      const result = await create({
        environmentId,
        input: {
          projectId: selectedProjectId,
          title: title.trim(),
          objective,
          members: roleIds.map((roleId) => ({ roleId })),
        },
      });
      if (result._tag === "Success") {
        setSaving(false);
        navigation.dispatch(
          StackActions.replace("Room", { environmentId, roomId: result.value.id }),
        );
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

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      contentContainerClassName="gap-3 p-4"
      keyboardShouldPersistTaps="handled"
    >
      <AppText className="text-lg font-t3-semibold">{gt`New room`}</AppText>
      <AppText className="text-sm text-foreground-muted">
        {gt`Pick a project and the roles that work on it together.`}
      </AppText>

      <AppText className="text-xs text-foreground-muted">{gt`Project`}</AppText>
      <View className="flex-row flex-wrap gap-2">
        {projectOptions.map((project) => (
          <Button
            key={project.id}
            size="compact"
            tone={project.id === selectedProjectId ? "primary" : "secondary"}
            label={project.title}
            onPress={() => setProjectId(project.id)}
          />
        ))}
        {projectOptions.length === 0 ? <AppText>{gt`No projects`}</AppText> : null}
      </View>

      <AppTextInput
        accessibilityLabel={gt`Room title`}
        placeholder={gt`Room title`}
        value={title}
        onChangeText={setTitle}
      />
      <AppTextInput
        accessibilityLabel={gt`Objective`}
        placeholder={gt`Objective`}
        value={objective}
        onChangeText={setObjective}
        multiline
      />

      <AppText className="text-xs text-foreground-muted">{gt`Roles`}</AppText>
      <View className="flex-row flex-wrap gap-2">
        {roles.map((role) => {
          const selected = roleIds.includes(role.id);
          const display = roomRoleDisplay(role, m);
          return (
            <Button
              key={role.id}
              size="compact"
              tone={selected ? "primary" : "secondary"}
              leading={<RoomGlyph name={display.name} accentColor={role.accentColor} size={18} />}
              label={display.name}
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
          <AppText className="text-sm text-foreground-muted">
            {gt`No roles yet. Add them under Settings → Agent roles.`}
          </AppText>
        ) : null}
      </View>

      {error === null ? null : <AppText className="text-sm text-danger">{error}</AppText>}

      <View className="flex-row justify-end gap-2 pt-2">
        <Button label={gt`Cancel`} onPress={() => navigation.goBack()} />
        <Button
          tone="primary"
          label={saving ? gt`Creating…` : gt`Create room`}
          disabled={disabled}
          onPress={() => void submit()}
        />
      </View>
    </ScrollView>
  );
}
