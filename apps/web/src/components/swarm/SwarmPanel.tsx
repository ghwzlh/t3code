import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SwarmStatus } from "@t3tools/contracts/swarm";
import {
  CheckIcon,
  Edit3Icon,
  GitForkIcon,
  MessageSquareIcon,
  NetworkIcon,
  PlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { enableSwarm, swarmAtom, updateSwarm } from "../../state/swarm";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SwarmAddWorkerDialog } from "./SwarmAddWorkerDialog";
import { SwarmBoardTab } from "./SwarmBoardTab";
import { SwarmGraphTab } from "./SwarmGraphTab";
import { SwarmMembersTab } from "./SwarmMembersTab";
import { SwarmOverviewTab } from "./SwarmOverviewTab";
import { swarmStatusBadgeVariant } from "./swarmVisuals";

type SwarmTabId = "overview" | "board" | "members" | "graph";

export function SwarmPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly threadId: ThreadId;
}) {
  const { environmentId, threadRef, threadId } = props;
  const gt = useGT();
  const swarmResult = useAtomValue(swarmAtom(environmentId, threadId));
  const canMutate = useAtomValue(enableSwarm.permissionAtom(environmentId));

  const runEnableSwarm = useAtomCommand(enableSwarm);
  const runUpdateSwarm = useAtomCommand(updateSwarm);

  const [activeTab, setActiveTab] = useState<SwarmTabId>("overview");
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const [boardMemberFilter, setBoardMemberFilter] = useState<string | null>(null);
  const [boardComposeText, setBoardComposeText] = useState("");
  const [addWorkerOpen, setAddWorkerOpen] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);

  const [initialTitle, setInitialTitle] = useState("");
  const [initialGoal, setInitialGoal] = useState("");
  const [enabling, setEnabling] = useState(false);
  const [enableError, setEnableError] = useState<string | null>(null);

  const swarm = swarmResult._tag === "Success" ? swarmResult.value : null;
  const isLoading = swarmResult._tag === "Initial";
  const isFailure = swarmResult._tag === "Failure";

  const handleEnable = async () => {
    if (!canMutate || enabling) return;
    setEnabling(true);
    setEnableError(null);
    const trimmedTitle = initialTitle.trim();
    const trimmedGoal = initialGoal.trim();
    const result = await runEnableSwarm({
      environmentId,
      input: {
        threadId,
        ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
        ...(trimmedGoal.length > 0 ? { goal: trimmedGoal } : {}),
      },
    });
    setEnabling(false);
    if (result._tag !== "Success") {
      setEnableError(gt`Failed to enable Swarm Mode.`);
    }
  };

  const handleSaveTitle = async () => {
    if (!swarm || !canMutate || savingMeta) return;
    const trimmed = titleDraft.trim();
    if (trimmed.length === 0 || trimmed === swarm.title) {
      setEditingTitle(false);
      return;
    }
    setSavingMeta(true);
    const result = await runUpdateSwarm({
      environmentId,
      input: {
        swarmId: swarm.id,
        title: trimmed,
      },
    });
    setSavingMeta(false);
    if (result._tag === "Success") setEditingTitle(false);
  };

  const handleStatusChange = async (status: SwarmStatus) => {
    if (!swarm || !canMutate || savingMeta || status === swarm.status) return;
    setSavingMeta(true);
    await runUpdateSwarm({
      environmentId,
      input: {
        swarmId: swarm.id,
        status,
      },
    });
    setSavingMeta(false);
  };

  const handleToggleStallMonitor = async (enabled: boolean) => {
    if (!swarm || !canMutate || savingMeta) return;
    setSavingMeta(true);
    await runUpdateSwarm({
      environmentId,
      input: {
        swarmId: swarm.id,
        stallMonitorEnabled: enabled,
      },
    });
    setSavingMeta(false);
  };

  const handleOpenMemberThread = (memberThreadId: ThreadId) => {
    useRightPanelStore.getState().openThread(threadRef, memberThreadId);
  };

  const handleJumpToSeq = (seq: number) => {
    setActiveTab("board");
    setHighlightedSeq(seq);
  };

  const handleFilterBoardByMember = (memberName: string) => {
    setBoardMemberFilter(memberName);
    setActiveTab("board");
  };

  const handleMentionMember = (memberName: string) => {
    const token = `@${memberName}`;
    setBoardComposeText((prev) => {
      if (prev.includes(token)) return prev;
      if (prev.trim().length === 0) return `${token} `;
      return prev.endsWith(" ") ? `${prev}${token} ` : `${prev} ${token} `;
    });
    setActiveTab("board");
  };

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-muted-foreground">
        <T>Loading Swarm state...</T>
      </div>
    );
  }

  if (isFailure) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-destructive">
        <T>Failed to load Swarm state.</T>
      </div>
    );
  }

  if (swarm === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <NetworkIcon className="size-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                <T>Enable Swarm Mode</T>
              </h2>
              <p className="text-xs text-muted-foreground">
                <T>Orchestrate parallel worker agents on a shared board</T>
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded-lg bg-muted/35 p-3 text-xs text-muted-foreground">
            <div className="flex items-start gap-2">
              <UsersIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>
                <T>
                  <strong className="text-foreground">Coordinator + Workers:</strong> Spawn
                  specialist agents (and nested helpers) with isolated or shared workspaces.
                </T>
              </span>
            </div>
            <div className="flex items-start gap-2">
              <MessageSquareIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>
                <T>
                  <strong className="text-foreground">Shared Board:</strong> Sequenced{" "}
                  <code>#seq</code> feed with <code>@mention</code> wakeups, channels, and progress
                  tracking.
                </T>
              </span>
            </div>
            <div className="flex items-start gap-2">
              <GitForkIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>
                <T>
                  <strong className="text-foreground">Live Graph:</strong> Visualize spawn hierarchy
                  and real-time communication flow.
                </T>
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-1">
              <Label htmlFor="swarm-enable-title">
                <T>Title (optional)</T>
              </Label>
              <Input
                id="swarm-enable-title"
                size="sm"
                placeholder={gt`e.g. Auth refactor swarm`}
                value={initialTitle}
                onChange={(event) => setInitialTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="swarm-enable-goal">
                <T>Goal (optional)</T>
              </Label>
              <Textarea
                id="swarm-enable-goal"
                rows={2}
                placeholder={gt`What should this swarm accomplish?`}
                value={initialGoal}
                onChange={(event) => setInitialGoal(event.target.value)}
              />
            </div>
          </div>

          {enableError ? <p className="text-xs text-destructive">{enableError}</p> : null}

          <Button size="sm" disabled={!canMutate || enabling} onClick={() => void handleEnable()}>
            <NetworkIcon />
            {enabling ? <T>Enabling Swarm...</T> : <T>Enable Swarm Mode</T>}
          </Button>
        </div>
      </div>
    );
  }

  const activeWorkersCount = swarm.members.filter(
    (m) => m.role !== "coordinator" && (m.state === "working" || m.state === "waiting"),
  ).length;

  const swarmStatusLabel = (status: SwarmStatus): string => {
    switch (status) {
      case "active":
        return gt`Active`;
      case "paused":
        return gt`Paused`;
      case "completed":
        return gt`Completed`;
      case "archived":
        return gt`Archived`;
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: SwarmTabId;
    readonly label: string;
    readonly count?: number;
  }> = [
    { id: "overview", label: gt`Overview` },
    { id: "board", label: gt`Board`, count: swarm.messages.length },
    { id: "members", label: gt`Members`, count: swarm.members.length },
    { id: "graph", label: gt`Graph` },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="border-b border-border/80">
        <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {editingTitle ? (
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <div className="min-w-0 flex-1">
                  <Input
                    size="sm"
                    value={titleDraft}
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSaveTitle();
                      }
                      if (event.key === "Escape") setEditingTitle(false);
                    }}
                  />
                </div>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={savingMeta}
                  aria-label={gt`Save title`}
                  onClick={() => void handleSaveTitle()}
                >
                  <CheckIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Cancel edit`}
                  onClick={() => setEditingTitle(false)}
                >
                  <XIcon />
                </Button>
              </div>
            ) : (
              <>
                <h2 className="truncate text-sm font-semibold text-foreground">{swarm.title}</h2>
                {canMutate ? (
                  <Button
                    size="icon-tiny"
                    variant="ghost-muted"
                    aria-label={gt`Edit swarm title`}
                    onClick={() => {
                      setTitleDraft(swarm.title);
                      setEditingTitle(true);
                    }}
                  >
                    <Edit3Icon />
                  </Button>
                ) : null}
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  swarm.status === "active"
                    ? "bg-success"
                    : swarm.status === "paused"
                      ? "bg-warning"
                      : "bg-muted-foreground/50",
                )}
              />
              {swarm.status === "active" ? <T>Live</T> : swarmStatusLabel(swarm.status)}
            </span>

            {canMutate ? (
              <Button size="xs" variant="outline" onClick={() => setAddWorkerOpen(true)}>
                <PlusIcon />
                <T>Add Worker</T>
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2 text-2xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            {canMutate ? (
              <div className="shrink-0">
                <Select
                  value={swarm.status}
                  disabled={savingMeta}
                  onValueChange={(value) => {
                    if (
                      value === "active" ||
                      value === "paused" ||
                      value === "completed" ||
                      value === "archived"
                    ) {
                      void handleStatusChange(value);
                    }
                  }}
                >
                  <SelectTrigger size="xs">
                    <SelectValue>{swarmStatusLabel(swarm.status)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="active">
                      <T>Active</T>
                    </SelectItem>
                    <SelectItem value="paused">
                      <T>Paused</T>
                    </SelectItem>
                    <SelectItem value="completed">
                      <T>Completed</T>
                    </SelectItem>
                    <SelectItem value="archived">
                      <T>Archived</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            ) : (
              <Badge size="sm" variant={swarmStatusBadgeVariant(swarm.status)}>
                {swarmStatusLabel(swarm.status)}
              </Badge>
            )}

            <span className="font-mono tabular-nums">
              <T>
                <Var>{activeWorkersCount}</Var> active
              </T>
            </span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
            <span>
              <T>Stall monitor</T>
            </span>
            <Switch
              checked={swarm.stallMonitorEnabled}
              disabled={!canMutate || savingMeta}
              onCheckedChange={(checked) => void handleToggleStallMonitor(checked)}
            />
          </label>
        </div>

        <div className="flex items-center gap-5 px-3" role="tablist">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 border-b-2 pb-2 text-xs transition-colors",
                  active
                    ? "border-foreground font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined ? (
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === "overview" ? (
          <SwarmOverviewTab
            environmentId={environmentId}
            swarm={swarm}
            canMutate={canMutate}
            onJumpToSeq={handleJumpToSeq}
            onSelectMember={handleFilterBoardByMember}
            onMentionMember={handleMentionMember}
          />
        ) : null}
        {activeTab === "board" ? (
          <SwarmBoardTab
            environmentId={environmentId}
            swarm={swarm}
            viewerThreadId={threadId}
            canMutate={canMutate}
            highlightedSeq={highlightedSeq}
            memberFilter={boardMemberFilter}
            composeText={boardComposeText}
            onComposeTextChange={setBoardComposeText}
            onMemberFilterChange={setBoardMemberFilter}
            onJumpToSeq={handleJumpToSeq}
          />
        ) : null}
        {activeTab === "members" ? (
          <SwarmMembersTab
            environmentId={environmentId}
            swarm={swarm}
            canMutate={canMutate}
            onOpenMemberThread={handleOpenMemberThread}
            onFilterBoardByMember={handleFilterBoardByMember}
            onMentionMember={handleMentionMember}
            onOpenAddWorker={() => setAddWorkerOpen(true)}
          />
        ) : null}
        {activeTab === "graph" ? (
          <SwarmGraphTab
            swarm={swarm}
            onOpenMemberThread={handleOpenMemberThread}
            onFilterBoardByMember={handleFilterBoardByMember}
            onMentionMember={handleMentionMember}
          />
        ) : null}
      </div>

      <SwarmAddWorkerDialog
        open={addWorkerOpen}
        onOpenChange={setAddWorkerOpen}
        environmentId={environmentId}
        swarm={swarm}
      />
    </div>
  );
}
