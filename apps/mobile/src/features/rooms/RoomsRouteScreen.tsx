import { RoomTimeline } from "./RoomTimeline";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useAtomValue } from "@effect/atom-react";
import {
  roomProjectOptions,
  roomHistoryPage,
  type RoomHistoryPage,
  roomStatusLabels,
  roomTurnCount,
  newRoomRole,
} from "@t3tools/client-runtime/state/rooms";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { type EnvironmentId, type RoomId, type RoomRoleId } from "@t3tools/contracts";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useWorkspaceEnvironments } from "../../state/workspace";
import {
  addRoomMember,
  createRoom,
  postRoomMessage,
  roomDetail,
  roomLifecycle,
  roomsList,
  roomRoles,
  roomHistory,
  roomMemberAction,
  saveRoomRole,
} from "../../state/rooms";

export function RoomsRouteScreen() {
  const gt = useGT();
  const environments = useWorkspaceEnvironments();
  const connected = environments.filter(
    (environment) => environment.isEnabled && environment.connectionState === "connected",
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const first = connected[0];
  if (first === undefined) {
    return (
      <SettingsScreen title={gt`Agent rooms`}>
        <View className="flex-1 items-center justify-center bg-screen p-6">
          <AppText className="text-center text-foreground-muted">
            {gt`Connect an environment to use agent rooms.`}
          </AppText>
        </View>
      </SettingsScreen>
    );
  }
  const environmentId: EnvironmentId =
    connected.find((environment) => environment.environmentId === selectedEnvironmentId)
      ?.environmentId ?? first.environmentId;
  return (
    <SettingsScreen title={gt`Agent rooms`}>
      <Rooms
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

function Rooms({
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
  const projects = useProjects();
  const roomsQuery = useEnvironmentQuery(roomsList({ environmentId, input: {} }));
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const [selectedRoomId, setSelectedRoomId] = useState<RoomId | null | undefined>(undefined);
  const selectedRoom =
    selectedRoomId === undefined ? (roomsQuery.data?.rooms[0]?.id ?? null) : selectedRoomId;
  const detail = useEnvironmentQuery(
    selectedRoom === null
      ? null
      : roomDetail({
          environmentId,
          input: { roomId: selectedRoom },
        }),
  );
  const create = useAtomCommand(createRoom);
  const post = useAtomCommand(postRoomMessage);
  const lifecycle = useAtomCommand(roomLifecycle);
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [composer, setComposer] = useState("");
  const [sendingRoom, setSendingRoom] = useState<RoomId | null>(null);
  const [interruptingRoom, setInterruptingRoom] = useState<RoomId | null>(null);
  const canPost = useAtomValue(postRoomMessage.permissionAtom(environmentId));
  const canControl = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const room = selectedRoom === null ? null : detail.data;
  const canOperate = useAtomValue(createRoom.permissionAtom(environmentId));
  const canSave = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const provider = useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.find(
    (item) => item.enabled && item.installed && item.models.length,
  );
  const [handle, setHandle] = useState("");
  const [instructions, setInstructions] = useState("");
  const save = useAtomCommand(saveRoomRole);
  const change = useAtomCommand(roomMemberAction);
  const history = useAtomCommand(roomHistory);
  const [older, setOlder] = useState<ReadonlyArray<RoomHistoryPage>>([]);
  const [chosen, setChosen] = useState<ReadonlyArray<RoomRoleId>>([]);
  const working =
    room &&
    (sendingRoom === room.id ||
      interruptingRoom === room.id ||
      (room.status === "active" && room.hasWork));
  const { messages, activities } = roomHistoryPage(room, older);
  const selectRoom = (id: RoomId | null) => {
    setOlder([]);
    setSelectedRoomId(id);
    setTargetKey("");
    setRoleId(null);
    setFailed(false);
    setComposer("");
  };
  const addMember = useAtomCommand(addRoomMember);
  const roleList = rolesQuery.data?.roles ?? [];
  const [projectId, setProjectId] = useState<string | null>(null);
  const {
    local,
    remote,
    selected: project,
  } = roomProjectOptions(projects, environmentId, environments, projectId);
  const canAdd = useAtomValue(addRoomMember.permissionAtom(environmentId));
  const [targetKey, setTargetKey] = useState("");
  const [roleId, setRoleId] = useState<RoomRoleId | null>(null);
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(false);
  const target = remote.find((item) => item.key === targetKey)?.project;
  const available = roleList.filter(
    (role) =>
      !room?.members.some(
        (member) => member.status !== "removed" && member.role.handle === role.handle,
      ),
  );
  const addRemote = async () => {
    if (!room || !target || !roleId || adding) return;
    setAdding(true);
    setFailed(false);
    try {
      const request = {
        environmentId,
        input: {
          roomId: room.id,
          environmentId: target.environmentId,
          projectId: target.id,
          roleId,
        },
      };
      const result = await addMember(request);
      if (result._tag === "Success") {
        setTargetKey("");
        setRoleId(null);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
    setAdding(false);
  };
  const createRole = async () => {
    const model = provider?.models[0];
    if (!provider || !model) return;
    const result = await save({
      environmentId,
      input: newRoomRole(provider.instanceId, model.slug, handle, handle, instructions),
    });
    if (result._tag !== "Success") return;
    rolesQuery.refresh();
    setHandle("");
    setInstructions("");
    setChosen((current) => [...new Set([...current, result.value.id])]);
  };

  const start = async () => {
    if (project === undefined || chosen.length === 0 || !title.trim()) return;
    const result = await create({
      environmentId,
      input: {
        projectId: project.id,
        title: title.trim(),
        objective,
        members: chosen.map((roleId) => ({ roleId })),
        unmentionedPolicy: "last_speaker",
      },
    });
    if (result._tag !== "Success") return;
    roomsQuery.refresh();
    selectRoom(result.value.id);
    setChosen([]);
    setTitle("");
    setObjective("");
  };

  return (
    <View className="gap-4 p-4">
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

      <View className="gap-2">
        <AppText className="text-lg font-t3-semibold">{gt`Agent rooms`}</AppText>
        <Button label={gt`New room`} onPress={() => selectRoom(null)} />
        {roomsQuery.data?.rooms.map((entry) => (
          <Button
            key={entry.id}
            tone={entry.id === selectedRoom ? "primary" : "secondary"}
            label={`${entry.title} · ${m(roomStatusLabels[entry.status])}`}
            onPress={() => selectRoom(entry.id)}
          />
        ))}
      </View>

      {selectedRoom === null ? (
        <View className="gap-2 rounded-xl border border-border p-4">
          <AppText className="font-t3-semibold">{gt`Create a room`}</AppText>
          <TextInput
            accessibilityLabel={gt`Room title`}
            placeholder={gt`Title`}
            value={title}
            onChangeText={setTitle}
            className="rounded-lg border border-border bg-secondary px-3 py-2 text-foreground"
          />
          <TextInput
            accessibilityLabel={gt`Room objective`}
            placeholder={gt`Objective`}
            value={objective}
            onChangeText={setObjective}
            multiline
            className="min-h-24 rounded-lg border border-border bg-secondary px-3 py-2 text-foreground"
          />
          {rolesQuery.data?.roles.map((role) => (
            <Button
              key={role.id}
              label={`@${role.handle} · ${roomRoleDisplay(role, m).name}`}
              tone={chosen.includes(role.id) ? "primary" : "secondary"}
              onPress={() =>
                setChosen((current) =>
                  current.includes(role.id)
                    ? current.filter((id) => id !== role.id)
                    : [...current, role.id],
                )
              }
            />
          ))}
          {local.map((option) => (
            <Button
              key={option.id}
              tone={option.id === project?.id ? "primary" : "secondary"}
              label={`${option.title} · ${option.workspaceRoot}`}
              onPress={() => setProjectId(option.id)}
            />
          ))}
          {!project && <AppText>{gt`Select a project first.`}</AppText>}
          <Button
            disabled={!canOperate || !project || !title.trim() || chosen.length === 0}
            label={gt`Create room`}
            tone="primary"
            onPress={() => void start()}
          />
          {canSave && provider ? (
            <>
              <AppText>
                {gt`Create a role`} · {provider.displayName} · {provider.models[0]?.name}
              </AppText>
              <TextInput
                accessibilityLabel={gt`Role handle`}
                placeholder={gt`Role handle`}
                autoCapitalize="none"
                value={handle}
                onChangeText={setHandle}
                className="rounded-lg border border-border p-3 text-foreground"
              />
              <TextInput
                accessibilityLabel={gt`Role instructions`}
                placeholder={gt`Role instructions`}
                value={instructions}
                onChangeText={setInstructions}
                multiline
                className="rounded-lg border border-border p-3 text-foreground"
              />
              <Button
                label={gt`Save role`}
                disabled={
                  !handle.trim() ||
                  rolesQuery.data?.roles.some((role) => role.handle === handle.trim().toLowerCase())
                }
                onPress={() => void createRole()}
              />
            </>
          ) : (
            !rolesQuery.data?.roles.length && <AppText>{gt`No roles available.`}</AppText>
          )}
        </View>
      ) : !room ? (
        <AppText>{detail.error ?? gt`Loading…`}</AppText>
      ) : (
        <View className="gap-3">
          <AppText className="text-lg font-t3-semibold">{room.title}</AppText>
          <AppText className="text-sm text-foreground-muted">{room.objective}</AppText>
          <AppText className="text-xs text-foreground-muted">
            {m(roomStatusLabels[room.status])} · {roomTurnCount(room)} {gt`turns`}
            {room.pauseReason === undefined ? "" : ` · ${room.pauseReason}`}
          </AppText>
          {canOperate && room.status !== "stopping" && (
            <View className="flex-row gap-2">
              {room.status === "active" ? (
                <Button
                  size="compact"
                  label={gt`Pause`}
                  onPress={() =>
                    void lifecycle({
                      environmentId,
                      input: { roomId: room.id, action: "pause" },
                    }).then((result) => {
                      if (result._tag === "Success") roomsQuery.refresh();
                    })
                  }
                />
              ) : (
                <Button
                  size="compact"
                  label={gt`Resume`}
                  onPress={() =>
                    void lifecycle({
                      environmentId,
                      input: { roomId: room.id, action: "resume" },
                    }).then((result) => {
                      if (result._tag === "Success") roomsQuery.refresh();
                    })
                  }
                />
              )}
            </View>
          )}

          {canAdd && remote.length > 0 && room.status !== "archived" && (
            <View className="gap-2">
              <AppText>{gt`Add remote member`}</AppText>
              {remote.map((item) => (
                <Button
                  key={item.key}
                  label={item.label}
                  tone={item.key === targetKey ? "primary" : "secondary"}
                  onPress={() => setTargetKey(item.key)}
                />
              ))}
              {available.map((role) => (
                <Button
                  key={role.id}
                  label={`@${role.handle} · ${roomRoleDisplay(role, m).name}`}
                  tone={role.id === roleId ? "primary" : "secondary"}
                  onPress={() => setRoleId(role.id)}
                />
              ))}
              {available.length === 0 && <AppText>{gt`No roles available.`}</AppText>}
              {failed && <AppText>{gt`Could not add the remote member.`}</AppText>}
              <Button
                disabled={adding || !target || !available.some((role) => role.id === roleId)}
                label={gt`Add remote member`}
                onPress={() => void addRemote()}
              />
            </View>
          )}
          <View className="flex-row flex-wrap gap-2">
            {room.members.map((member) => (
              <View key={member.id} className="rounded-full border border-border px-3 py-1">
                <AppText className="text-xs">
                  @{member.role.handle} · {m(roomStatusLabels[member.status])}
                </AppText>
                {canOperate && member.status !== "removed" && (
                  <Button
                    size="compact"
                    label={member.status === "muted" ? gt`Unmute` : gt`Take over privately`}
                    onPress={() =>
                      void change({
                        environmentId,
                        input: {
                          roomId: room.id,
                          memberId: member.id,
                          action: member.status === "muted" ? "unmute" : "takeover",
                        },
                      })
                    }
                  />
                )}
              </View>
            ))}
          </View>

          {(messages[0]?.sequence ?? 0) > 1 && (
            <Button
              label={gt`Load earlier messages`}
              onPress={() =>
                void history({
                  environmentId,
                  input: { roomId: room.id, beforeSequence: messages[0]!.sequence },
                }).then((result) => {
                  if (result._tag === "Success") setOlder([...older, result.value]);
                })
              }
            />
          )}
          <RoomTimeline room={{ ...room, messages, activities }} />

          <TextInput
            accessibilityLabel={gt`Room message`}
            placeholder={gt`Message the room. Use @handle to wake a member.`}
            value={composer}
            onChangeText={setComposer}
            multiline
            className="min-h-20 rounded-lg border border-border bg-secondary px-3 py-2 text-foreground"
          />
          <View className="flex-row flex-wrap gap-2">
            {room.members
              .filter((member) => member.status === "active")
              .map((member) => (
                <Button
                  key={member.id}
                  size="compact"
                  label={`@${member.role.handle}`}
                  onPress={() =>
                    setComposer(
                      (current) => `${current}${current.trim() ? " " : ""}@${member.role.handle} `,
                    )
                  }
                />
              ))}
          </View>
          {working ? (
            <Button
              tone="danger"
              label={gt`Stop`}
              disabled={!canControl || interruptingRoom === room.id}
              onPress={() => {
                setInterruptingRoom(room.id);
                void lifecycle({
                  environmentId,
                  input: { roomId: room.id, action: "interrupt" },
                }).finally(() => setInterruptingRoom(null));
              }}
            />
          ) : (
            <Button
              label={gt`Send`}
              tone="primary"
              disabled={!canPost || !composer.trim() || room.status !== "active"}
              onPress={() => {
                setSendingRoom(room.id);
                void post({
                  environmentId,
                  input: { roomId: room.id, text: composer },
                })
                  .then((result) => {
                    if (result._tag === "Success")
                      setComposer((current) => (current === composer ? "" : current));
                  })
                  .finally(() => setSendingRoom(null));
              }}
            />
          )}
        </View>
      )}
    </View>
  );
}
