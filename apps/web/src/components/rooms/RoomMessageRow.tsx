import { useState } from "react";
import {
  AuthOrchestrationOperateScope,
  RunId,
  splitRoomMentions,
  type RoomActivity,
  type RoomMessage,
  type EnvironmentId,
  type Room,
  type RoomMember,
} from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import { useForkResponse } from "../chat/useTimelineRewind";
import { MessageCopyButton } from "../chat/MessageCopyButton";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  roomWorkLabels,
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
  WrenchIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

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

export function RoomMessageRow({
  row,
  onReply,
  room,
  environmentId,
}: {
  readonly row: RoomTimelineRow;
  readonly onReply: (message: RoomMessage) => void;
  readonly room: Room;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const { message, sender } = row;
  const time = !message && row.blocks[0]?.kind === "message" ? clock(row.createdAt) : "";

  if (message && sender.kind === "system") {
    return (
      <div className="flex justify-center" data-room-system="">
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

  const member: RoomMember | undefined =
    sender.memberId === undefined
      ? undefined
      : room.members.find((candidate) => candidate.id === sender.memberId);
  const name = member ? roomRoleDisplay(member.role, m).name : (sender.memberName ?? gt`Agent`);
  const handle = member?.role.handle;
  const accentColor = member?.role.accentColor ?? "stone";
  const providerInstanceId = member?.role.providerInstanceId;
  const memberEnvironment = member?.environmentId ?? environmentId;
  const threadId = message?.sourceThreadId ?? member?.threadId;

  return (
    <article className="flex min-w-0 items-start gap-3" data-room-agent-message="">
      <RoomAvatar
        name={name}
        handle={handle}
        avatar={member?.role.avatar}
        accentColor={accentColor}
        providerInstanceId={providerInstanceId}
        className="sticky top-3"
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

          {time ? <span className="text-3xs text-muted-foreground">{time}</span> : null}
        </div>
        {row.blocks.map((block) =>
          block.kind === "message" ? (
            <div
              key={block.id}
              className="min-w-0 max-w-full self-start rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm leading-relaxed wrap-anywhere"
            >
              <ChatMarkdown text={block.text} cwd={undefined} />
            </div>
          ) : (
            <RoomWork key={block.id} group={block} />
          ),
        )}
        {message && (
          <div className="min-w-0 max-w-full self-start rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm leading-relaxed wrap-anywhere">
            <ChatMarkdown
              text={message.text}
              cwd={undefined}
              roomMentions={room.members
                .filter((candidate) => candidate.status !== "removed")
                .map((candidate) => candidate.role.handle)}
            />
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

function RoomWork({ group }: { group: RoomWorkGroup }) {
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const Icon = group.toolCount ? HammerIcon : BrainIcon;
  return (
    <div className="min-w-0">
      <WorkLogButton
        data-room-work=""
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        icon={<Icon className="size-4 text-icon-muted" />}
        label={roomWorkSummary(group, m)}
        trailing={
          <>
            {group.issue && <WorkStatus status={group.issue} />}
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
          {group.items.map((item) =>
            item.kind === "reasoning" ? (
              <RoomThought key={item.id} item={item} />
            ) : (
              <WorkLogRow
                key={item.id}
                data-room-tool=""
                icon={<WrenchIcon className="size-4 text-icon-muted" />}
                label={item.text || m(roomWorkLabels.tool)}
                wrapLabel
                trailing={<WorkStatus status={item.status} />}
              />
            ),
          )}
        </WorkLogList>
      )}
    </div>
  );
}

function RoomThought({ item }: { item: RoomActivity }) {
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <WorkLogButton
        data-room-reasoning=""
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        icon={<BrainIcon className="size-4 text-icon-muted" />}
        label={expanded || !item.text ? m(roomWorkLabels.reasoning) : item.text}
        trailing={<WorkStatus status={item.status} />}
      />
      {expanded && (
        <WorkLogDetails followLive={item.status === "running"}>
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere">
            {item.text}
          </p>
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
      <MessageCopyButton text={message.text} variant="ghost" />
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
