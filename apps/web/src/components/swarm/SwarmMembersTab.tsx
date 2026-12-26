import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import {
  deriveSwarmGraph,
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  type Swarm,
  type SwarmMember,
  type SwarmModelOption,
} from "@t3tools/contracts/swarm";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  AtSignIcon,
  BellRingIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CpuIcon,
  ExternalLinkIcon,
  FolderGit2Icon,
  HashIcon,
  PauseCircleIcon,
  PlusIcon,
  SkullIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { swarmMemberAction, swarmModelsAtom } from "../../state/swarm";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { QueenBeeSprite, WorkerBeeSprite } from "./SwarmBeeSprites";
import { memberModelLabel, memberStateBadgeVariant, memberStateDotClass } from "./swarmVisuals";

export function SwarmMembersTab(props: {
  readonly environmentId: EnvironmentId;
  readonly swarm: Swarm;
  readonly canMutate: boolean;
  readonly onOpenMemberThread: (threadId: ThreadId) => void;
  readonly onFilterBoardByMember: (memberName: string) => void;
  readonly onMentionMember: (memberName: string) => void;
  readonly onOpenAddWorker: () => void;
}) {
  const {
    environmentId,
    swarm,
    canMutate,
    onOpenMemberThread,
    onFilterBoardByMember,
    onMentionMember,
    onOpenAddWorker,
  } = props;

  const gt = useGT();
  const inheritedLabel = gt`Inherited`;
  const modelsResult = useAtomValue(swarmModelsAtom(environmentId, true));
  const runMemberAction = useAtomCommand(swarmMemberAction);

  const [busyMember, setBusyMember] = useState<string | null>(null);
  const [confirmKillName, setConfirmKillName] = useState<string | null>(null);
  const [expandedBriefs, setExpandedBriefs] = useState<ReadonlySet<string>>(() => new Set());

  const modelOptions: ReadonlyArray<SwarmModelOption> =
    modelsResult._tag === "Success" ? modelsResult.value.models : [];

  const graph = deriveSwarmGraph({
    members: swarm.members,
    messages: swarm.messages,
    channels: swarm.channels,
  });
  const nodeByName = new Map(graph.nodes.map((node) => [node.name, node]));
  const depthByName = new Map(graph.nodes.map((node) => [node.name, node.depth]));

  const [memberQuery, setMemberQuery] = useState("");
  const [showRetired, setShowRetired] = useState(false);

  const lastPostByName = new Map<string, Swarm["messages"][number]>();
  for (const message of swarm.messages) lastPostByName.set(message.sender, message);

  const normalizedMemberQuery = memberQuery.trim().toLowerCase();
  const sortedMembers = [...swarm.members]
    .filter(
      (member) =>
        normalizedMemberQuery.length === 0 ||
        member.name.includes(normalizedMemberQuery) ||
        member.brief.toLowerCase().includes(normalizedMemberQuery),
    )
    .sort((a, b) => {
      const depthDiff = (depthByName.get(a.name) ?? 0) - (depthByName.get(b.name) ?? 0);
      if (depthDiff !== 0) return depthDiff;
      return a.name.localeCompare(b.name);
    });
  const isCoordinatorMember = (member: SwarmMember) =>
    member.name === SWARM_COORDINATOR_NAME || member.role === "coordinator";
  const coordinators = sortedMembers.filter(isCoordinatorMember);
  const workers = sortedMembers.filter((member) => !isCoordinatorMember(member));
  const activeMembers = workers.filter((member) => member.state === "working");
  const standingByMembers = workers.filter(
    (member) => member.state === "waiting" || member.state === "stopped",
  );
  const retiredMembers = workers.filter((member) => member.state === "killed");

  const toggleBrief = (memberName: string) => {
    setExpandedBriefs((prev) => {
      const next = new Set(prev);
      if (next.has(memberName)) {
        next.delete(memberName);
      } else {
        next.add(memberName);
      }
      return next;
    });
  };

  const handleAction = async (member: SwarmMember, action: "poke" | "stop" | "kill") => {
    if (!canMutate || busyMember !== null) return;
    setBusyMember(member.name);
    await runMemberAction({
      environmentId,
      input: {
        swarmId: swarm.id,
        name: member.name,
        action,
      },
    });
    setBusyMember(null);
    if (action === "kill") {
      setConfirmKillName(null);
    }
  };

  const handleSwitchModel = async (member: SwarmMember, modelKey: string) => {
    if (!canMutate || busyMember !== null) return;
    const option = modelOptions.find((item) => `${item.instanceId}::${item.model}` === modelKey);
    if (!option) return;
    setBusyMember(member.name);
    await runMemberAction({
      environmentId,
      input: {
        swarmId: swarm.id,
        name: member.name,
        action: "switch_model",
        modelSelection: {
          instanceId: option.instanceId,
          model: option.model,
        },
      },
    });
    setBusyMember(null);
  };

  const renderMember = (member: SwarmMember) => {
    const depth = depthByName.get(member.name) ?? 0;
    const isCoordinator = isCoordinatorMember(member);
    const isKilled = member.state === "killed";
    const lastPost = lastPostByName.get(member.name);
    const isBusy = busyMember === member.name;
    const graphNode = nodeByName.get(member.name);
    const postCount = graphNode?.postCount ?? 0;
    const mentionInCount = graphNode?.mentionInCount ?? 0;
    const mentionOutCount = graphNode?.mentionOutCount ?? 0;
    const briefTrimmed = member.brief.trim();
    const hasLongBrief = briefTrimmed.length > 120;
    const isBriefExpanded = expandedBriefs.has(member.name);
    const subscribedChannels = swarm.channels
      .filter(
        (channel) =>
          !channel.archived &&
          (channel.name === SWARM_DEFAULT_CHANNEL || channel.subscribers.includes(member.name)),
      )
      .map((channel) => channel.name);
    const currentModelKey = member.modelSelection
      ? `${member.modelSelection.instanceId}::${member.modelSelection.model}`
      : "";

    return (
      <div
        key={member.name}
        className={cn(
          "rounded-lg border border-border bg-card p-3 shadow-xs",
          depth === 1 && "ml-2",
          depth >= 2 && "ml-5 border-l-2 border-l-info/50",
          isKilled && "opacity-65",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/35">
              <svg width={32} height={22} viewBox="0 0 32 22" aria-hidden>
                {isCoordinator ? (
                  <QueenBeeSprite x={16} y={11} pixelSize={2} />
                ) : (
                  <WorkerBeeSprite name={member.name} x={16} y={11} pixelSize={2.2} />
                )}
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-foreground">
                  @{member.name}
                </span>
                <Badge size="sm" variant={memberStateBadgeVariant(member.state)}>
                  {member.state === "stopped" ? (
                    <span className="size-1.5 rounded-full border border-muted-foreground/70 bg-card" />
                  ) : (
                    <span
                      className={cn("size-1.5 rounded-full", memberStateDotClass(member.state))}
                    />
                  )}
                  {member.state}
                </Badge>
                {member.addedBy ? (
                  <Badge size="sm" variant="outline">
                    <T>
                      by @<Var>{member.addedBy}</Var>
                    </T>
                  </Badge>
                ) : (
                  <Badge size="sm" variant="secondary">
                    {member.role}
                  </Badge>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <CpuIcon className="size-3" />
                  {memberModelLabel(member, inheritedLabel)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <FolderGit2Icon className="size-3" />
                  {member.workspace}
                </span>
                <span className="font-mono">
                  <T>
                    read #<Var>{member.lastReadSeq}</Var> · post #<Var>{member.lastPostSeq}</Var>
                  </T>
                </span>
              </div>
            </div>
          </div>

          {!isCoordinator ? (
            <Button size="xs" variant="outline" onClick={() => onOpenMemberThread(member.threadId)}>
              <ExternalLinkIcon />
              <T>Thread</T>
            </Button>
          ) : null}
        </div>

        {briefTrimmed.length > 0 ? (
          <div className="mt-2">
            <p
              className={cn(
                "whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground",
                !isBriefExpanded && "line-clamp-2",
              )}
            >
              {briefTrimmed}
            </p>
            {hasLongBrief ? (
              <button
                type="button"
                onClick={() => toggleBrief(member.name)}
                className="mt-1 inline-flex cursor-pointer items-center gap-0.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
              >
                {isBriefExpanded ? (
                  <>
                    <ChevronUpIcon className="size-3" />
                    <T>Show less</T>
                  </>
                ) : (
                  <>
                    <ChevronDownIcon className="size-3" />
                    <T>Show more</T>
                  </>
                )}
              </button>
            ) : null}
          </div>
        ) : null}

        {lastPost ? (
          <p className="mt-1.5 truncate text-2xs text-muted-foreground">
            <span className="font-mono text-foreground">#{lastPost.seq}</span>{" "}
            {lastPost.text.replace(/\s+/gu, " ")}
          </p>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {subscribedChannels.map((channelName) => (
              <Badge key={channelName} size="sm" variant="outline">
                <HashIcon />
                {channelName}
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onFilterBoardByMember(member.name)}
              className="cursor-pointer font-mono text-2xs tabular-nums text-muted-foreground hover:text-foreground hover:underline"
            >
              {postCount}p · ↓{mentionInCount} ↑{mentionOutCount}
            </button>
            {!isKilled ? (
              <Button
                size="micro"
                variant="ghost-muted"
                onClick={() => onMentionMember(member.name)}
              >
                <AtSignIcon />
                <T>Mention</T>
              </Button>
            ) : null}
          </div>
        </div>

        {!isCoordinator && canMutate && !isKilled ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
            <div className="w-40">
              <Select
                value={currentModelKey}
                disabled={isBusy || modelOptions.length === 0}
                onValueChange={(value) => {
                  if (value !== null && value !== currentModelKey) {
                    void handleSwitchModel(member, value);
                  }
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue placeholder={memberModelLabel(member, inheritedLabel)} />
                </SelectTrigger>
                <SelectPopup>
                  {modelOptions.map((option) => {
                    const key = `${option.instanceId}::${option.model}`;
                    return (
                      <SelectItem key={key} value={key}>
                        {option.displayName}
                      </SelectItem>
                    );
                  })}
                </SelectPopup>
              </Select>
            </div>

            <div className="flex items-center gap-1">
              <Button
                size="micro"
                variant="outline"
                disabled={isBusy}
                onClick={() => void handleAction(member, "poke")}
              >
                <BellRingIcon />
                <T>Poke</T>
              </Button>
              <Button
                size="micro"
                variant="outline"
                disabled={isBusy || member.state === "stopped"}
                onClick={() => void handleAction(member, "stop")}
              >
                <PauseCircleIcon />
                <T>Stop</T>
              </Button>
              {confirmKillName === member.name ? (
                <div className="inline-flex items-center gap-1">
                  <Button
                    size="micro"
                    variant="destructive"
                    disabled={isBusy}
                    onClick={() => void handleAction(member, "kill")}
                  >
                    <T>Confirm Kill</T>
                  </Button>
                  <Button
                    size="micro"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => setConfirmKillName(null)}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              ) : (
                <Button
                  size="micro"
                  variant="ghost-destructive"
                  disabled={isBusy}
                  onClick={() => setConfirmKillName(member.name)}
                >
                  <SkullIcon />
                  <T>Kill</T>
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const sectionHeading = (label: ReactNode, count: number) => (
    <div className="pt-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
      {label} · <span className="tabular-nums">{count}</span>
    </div>
  );

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-2.5 p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            <T>
              Roster (<Var>{swarm.members.length}</Var>)
            </T>
          </span>
          {canMutate ? (
            <Button size="xs" variant="outline" onClick={onOpenAddWorker}>
              <PlusIcon />
              <T>Add Worker</T>
            </Button>
          ) : null}
        </div>

        <Input
          size="sm"
          placeholder={gt`Search members...`}
          value={memberQuery}
          onChange={(event) => setMemberQuery(event.target.value)}
        />

        {coordinators.map(renderMember)}

        {activeMembers.length > 0 ? (
          <>
            {sectionHeading(<T>Active</T>, activeMembers.length)}
            {activeMembers.map(renderMember)}
          </>
        ) : null}

        {standingByMembers.length > 0 ? (
          <>
            {sectionHeading(<T>Standing by</T>, standingByMembers.length)}
            {standingByMembers.map(renderMember)}
          </>
        ) : null}

        {retiredMembers.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setShowRetired((value) => !value)}
              className="inline-flex cursor-pointer items-center gap-1 pt-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
            >
              {showRetired ? (
                <ChevronUpIcon className="size-3" />
              ) : (
                <ChevronDownIcon className="size-3" />
              )}
              <T>Retired</T> · <span className="tabular-nums">{retiredMembers.length}</span>
            </button>
            {showRetired ? retiredMembers.map(renderMember) : null}
          </>
        ) : null}
      </div>
    </ScrollArea>
  );
}
