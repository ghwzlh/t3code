import {
  CommandId,
  MessageId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type OrchestrationV2ProviderFailureClass } from "@t3tools/contracts/orchestrationV2";
import { type ProviderInteractionMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  SwarmError,
  type SwarmModelOption,
  type SwarmWorkspaceMode,
} from "@t3tools/contracts/swarm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";

export interface SwarmThreadContext {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly worktreePath: string | null;
  readonly branch: string | null;
  readonly lastError: string | null;
  readonly lastErrorClass: OrchestrationV2ProviderFailureClass | null;
}

export interface SwarmLaunchWorkerInput {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspace: SwarmWorkspaceMode;
  readonly parentWorktreePath: string | null;
  readonly parentBranch: string | null;
  readonly branchName: string;
  readonly initialMessage: string;
}

export interface SwarmForkWorkerInput extends SwarmLaunchWorkerInput {
  readonly sourceThreadId: ThreadId;
}

export interface SwarmSendMessageInput {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly text: string;
  readonly fromUser?: boolean;
}

export class SwarmGateway extends Context.Service<
  SwarmGateway,
  {
    readonly getThreadContext: (
      threadId: ThreadId,
    ) => Effect.Effect<SwarmThreadContext, SwarmError>;
    readonly launchWorkerThread: (
      input: SwarmLaunchWorkerInput,
    ) => Effect.Effect<
      { readonly worktreePath: string | null; readonly branch: string | null },
      SwarmError
    >;
    readonly forkWorkerThread: (
      input: SwarmForkWorkerInput,
    ) => Effect.Effect<
      { readonly worktreePath: string | null; readonly branch: string | null },
      SwarmError
    >;
    readonly sendMessage: (input: SwarmSendMessageInput) => Effect.Effect<void, SwarmError>;
    readonly interruptThread: (input: {
      readonly projectId: ProjectId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<void, SwarmError>;
    readonly setModelSelection: (input: {
      readonly threadId: ThreadId;
      readonly modelSelection: ModelSelection;
    }) => Effect.Effect<void, SwarmError>;
    /**
     * Deletes a worker's own worktree, uncommitted changes included, then its branch unless the
     * branch holds commits the project's checkout lacks. Returns the branch it kept.
     */
    readonly removeWorkerWorkspace: (input: {
      readonly projectId: ProjectId;
      readonly worktreePath: string | null;
      readonly branch: string | null;
    }) => Effect.Effect<{ readonly keptBranch: string | null }>;
    readonly listModels: (
      all?: boolean,
    ) => Effect.Effect<ReadonlyArray<SwarmModelOption>, SwarmError>;
  }
>()("t3/swarm/SwarmGateway") {}

const gatewayError =
  (message: string) =>
  (_cause: unknown): SwarmError =>
    new SwarmError({ code: "unavailable", message });

const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const git = yield* GitWorkflow.GitWorkflowService;
  const random = yield* SecureRandom.SecureRandom;

  const nextId = (prefix: string) =>
    random.uuidV4().pipe(
      Effect.map((id) => `${prefix}:${id}`),
      Effect.mapError(gatewayError("Failed to generate identifier.")),
    );

  const getThreadContext: SwarmGateway["Service"]["getThreadContext"] = Effect.fn(
    "SwarmGateway.getThreadContext",
  )(function* (threadId) {
    const shell = yield* projections
      .getThreadShell(threadId)
      .pipe(Effect.mapError(gatewayError("Failed to read thread state.")));
    if (shell === null || shell.deletedAt !== null) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Thread ${threadId} was not found.`,
      });
    }
    return {
      projectId: shell.projectId,
      title: shell.title,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      worktreePath: shell.worktreePath,
      branch: shell.branch,
      lastError: shell.lastError ?? null,
      lastErrorClass: shell.lastErrorClass ?? null,
    };
  });

  const buildWorkspaceStrategy = (
    input: Pick<
      SwarmLaunchWorkerInput,
      "workspace" | "parentWorktreePath" | "parentBranch" | "branchName"
    >,
  ): ThreadLaunchService.ThreadLaunchWorkspaceStrategy => {
    if (input.workspace === "inherit") {
      return input.parentWorktreePath !== null
        ? {
            type: "existing_worktree",
            worktreePath: input.parentWorktreePath,
            ...(input.parentBranch === null ? {} : { branch: input.parentBranch }),
          }
        : {
            type: "root",
            ...(input.parentBranch === null ? {} : { branch: input.parentBranch }),
          };
    }
    return {
      type: "worktree",
      baseRef: input.parentBranch ?? "HEAD",
      branch: input.branchName,
    };
  };

  const launchWorkerThread: SwarmGateway["Service"]["launchWorkerThread"] = Effect.fn(
    "SwarmGateway.launchWorkerThread",
  )(function* (input) {
    const commandId = CommandId.make(yield* nextId("swarm-launch"));
    const result = yield* launch
      .launch({
        commandId,
        threadId: input.threadId,
        projectId: input.projectId,
        title: input.title,
        titleRenamed: true,
        modelSelection: input.modelSelection,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        workspaceStrategy: buildWorkspaceStrategy(input),
        initialMessage: {
          text: input.initialMessage,
          attachments: [],
        },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.mapError(gatewayError(`Failed to launch swarm worker thread ${input.threadId}.`)),
      );

    return {
      worktreePath: result.projection.thread.worktreePath,
      branch: result.projection.thread.branch,
    };
  });

  const sendMessage: SwarmGateway["Service"]["sendMessage"] = Effect.fn("SwarmGateway.sendMessage")(
    function* (input) {
      const commandId = CommandId.make(yield* nextId("swarm-msg"));
      const messageId = MessageId.make(yield* nextId("msg"));
      yield* threads
        .sendToThread({
          projectId: input.projectId,
          commandId,
          threadId: input.threadId,
          messageId,
          text: input.text,
          attachments: [],
          mode: "auto",
          createdBy: input.fromUser ? "user" : "agent",
          creationSource: input.fromUser ? "web" : "server",
        })
        .pipe(
          Effect.mapError(gatewayError(`Failed to deliver message to thread ${input.threadId}.`)),
        );
    },
  );

  const forkWorkerThread: SwarmGateway["Service"]["forkWorkerThread"] = Effect.fn(
    "SwarmGateway.forkWorkerThread",
  )(function* (input) {
    const commandId = CommandId.make(yield* nextId("swarm-fork"));
    const forked = yield* threads
      .dispatch({
        type: "thread.fork",
        commandId,
        sourceThreadId: input.sourceThreadId,
        targetThreadId: input.threadId,
        sourcePoint: { type: "latest_stable" },
        title: input.title,
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
      );

    if (!forked) {
      return yield* launchWorkerThread(input);
    }

    const modelCmdId = CommandId.make(yield* nextId("swarm-model"));
    yield* threads
      .dispatch({
        type: "thread.model-selection.set",
        commandId: modelCmdId,
        threadId: input.threadId,
        modelSelection: input.modelSelection,
      })
      .pipe(Effect.ignoreCause);

    yield* sendMessage({
      projectId: input.projectId,
      threadId: input.threadId,
      text: input.initialMessage,
    });

    return yield* getThreadContext(input.threadId).pipe(
      Effect.map((ctx) => ({ worktreePath: ctx.worktreePath, branch: ctx.branch })),
      Effect.orElseSucceed(() => ({
        worktreePath: input.parentWorktreePath,
        branch: input.parentBranch,
      })),
    );
  });

  const interruptThread: SwarmGateway["Service"]["interruptThread"] = Effect.fn(
    "SwarmGateway.interruptThread",
  )(function* (input) {
    const commandId = CommandId.make(yield* nextId("swarm-stop"));
    yield* threads
      .interruptThread({
        projectId: input.projectId,
        commandId,
        threadId: input.threadId,
      })
      .pipe(Effect.asVoid, Effect.mapError(gatewayError("Failed to interrupt worker thread.")));
  });

  const setModelSelection: SwarmGateway["Service"]["setModelSelection"] = Effect.fn(
    "SwarmGateway.setModelSelection",
  )(function* (input) {
    const commandId = CommandId.make(yield* nextId("swarm-model"));
    yield* threads
      .dispatch({
        type: "thread.model-selection.set",
        commandId,
        threadId: input.threadId,
        modelSelection: input.modelSelection,
      })
      .pipe(Effect.asVoid, Effect.mapError(gatewayError("Failed to update worker model.")));
  });

  const removeWorkerWorkspace: SwarmGateway["Service"]["removeWorkerWorkspace"] = Effect.fn(
    "SwarmGateway.removeWorkerWorkspace",
  )(function* (input) {
    const project = yield* projects.get(input.projectId).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(project)) {
      yield* Effect.logWarning("Swarm worktree cleanup skipped: project not found", input);
      return { keptBranch: input.branch };
    }
    const cwd = project.value.workspaceRoot;
    if (input.worktreePath !== null && input.worktreePath !== cwd) {
      yield* git
        .removeWorktree({ cwd, path: input.worktreePath, force: true })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Swarm worktree cleanup failed", { ...input, cause }),
          ),
        );
      yield* git
        .pruneWorktrees({ cwd, path: input.worktreePath })
        .pipe(Effect.ignoreCause({ log: true }));
    }
    if (input.branch === null) return { keptBranch: null };
    return yield* git.deleteLocalBranch({ cwd, refName: input.branch, force: false }).pipe(
      Effect.as({ keptBranch: null }),
      Effect.catchCause((cause) =>
        Effect.logInfo("Kept swarm worker branch", { ...input, cause }).pipe(
          Effect.as({ keptBranch: input.branch }),
        ),
      ),
    );
  });

  const listModels: SwarmGateway["Service"]["listModels"] = Effect.fn("SwarmGateway.listModels")(
    function* (all = false) {
      const serverProviders = yield* providers.getProviders;
      const options: Array<SwarmModelOption> = [];
      for (const provider of serverProviders) {
        if (!all && (!provider.enabled || provider.status === "error")) continue;
        for (const model of provider.models) {
          const suggested = !model.isCustom;
          if (!all && !suggested) continue;
          options.push({
            instanceId: provider.instanceId,
            provider: provider.driver,
            model: model.slug,
            displayName: model.name || model.slug,
            suggested,
          });
        }
      }
      return options;
    },
  );

  return SwarmGateway.of({
    getThreadContext,
    launchWorkerThread,
    forkWorkerThread,
    sendMessage,
    interruptThread,
    setModelSelection,
    removeWorkerWorkspace,
    listModels,
  });
});

export const layer = Layer.effect(SwarmGateway, make);
