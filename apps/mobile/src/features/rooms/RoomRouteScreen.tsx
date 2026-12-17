import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { type EnvironmentId, type RoomId, type RoomMember } from "@t3tools/contracts";
import {
  roomRoleDisplay,
  roomMemberActivity,
  roomThreadKey,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import { RoomTimeline } from "./RoomTimeline";
import {
  roomStorageLabels,
  roomStatusLabels,
  roomTurnCount,
} from "@t3tools/client-runtime/state/rooms";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useEnvironmentQuery } from "../../state/query";
import {
  postRoomMessage,
  roomDetail,
  roomLifecycle,
  threadStatusByKeyAtom,
} from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { RoomGlyph, RoomGlyphStack } from "./RoomGlyph";

const ACTIVITY_DOT_COLOR: Readonly<Record<RoomMemberActivity, string>> = {
  "needs-you": "#f59e0b",
  working: "#0ea5e9",
  failed: "#ef4444",
  muted: "#9ca3af80",
  idle: "#9ca3af",
};

function ActivityDot({ activity }: { readonly activity: RoomMemberActivity }) {
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: ACTIVITY_DOT_COLOR[activity],
      }}
    />
  );
}

export type RoomParams = {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
};

/** A room's conversation: member strip, timeline, and composer. */
export function RoomRouteScreen({ route }: StaticScreenProps<RoomParams>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId: EnvironmentId = route.params.environmentId;
  const roomId: RoomId = route.params.roomId;
  const detail = useEnvironmentQuery(roomDetail({ environmentId, input: { roomId } }));
  const statuses = useAtomValue(threadStatusByKeyAtom);
  const post = useAtomCommand(postRoomMessage);
  const lifecycle = useAtomCommand(roomLifecycle);
  const canControl = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const canPost = useAtomValue(postRoomMessage.permissionAtom(environmentId));
  const room = detail.data;
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  if (!room) {
    return (
      <View className="flex-1 items-center justify-center bg-screen p-6">
        <NativeStackScreenOptions options={{ title: gt`Room` }} />
        <AppText className="text-foreground-muted">{detail.error ?? gt`Loading…`}</AppText>
      </View>
    );
  }
  const members = room.members.filter((member) => member.status !== "removed");
  const activityOf = (member: RoomMember) =>
    roomMemberActivity(
      { status: member.status },
      statuses.get(roomThreadKey(environmentId, member.threadId)),
    );
  const working = sending || interrupting || (room.status === "active" && room.hasWork);
  const readOnlyReason = !canPost
    ? gt`You cannot post in this room.`
    : room.status !== "active"
      ? room.status === "paused"
        ? gt`This room is paused. Resume it to send messages.`
        : gt`This room is not active.`
      : room.maxTurns > 0 && room.turnsUsed >= room.maxTurns
        ? gt`The room has used its turn budget.`
        : null;
  const glyphMembers = members.map((member) => ({
    id: member.id,
    name: roomRoleDisplay(member.role, m).name,
    handle: member.role.handle,
    accentColor: member.role.accentColor,
    status: member.status,
  }));

  const send = async () => {
    if (readOnlyReason !== null || composer.trim() === "") return;
    const text = composer;
    setSending(true);
    const result = await post({ environmentId, input: { roomId: room.id, text } }).finally(() =>
      setSending(false),
    );
    if (result._tag === "Success") setComposer((current) => (current === text ? "" : current));
  };

  return (
    <View className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ title: room.title }} />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-3 p-4"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <View className="flex-row items-center gap-2">
          <RoomGlyphStack members={glyphMembers} size={24} />
          <View className="min-w-0 flex-1">
            <AppText className="font-t3-semibold" numberOfLines={1}>
              {room.title}
            </AppText>
            <AppText className="text-xs text-foreground-muted">
              {m(roomStatusLabels[room.status])} · {roomTurnCount(room)} {gt`turns`}
            </AppText>
          </View>
          {canControl && room.status !== "stopping" ? (
            room.status === "active" ? (
              <Button
                size="compact"
                label={gt`Pause`}
                onPress={() =>
                  void lifecycle({ environmentId, input: { roomId: room.id, action: "pause" } })
                }
              />
            ) : (
              <Button
                size="compact"
                label={gt`Resume`}
                onPress={() =>
                  void lifecycle({ environmentId, input: { roomId: room.id, action: "resume" } })
                }
              />
            )
          ) : null}
        </View>

        {room.objective.trim() === "" ? null : (
          <AppText className="text-sm text-foreground-muted">{room.objective}</AppText>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-2">
            {members.map((member) => {
              const activity = activityOf(member);
              const unread = Math.max(0, room.nextSequence - member.unreadFrom);
              return (
                <Button
                  key={member.id}
                  size="compact"
                  tone="secondary"
                  leading={
                    <View className="flex-row items-center gap-1.5">
                      <RoomGlyph
                        name={roomRoleDisplay(member.role, m).name}
                        accentColor={member.role.accentColor}
                        size={18}
                      />
                      <ActivityDot activity={activity} />
                    </View>
                  }
                  label={
                    unread > 0 ? `@${member.role.handle} · ${unread}` : `@${member.role.handle}`
                  }
                  accessibilityHint={gt`Open member transcript`}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.push("Thread", {
                        environmentId: member.environmentId ?? environmentId,
                        threadId: member.threadId,
                      }),
                    )
                  }
                />
              );
            })}
          </View>
        </ScrollView>

        {room.storageWarning && (
          <AppText className="text-sm text-foreground-muted">
            {m(roomStorageLabels.warning)}
          </AppText>
        )}
        {room.messages.length === 0 ? (
          <AppText className="py-6 text-center text-foreground-muted">
            {gt`Start by @mentioning a member to wake them.`}
          </AppText>
        ) : (
          <RoomTimeline room={room} />
        )}
      </ScrollView>

      <View className="gap-2 border-t border-border bg-screen p-3">
        {readOnlyReason === null ? null : (
          <AppText className="text-xs text-foreground-muted">{readOnlyReason}</AppText>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-1.5">
            {members
              .filter((member) => member.status === "active")
              .map((member) => (
                <Button
                  key={member.id}
                  size="compact"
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
        </ScrollView>
        <AppTextInput
          accessibilityLabel={gt`Room message`}
          placeholder={gt`Message the room. Use @handle to wake a member.`}
          value={composer}
          onChangeText={setComposer}
          multiline
        />
        <View className="flex-row justify-end gap-2">
          {working ? (
            <Button
              tone="danger"
              label={gt`Stop`}
              disabled={!canControl || interrupting}
              onPress={() => {
                setInterrupting(true);
                void lifecycle({
                  environmentId,
                  input: { roomId: room.id, action: "interrupt" },
                }).finally(() => setInterrupting(false));
              }}
            />
          ) : (
            <Button
              tone="primary"
              label={gt`Send`}
              disabled={readOnlyReason !== null || composer.trim() === ""}
              onPress={() => void send()}
            />
          )}
        </View>
      </View>
    </View>
  );
}
