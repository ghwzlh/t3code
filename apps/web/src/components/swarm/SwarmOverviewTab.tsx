import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Swarm, SwarmScreenshot } from "@t3tools/contracts/swarm";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  AtSignIcon,
  CameraIcon,
  CheckCircle2Icon,
  Edit3Icon,
  LayersIcon,
  SaveIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { updateSwarm } from "../../state/swarm";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Textarea } from "../ui/textarea";
import { WorkerBeeSprite } from "./SwarmBeeSprites";
import { deriveHiveScene } from "./swarmHiveLayout";
import { formatSwarmTime, memberStateDotClass, planTaskStatusBadgeVariant } from "./swarmVisuals";

export function SwarmOverviewTab(props: {
  readonly environmentId: EnvironmentId;
  readonly swarm: Swarm;
  readonly canMutate: boolean;
  readonly onJumpToSeq: (seq: number) => void;
  readonly onSelectMember: (memberName: string) => void;
  readonly onMentionMember?: (memberName: string) => void;
}) {
  const { environmentId, swarm, canMutate, onJumpToSeq, onSelectMember, onMentionMember } = props;
  const gt = useGT();
  const runUpdateSwarm = useAtomCommand(updateSwarm);

  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(swarm.plan?.goal ?? "");
  const [savingGoal, setSavingGoal] = useState(false);

  const hiveScene = deriveHiveScene(swarm, swarm.messages, true);
  const workstreamCells = hiveScene.cells.filter((cell) => cell.kind === "workstream");
  const threadById = new Map((swarm.plan?.threads ?? []).map((t) => [`thread:${t.id}`, t]));
  const tasks = swarm.plan?.tasks ?? [];

  const workingCount = swarm.members.filter((m) => m.state === "working").length;
  const waitingCount = swarm.members.filter((m) => m.state === "waiting").length;
  const donePostsCount = swarm.messages.filter((m) => m.tags.includes("done")).length;

  const progressPct =
    hiveScene.taskTotal > 0
      ? Math.min(100, Math.round((hiveScene.completedTotal / hiveScene.taskTotal) * 100))
      : 0;

  const recentMilestones = swarm.messages
    .filter((m) => m.tags.includes("done") || m.tags.includes("stall"))
    .slice(-6)
    .reverse();

  const screenshots: Array<SwarmScreenshot & { readonly channel: string }> = [];
  for (const message of swarm.messages) {
    for (const shot of message.screenshots) {
      screenshots.push({ ...shot, channel: message.channel });
    }
  }

  const startEditingGoal = () => {
    setGoalDraft(swarm.plan?.goal ?? "");
    setEditingGoal(true);
  };

  const handleSaveGoal = async () => {
    if (!canMutate || savingGoal) return;
    setSavingGoal(true);
    const trimmed = goalDraft.trim();
    const nextPlan = {
      ...(trimmed.length > 0 ? { goal: trimmed } : {}),
      tasks: swarm.plan?.tasks ?? [],
      threads: swarm.plan?.threads ?? [],
      updatedAt: new Date().toISOString(),
    };
    const result = await runUpdateSwarm({
      environmentId,
      input: {
        swarmId: swarm.id,
        plan: nextPlan,
      },
    });
    setSavingGoal(false);
    if (result._tag === "Success") {
      setEditingGoal(false);
    }
  };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-4 p-3.5">
        <section className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
              <TargetIcon className="size-3.5 text-info-foreground" />
              <span>
                <T>Goal</T>
              </span>
            </div>
            {canMutate && !editingGoal ? (
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label={gt`Edit goal`}
                onClick={startEditingGoal}
              >
                <Edit3Icon />
              </Button>
            ) : null}
          </div>

          {editingGoal ? (
            <div className="mt-2 space-y-2">
              <Textarea
                rows={3}
                value={goalDraft}
                placeholder={gt`Define the overarching objective for this swarm...`}
                onChange={(event) => setGoalDraft(event.target.value)}
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={savingGoal}
                  onClick={() => setEditingGoal(false)}
                >
                  <XIcon />
                  <T>Cancel</T>
                </Button>
                <Button size="xs" disabled={savingGoal} onClick={() => void handleSaveGoal()}>
                  <SaveIcon />
                  {savingGoal ? <T>Saving...</T> : <T>Save Goal</T>}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-1">
              <h3 className="text-sm font-semibold text-foreground">{swarm.title}</h3>
              {swarm.plan?.goal ? (
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                  {swarm.plan.goal}
                </p>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  <T>No goal summary yet. Add a short line to keep workers aligned.</T>
                </p>
              )}
            </div>
          )}

          <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
              <span className="font-mono font-medium tabular-nums text-foreground">
                <T>
                  Done <Var>{hiveScene.completedTotal}</Var> / <Var>{hiveScene.taskTotal}</Var>
                </T>
              </span>
              <div className="flex items-center gap-3 text-muted-foreground">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <span className="size-1.5 rounded-full bg-warning" />
                  <T>
                    <Var>{workingCount}</Var> working
                  </T>
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <span className="size-1.5 rounded-full bg-muted-foreground/55" />
                  <T>
                    <Var>{waitingCount}</Var> waiting
                  </T>
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <span className="size-1.5 rounded-full bg-success" />
                  <T>
                    <Var>{donePostsCount}</Var> done
                  </T>
                </span>
              </div>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-success transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <LayersIcon className="size-3.5" />
              <span>
                <T>Workstreams</T>
              </span>
            </div>
            <span className="font-mono text-2xs tabular-nums text-muted-foreground">
              {workstreamCells.length}
            </span>
          </div>

          {workstreamCells.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-3 text-xs text-muted-foreground">
              <T>Add workers or update the swarm plan to see workstream cards here.</T>
            </div>
          ) : (
            <div className="space-y-2">
              {workstreamCells.map((cell) => {
                const planThread = threadById.get(cell.id);
                const groupTasks = planThread
                  ? tasks.filter((task) => task.threadGroup === planThread.id)
                  : [];
                const memberNames = new Set(cell.bees.map((bee) => bee.member.name));
                const cellMessages = swarm.messages.filter((m) => memberNames.has(m.sender));
                const latestDone = [...cellMessages].reverse().find((m) => m.tags.includes("done"));
                const latestMessage =
                  latestDone ??
                  (cellMessages.length > 0 ? cellMessages[cellMessages.length - 1] : undefined);
                const isComplete = cell.totalCount > 0 && cell.doneCount >= cell.totalCount;

                return (
                  <div
                    key={cell.id}
                    className={cn(
                      "rounded-lg border bg-card p-3 shadow-xs",
                      isComplete ? "border-success/50" : "border-border",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-foreground">
                          {cell.title}
                        </div>
                        {planThread?.description ? (
                          <p className="mt-0.5 text-2xs text-muted-foreground">
                            {planThread.description}
                          </p>
                        ) : null}
                      </div>
                      <Badge size="sm" variant={isComplete ? "success" : "secondary"}>
                        {cell.doneCount}/{cell.totalCount}
                      </Badge>
                    </div>

                    {cell.bees.length > 0 ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {cell.bees.map((bee) => (
                          <div
                            key={bee.member.name}
                            className="inline-flex items-center rounded-full border border-border/80 bg-muted/35 pr-1"
                          >
                            <button
                              type="button"
                              onClick={() => onSelectMember(bee.member.name)}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full py-0.5 pr-1.5 pl-1.5 text-2xs text-foreground transition-colors hover:bg-accent"
                            >
                              <svg
                                width={22}
                                height={14}
                                viewBox="0 0 22 14"
                                className="shrink-0"
                                aria-hidden
                              >
                                <WorkerBeeSprite
                                  name={bee.member.name}
                                  x={11}
                                  y={7}
                                  pixelSize={1.6}
                                />
                              </svg>
                              <span className="font-medium">@{bee.member.name}</span>
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  memberStateDotClass(bee.member.state),
                                )}
                              />
                            </button>
                            {onMentionMember && bee.member.state !== "killed" ? (
                              <button
                                type="button"
                                aria-label={gt`Mention @${{ name: bee.member.name }}`}
                                onClick={() => onMentionMember(bee.member.name)}
                                className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                <AtSignIcon className="size-2.5" />
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {latestMessage ? (
                      <button
                        type="button"
                        onClick={() => onJumpToSeq(latestMessage.seq)}
                        className="mt-2 flex w-full cursor-pointer items-center gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-accent/60"
                      >
                        <span className="shrink-0 font-mono font-medium text-foreground">
                          #{latestMessage.seq}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{latestMessage.text}</span>
                      </button>
                    ) : null}

                    {groupTasks.length > 0 ? (
                      <div className="mt-2 space-y-1 border-t border-border/60 pt-2">
                        {groupTasks.map((task) => (
                          <div
                            key={task.id}
                            className="flex items-center justify-between gap-2 text-2xs"
                          >
                            <span className="truncate text-foreground">{task.title}</span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {task.owner ? (
                                <span className="text-muted-foreground">@{task.owner}</span>
                              ) : null}
                              <Badge size="sm" variant={planTaskStatusBadgeVariant(task.status)}>
                                {task.status.replace("_", " ")}
                              </Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {recentMilestones.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <CheckCircle2Icon className="size-3.5" />
                <span>
                  <T>Recent Milestones & Stalls</T>
                </span>
              </div>
              <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                {recentMilestones.length}
              </span>
            </div>
            <div className="space-y-1.5">
              {recentMilestones.map((message) => {
                const isStall = message.tags.includes("stall");
                return (
                  <button
                    key={message.seq}
                    type="button"
                    onClick={() => onJumpToSeq(message.seq)}
                    className="flex w-full cursor-pointer items-start gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left transition-colors hover:bg-accent/50"
                  >
                    {isStall ? (
                      <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" />
                    ) : (
                      <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success-foreground" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                        <span className="font-mono font-medium text-foreground">
                          #{message.seq}
                        </span>
                        <span className="font-medium text-foreground">@{message.sender}</span>
                        <span>·</span>
                        <span>{formatSwarmTime(message.createdAt)}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {message.text}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {screenshots.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <CameraIcon className="size-3.5" />
                <span>
                  <T>Screenshot Timeline</T>
                </span>
              </div>
              <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                {screenshots.length}
              </span>
            </div>
            <div className="space-y-2">
              {screenshots.map((shot) => (
                <button
                  key={`${shot.seq}-${shot.path}`}
                  type="button"
                  onClick={() => onJumpToSeq(shot.seq)}
                  className="flex w-full cursor-pointer items-start justify-between gap-2.5 rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:bg-accent/50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                      <span className="font-mono font-medium text-info-foreground">
                        #{shot.seq}
                      </span>
                      <span>@{shot.sender}</span>
                      <span>·</span>
                      <span>#{shot.channel}</span>
                      <span>·</span>
                      <span>{formatSwarmTime(shot.createdAt)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs font-medium text-foreground">
                      {shot.caption || shot.path}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-3xs text-muted-foreground">
                      {shot.path}
                    </div>
                  </div>
                  <Badge size="sm" variant="outline">
                    <T>Jump</T>
                  </Badge>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </ScrollArea>
  );
}
