import { IsoDateTime, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type Swarm,
  SwarmId,
  type SwarmPlan,
  isSwarmWorkerThreadId,
} from "@t3tools/contracts/swarm";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as SwarmStore from "./SwarmStore.ts";

const SWARM_SLASH_PATTERN = /^\/swarm(?:\s+([\s\S]*))?$/iu;

export function isSwarmSlashPrompt(text: string): boolean {
  return SWARM_SLASH_PATTERN.test(text.trim());
}

function extractSwarmSlashBody(text: string): string {
  const match = SWARM_SLASH_PATTERN.exec(text.trim());
  return match?.[1]?.trim() ?? "";
}

function buildSwarmCoordinatorInstructions(
  swarm: Pick<Swarm, "id" | "title" | "latestSeq">,
): string {
  return [
    "<swarm_coordinator>",
    `You are the Swarm Coordinator ("coordinator") for Swarm "${swarm.title}" (swarmId: ${swarm.id}, latest board #${swarm.latestSeq}).`,
    "You hand out work, judge what comes back, and report to the user. Do not do the technical work yourself, so you stay free to respond while workers run.",
    "Follow this workflow:",
    '1. Name the swarm with `swarm` (`action: "title"`) and keep `swarm` (`action: "plan"`, with `goal`, `tasks`, and `threads`) current so the user can follow progress in the Swarm panel.',
    '2. Split the task into pieces that do not collide, such as one worker per file, package, or question, and add a named worker for each with `swarm` (`action: "add"`), for example `@parser` or `@api-tests`. Use `n` or `tasks` for a numbered pool such as `@fix-1` to `@fix-4`, `channels` for topic areas, and `fork` to start from a member\'s context. Every `brief` says what the worker owns, what it must not touch, and what "done" looks like.',
    '3. Workers share your checkout by default (omit `workspace`). Give `workspace: "branch"`, its own Git worktree and branch, only to workers that edit or build at the same time as another worker. Read-only investigators, the verifier, and whoever merges stay in the shared checkout.',
    "4. Add a `@verifier` for every two to four workers that change code. It reads their diffs, runs the tests, and reports problems to the worker that wrote the code, which fixes them. Put it on a different model when the user asks for one.",
    '5. Coordinate only on the board with `post_message`, `read_board`, and `swarm_wait`: address `@name`, `@group`, `@#channel`, or `@all`, cite earlier posts as `#seq`, and expect `@coordinator [done] ...` reports. Waiting members sleep without using tokens and wake when mentioned, so give a worker follow-up work instead of killing and re-adding it, and use `swarm` (`action: "model"`) to move it to another model. If every member goes quiet before the work is done, the board posts a `[stall]` notice to you. A worker whose turn fails, for example on a usage limit, pauses without retrying and the board tells you; mention it or switch its model to resume it.',
    "6. Land work before removing its worker. Once the verifier signs off, have a member in the shared checkout merge or cherry-pick each `branch` worker's commits into your branch and rerun the checks. `swarm` (`action: \"kill\"`) is permanent and deletes the worker's worktree, uncommitted changes included. Waiting workers cost nothing, so kill only workers with nothing left to do.",
    "7. When the work is verified, post a `[done]` summary on the board and give the user the result.",
    "</swarm_coordinator>",
  ].join("\n");
}

export interface PrepareSwarmTurnPromptInput {
  readonly store: SwarmStore.SwarmStore["Service"];
  readonly thread: {
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly modelSelection: ModelSelection;
    readonly worktreePath: string | null;
    readonly branch: string | null;
  };
  readonly promptText: string;
}

export const prepareSwarmTurnPrompt = Effect.fn("SwarmTurnPrompt.prepare")(function* (
  input: PrepareSwarmTurnPromptInput,
) {
  if (isSwarmWorkerThreadId(input.thread.id)) {
    return input.promptText;
  }

  const isSlash = isSwarmSlashPrompt(input.promptText);
  let swarm = yield* input.store.getByCoordinatorThreadId(input.thread.id);

  if (swarm === null && !isSlash) {
    return input.promptText;
  }

  const slashBody = isSlash ? extractSwarmSlashBody(input.promptText) : "";

  if (swarm === null) {
    const swarmId = SwarmId.make(yield* randomUuidV4);
    const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
    const derivedTitle =
      slashBody.length > 0 ? slashBody.slice(0, 60) : input.thread.title.trim() || "Swarm";
    const plan: SwarmPlan | null =
      slashBody.length > 0
        ? {
            goal: slashBody,
            tasks: [],
            threads: [],
            updatedAt: now,
          }
        : null;

    swarm = yield* input.store.createSwarm({
      id: swarmId,
      coordinatorThreadId: input.thread.id,
      projectId: input.thread.projectId,
      title: derivedTitle,
      stallMonitorEnabled: true,
      plan,
      coordinatorModelSelection: input.thread.modelSelection,
      coordinatorWorktreePath: input.thread.worktreePath,
      coordinatorBranch: input.thread.branch,
      now,
    });
  }

  if (swarm.status !== "active") {
    return input.promptText;
  }

  const body = isSlash
    ? slashBody.length > 0
      ? slashBody
      : "Swarm Mode is enabled. Coordinate the user's task with workers."
    : input.promptText;

  return `${body}\n\n${buildSwarmCoordinatorInstructions(swarm)}`;
});
