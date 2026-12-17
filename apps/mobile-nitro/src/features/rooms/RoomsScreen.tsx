import { RoomTimeline } from "./RoomTimeline.tsx";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useAtomValue, useAtomRefresh } from "@effect/atom-react";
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
} from "../../state/rooms.ts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { serverEnvironment } from "../../state/server.ts";
import {
  roomProjectOptions,
  roomHistoryPage,
  type RoomHistoryPage,
  roomStatusLabels,
  newRoomRole,
} from "@t3tools/client-runtime/state/rooms";
import type { EnvironmentId, RoomId, RoomRoleId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentProjects } from "../../state/threads.ts";
import { settingsTargetsAtom, useSettingsScopeFilter } from "../settings/EnvironmentPicker.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

const emptyRoom = Atom.make(AsyncResult.initial<never, never>(false));
export function RoomsScreen() {
  const m = useMessages();
  const theme = useTheme();
  const { selectedTargets } = useSettingsScopeFilter();
  const selectedEnvironmentId = selectedTargets[0]?.environmentId;
  if (selectedEnvironmentId === undefined) {
    return (
      <View layout={{ padding: 20 }}>
        <Text fontSize={16} color={theme.muted}>
          {m(msg("Select an environment in Settings to use agent rooms."))}
        </Text>
      </View>
    );
  }
  return <Rooms key={selectedEnvironmentId} environmentId={selectedEnvironmentId} />;
}
function Rooms({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const m = useMessages();
  const theme = useTheme();
  const canOperate = useAtomValue(createRoom.permissionAtom(environmentId));
  const canSave = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const provider = useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.find(
    (item) => item.enabled && item.installed && item.models.length,
  );
  const refreshRooms = useAtomRefresh(roomsList({ environmentId, input: {} }));
  const refreshRoles = useAtomRefresh(roomRoles({ environmentId, input: {} }));
  const [handle, setHandle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [chosen, setChosen] = useState<ReadonlyArray<RoomRoleId>>([]);
  const [older, setOlder] = useState<ReadonlyArray<RoomHistoryPage>>([]);
  const [draftKey, setDraftKey] = useState(0);
  const [selectedRoomId, setSelectedRoomId] = useState<RoomId | null | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [composer, setComposer] = useState("");
  const [sendingRoom, setSendingRoom] = useState<RoomId | null>(null);
  const [interruptingRoom, setInterruptingRoom] = useState<RoomId | null>(null);
  const canPost = useAtomValue(postRoomMessage.permissionAtom(environmentId));
  const canControl = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const rooms = useAtomValue(roomsList({ environmentId, input: {} }));
  const roles = useAtomValue(roomRoles({ environmentId, input: {} }));
  const selectedId =
    selectedRoomId !== undefined
      ? selectedRoomId
      : (AsyncResult.getOrElse(rooms, () => ({ rooms: [] as const })).rooms[0]?.id ?? null);
  const detail = useAtomValue(
    selectedId === null
      ? emptyRoom
      : roomDetail({
          environmentId,
          input: { roomId: selectedId },
        }),
  );
  const room = AsyncResult.getOrElse(detail, () => null);
  const list = AsyncResult.getOrElse(rooms, () => ({ rooms: [] as const })).rooms;
  const selectRoom = (id: RoomId | null) => {
    setSelectedRoomId(id);
    setTargetKey("");
    setRoleId(null);
    setFailed(false);
    setComposer("");
    setOlder([]);
    setDraftKey((key) => key + 1);
  };
  const working =
    room &&
    (sendingRoom === room.id ||
      interruptingRoom === room.id ||
      (room.status === "active" && room.hasWork));
  const { messages, activities } = roomHistoryPage(room, older);
  const roleList = AsyncResult.getOrElse(roles, () => ({ roles: [] as const })).roles;
  const environments = useAtomValue(settingsTargetsAtom);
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
      const result = await runAtomCommand(appAtomRegistry, addRoomMember, request, {
        label: "add remote room member",
      });
      if (result._tag === "Success") {
        setTargetKey("");
        setRoleId(null);
      } else setFailed(true);
    } finally {
      setAdding(false);
    }
  };
  return (
    <ScrollPage gap={16} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <GroupedSection title={m(msg("Rooms"))}>
        <Button label={m(msg("New room"))} onPress={() => selectRoom(null)} />
        {list.map((entry) => (
          <Button
            key={entry.id}
            label={`${entry.title} · ${m(roomStatusLabels[entry.status])}`}
            tone={entry.id === selectedId ? "primary" : "secondary"}
            onPress={() => selectRoom(entry.id)}
          />
        ))}
      </GroupedSection>
      {selectedId === null ? (
        <GroupedSection title={m(msg("Create a room"))}>
          <TextInput
            placeholder={m(msg("Title"))}
            onTextChanged={(change) => setTitle(change.text)}
            layout={{ minHeight: 32, margin: 16 }}
          />
          <TextInput
            placeholder={m(msg("Objective"))}
            multiline
            onTextChanged={(change) => setObjective(change.text)}
            layout={{ minHeight: 96, margin: 16 }}
          />
          {roleList.map((role) => (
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
          {!project && <Text>{m(msg("Select a project first."))}</Text>}
          <Button
            label={m(msg("Create room"))}
            tone="primary"
            disabled={!canOperate || !project || chosen.length === 0 || !title.trim()}
            onPress={() => {
              if (!project) return;
              void runAtomCommand(
                appAtomRegistry,
                createRoom,
                {
                  environmentId,
                  input: {
                    projectId: project.id,
                    title: title.trim(),
                    objective,
                    members: chosen.map((roleId) => ({ roleId })),
                    unmentionedPolicy: "last_speaker",
                  },
                },
                { label: "create room" },
              ).then((result) => {
                if (result._tag !== "Success") return;
                refreshRooms();
                selectRoom(result.value.id);
                setTitle("");
                setObjective("");
                setChosen([]);
              });
            }}
          />
          {canSave && provider ? (
            <>
              <Text layout={{ padding: 16 }}>
                {m(msg("Create a role"))} · {provider.displayName ?? provider.instanceId} ·{" "}
                {provider.models[0]?.name ?? ""}
              </Text>
              <TextInput
                key={`handle-${roleList.length}`}
                placeholder={m(msg("Role handle"))}
                onTextChanged={(change) => setHandle(change.text)}
                layout={{ minHeight: 36, margin: 16 }}
              />
              <TextInput
                key={`instructions-${roleList.length}`}
                multiline
                placeholder={m(msg("Role instructions"))}
                onTextChanged={(change) => setInstructions(change.text)}
                layout={{ minHeight: 72, margin: 16 }}
              />
              <Button
                label={m(msg("Save role"))}
                disabled={
                  !handle.trim() ||
                  roleList.some((role) => role.handle === handle.trim().toLowerCase())
                }
                onPress={() => {
                  const model = provider.models[0];
                  if (!model) return;
                  void runAtomCommand(
                    appAtomRegistry,
                    saveRoomRole,
                    {
                      environmentId,
                      input: newRoomRole(
                        provider.instanceId,
                        model.slug,
                        handle,
                        handle,
                        instructions,
                      ),
                    },
                    { label: "save room role" },
                  ).then((result) => {
                    if (result._tag !== "Success") return;
                    refreshRoles();
                    setHandle("");
                    setInstructions("");
                    setChosen((current) => [...new Set([...current, result.value.id])]);
                  });
                }}
              />
            </>
          ) : (
            !roleList.length && <Text>{m(msg("No roles available."))}</Text>
          )}
        </GroupedSection>
      ) : !room ? (
        <Text>{m(msg("Loading…"))}</Text>
      ) : (
        <>
          <GroupedSection title={room.title}>
            <Text fontSize={15} color={theme.muted} layout={{ padding: 16 }}>
              {room.objective} · {m(roomStatusLabels[room.status])} {room.pauseReason ?? ""}
            </Text>
            <View layout={{ flexDirection: "row", gap: 8, padding: 16 }}>
              <Button
                label={room.status === "active" ? m(msg("Pause")) : m(msg("Resume"))}
                compact
                disabled={!canOperate || room.status === "stopping"}
                onPress={() =>
                  void runAtomCommand(
                    appAtomRegistry,
                    roomLifecycle,
                    {
                      environmentId,
                      input: {
                        roomId: room.id,
                        action: room.status === "active" ? "pause" : "resume",
                      },
                    },
                    { label: "room lifecycle" },
                  ).then((result) => {
                    if (result._tag === "Success") refreshRooms();
                  })
                }
              />
            </View>
          </GroupedSection>
          {canAdd && remote.length > 0 && room.status !== "archived" && (
            <GroupedSection title={m(msg("Add remote member"))}>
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
              {available.length === 0 && <Text>{m(msg("No roles available."))}</Text>}
              {failed && <Text>{m(msg("Could not add the remote member."))}</Text>}
              <Button
                disabled={adding || !target || !available.some((role) => role.id === roleId)}
                label={m(msg("Add remote member"))}
                onPress={() => void addRemote()}
              />
            </GroupedSection>
          )}
          {room.members
            .filter((member) => member.status !== "removed")
            .map((member) => (
              <Button
                key={member.id}
                disabled={!canOperate}
                label={`@${member.role.handle} · ${member.status === "muted" ? m(msg("Unmute")) : m(msg("Take over privately"))}`}
                onPress={() =>
                  void runAtomCommand(
                    appAtomRegistry,
                    roomMemberAction,
                    {
                      environmentId,
                      input: {
                        roomId: room.id,
                        memberId: member.id,
                        action: member.status === "muted" ? "unmute" : "takeover",
                      },
                    },
                    { label: "room member" },
                  )
                }
              />
            ))}
          {(messages[0]?.sequence ?? 0) > 1 && (
            <Button
              label={m(msg("Load earlier messages"))}
              onPress={() =>
                void runAtomCommand(
                  appAtomRegistry,
                  roomHistory,
                  {
                    environmentId,
                    input: { roomId: room.id, beforeSequence: messages[0]!.sequence },
                  },
                  { label: "room history" },
                ).then((result) => {
                  if (result._tag === "Success") setOlder([...older, result.value]);
                })
              }
            />
          )}
          <RoomTimeline room={{ ...room, messages, activities }} />
          <GroupedSection title={m(msg("Message the room"))}>
            <TextInput
              multiline
              key={draftKey}
              defaultValue={composer}
              onTextChanged={(change) => setComposer(change.text)}
              layout={{ minHeight: 96, margin: 16 }}
            />
            <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 16 }}>
              {room.members
                .filter((member) => member.status === "active")
                .map((member) => (
                  <Button
                    key={member.id}
                    label={`@${member.role.handle}`}
                    compact
                    onPress={() => {
                      setDraftKey((key) => key + 1);
                      setComposer(
                        (current) => `${current}${current ? " " : ""}@${member.role.handle} `,
                      );
                    }}
                  />
                ))}
            </View>
            <View layout={{ padding: 16 }}>
              {working ? (
                <Button
                  tone="danger"
                  label={m(msg("Stop"))}
                  disabled={!canControl || interruptingRoom === room.id}
                  onPress={() => {
                    setInterruptingRoom(room.id);
                    void runAtomCommand(
                      appAtomRegistry,
                      roomLifecycle,
                      { environmentId, input: { roomId: room.id, action: "interrupt" } },
                      { label: "room interrupt" },
                    ).finally(() => setInterruptingRoom(null));
                  }}
                />
              ) : (
                <Button
                  label={m(msg("Send"))}
                  tone="primary"
                  disabled={!canPost || composer.trim() === "" || room.status !== "active"}
                  onPress={() => {
                    setSendingRoom(room.id);
                    void runAtomCommand(
                      appAtomRegistry,
                      postRoomMessage,
                      { environmentId, input: { roomId: room.id, text: composer } },
                      { label: "post room message" },
                    )
                      .then((result) => {
                        if (result._tag === "Success") {
                          setComposer((current) => (current === composer ? "" : current));
                          setDraftKey((key) => key + 1);
                        }
                      })
                      .finally(() => setSendingRoom(null));
                  }}
                />
              )}
            </View>
          </GroupedSection>
        </>
      )}
    </ScrollPage>
  );
}
