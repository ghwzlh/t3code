import {
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  type Swarm,
  type SwarmMessageTag,
} from "@t3tools/contracts/swarm";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import {
  ArchiveIcon,
  CameraIcon,
  HashIcon,
  PlusIcon,
  ReplyIcon,
  SearchIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { postSwarmMessage, swarmChannelAction } from "../../state/swarm";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { QueenBeeSprite, WorkerBeeSprite } from "./SwarmBeeSprites";
import { formatSwarmTime, memberColor, memberStateDotClass } from "./swarmVisuals";

const ALL_CHANNELS_VALUE = "__all__";
const ALL_MEMBERS_VALUE = "__all__";

type BoardTagFilter = "all" | "done" | "stall";

function tagBadgeVariant(tag: SwarmMessageTag): "success" | "warning" | "info" | "secondary" {
  switch (tag) {
    case "done":
      return "success";
    case "stall":
      return "warning";
    case "plan":
      return "info";
    case "system":
      return "secondary";
  }
}

function renderMessageText(
  text: string,
  onJumpToSeq: (seq: number) => void,
  onFilterMember: (member: string) => void,
) {
  const tokenPattern =
    /(@all|@#[a-z0-9][a-z0-9_-]{0,31}|@[a-z0-9][a-z0-9_-]{0,23}|#[1-9][0-9]*)/giu;
  const parts = text.split(tokenPattern);
  const segments: Array<{ readonly key: string; readonly value: string }> = [];
  let offset = 0;
  for (const part of parts) {
    segments.push({ key: `seg-${offset}-${part.length}`, value: part });
    offset += part.length;
  }

  return segments.map(({ key, value: part }) => {
    if (part.startsWith("@#")) {
      return (
        <span
          key={key}
          className="inline-flex items-center rounded bg-info/15 px-1 py-0.25 font-medium text-info-foreground"
        >
          {part}
        </span>
      );
    }
    if (part.startsWith("@")) {
      const target = part.slice(1).toLowerCase();
      return (
        <button
          key={key}
          type="button"
          onClick={() => {
            if (target !== "all") onFilterMember(target);
          }}
          className="inline-flex cursor-pointer items-center rounded bg-primary/12 px-1 py-0.25 font-medium text-primary hover:bg-primary/20"
        >
          {part}
        </button>
      );
    }
    if (/^#[1-9][0-9]*$/u.test(part)) {
      const seq = Number(part.slice(1));
      return (
        <button
          key={key}
          type="button"
          onClick={() => onJumpToSeq(seq)}
          className="inline-flex cursor-pointer items-center rounded bg-muted px-1 py-0.25 font-mono text-2xs font-medium text-foreground underline decoration-dotted hover:bg-accent"
        >
          {part}
        </button>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

export function SwarmBoardTab(props: {
  readonly environmentId: EnvironmentId;
  readonly swarm: Swarm;
  readonly viewerThreadId: ThreadId;
  readonly canMutate: boolean;
  readonly highlightedSeq: number | null;
  readonly memberFilter: string | null;
  readonly composeText: string;
  readonly onComposeTextChange: (text: string) => void;
  readonly onMemberFilterChange: (member: string | null) => void;
  readonly onJumpToSeq: (seq: number) => void;
}) {
  const {
    environmentId,
    swarm,
    viewerThreadId,
    canMutate,
    highlightedSeq,
    memberFilter,
    composeText,
    onComposeTextChange,
    onMemberFilterChange,
    onJumpToSeq,
  } = props;

  const gt = useGT();
  const runPostMessage = useAtomCommand(postSwarmMessage);
  const runChannelAction = useAtomCommand(swarmChannelAction);

  const [channelFilter, setChannelFilter] = useState<string>(ALL_CHANNELS_VALUE);
  const [tagFilter, setTagFilter] = useState<BoardTagFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [composeChannel, setComposeChannel] = useState<string>(SWARM_DEFAULT_CHANNEL);
  const [posting, setPosting] = useState(false);

  const [creatingChannel, setCreatingChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [channelBusy, setChannelBusy] = useState(false);

  const [follow, setFollow] = useState(true);

  const messageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const boardEndRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imperative DOM scrollIntoView when jumping to a highlighted board #seq
  useEffect(() => {
    if (highlightedSeq === null) return;
    const node = messageElementsRef.current.get(highlightedSeq);
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedSeq]);

  const activeChannels = swarm.channels.filter((channel) => !channel.archived);
  const archivedChannels = swarm.channels.filter((channel) => channel.archived);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredMember =
    memberFilter === null ? undefined : swarm.members.find((m) => m.name === memberFilter);
  const filteredMessages = swarm.messages.filter((message) => {
    if (channelFilter !== ALL_CHANNELS_VALUE && message.channel !== channelFilter) return false;
    if (
      memberFilter !== null &&
      message.sender !== memberFilter &&
      !message.mentions.includes(memberFilter) &&
      !(filteredMember?.groupName != null && message.mentions.includes(filteredMember.groupName))
    ) {
      return false;
    }
    if (tagFilter !== "all" && !message.tags.includes(tagFilter)) return false;
    if (normalizedQuery.length > 0) {
      const hay = `#${message.seq} @${message.sender} ${message.text}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return false;
    }
    return true;
  });

  const viewer =
    swarm.members.find((member) => member.threadId === viewerThreadId) ??
    swarm.members.find((member) => member.name === SWARM_COORDINATOR_NAME);
  const firstUnreadSeq =
    viewer === undefined
      ? undefined
      : filteredMessages.find(
          (message) => message.seq > viewer.lastReadSeq && message.sender !== viewer.name,
        )?.seq;

  const visibleCount = filteredMessages.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imperative DOM scroll to the newest post while follow mode is on
  useEffect(() => {
    if (!follow || visibleCount === 0) return;
    boardEndRef.current?.scrollIntoView({ block: "end" });
  }, [follow, visibleCount]);

  const handlePost = async () => {
    const trimmed = composeText.trim();
    if (!canMutate || posting || trimmed.length === 0) return;
    setPosting(true);
    const result = await runPostMessage({
      environmentId,
      input: {
        swarmId: swarm.id,
        text: trimmed,
        channel: composeChannel,
      },
    });
    setPosting(false);
    if (result._tag === "Success") {
      onComposeTextChange("");
    }
  };

  const handleCreateChannel = async () => {
    const normalized = newChannelName.trim().toLowerCase().replace(/^#/u, "");
    if (!canMutate || channelBusy || !/^[a-z0-9][a-z0-9_-]{0,31}$/u.test(normalized)) return;
    setChannelBusy(true);
    const result = await runChannelAction({
      environmentId,
      input: {
        swarmId: swarm.id,
        action: "create",
        name: normalized,
      },
    });
    setChannelBusy(false);
    if (result._tag === "Success") {
      setNewChannelName("");
      setCreatingChannel(false);
      setChannelFilter(normalized);
      setComposeChannel(normalized);
    }
  };

  const handleArchiveChannel = async (name: string) => {
    if (!canMutate || channelBusy || name === SWARM_DEFAULT_CHANNEL) return;
    setChannelBusy(true);
    const result = await runChannelAction({
      environmentId,
      input: {
        swarmId: swarm.id,
        action: "archive",
        name,
      },
    });
    setChannelBusy(false);
    if (result._tag === "Success" && channelFilter === name) {
      setChannelFilter(ALL_CHANNELS_VALUE);
      setComposeChannel(SWARM_DEFAULT_CHANNEL);
    }
  };

  const insertMention = (token: string) => {
    if (composeText.length === 0) {
      onComposeTextChange(`${token} `);
      return;
    }
    onComposeTextChange(
      composeText.endsWith(" ") ? `${composeText}${token} ` : `${composeText} ${token} `,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="micro"
            variant={channelFilter === ALL_CHANNELS_VALUE ? "secondary" : "ghost-muted"}
            onClick={() => setChannelFilter(ALL_CHANNELS_VALUE)}
          >
            <T>
              All (<Var>{swarm.messages.length}</Var>)
            </T>
          </Button>
          {activeChannels.map((channel) => {
            const count = swarm.messages.filter((m) => m.channel === channel.name).length;
            const selected = channelFilter === channel.name;
            return (
              <div key={channel.name} className="inline-flex items-center gap-0.5">
                <Button
                  size="micro"
                  variant={selected ? "secondary" : "ghost-muted"}
                  onClick={() => {
                    setChannelFilter(channel.name);
                    setComposeChannel(channel.name);
                  }}
                >
                  <HashIcon />
                  {channel.name} ({count})
                </Button>
                {canMutate && selected && channel.name !== SWARM_DEFAULT_CHANNEL ? (
                  <Button
                    size="icon-tiny"
                    variant="ghost-muted"
                    aria-label={gt`Archive #${{ channel: channel.name }}`}
                    disabled={channelBusy}
                    onClick={() => void handleArchiveChannel(channel.name)}
                  >
                    <ArchiveIcon />
                  </Button>
                ) : null}
              </div>
            );
          })}
          {archivedChannels.map((channel) => {
            const count = swarm.messages.filter((m) => m.channel === channel.name).length;
            const selected = channelFilter === channel.name;
            return (
              <Button
                key={channel.name}
                size="micro"
                variant={selected ? "secondary" : "ghost-muted"}
                onClick={() => setChannelFilter(channel.name)}
              >
                <ArchiveIcon />#{channel.name} ({count})
              </Button>
            );
          })}
          {canMutate ? (
            creatingChannel ? (
              <div className="inline-flex items-center gap-1">
                <div className="w-28">
                  <Input
                    size="sm"
                    placeholder={gt`channel-name`}
                    value={newChannelName}
                    onChange={(event) => setNewChannelName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleCreateChannel();
                      }
                      if (event.key === "Escape") {
                        setCreatingChannel(false);
                        setNewChannelName("");
                      }
                    }}
                  />
                </div>
                <Button
                  size="micro"
                  variant="secondary"
                  disabled={channelBusy}
                  onClick={() => void handleCreateChannel()}
                >
                  <T>Add</T>
                </Button>
                <Button
                  size="icon-tiny"
                  variant="ghost-muted"
                  aria-label={gt`Cancel`}
                  onClick={() => {
                    setCreatingChannel(false);
                    setNewChannelName("");
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            ) : (
              <Button size="micro" variant="ghost-muted" onClick={() => setCreatingChannel(true)}>
                <PlusIcon />
                <T>Channel</T>
              </Button>
            )
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1">
            <Button
              size="micro"
              variant={tagFilter === "all" ? "secondary" : "ghost-muted"}
              onClick={() => setTagFilter("all")}
            >
              <T>All</T>
            </Button>
            <Button
              size="micro"
              variant={tagFilter === "done" ? "secondary" : "ghost-muted"}
              onClick={() => setTagFilter("done")}
            >
              [done]
            </Button>
            <Button
              size="micro"
              variant={tagFilter === "stall" ? "secondary" : "ghost-muted"}
              onClick={() => setTagFilter("stall")}
            >
              [stall]
            </Button>
          </div>

          <Button
            size="micro"
            variant={follow ? "secondary" : "ghost-muted"}
            aria-pressed={follow}
            onClick={() => setFollow((value) => !value)}
          >
            <T>Follow</T>
          </Button>

          <div className="w-36">
            <Select
              value={memberFilter ?? ALL_MEMBERS_VALUE}
              onValueChange={(value) => {
                if (value === null || value === ALL_MEMBERS_VALUE) {
                  onMemberFilterChange(null);
                } else {
                  onMemberFilterChange(value);
                }
              }}
            >
              <SelectTrigger size="xs">
                <SelectValue placeholder={gt`All members`} />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_MEMBERS_VALUE}>
                  <T>All members</T>
                </SelectItem>
                {swarm.members.map((member) => (
                  <SelectItem key={member.name} value={member.name}>
                    @{member.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          <div className="relative min-w-32 flex-1">
            <Input
              size="sm"
              placeholder={gt`Search board...`}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                aria-label={gt`Clear search`}
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            ) : (
              <SearchIcon className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-muted-foreground" />
            )}
          </div>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-2 p-3">
          {filteredMessages.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              <T>
                No messages match the current filter. Post an update or brief below to wake workers.
              </T>
            </div>
          ) : (
            filteredMessages.map((message) => {
              const color = memberColor(message.sender);
              const isHighlighted = highlightedSeq === message.seq;
              const isCoordinatorSender = message.sender === SWARM_COORDINATOR_NAME;
              return (
                <Fragment key={message.seq}>
                  {message.seq === firstUnreadSeq ? (
                    <div className="flex items-center gap-2 text-3xs font-semibold tracking-wide text-info uppercase">
                      <span className="h-px flex-1 bg-info/50" />
                      <T>New</T>
                      <span className="h-px flex-1 bg-info/50" />
                    </div>
                  ) : null}
                  <div
                    ref={(el) => {
                      if (el) {
                        messageElementsRef.current.set(message.seq, el);
                      } else {
                        messageElementsRef.current.delete(message.seq);
                      }
                    }}
                    className={cn(
                      "rounded-lg border bg-card p-2.5 transition-colors",
                      isHighlighted
                        ? "border-info bg-info/8 ring-1 ring-info/40"
                        : "border-border/80",
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <svg
                          width={24}
                          height={16}
                          viewBox="0 0 24 16"
                          className="shrink-0"
                          aria-hidden
                        >
                          {isCoordinatorSender ? (
                            <QueenBeeSprite x={12} y={8} pixelSize={1.5} />
                          ) : (
                            <WorkerBeeSprite name={message.sender} x={12} y={8} pixelSize={1.7} />
                          )}
                        </svg>
                        <button
                          type="button"
                          onClick={() => onMemberFilterChange(message.sender)}
                          className={cn(
                            "cursor-pointer text-xs font-semibold hover:underline",
                            color.text,
                          )}
                        >
                          @{message.sender}
                        </button>
                        <Badge size="sm" variant="outline">
                          #{message.channel}
                        </Badge>
                        {message.tags.map((tag) => (
                          <Badge key={tag} size="sm" variant={tagBadgeVariant(tag)}>
                            [{tag}]
                          </Badge>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5 text-3xs text-muted-foreground">
                        <button
                          type="button"
                          onClick={() => onJumpToSeq(message.seq)}
                          className="cursor-pointer rounded bg-muted px-1.5 py-0.5 font-mono font-medium text-foreground hover:bg-accent"
                        >
                          #{message.seq}
                        </button>
                        <span>{formatSwarmTime(message.createdAt)}</span>
                        {canMutate ? (
                          <Button
                            size="icon-tiny"
                            variant="ghost-muted"
                            aria-label={gt`Reply to @${{ sender: message.sender }}`}
                            onClick={() => insertMention(`@${message.sender}`)}
                          >
                            <ReplyIcon />
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                      {renderMessageText(message.text, onJumpToSeq, (member) =>
                        onMemberFilterChange(member),
                      )}
                    </div>

                    {message.screenshots.length > 0 ? (
                      <div className="mt-2 space-y-1">
                        {message.screenshots.map((shot) => (
                          <div
                            key={`${message.seq}-${shot.path}`}
                            className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/30 px-2 py-1.5 text-2xs"
                          >
                            <CameraIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-foreground">
                                {shot.caption || <T>Screenshot</T>}
                              </div>
                              <div className="truncate font-mono text-3xs text-muted-foreground">
                                {shot.path}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </Fragment>
              );
            })
          )}
          <div ref={boardEndRef} />
        </div>
      </ScrollArea>

      <div className="border-t border-border/70 bg-muted/20 p-2.5">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <div className="shrink-0">
            <Select
              value={composeChannel}
              onValueChange={(value) => {
                if (value !== null) setComposeChannel(value);
              }}
            >
              <SelectTrigger size="xs">
                <SelectValue>#{composeChannel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {activeChannels.map((channel) => (
                  <SelectItem key={channel.name} value={channel.name}>
                    #{channel.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Button size="micro" variant="outline" onClick={() => insertMention("@all")}>
            @all
          </Button>
          {swarm.members
            .filter((member) => member.state !== "killed")
            .slice(0, 6)
            .map((member) => (
              <Button
                key={member.name}
                size="micro"
                variant="ghost-muted"
                onClick={() => insertMention(`@${member.name}`)}
              >
                <span className={cn("size-1.5 rounded-full", memberStateDotClass(member.state))} />@
                {member.name}
              </Button>
            ))}
        </div>

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Textarea
              rows={2}
              disabled={!canMutate || posting}
              placeholder={
                canMutate
                  ? gt`Post to #${{ channel: composeChannel }}... (Cmd/Ctrl+Enter to send)`
                  : gt`Read-only mode`
              }
              value={composeText}
              onChange={(event) => onComposeTextChange(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  void handlePost();
                }
              }}
            />
          </div>
          <Button
            size="sm"
            disabled={!canMutate || posting || composeText.trim().length === 0}
            onClick={() => void handlePost()}
          >
            <SendIcon />
            <T>Post</T>
          </Button>
        </div>

        <p className="mt-1 text-3xs text-muted-foreground">
          <T>Mentioning a waiting or stopped worker wakes and reuses its conversation.</T>
        </p>
      </div>
    </div>
  );
}
