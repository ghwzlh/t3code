import type { RoomMember, RoomMessage } from "@t3tools/contracts/rooms";
import { RoomTimeline } from "./RoomTimeline.tsx";
import {
  roomMemberActivity,
  roomRoleDisplay,
  roomThreadKey,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  memberRun,
  roomDeliveryLabel,
  roomMessagePreview,
  roomCoordinationLabels,
  roomStorageLabels,
  roomStatusLabels,
  roomTurnCount,
} from "@t3tools/client-runtime/state/rooms";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useMessages } from "../../i18n/messages.ts";
import type { TabStackRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  updateRoom,
  postRoomMessage,
  roomDetail,
  roomLifecycle,
  threadStatusByKeyAtom,
} from "../../state/rooms.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { setFocusedTextSelection } from "../../ui/uikit.ts";
import { useDictation } from "../thread/dictation.ts";
import { resolveVoiceComposerPresentation } from "../voice/voiceInputPresentation.ts";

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
      layout={{ width: 6, height: 6 }}
      style={{ background: ACTIVITY_DOT_COLOR[activity], cornerRadius: 3 }}
    />
  );
}

/** A room's conversation: member strip, timeline, and composer. */
export function RoomScreen() {
  const params = useRoute().params as TabStackRoutes["Room"];
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<TabStackRoutes>>();
  const detail = useAtomValue(
    roomDetail({ environmentId: params.environmentId, input: { roomId: params.roomId } }),
  );
  const statuses = useAtomValue(threadStatusByKeyAtom);
  const refreshDetail = useAtomRefresh(
    roomDetail({ environmentId: params.environmentId, input: { roomId: params.roomId } }),
  );
  const canPost = useAtomValue(postRoomMessage.permissionAtom(params.environmentId));
  const canControl = useAtomValue(roomLifecycle.permissionAtom(params.environmentId));
  const [reply, setReply] = useState<RoomMessage>();
  const [choosing, setChoosing] = useState(false);
  const canUpdate = useAtomValue(updateRoom.permissionAtom(params.environmentId));
  const room = AsyncResult.getOrElse(detail, () => null);
  const [composer, setComposerState] = useState("");
  const composerRef = useRef("");
  const setComposer = (next: string) => {
    composerRef.current = next;
    setComposerState(next);
  };
  const inputRef = useRef<TextInputRef>(null);
  const selectionRef = useRef({ start: 0, end: 0 });
  const [draftKey, setDraftKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const ownerKey = `room:${params.environmentId}:${params.roomId}`;
  const voiceBlocked =
    !room ||
    !canPost ||
    (room.status !== "active" && room.status !== "completed") ||
    (room.status === "active" && room.maxTurns > 0 && room.turnsUsed >= room.maxTurns) ||
    sending ||
    interrupting;
  const dictation = useDictation({
    disabled: voiceBlocked,
    ownerKey,
    recordingHandler: null,
    label: room?.title ?? "",
    readDraft: () => {
      const live = inputRef.current;
      const text = live?.text ?? composerRef.current;
      const range = live?.selectedTextRange ?? selectionRef.current;
      return {
        ownerKey,
        text,
        selection: { start: range.start, end: range.end },
      };
    },
    commitDraft: (text, nextSelection) => {
      inputRef.current?.setText(text);
      setComposer(text);
      selectionRef.current = nextSelection;
      setFocusedTextSelection(nextSelection.start, nextSelection.end);
    },
  });
  const pendingDictationSend = useRef(false);
  const sendAfterDictation = useEffectEvent(() => {
    if (!pendingDictationSend.current || !dictation.takeQueuedSend()) return;
    pendingDictationSend.current = false;
    send();
  });
  useEffect(() => {
    if (dictation.sendReady) {
      sendAfterDictation();
    } else if (
      pendingDictationSend.current &&
      !dictation.sendQueued &&
      (dictation.state.phase === "idle" || dictation.state.phase === "error")
    ) {
      pendingDictationSend.current = false;
    }
  }, [dictation.sendReady, dictation.sendQueued, dictation.state.phase]);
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
  const activityOf = (member: RoomMember) =>
    roomMemberActivity(
      { status: member.status },
      statuses.get(roomThreadKey(member.environmentId ?? params.environmentId, member.threadId)),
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
  const phase = dictation.state.phase;
  const recording = phase === "recording";
  const transcribing = phase === "transcribing" || phase === "post-processing";
  const preparing = phase === "preparing";
  const dictating = preparing || recording || transcribing;
  const dictationPresentation = resolveVoiceComposerPresentation(dictation.state, m);
  const canQueueDictationSend =
    (recording || (transcribing && !dictation.rawAudio)) && !dictation.sendQueued;
  const working = sending || interrupting || (room.status === "active" && room.hasWork);
  const readOnly =
    room.status !== "active" && room.status !== "completed"
      ? m(msg("This room is not active."))
      : room.status === "active" && room.maxTurns > 0 && room.turnsUsed >= room.maxTurns
        ? m(msg("The room has used its turn budget."))
        : null;
  const lifecycle = (action: "pause" | "resume" | "restore" | "interrupt") =>
    runAtomCommand(
      appAtomRegistry,
      roomLifecycle,
      { environmentId: params.environmentId, input: { roomId: room.id, action } },
      { label: `room ${action}` },
    ).then(() => refreshDetail());
  function send() {
    if (room === null || readOnly !== null || !canPost) return;
    if (dictating) {
      if (!canQueueDictationSend) return;
      if (dictation.queueSend()) pendingDictationSend.current = true;
      return;
    }
    const text = composerRef.current;
    if (text.trim() === "") return;
    setSending(true);
    void runAtomCommand(
      appAtomRegistry,
      postRoomMessage,
      {
        environmentId: params.environmentId,
        input: { roomId: room.id, replyTo: reply?.id, text },
      },
      { label: "post room message" },
    )
      .then((result) => {
        if (result._tag === "Success") {
          if (composerRef.current === text) {
            inputRef.current?.setText("");
            setComposer("");
            setDraftKey((key) => key + 1);
          }
          setReply(undefined);
        }
      })
      .finally(() => setSending(false));
  }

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
        {!canControl ||
        room.status === "completed" ||
        room.status === "stopping" ? null : room.status === "active" ? (
          <Button compact label={m(msg("Pause"))} onPress={() => lifecycle("pause")} />
        ) : room.status === "archived" ? (
          <Button
            compact
            label={m(roomStorageLabels.restore)}
            onPress={() => lifecycle("restore")}
          />
        ) : (
          <Button compact label={m(msg("Resume"))} onPress={() => lifecycle("resume")} />
        )}
      </View>
      {canUpdate && members.length > 1 && (
        <View layout={{ gap: 4 }}>
          <Button compact tone="text" label={mode} onPress={() => setChoosing(!choosing)} />
          {choosing &&
            options.map((option) => (
              <Button
                key={option.id ?? "free"}
                compact
                tone="text"
                label={option.label}
                onPress={() => {
                  setChoosing(false);
                  void runAtomCommand(
                    appAtomRegistry,
                    updateRoom,
                    {
                      environmentId: params.environmentId,
                      input: { roomId: room.id, coordinatorId: option.id },
                    },
                    { label: "room coordinator" },
                  ).then(() => refreshDetail());
                }}
              />
            ))}
        </View>
      )}
      {room.objective.trim() === "" ? null : (
        <Text fontSize={14} color={theme.muted}>
          {room.objective}
        </Text>
      )}

      <GroupedSection title={m(msg("Members"))}>
        {members.map((member) => (
          <View
            key={member.id}
            layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}
          >
            <ActivityDot activity={activityOf(member)} />
            <Button
              compact
              label={`@${member.role.handle} · ${roomRoleDisplay(member.role, m).name} · ${roomDeliveryLabel(memberRun(room, member.id)?.status, m)}`}
              onPress={() =>
                navigation.push("Thread", {
                  environmentId: member.environmentId ?? params.environmentId,
                  threadId: member.threadId,
                  title: roomRoleDisplay(member.role, m).name,
                  subtitle: "",
                })
              }
            />
          </View>
        ))}
      </GroupedSection>

      <GroupedSection title={m(msg("Messages"))}>
        {room.storageWarning && (
          <Text fontSize={14} color={theme.muted}>
            {m(roomStorageLabels.warning)}
          </Text>
        )}
        <RoomTimeline
          key={room.id}
          environmentId={params.environmentId}
          onRetry={
            canPost
              ? (text) => {
                  const next = [composerRef.current, text].filter(Boolean).join("\n");
                  inputRef.current?.setText(next);
                  setComposer(next);
                }
              : undefined
          }
          room={room}
          onReply={canPost ? setReply : undefined}
        />
        {room.messages.length === 0 ? (
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Start by @mentioning a member to wake them."))}
          </Text>
        ) : null}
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
                onPress={() => {
                  const current = composerRef.current;
                  const next = `${current}${current.trim() ? " " : ""}@${member.role.handle} `;
                  inputRef.current?.setText(next);
                  setComposer(next);
                  setFocusedTextSelection(next.length);
                }}
              />
            ))}
        </View>
        {reply && (
          <View layout={{ gap: 4 }}>
            <Text numberOfLines={2} fontSize={12} color={theme.muted}>
              ↳ {roomMessagePreview(reply)}
            </Text>
            <Button
              compact
              tone="text"
              label={m(msg("Cancel"))}
              onPress={() => setReply(undefined)}
            />
          </View>
        )}
        {dictation.state.error !== null ? (
          <Text fontSize={12} color={theme.danger}>
            {dictation.state.error}
          </Text>
        ) : null}
        <View
          layout={{ borderWidth: 1, padding: 12 }}
          style={{ background: theme.card, cornerRadius: 14, borderColor: theme.border }}
        >
          <TextInput
            ref={inputRef}
            key={draftKey}
            defaultValue={composer}
            multiline
            placeholder={m(msg("Message the room. Use @handle to wake a member."))}
            onTextChanged={(change) => {
              setComposer(change.text);
              const range = change.selectedTextRange;
              if (range !== undefined)
                selectionRef.current = { start: range.start, end: range.end };
            }}
            onSelectionChanged={(change) => {
              const range = change.selectedTextRange;
              if (range !== undefined)
                selectionRef.current = { start: range.start, end: range.end };
            }}
            layout={{ minHeight: 80 }}
          />
        </View>
        {readOnly === null ? null : (
          <Text fontSize={12} color={theme.muted}>
            {readOnly}
          </Text>
        )}
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {dictation.isAvailable || dictating ? (
            <Button
              compact
              tone={recording ? "danger" : "secondary"}
              icon={recording ? "stop.fill" : "mic"}
              label={
                recording
                  ? m(msg("Stop voice input"))
                  : preparing || transcribing
                    ? (dictationPresentation.statusLabel ?? m(msg("Preparing voice input")))
                    : m(msg("Start dictation"))
              }
              disabled={
                recording
                  ? dictation.sendQueued
                  : preparing || transcribing || voiceBlocked || dictation.sendQueued
              }
              onPress={recording ? dictation.stop : dictation.start}
            />
          ) : null}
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
              disabled={
                !canPost ||
                readOnly !== null ||
                dictation.sendQueued ||
                (dictating ? !canQueueDictationSend : composer.trim() === "")
              }
              onPress={send}
            />
          )}
        </View>
      </GroupedSection>
    </ScrollPage>
  );
}
