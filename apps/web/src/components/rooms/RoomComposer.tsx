import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Room, RoomMemberId, RoomMessage } from "@t3tools/contracts/rooms";
import { roomMessagePreview } from "@t3tools/client-runtime/state/rooms";
import { RoomProjectPanel } from "./RoomProjectPanel";
import { StopGenerationButton } from "../chat/ComposerPrimaryActions";
import { SendLater } from "../chat/SendLater";
import { Clock3Icon, SendIcon, PaperclipIcon, XIcon, FileIcon } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  type Ref,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  useRef,
} from "react";
import { useGT, useLocale, useMessages } from "gt-react";

import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { scheduleRoomMessage, postRoomMessage, roomLifecycle, updateRoom } from "../../state/rooms";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import {
  isProviderSendTurnSupportedImageMimeType,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import {
  startAttachmentUpload,
  awaitAttachmentUploads,
  getUploadedAttachments,
  releaseAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { ComposerSurface } from "../chat/ComposerSurface";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "../../speech/useTextFieldSpeech";
import { RoomAvatar } from "./RoomAvatar";

function stageFile(file: File) {
  const data = {
    id: randomUUID(),
    file,
    name: file.name,
    sizeBytes: file.size,
    mimeType: file.type || "application/octet-stream",
  };
  return isProviderSendTurnSupportedImageMimeType(file.type)
    ? { ...data, type: "image" as const, previewUrl: "" }
    : { ...data, type: "file" as const };
}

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

function StagedImagePreview({ file }: { readonly file: File }) {
  const imageRef = useRef<HTMLImageElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the browser blob URL for the staged File bound to the preview img element until unmount.
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return <img ref={imageRef} alt="" className="size-10 shrink-0 rounded object-cover" />;
}

export interface RoomComposerHandle {
  retry: (text: string) => void;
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
  readonly onSend?:
    | ((input: {
        text: string;
        replyTo?: RoomMessage["id"];
        attachments: readonly ChatAttachment[];
      }) => void | Promise<void>)
    | undefined;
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
  const m = useMessages();
  const schedule = useAtomCommand(scheduleRoomMessage);
  const schedulePermission = useAtomValue(scheduleRoomMessage.permissionAtom(environmentId));
  const canSchedule = schedulePermission && room.status === "active";
  const post = useAtomCommand(postRoomMessage);
  const update = useAtomCommand(updateRoom);
  const lifecycle = useAtomCommand(roomLifecycle);
  const postPermission = useAtomValue(postRoomMessage.permissionAtom(environmentId));
  const controlPermission = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const updatePermission = useAtomValue(updateRoom.permissionAtom(environmentId));
  const canPost = canPostOverride ?? postPermission;
  const canControl = canControlOverride ?? controlPermission;
  const canUpdateTarget = onReplyTargetChange !== undefined || updatePermission;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [reply, setReply] = useState<RoomMessage>();
  const [draft, setDraft] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<ReturnType<typeof stageFile>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mention, setMention] = useState<MentionMatch | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [postedSequence, setPostedSequence] = useState(0);
  const hasWork = room.status === "active" && (room.hasWork || room.nextSequence < postedSequence);
  const showStop = canControl && (hasWork || interrupting);
  const acceptsMessages = room.status === "active" || room.status === "completed";
  const canAttach = canPost && acceptsMessages && !sending && !scheduling;
  const canSend = canAttach && !hasWork && !interrupting;
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: room.projectId as ProjectId,
    ownerKey: `room:${environmentId}:${room.id}`,
    label: room.title,
    text: draft,
    textareaRef,
    onTextChange: (value) => {
      setDraft(value);
      setMention(null);
    },
    disabled: !canAttach,
  });
  const addFiles = (added: FileList | null) => {
    if (!canAttach || !added?.length) return;
    const next = [...files, ...Array.from(added, stageFile)];
    const problem = getProviderAttachmentLimitError(next);
    setError(problem ?? null);
    if (!problem) setFiles(next);
    textareaRef.current?.focus();
  };

  const activeMembers = room.members.filter((member) => member.status === "active");
  useImperativeHandle(ref, () => ({
    retry(text) {
      setDraft((current) => [current, text].filter(Boolean).join("\n"));
      setMention(null);
      textareaRef.current?.focus();
    },
    reply(message) {
      setReply(message);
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
        ? room.coordinatorId
          ? gt`Coordinator`
          : gt`Last speaker`
        : room.unmentionedPolicy === "all"
          ? gt`Everyone`
          : gt`Nobody`;

  const setTarget = async (value: string) => {
    if (!canUpdateTarget) return;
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

  const send = async (
    halfHours?: number,
    options?: { readonly afterDictation?: boolean; readonly text?: string },
  ) => {
    const sourceText = options?.text ?? draft;
    const text = sourceText.trim();
    const allowed = halfHours === undefined ? canSend : canAttach && canSchedule;
    if (!allowed) return false;
    if (speech.blocksSubmission && !options?.afterDictation && halfHours === undefined) {
      speech.submitAfterDictation((transcribedText) => {
        void send(undefined, { afterDictation: true, text: transcribedText });
      });
      return false;
    }
    if (!text && !files.length) return false;
    setError(null);
    if (halfHours === undefined) setSending(true);
    else setScheduling(true);
    let sent = false;
    try {
      for (const image of files) startAttachmentUpload({ environmentId, image });
      if (files.length) await awaitAttachmentUploads(files.map((item) => item.id));
      const attachments = getUploadedAttachments({ environmentId, images: files });
      if (!attachments) {
        setError(gt`Upload failed`);
      } else {
        const source = reply ? { replyTo: reply.id } : {};
        let ok = true;
        if (onSend !== undefined && halfHours === undefined) {
          await onSend({ text, attachments, ...source });
        } else {
          const input = {
            roomId: room.id,
            text,
            ...source,
            ...(attachments.length ? { attachments } : {}),
          };
          const result =
            halfHours === undefined
              ? await post({ environmentId, input })
              : await schedule({ environmentId, input: { ...input, halfHours } });
          if (result._tag !== "Success") {
            setError(formatEnvironmentQueryError(result.cause, m));
            ok = false;
          } else if (halfHours === undefined) {
            setPostedSequence(room.nextSequence + 1);
          }
        }
        if (ok) {
          setReply((current) => (current === reply ? undefined : current));
          setFiles([]);
          setDraft((current) => (current === sourceText ? "" : current));
          sent = true;
        }
      }
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? String(cause));
      sent = false;
    }
    for (const item of files) releaseAttachmentUpload(item.id);
    setSending(false);
    setScheduling(false);
    return sent;
  };

  const stop = async () => {
    if (!showStop || interrupting) return;
    setInterrupting(true);
    if (onStop) {
      onStop();
    } else {
      await lifecycle({ environmentId, input: { roomId: room.id, action: "interrupt" } });
    }
    setInterrupting(false);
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
                disabled={!schedulePermission}
                onClick={() =>
                  void schedule({ environmentId, input: { roomId: room.id, cancelId: item.id } })
                }
              >{gt`Cancel`}</Button>
            </div>
          ))}
        </div>
      ) : null}
      {reply && (
        <div className="flex min-w-0 items-center gap-2 border-l-2 border-primary/50 pl-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">↳ {roomMessagePreview(reply)}</span>
          <Button
            size="xs"
            variant="ghost"
            type="button"
            onClick={() => setReply(undefined)}
          >{gt`Cancel`}</Button>
        </div>
      )}
      <ComposerSurface.Shell
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          addFiles(event.dataTransfer.files);
        }}
      >
        <ComposerSurface.Host className="bg-card p-px ring-1 ring-foreground/25 focus-within:ring-inset focus-within:ring-2 focus-within:ring-ring/80">
          {files.length > 0 && (
            <ul className="flex max-h-28 flex-wrap gap-2 overflow-y-auto px-4 pt-3">
              {files.map(({ file, id, type }) => (
                <li
                  key={id}
                  className="flex min-w-0 max-w-full items-center gap-2 rounded-lg bg-muted py-1 ps-2 pe-1 text-xs"
                >
                  {type === "image" ? (
                    <StagedImagePreview file={file} />
                  ) : (
                    <FileIcon className="size-4 shrink-0" />
                  )}
                  <span dir="auto" className="max-w-40 truncate">
                    {file.name}
                  </span>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={sending || scheduling}
                    aria-label={gt`Remove ${{ name: file.name }}`}
                    onClick={() => {
                      setFiles((current) => current.filter((item) => item.id !== id));
                      setError(null);
                      textareaRef.current?.focus();
                    }}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <div role="alert" className="px-4 pt-2 text-xs text-destructive">
              {error}
            </div>
          )}
          <TextFieldDictationCover speech={speech} inset="field">
            <textarea
              onPaste={(event) => {
                if (event.clipboardData.files.length) {
                  event.preventDefault();
                  addFiles(event.clipboardData.files);
                }
              }}
              ref={textareaRef}
              value={draft}
              aria-label={gt`Room message`}
              placeholder={
                reply || room.unmentionedPolicy === "member"
                  ? gt`Room message`
                  : gt`Message the room. Use @handle to wake a member.`
              }
              onChange={(event) => {
                const value = event.currentTarget.value;
                setDraft(value);
                setMention(
                  detectMention(value, event.currentTarget.selectionStart ?? value.length),
                );
              }}
              onKeyDown={onKeyDown}
              onBlur={() => setMention(null)}
              className="block field-sizing-content box-content max-h-52 min-h-[round(up,2lh,1px)] w-[calc(100%-2rem)] resize-none bg-transparent px-4 pt-3.5 pb-2 font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,var(--text-sm)) leading-relaxed wrap-anywhere outline-none placeholder:text-muted-foreground sm:pt-4 max-sm:pointer-coarse:text-(length:--font-size-prompt-touch)"
            />
          </TextFieldDictationCover>

          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
              <input
                hidden
                multiple
                type="file"
                ref={picker}
                aria-label={gt`Files to attach`}
                onChange={(event) => {
                  addFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Attach files`}
                disabled={!canAttach}
                onClick={() => picker.current?.click()}
              >
                <PaperclipIcon />
              </Button>
              <RoomProjectPanel room={room} environmentId={environmentId} />
              {reply ? (
                <span className="text-xs text-muted-foreground">{gt`Message the room. Use @handle to wake a member.`}</span>
              ) : (
                <Menu>
                  <MenuTrigger
                    disabled={!canUpdateTarget}
                    render={
                      <Button type="button" size="xs" variant="ghost" disabled={!canUpdateTarget} />
                    }
                  >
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
                      <MenuRadioItem value="last_speaker">
                        {room.coordinatorId ? gt`Coordinator` : gt`Last speaker`}
                      </MenuRadioItem>
                      <MenuRadioItem value="all">{gt`Everyone`}</MenuRadioItem>
                      {activeMembers.map((member) => (
                        <MenuRadioItem key={member.id} value={`member:${member.id}`}>
                          {member.role.name}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuPopup>
                </Menu>
              )}
              {!acceptsMessages ? (
                <span>{room.pauseReason ?? gt`The room is not accepting messages.`}</span>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              <TextFieldSpeechControls speech={speech} disabled={!canAttach} />
              {canSchedule ? (
                <SendLater
                  disabled={!canAttach || (!draft.trim() && !files.length)}
                  onSchedule={send}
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
              ) : canControl && (room.status === "paused" || room.status === "stopped") ? (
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
                  disabled={
                    !canSend || (!draft.trim() && !files.length && !speech.blocksSubmission)
                  }
                  onClick={() => void send()}
                >
                  <SendIcon className="size-3.5" />
                  {sending ? gt`Sending…` : gt`Send`}
                </Button>
              )}
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}
