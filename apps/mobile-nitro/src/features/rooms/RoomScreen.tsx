import { RoomTimeline } from "./RoomTimeline.tsx";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  roomStorageLabels,
  roomStatusLabels,
  roomTurnCount,
} from "@t3tools/client-runtime/state/rooms";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useState } from "react";

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useMessages } from "../../i18n/messages.ts";
import type { TabStackRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { postRoomMessage, roomDetail, roomLifecycle } from "../../state/rooms.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

/** A room's conversation: member strip, timeline, and composer. */
export function RoomScreen() {
  const params = useRoute().params as TabStackRoutes["Room"];
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<TabStackRoutes>>();
  const detail = useAtomValue(
    roomDetail({ environmentId: params.environmentId, input: { roomId: params.roomId } }),
  );
  const refreshDetail = useAtomRefresh(
    roomDetail({ environmentId: params.environmentId, input: { roomId: params.roomId } }),
  );
  const canPost = useAtomValue(postRoomMessage.permissionAtom(params.environmentId));
  const canControl = useAtomValue(roomLifecycle.permissionAtom(params.environmentId));
  const room = AsyncResult.getOrElse(detail, () => null);
  const [composer, setComposer] = useState("");
  const [draftKey, setDraftKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  if (!room) {
    return (
      <View layout={{ padding: 20 }}>
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Loading…"))}
        </Text>
      </View>
    );
  }
  const members = room.members.filter((member) => member.status !== "removed");

  const working = sending || interrupting || (room.status === "active" && room.hasWork);
  const readOnly =
    room.status !== "active"
      ? m(msg("This room is not active."))
      : room.maxTurns > 0 && room.turnsUsed >= room.maxTurns
        ? m(msg("The room has used its turn budget."))
        : null;
  const lifecycle = (action: "pause" | "resume" | "interrupt") =>
    runAtomCommand(
      appAtomRegistry,
      roomLifecycle,
      { environmentId: params.environmentId, input: { roomId: room.id, action } },
      { label: `room ${action}` },
    ).then(() => refreshDetail());
  const send = () => {
    if (readOnly !== null || composer.trim() === "") return;
    setSending(true);
    void runAtomCommand(
      appAtomRegistry,
      postRoomMessage,
      { environmentId: params.environmentId, input: { roomId: room.id, text: composer } },
      { label: "post room message" },
    )
      .then((result) => {
        if (result._tag === "Success") {
          setComposer((current) => (current === composer ? "" : current));
          setDraftKey((key) => key + 1);
        }
      })
      .finally(() => setSending(false));
  };

  return (
    <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View layout={{ flex: 1 }}>
          <Text fontSize={20} fontWeight="semibold" color={theme.foreground}>
            {room.title}
          </Text>
          <Text fontSize={12} color={theme.muted}>
            {`${m(roomStatusLabels[room.status])} · ${roomTurnCount(room)}`}
          </Text>
        </View>
        {!canControl || room.status === "stopping" ? null : room.status === "active" ? (
          <Button compact label={m(msg("Pause"))} onPress={() => lifecycle("pause")} />
        ) : (
          <Button compact label={m(msg("Resume"))} onPress={() => lifecycle("resume")} />
        )}
      </View>
      {room.objective.trim() === "" ? null : (
        <Text fontSize={14} color={theme.muted}>
          {room.objective}
        </Text>
      )}

      <GroupedSection title={m(msg("Members"))}>
        {members.map((member) => (
          <Button
            key={member.id}
            compact
            label={`@${member.role.handle} · ${roomRoleDisplay(member.role, m).name}`}
            onPress={() =>
              navigation.push("Thread", {
                environmentId: member.environmentId ?? params.environmentId,
                threadId: member.threadId,
                title: roomRoleDisplay(member.role, m).name,
                subtitle: "",
              })
            }
          />
        ))}
      </GroupedSection>

      <GroupedSection title={m(msg("Messages"))}>
        {room.storageWarning && (
          <Text fontSize={14} color={theme.muted}>
            {m(roomStorageLabels.warning)}
          </Text>
        )}
        {room.messages.length === 0 ? (
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Start by @mentioning a member to wake them."))}
          </Text>
        ) : (
          <RoomTimeline room={room} />
        )}
      </GroupedSection>

      <GroupedSection title={m(msg("Composer"))}>
        <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {members
            .filter((member) => member.status === "active")
            .map((member) => (
              <Button
                key={member.id}
                compact
                tone="text"
                label={`@${member.role.handle}`}
                onPress={() =>
                  setComposer(
                    (current) => `${current}${current.trim() ? " " : ""}@${member.role.handle} `,
                  )
                }
              />
            ))}
        </View>
        <TextInput
          key={draftKey}
          defaultValue={composer}
          multiline
          placeholder={m(msg("Message the room. Use @handle to wake a member."))}
          onTextChanged={(change) => setComposer(change.text)}
          layout={{ minHeight: 80, margin: 16 }}
        />
        {readOnly === null ? null : (
          <Text fontSize={12} color={theme.muted}>
            {readOnly}
          </Text>
        )}
        <View layout={{ flexDirection: "row", gap: 8 }}>
          {working ? (
            <Button
              compact
              tone="danger"
              label={m(msg("Stop"))}
              disabled={!canControl || interrupting}
              onPress={() => {
                setInterrupting(true);
                void lifecycle("interrupt").finally(() => setInterrupting(false));
              }}
            />
          ) : (
            <Button
              compact
              tone="primary"
              label={m(msg("Send"))}
              disabled={!canPost || readOnly !== null || composer.trim() === ""}
              onPress={send}
            />
          )}
        </View>
      </GroupedSection>
    </ScrollPage>
  );
}
