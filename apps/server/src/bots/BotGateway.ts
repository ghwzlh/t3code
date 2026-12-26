import { BotError } from "@t3tools/contracts/bots";
import {
  CommandId,
  MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ProviderInteractionMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

export interface BotCreateThreadInput {
  readonly commandId: CommandId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly folderPath: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly initialMessage?: string | undefined;
}

export interface BotSendMessageInput {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly text: string;
  readonly fromUser: boolean;
}

export class BotGateway extends Context.Service<
  BotGateway,
  {
    readonly createThread: (input: BotCreateThreadInput) => Effect.Effect<void, BotError>;
    readonly sendMessage: (
      input: BotSendMessageInput,
    ) => Effect.Effect<{ readonly runId: RunId }, BotError>;
    readonly isThreadActive: (threadId: ThreadId) => Effect.Effect<boolean, BotError>;
    readonly finalAssistantText: (
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<string | null, BotError>;
  }
>()("t3/bots/BotGateway") {}

const failure =
  (message: string) =>
  (cause: unknown): BotError =>
    new BotError({ code: "unavailable", message, cause });

const make = Effect.gen(function* () {
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const createThread: BotGateway["Service"]["createThread"] = Effect.fn("BotGateway.createThread")(
    function* (input) {
      yield* launch
        .launch({
          commandId: input.commandId,
          threadId: input.threadId,
          projectId: input.projectId,
          title: input.title,
          titleRenamed: true,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode,
          workspaceStrategy: { type: "existing_worktree", worktreePath: input.folderPath },
          ...(input.initialMessage === undefined
            ? {}
            : {
                initialMessage: {
                  text: input.initialMessage,
                  attachments: [],
                },
              }),
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.mapError(failure("Could not create the bot's home thread.")));
    },
  );

  const sendMessage: BotGateway["Service"]["sendMessage"] = Effect.fn("BotGateway.sendMessage")(
    function* (input) {
      const result = yield* threads
        .sendToThread({
          projectId: input.projectId,
          commandId: input.commandId,
          threadId: input.threadId,
          messageId: input.messageId,
          text: input.text,
          attachments: [],
          mode: "queue",
          createdBy: input.fromUser ? "user" : "agent",
          creationSource: input.fromUser ? "web" : "server",
        })
        .pipe(Effect.mapError(failure("Could not deliver a message to the bot.")));
      return { runId: result.run.id };
    },
  );

  const isThreadActive: BotGateway["Service"]["isThreadActive"] = Effect.fn(
    "BotGateway.isThreadActive",
  )(function* (threadId) {
    const records = yield* projections
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.mapError(failure("Could not read the linked thread's work.")));
    return records.runs.some((run) =>
      ["queued", "preparing", "starting", "running", "waiting"].includes(run.status),
    );
  });

  const finalAssistantText: BotGateway["Service"]["finalAssistantText"] = Effect.fn(
    "BotGateway.finalAssistantText",
  )(function* (threadId, runId) {
    const records = yield* projections
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
        messageRunIds: [runId],
      })
      .pipe(Effect.mapError(failure("Could not read the bot's response.")));
    const text = records.messages
      .filter((message) => message.role === "assistant" && !message.streaming)
      .map((message) => message.text.trim())
      .filter((value) => value.length > 0)
      .at(-1);
    return text === undefined ? null : text;
  });

  return { createThread, sendMessage, isThreadActive, finalAssistantText };
});

export const layer = Layer.effect(BotGateway, make);
