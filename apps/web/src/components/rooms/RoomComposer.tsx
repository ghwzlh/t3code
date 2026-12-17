import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, Room, RoomMemberId, RoomMessage } from "@t3tools/contracts";
import { RoomProjectPanel } from "./RoomProjectPanel";
import { StopGenerationButton } from "../chat/ComposerPrimaryActions";
import { SendLater } from "../chat/SendLater";
import { Clock3Icon, SendIcon } from "lucide-react";
import {
  useImperativeHandle,
  type Ref,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  useRef,
} from "react";
import { useGT, useLocale } from "gt-react";

import { useAtomCommand } from "../../state/use-atom-command";
import { scheduleRoomMessage, postRoomMessage, roomLifecycle, updateRoom } from "../../state/rooms";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { RoomAvatar } from "./RoomAvatar";

interface MentionMatch {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

function detectMention(value: string, caret: number): MentionMatch | null {
  const before = value.slice(0, caret);
  const match = /(?:^|[\s(])@([\p{L}\p{N}_-]*)$/u.exec(before);
  if (match === null) return null;
  const start = before.lastIndexOf("@");
  return start < 0 ? null : { start, end: caret, query: match[1] ?? "" };
}

export interface RoomComposerHandle {
  reply: (message: RoomMessage) => void;
}
export function RoomComposer({
  ref,
  environmentId,
  room,
  onSend,
  onStop,
  onReplyTargetChange,
  canPost: canPostOverride,
  canControl: canControlOverride,
}: {
  readonly ref?: Ref<RoomComposerHandle>;
  readonly environmentId: EnvironmentId;
  readonly room: Room;
  readonly onSend?: ((text: string) => void | Promise<void>) | undefined;
  readonly onStop?: (() => void) | undefined;
  readonly onReplyTargetChange?:
    | ((input: {
        unmentionedPolicy: Room["unmentionedPolicy"];
        defaultMemberId?: RoomMemberId | null;
      }) => void | Promise<void>)
    | undefined;
  readonly canPost?: boolean | undefined;
  readonly canControl?: boolean | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const schedule = useAtomCommand(scheduleRoomMessage);
  const canSchedule = useAtomValue(scheduleRoomMessage.permissionAtom(environmentId));
  const post = useAtomCommand(postRoomMessage);
  const update = useAtomCommand(updateRoom);
  const lifecycle = useAtomCommand(roomLifecycle);
  const postPermission = useAtomValue(postRoomMessage.permissionAtom(environmentId));
  const controlPermission = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const canPost = canPostOverride ?? postPermission;
  const canControl = canControlOverride ?? controlPermission;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [mention, setMention] = useState<MentionMatch | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [postedSequence, setPostedSequence] = useState(0);
  const hasWork =
    sending || (room.status === "active" && (room.hasWork || room.nextSequence < postedSequence));
  const showStop = canControl && (hasWork || interrupting);
  const canSend = canPost && !hasWork && !interrupting && !scheduling && room.status === "active";

  const activeMembers = room.members.filter((member) => member.status === "active");
  useImperativeHandle(ref, () => ({
    reply(message) {
      const member = activeMembers.find((item) => item.id === message.sender.memberId);
      const quoted = message.text
        .replaceAll("@", "＠")
        .split("\n")
        .map((line) => "> " + line)
        .join("\n");
      setDraft(
        (current) =>
          `${current ? current + "\n" : ""}${quoted}\n${member ? "@" + member.role.handle + " " : ""}`,
      );
      setMention(null);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
          el.scrollIntoView({ block: "nearest" });
        }
      });
    },
  }));
  const candidates =
    mention === null
      ? []
      : [
          ...("all".includes(mention.query.toLowerCase())
            ? [{ kind: "all" as const, handle: "all", label: gt`all` }]
            : []),
          ...activeMembers
            .filter(
              (member) =>
                member.role.handle.toLowerCase().includes(mention.query.toLowerCase()) ||
                member.role.name.toLowerCase().includes(mention.query.toLowerCase()),
            )
            .map((member) => ({
              kind: "member" as const,
              handle: member.role.handle,
              label: member.role.name,
              member,
            })),
        ];
  const activeIndex = candidates.length === 0 ? 0 : Math.min(mentionIndex, candidates.length - 1);

  const insert = (handle: string, match?: MentionMatch | null) => {
    const textarea = textareaRef.current;
    const start = match?.start ?? textarea?.selectionStart ?? draft.length;
    const end = match?.end ?? textarea?.selectionEnd ?? start;
    const next = `${draft.slice(0, start)}@${handle} ${draft.slice(end)}`;
    setDraft(next);
    setMention(null);
    const caret = start + handle.length + 2;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const currentTarget =
    room.unmentionedPolicy === "member"
      ? (activeMembers.find((member) => member.id === room.defaultMemberId)?.role.name ??
        gt`Nobody`)
      : room.unmentionedPolicy === "last_speaker"
        ? gt`Last speaker`
        : room.unmentionedPolicy === "all"
          ? gt`Everyone`
          : gt`Nobody`;

  const setTarget = async (value: string) => {
    const policy: Room["unmentionedPolicy"] =
      value === "last_speaker" || value === "all"
        ? value
        : value.startsWith("member:")
          ? "member"
          : "none";
    const defaultMemberId = value.startsWith("member:")
      ? (value.slice("member:".length) as RoomMemberId)
      : null;
    if (onReplyTargetChange !== undefined) {
      await onReplyTargetChange({
        unmentionedPolicy: policy,
        defaultMemberId,
      });
      return;
    }
    await update({
      environmentId,
      input: { roomId: room.id, unmentionedPolicy: policy, defaultMemberId },
    });
  };

  const send = async () => {
    const text = draft.trim();
    if (text === "" || !canSend) return;
    setSending(true);
    try {
      if (onSend !== undefined) {
        await onSend(text);
        setDraft((current) => (current === draft ? "" : current));
        return;
      }
      const result = await post({ environmentId, input: { roomId: room.id, text } });
      if (result._tag === "Success") {
        setPostedSequence(room.nextSequence + 1);
        setDraft((current) => (current === draft ? "" : current));
      }
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    if (!showStop || interrupting) return;
    setInterrupting(true);
    try {
      if (onStop) onStop();
      else await lifecycle({ environmentId, input: { roomId: room.id, action: "interrupt" } });
    } finally {
      setInterrupting(false);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (mention !== null && candidates.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % candidates.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + candidates.length) % candidates.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insert(candidates[activeIndex]!.handle, mention);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMention(null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <div className="relative flex flex-col gap-2">
      {mention !== null && candidates.length > 0 ? (
        <div
          role="listbox"
          data-room-mention-popover=""
          className="absolute bottom-full left-0 z-20 mb-2 w-64 overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-md"
        >
          {candidates.map((candidate, index) => (
            <button
              key={candidate.kind === "all" ? "__all__" : candidate.handle}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                index === activeIndex ? "bg-accent" : "hover:bg-accent",
              )}
              onMouseDown={(event) => {
                event.preventDefault();
                insert(candidate.handle, mention);
              }}
            >
              {candidate.kind === "member" ? (
                <RoomAvatar
                  name={candidate.member.role.name}
                  handle={candidate.member.role.handle}
                  avatar={candidate.member.role.avatar}
                  accentColor={candidate.member.role.accentColor}
                  providerInstanceId={candidate.member.role.providerInstanceId}
                  size={18}
                />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{candidate.label}</span>
              <span className="text-3xs text-muted-foreground">@{candidate.handle}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" size="xs-pill" variant="ghost" onClick={() => insert("all")}>
          @all
        </Button>
        {activeMembers.map((member) => (
          <Button
            key={member.id}
            type="button"
            size="xs-pill"
            variant="ghost"
            onClick={() => insert(member.role.handle)}
          >
            <RoomAvatar
              name={member.role.name}
              handle={member.role.handle}
              avatar={member.role.avatar}
              accentColor={member.role.accentColor}
              providerInstanceId={member.role.providerInstanceId}
              size={14}
            />
            {member.role.name}
          </Button>
        ))}
      </div>

      {room.scheduled?.length ? (
        <div className="max-h-24 overflow-y-auto" data-room-scheduled="">
          {room.scheduled.map((item) => (
            <div key={item.id} className="flex items-center gap-2 text-xs text-muted-foreground">
              <Clock3Icon className="size-3 shrink-0" />
              <time dateTime={item.sendAt} className="shrink-0">
                {item.failed
                  ? gt`Failed`
                  : new Date(item.sendAt).toLocaleString(locale, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
              </time>
              <span className="flex-1 truncate">{item.preview}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={!canSchedule}
                onClick={() =>
                  void schedule({ environmentId, input: { roomId: room.id, cancelId: item.id } })
                }
              >{gt`Cancel`}</Button>
            </div>
          ))}
        </div>
      ) : null}
      <Textarea
        ref={textareaRef}
        size="sm"
        value={draft}
        aria-label={gt`Room message`}
        placeholder={
          room.unmentionedPolicy === "member"
            ? gt`Room message`
            : gt`Message the room. Use @handle to wake a member.`
        }
        onChange={(event) => {
          const value = event.currentTarget.value;
          setDraft(value);
          setMention(detectMention(value, event.currentTarget.selectionStart ?? value.length));
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setMention(null)}
        className="min-h-20"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <RoomProjectPanel room={room} environmentId={environmentId} />
          <Menu>
            <MenuTrigger render={<Button type="button" size="xs" variant="ghost" />}>
              <span className="truncate">
                {gt`Reply`} · {currentTarget}
              </span>
            </MenuTrigger>
            <MenuPopup side="top" align="start">
              <MenuRadioGroup
                value={
                  room.unmentionedPolicy === "member"
                    ? `member:${room.defaultMemberId}`
                    : room.unmentionedPolicy
                }
                onValueChange={(value) => void setTarget(value)}
              >
                <MenuRadioItem value="none">{gt`Nobody`}</MenuRadioItem>
                <MenuRadioItem value="last_speaker">{gt`Last speaker`}</MenuRadioItem>
                <MenuRadioItem value="all">{gt`Everyone`}</MenuRadioItem>
                {activeMembers.map((member) => (
                  <MenuRadioItem key={member.id} value={`member:${member.id}`}>
                    {member.role.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
          {room.status !== "active" ? (
            <span>{room.pauseReason ?? gt`The room is not accepting messages.`}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {canSchedule ? (
            <SendLater
              disabled={
                !canPost || scheduling || sending || !draft.trim() || room.status !== "active"
              }
              onSchedule={async (halfHours) => {
                setScheduling(true);
                try {
                  const result = await schedule({
                    environmentId,
                    input: { roomId: room.id, text: draft.trim(), halfHours },
                  });
                  if (result._tag !== "Success") return false;
                  setDraft((current) => (current === draft ? "" : current));
                  return true;
                } finally {
                  setScheduling(false);
                }
              }}
            />
          ) : null}
          {showStop ? (
            <StopGenerationButton
              stopPhase={interrupting ? "pending" : null}
              canOperateThread={canControl}
              insidePendingAction={false}
              stopShortcutLabel={null}
              preserveComposerFocusOnPointerDown
              onStop={() => void stop()}
            />
          ) : canControl &&
            (room.status === "paused" ||
              room.status === "stopped" ||
              room.status === "completed") ? (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void lifecycle({ environmentId, input: { roomId: room.id, action: "resume" } })
              }
            >{gt`Resume`}</Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!canSend || draft.trim() === ""}
              onClick={() => void send()}
            >
              <SendIcon className="size-3.5" />
              {gt`Send`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
