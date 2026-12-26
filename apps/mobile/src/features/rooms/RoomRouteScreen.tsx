import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type RoomId, type RoomMember } from "@t3tools/contracts/rooms";
import {
  roomRoleDisplay,
  roomMemberActivity,
  roomThreadKey,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import type { RoomMessage } from "@t3tools/contracts/rooms";
import { RoomTimeline } from "./RoomTimeline";
import {
  memberRun,
  roomDeliveryLabel,
  roomMessagePreview,
  roomCoordinationLabels,
  roomStorageLabels,
  roomStatusLabels,
  roomTurnCount,
} from "@t3tools/client-runtime/state/rooms";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  VoiceWaveform,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useEnvironmentQuery } from "../../state/query";
import {
  updateRoom,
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
  const [reply, setReply] = useState<RoomMessage>();
  const [choosing, setChoosing] = useState(false);
  const canUpdate = useAtomValue(updateRoom.permissionAtom(environmentId));
  const update = useAtomCommand(updateRoom);
  const room = detail.data;
  const [composer, setComposerState] = useState("");
  const composerRef = useRef("");
  const setComposer = (next: string) => {
    composerRef.current = next;
    setComposerState(next);
  };
  const [selection, setSelection] = useState<ComposerEditorSelection>({
    start: 0,
    end: 0,
  });
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const voiceBlocked =
    !room ||
    !canPost ||
    (room.status !== "active" && room.status !== "completed") ||
    (room.status === "active" && room.maxTurns > 0 && room.turnsUsed >= room.maxTurns) ||
    sending ||
    interrupting;
  const voiceInput = useVoiceInputController({
    ownerKey: `room:${environmentId}:${roomId}`,
    label: room?.title ?? "",
    readDraftMessage: () => composerRef.current,
    selection,
    disabled: voiceBlocked,
    hidden: voiceBlocked,
    onChangeDraftMessage: (text, nextSelection) => {
      setComposer(text);
      setSelection(nextSelection);
    },
    onChangeSelection: setSelection,
  });
  const voicePresentation = resolveVoiceComposerPresentation(voiceInput.state, m);
  const discardVoiceInput = voiceInput.discard;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shared recorder must release this draft when the room closes
  useEffect(() => discardVoiceInput, [discardVoiceInput]);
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
      statuses.get(roomThreadKey(member.environmentId ?? environmentId, member.threadId)),
    );
  const coordinator = members.find((member) => member.id === room.coordinatorId);
  const mode = coordinator
    ? `${m(roomCoordinationLabels.coordinator)} · @${coordinator.role.handle}`
    : m(roomCoordinationLabels.free);
  const options = [
    { id: null, label: m(roomCoordinationLabels.free) },
    ...members
      .filter((member) => member.status === "active")
      .map((member) => ({ id: member.id, label: "@" + member.role.handle })),
  ];
  const working = sending || interrupting || (room.status === "active" && room.hasWork);
  const readOnlyReason = !canPost
    ? gt`You cannot post in this room.`
    : room.status !== "active" && room.status !== "completed"
      ? room.status === "paused"
        ? gt`This room is paused. Resume it to send messages.`
        : gt`This room is not active.`
      : room.status === "active" && room.maxTurns > 0 && room.turnsUsed >= room.maxTurns
        ? gt`The room has used its turn budget.`
        : null;
  const glyphMembers = members.map((member) => ({
    id: member.id,
    name: roomRoleDisplay(member.role, m).name,
    handle: member.role.handle,
    accentColor: member.role.accentColor,
    status: member.status,
  }));

  const sendNow = async () => {
    const text = composerRef.current;
    if (readOnlyReason !== null || text.trim() === "") return;
    setSending(true);
    const result = await post({
      environmentId,
      input: { roomId: room.id, replyTo: reply?.id, text },
    }).finally(() => setSending(false));
    if (result._tag === "Success") setReply(undefined);
    if (result._tag === "Success" && composerRef.current === text) setComposer("");
  };
  const send = async () => {
    if (voiceInput.blocksSubmission) {
      voiceInput.queueSend(() => void sendNow());
      return;
    }
    await sendNow();
  };
  const phase = voiceInput.state.phase;
  const dictationCoversDraft =
    !voiceInput.draftHadText &&
    (phase === "recording" || phase === "transcribing" || phase === "post-processing");
  const dictationLevelFloats =
    voiceInput.draftHadText && (phase === "recording" || phase === "transcribing");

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
          {canControl && room.status !== "stopping" && room.status !== "completed" ? (
            room.status === "active" ? (
              <Button
                size="compact"
                label={gt`Pause`}
                onPress={() =>
                  void lifecycle({ environmentId, input: { roomId: room.id, action: "pause" } })
                }
              />
            ) : room.status === "archived" ? (
              <Button
                size="compact"
                label={m(roomStorageLabels.restore)}
                onPress={() =>
                  void lifecycle({ environmentId, input: { roomId: room.id, action: "restore" } })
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

        {canUpdate && members.length > 1 && (
          <View className="gap-1">
            <Button
              size="compact"
              tone="text"
              label={mode}
              onPress={() => setChoosing(!choosing)}
            />
            {choosing &&
              options.map((option) => (
                <Button
                  key={option.id ?? "free"}
                  size="compact"
                  tone="text"
                  label={option.label}
                  onPress={() => {
                    setChoosing(false);
                    void update({
                      environmentId,
                      input: { roomId: room.id, coordinatorId: option.id },
                    });
                  }}
                />
              ))}
          </View>
        )}
        {room.objective.trim() === "" ? null : (
          <AppText className="text-sm text-foreground-muted">{room.objective}</AppText>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-2">
            {members.map((member) => {
              const activity = activityOf(member);
              const pending = room.tasks?.find((task) => task.memberId === member.id)?.pending ?? 0;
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
                  label={`@${member.role.handle} · ${roomDeliveryLabel(memberRun(room, member.id)?.status, m)}${pending > 0 ? " · " + pending : ""}`}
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
        <RoomTimeline
          key={room.id}
          environmentId={environmentId}
          onRetry={
            canPost
              ? (text) => {
                  const next = [composerRef.current, text].filter(Boolean).join("\n");
                  setComposer(next);
                }
              : undefined
          }
          room={room}
          onReply={canPost ? setReply : undefined}
        />
        {room.messages.length === 0 ? (
          <AppText className="py-6 text-center text-foreground-muted">
            {gt`Start by @mentioning a member to wake them.`}
          </AppText>
        ) : null}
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
                      `${composerRef.current}${composerRef.current.trim() ? " " : ""}@${member.role.handle} `,
                    )
                  }
                />
              ))}
          </View>
        </ScrollView>
        {reply && (
          <View className="flex-row items-center">
            <AppText className="flex-1 text-xs text-foreground-muted" numberOfLines={2}>
              ↳ {roomMessagePreview(reply)}
            </AppText>
            <Button
              size="compact"
              tone="text"
              label={gt`Cancel`}
              onPress={() => setReply(undefined)}
            />
          </View>
        )}
        <ComposerDictationError
          error={phase === "error" ? voiceInput.state.error : null}
          code={voiceInput.state.errorCode}
          onDismiss={voiceInput.cancel}
        />
        <View className="relative flex-row items-end gap-1">
          {dictationLevelFloats ? (
            <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-2">
              <ComposerDictationLevelPill audioLevels={voiceInput.audioLevels} />
            </View>
          ) : null}
          <View className="min-w-0 flex-1">
            <AppTextInput
              accessibilityLabel={gt`Room message`}
              accessibilityElementsHidden={dictationCoversDraft}
              importantForAccessibility={dictationCoversDraft ? "no-hide-descendants" : "auto"}
              placeholder={gt`Message the room. Use @handle to wake a member.`}
              value={composer}
              onChangeText={setComposer}
              selection={selection}
              onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
              readOnly={readOnlyReason !== null || voiceInput.freezesEditor}
              multiline
              className="min-w-0 rounded-xl border border-foreground/30 bg-card px-3 py-2"
              style={{ opacity: dictationCoversDraft ? 0 : 1 }}
            />
            {dictationCoversDraft ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                className="absolute inset-x-3 top-3 flex-row items-center"
                style={{ height: 24 }}
              >
                <VoiceWaveform audioLevels={voiceInput.audioLevels} height={24} />
              </View>
            ) : null}
          </View>
          <ComposerDictationButton
            state={voiceInput.state}
            statusLabel={voicePresentation.statusLabel}
            isAvailable={voiceInput.isAvailable}
            disabled={voiceBlocked}
            onStart={voiceInput.start}
            onStop={voiceInput.stop}
            onCancel={voiceInput.cancel}
          />
        </View>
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
              disabled={
                readOnlyReason !== null || (composer.trim() === "" && !voiceInput.blocksSubmission)
              }
              onPress={() => void send()}
            />
          )}
        </View>
      </View>
    </View>
  );
}
