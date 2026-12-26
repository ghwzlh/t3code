import { roomHistory } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { useState } from "react";
import { useAssetUrls } from "~/assets/assetUrls";
import { isImageAttachment } from "../../types";
import { GuestMessageAttachments } from "../chat/GuestMessageAttachments";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  RunId,
  type ThreadId,
  type TurnItemId,
  type EnvironmentId,
} from "@t3tools/contracts/baseSchemas";
import {
  splitRoomMentions,
  type RoomActivity,
  type RoomMessage,
  type Room,
  type RoomMember,
} from "@t3tools/contracts/rooms";
import { useTurnItemDetail } from "../../state/queries";
import { workEntryDisplayLabel } from "../chat/MessagesTimeline.logic";
import { workEntryIconName } from "@t3tools/client-runtime/work-log/entry-icon";
import {
  sliceThoughtPreviewSource,
  thoughtPreviewMarkdown,
} from "../chat/TimelineWorkEntryRow.logic";
import { ToolActivityIconView } from "../chat/TimelineToolActivityIcon";
import { V2ItemInspector } from "../chat/V2ItemInspector";
import { useEnvironmentScope } from "../../state/session";
import { useForkResponse } from "../chat/useTimelineRewind";
import { MessageCopyButton } from "../chat/MessageCopyButton";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  roomDeliveryLabel,
  roomRetryText,
  readRoomTools,
  type RoomToolPage,
  roomRowLabel,
  roomWorkLabels,
  roomWorkEntry,
  roomWorkNeedsHistory,
  roomWorkItems,
  roomWorkSummary,
  type RoomWorkGroup,
  type RoomTimelineRow,
} from "@t3tools/client-runtime/state/rooms";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import {
  GitForkIcon,
  ReplyIcon,
  ArrowUpRightIcon,
  BrainIcon,
  HammerIcon,
  CircleAlertIcon,
  ClockIcon,
  UserRoundIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { WorkLogButton, WorkLogDetails, WorkLogList, WorkLogRow } from "../chat/WorkLog";
import { TimelineRowTimestamp } from "../chat/TimelineRowParts";
import ChatMarkdown from "../ChatMarkdown";
import { RoomAvatar } from "./RoomAvatar";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function clock(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : CLOCK.format(date);
}

function RoomAttachments({
  attachments,
  environmentId,
}: {
  attachments: NonNullable<RoomMessage["attachments"]>;
  environmentId: EnvironmentId;
}) {
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const urls = useAssetUrls(
    environmentId,
    attachments.map(({ id }) => ({
      _tag: "attachment" as const,
      attachmentId: id,
    })),
  );
  const byId = new Map(attachments.map(({ id }, index) => [id, urls[index] ?? undefined] as const));
  return (
    <>
      <GuestMessageAttachments
        attachments={attachments}
        imageUrl={({ id }) => byId.get(id)}
        fileHref={({ id }) => byId.get(id)}
        onOpenImage={({ id }) =>
          setPreview(
            buildExpandedImagePreview(
              attachments
                .filter(isImageAttachment)
                .map((image) => ({ ...image, previewUrl: byId.get(image.id) ?? "" })),
              id,
            ),
          )
        }
      />
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

export function RoomMessageRow({
  row,
  onRetry,
  onReply,
  room,
  environmentId,
}: {
  readonly row: RoomTimelineRow;
  readonly onRetry?: ((text: string) => void) | undefined;
  readonly onReply: (message: RoomMessage) => void;
  readonly room: Room;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const [full, setFull] = useState(false);
  const { message, sender } = row;
  const member: RoomMember | undefined = room.members.find((candidate) =>
    sender.memberId
      ? candidate.id === sender.memberId
      : candidate.threadId === message?.sourceThreadId,
  );
  const memberEnvironment = member?.environmentId ?? environmentId;
  const threadId = message?.sourceThreadId ?? member?.threadId;
  const label = roomRowLabel(row, m);
  const quote = row.context && (
    <div className="line-clamp-2 max-w-full wrap-anywhere border-l-2 border-primary/40 pl-2 text-xs text-muted-foreground">
      ↳ {row.context}
    </div>
  );

  if (message && sender.kind === "system") {
    return (
      <div className="flex flex-col items-center gap-1" data-room-system="">
        {quote}
        {row.blocks.map((group) => (
          <RoomWork
            key={group.id}
            group={group}
            room={room}
            owner={environmentId}
            environmentId={memberEnvironment}
            threadId={threadId}
          />
        ))}
        <span className="max-w-full rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
          {message.text}
        </span>
      </div>
    );
  }

  if (message && sender.kind === "human") {
    const members = room.members
      .filter((member) => member.status !== "removed")
      .map((member) => ({
        id: member.id,
        name: member.role.name,
        handle: member.role.handle,
      }));
    const segments = splitRoomMentions(message.text, members);
    return (
      <div className="flex items-start justify-end gap-3" data-room-human-message="">
        <div className="flex min-w-0 max-w-[min(78%,42rem)] flex-col items-end gap-1">
          {quote}
          {message.attachments?.length ? (
            <RoomAttachments attachments={message.attachments} environmentId={environmentId} />
          ) : null}
          {message.text && (
            <div className="max-w-full rounded-2xl rounded-tr-sm bg-primary/10 whitespace-pre-wrap wrap-anywhere px-4 py-2.5 text-sm leading-relaxed">
              {segments.map((segment) => {
                const key =
                  segment.kind === "mention"
                    ? `mention:${segment.target}:${segment.label}`
                    : `text:${segment.text}`;
                return segment.kind === "mention" ? (
                  <span
                    key={key}
                    data-room-mention={segment.target}
                    className="mx-px inline rounded bg-primary/10 px-1 py-px font-medium text-primary"
                  >
                    {segment.target === "all" ? segment.label : `@${segment.label}`}
                  </span>
                ) : (
                  <span key={key}>{segment.text}</span>
                );
              })}
            </div>
          )}
          <RoomActions
            message={message}
            environmentId={environmentId}
            onReply={onReply}
            title={room.title}
          />
        </div>
        <span
          data-room-avatar=""
          aria-label={gt`You`}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"
        >
          <UserRoundIcon className="size-5" />
        </span>
      </div>
    );
  }

  const name = member ? roomRoleDisplay(member.role, m).name : (sender.memberName ?? gt`Agent`);
  const handle = member?.role.handle;
  const accentColor = member?.role.accentColor ?? "stone";
  const providerInstanceId = member?.role.providerInstanceId;
  return (
    <article className="flex min-w-0 items-start gap-3" data-room-agent-message="">
      <RoomAvatar
        name={name}
        handle={handle}
        avatar={member?.role.avatar}
        accentColor={accentColor}
        providerInstanceId={providerInstanceId}
        size={36}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {threadId === undefined ? (
            <span className="text-sm font-semibold">{name}</span>
          ) : (
            <Link
              to="/$environmentId/$threadId"
              params={{ environmentId: memberEnvironment, threadId }}
              className="inline-flex items-center gap-1 text-sm font-semibold hover:underline"
            >
              {name}
              <ArrowUpRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <span className="sr-only">{gt`Open transcript`}</span>
            </Link>
          )}
          {handle === undefined ? null : (
            <span className="text-xs text-muted-foreground">@{handle}</span>
          )}

          {label && <span className="text-xs text-muted-foreground">{label}</span>}
        </div>
        {quote}
        {row.blocks.map((group) => (
          <RoomWork
            key={group.id}
            group={group}
            room={room}
            owner={environmentId}
            environmentId={memberEnvironment}
            threadId={threadId}
          />
        ))}
        {(message || row.draft) && (
          <div className="min-w-0 max-w-full self-start rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm leading-relaxed wrap-anywhere">
            <ChatMarkdown
              text={
                !full && row.reportPreview ? row.reportPreview : (message?.text ?? row.draft ?? "")
              }
              cwd={undefined}
              roomMentions={room.members
                .filter((candidate) => candidate.status !== "removed")
                .map((candidate) => candidate.role.handle)}
            />
          </div>
        )}
        {message?.finalAnswer && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{gt`View full report`}</summary>
            <ChatMarkdown text={message.finalAnswer} cwd={undefined} />
          </details>
        )}
        {row.reportPreview && (
          <div>
            <Button size="sm" variant="ghost" onClick={() => setFull(!full)}>
              {full ? gt`Collapse report` : gt`View full report`}
            </Button>
          </div>
        )}
        {row.receipts?.map((item) => (
          <div
            key={item.ordinal}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
          >
            <span className="font-medium">
              {item.kind === "request" ? gt`Collaboration request` : gt`Assignment`} · @
              {item.handle}
            </span>
            <span className="min-w-32 flex-1 wrap-anywhere">{item.task}</span>
            <span className="text-muted-foreground">{roomDeliveryLabel(item.status, m)}</span>
            {onRetry &&
              ["failed", "undelivered", "cancelled", "interrupted"].includes(item.status) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onRetry(`@${item.handle} ${item.task}`)}
                >{gt`Reassign`}</Button>
              )}
          </div>
        ))}
        {row.run && !message && !row.task && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {roomDeliveryLabel(row.run.status, m)} · {clock(row.run.updatedAt)}
            {onRetry && ["interrupted", "failed", "cancelled"].includes(row.run.status) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onRetry(roomRetryText(room, row.run!, m))}
              >{gt`Continue unfinished work`}</Button>
            )}
          </div>
        )}
        {message ? (
          <RoomActions
            message={message}
            environmentId={memberEnvironment}
            onReply={onReply}
            title={room.title}
          />
        ) : null}
      </div>
    </article>
  );
}

function WorkStatus({ status }: { status: RoomActivity["status"] }) {
  const m = useMessages();
  if (status === "completed") return null;
  const Icon = status === "running" ? ClockIcon : CircleAlertIcon;
  return (
    <span
      className={
        status === "failed"
          ? "inline-flex shrink-0 items-center gap-1 text-xs text-destructive"
          : "inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      }
    >
      <Icon className="size-3.5" />
      {m(roomWorkLabels[status])}
    </span>
  );
}

type WorkSource = { environmentId: EnvironmentId; threadId: ThreadId | undefined };

function RoomWork({
  group,
  room,
  owner,
  ...source
}: { group: RoomWorkGroup; room: Room; owner: EnvironmentId } & WorkSource) {
  const gt = useGT();
  const history = useAtomCommand(roomHistory);
  const [page, setPage] = useState<RoomToolPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const load = async (failed: boolean, older?: RoomToolPage) => {
    if (!group.run || busy) return;
    setBusy(true);
    setError(false);
    try {
      setPage(
        await readRoomTools(
          async (input) => {
            const result = await history({ environmentId: owner, input });
            if (result._tag !== "Success") throw result.cause;
            return result.value;
          },
          room.id,
          group.run.id,
          failed,
          older,
        ),
      );
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  const locale = useLocale();
  const items = roomWorkItems(group, page);
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const Icon = group.toolCount ? HammerIcon : BrainIcon;
  return (
    <div className="min-w-0">
      <WorkLogButton
        data-room-work=""
        aria-expanded={expanded}
        onClick={() => {
          if (!expanded && (page?.failuresOnly || roomWorkNeedsHistory(group))) void load(false);
          setExpanded(!expanded);
        }}
        icon={<Icon className="size-4 text-icon-muted" />}
        label={roomWorkSummary(group, m, page?.failuresOnly ? group.items : items, locale)}
        trailing={
          <>
            <TimelineRowTimestamp
              createdAt={group.createdAt}
              timestampFormat={timestampFormat}
              alwaysVisible
            />
          </>
        }
      />
      {expanded && (
        <WorkLogList>
          {group.run && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {(group.run.failures > 0 || page?.failuresOnly) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void load(!page?.failuresOnly)}
                >
                  {page?.failuresOnly ? gt`All calls` : gt`Failures only`}
                </Button>
              )}
              {page?.more && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void load(page.failuresOnly, page)}
                >{gt`Load earlier calls`}</Button>
              )}
              {((group.running && roomWorkNeedsHistory(group)) || error) && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void load(!!page?.failuresOnly)}
                >{gt`Refresh`}</Button>
              )}
              {busy && gt`Loading…`}
              {error && gt`Could not load tool calls.`}
              {group.run.removed > 0 && gt`Older activity was cleaned up.`}
              {page?.failuresOnly && !items.length && !busy && gt`No failed calls.`}
            </div>
          )}
          {items.map((item) =>
            item.kind === "message" ? (
              <div className="text-sm text-muted-foreground wrap-anywhere" key={item.id}>
                {item.text}
              </div>
            ) : item.kind === "reasoning" ? (
              <RoomThought key={item.id} item={item} />
            ) : (
              <RoomTool
                key={item.id}
                item={item}
                workspaceRoot={room.worktreePath ?? undefined}
                {...source}
              />
            ),
          )}
        </WorkLogList>
      )}
    </div>
  );
}

function RoomTool({
  item,
  environmentId,
  threadId,
  workspaceRoot,
}: { item: RoomActivity; workspaceRoot: string | undefined } & WorkSource) {
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const entry = roomWorkEntry(item);
  const label =
    item.commandDescription ||
    workEntryDisplayLabel(entry, workspaceRoot, m) ||
    m(roomWorkLabels.tool);
  const props = {
    "data-room-tool": "",
    icon: (
      <ToolActivityIconView
        icon={entry.toolIcon}
        fallbackName={workEntryIconName(entry)}
        className="size-4 text-icon-muted"
        muted={false}
      />
    ),
    label,
    trailing: <WorkStatus status={item.status} />,
  };
  if (!threadId || !item.sourceItemId) return <WorkLogRow {...props} />;
  return (
    <div className="min-w-0">
      <WorkLogButton {...props} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} />
      {expanded && (
        <WorkLogDetails kind="panel">
          <RoomToolDetail
            environmentId={environmentId}
            threadId={threadId}
            itemId={item.sourceItemId}
            label={label}
            activity={item}
          />
        </WorkLogDetails>
      )}
    </div>
  );
}

function RoomToolDetail({
  environmentId,
  threadId,
  itemId,
  activity,
  label,
}: {
  label: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  itemId: TurnItemId;
  activity: RoomActivity;
}) {
  const gt = useGT();
  const detail = useTurnItemDetail({ environmentId, threadId, itemId, revision: activity.status });
  const item = detail.data?.item;
  if (!item || item.runId !== activity.runId) {
    return (
      <span className="text-xs text-muted-foreground">
        {detail.isPending ? gt`Loading output?` : gt`Output is no longer available.`}
      </span>
    );
  }
  return (
    <V2ItemInspector
      environmentId={environmentId}
      projectedItem={{
        position: item.ordinal,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: itemId,
        item,
      }}
      rowLabel={label}
    />
  );
}

function RoomThought({ item }: { item: RoomActivity }) {
  const gt = useGT();
  const title = item.status === "running" ? gt`Thinking` : gt`Thought`;
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <WorkLogButton
        data-room-reasoning=""
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        icon={<BrainIcon className="size-4 text-icon-muted" />}
        label={
          expanded ? (
            title
          ) : (
            <ChatMarkdown
              inline
              text={sliceThoughtPreviewSource(item.text)}
              cwd={undefined}
              parseRawHtml={false}
              extensions={thoughtPreviewMarkdown(title)}
            />
          )
        }
        trailing={<WorkStatus status={item.status} />}
      />
      {expanded && (
        <WorkLogDetails followLive={item.status === "running"}>
          <ChatMarkdown text={item.text} cwd={undefined} parseRawHtml={false} lineBreaks />
        </WorkLogDetails>
      )}
    </div>
  );
}

function RoomActions({
  message,
  environmentId,
  onReply,
  title,
}: {
  message: RoomMessage;
  environmentId: EnvironmentId;
  onReply: (message: RoomMessage) => void;
  title: string;
}) {
  const gt = useGT();
  const fork = useForkResponse();
  const [busy, setBusy] = useState(false);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { sourceThreadId, sourceRunId } = message;
  return (
    <div className="flex items-center gap-0.5 text-muted-foreground" data-room-actions="">
      {message.text && <MessageCopyButton text={message.text} variant="ghost" />}
      {sourceThreadId && sourceRunId ? (
        <Button
          type="button"
          aria-label={gt`Fork from this response`}
          title={gt`Fork from this response`}
          variant="ghost-muted"
          size="xs"
          disabled={!allowed || busy}
          onClick={() => {
            setBusy(true);
            void fork(
              environmentId,
              title,
              (description) => toastManager.add({ type: "error", title: description }),
              { sourceThreadId, runId: RunId.make(sourceRunId) },
            ).finally(() => setBusy(false));
          }}
        >
          <GitForkIcon className="size-3" />
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="ghost-muted"
        onClick={() => onReply(message)}
        aria-label={gt`Reply to this response`}
        title={gt`Reply to this response`}
      >
        <ReplyIcon className="size-3" />
      </Button>
      <time className="px-1 text-3xs tabular-nums" dateTime={message.createdAt}>
        {clock(message.createdAt)}
      </time>
    </div>
  );
}
