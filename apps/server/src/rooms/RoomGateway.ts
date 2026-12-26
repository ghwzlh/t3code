import {
  CommandId,
  type MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { RoomError, type RoomRoleSnapshot } from "@t3tools/contracts/rooms";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as FileSystem from "effect/FileSystem";
import * as ServerConfig from "../config.ts";
import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";

export interface CreateRoomThreadInput {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly commandId: CommandId;
  readonly title: string;
  readonly role: RoomRoleSnapshot;
  readonly worktreePath?: string | undefined;
  readonly worktreeBranch?: string | undefined;
}

export interface DeleteRoomThreadInput {
  readonly threadId: ThreadId;
  readonly commandId: CommandId;
}

export interface SendRoomEnvelopeInput {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly commandId: CommandId;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
}

export class RoomGateway extends Context.Service<
  RoomGateway,
  {
    readonly attachments: (
      threadId: ThreadId,
      remove: boolean,
    ) => Effect.Effect<{ bytes: number; removable: number }, RoomError>;
    readonly createThread: (input: CreateRoomThreadInput) => Effect.Effect<void, RoomError>;
    readonly createWorkspace: (input: {
      readonly projectId: ProjectId;
      readonly branch: string;
    }) => Effect.Effect<
      { readonly worktreePath: string; readonly branch: string } | null,
      RoomError
    >;
    readonly removeWorkspace: (input: {
      readonly worktreePath: string;
    }) => Effect.Effect<void, RoomError>;
    readonly deleteThread: (input: DeleteRoomThreadInput) => Effect.Effect<void, RoomError>;
    readonly sendEnvelope: (
      input: SendRoomEnvelopeInput,
    ) => Effect.Effect<{ readonly runId: RunId }, RoomError>;
    readonly isThreadIdle: (threadId: ThreadId) => Effect.Effect<boolean, RoomError>;
    readonly readRun: (
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<
      Pick<OrchestrationV2Run, "id" | "status" | "userMessageId"> | undefined,
      RoomError
    >;
    readonly finalAssistantText: (
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<string | null, RoomError>;
    readonly interruptRun: (
      projectId: ProjectId,
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<boolean, RoomError>;
  }
>()("t3/rooms/RoomGateway") {}

const failure =
  (message: string) =>
  (cause: unknown): RoomError =>
    new RoomError({ code: "unavailable", message, cause });

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const make = Effect.gen(function* () {
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const taskFolders = yield* TaskFolders.TaskFolders;

  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const attachments = Effect.fn("RoomGateway.attachments")(
    function* (threadId: ThreadId, remove: boolean) {
      const owner = toSafeThreadAttachmentSegment(threadId);
      const ids = yield* projections.getThreadAttachmentIds(threadId, {
        includeShownByLiveFork: true,
      });
      const exclusive = new Set(
        ids.length ? yield* projections.getThreadAttachmentIds(threadId) : [],
      );
      // A member can also be used privately. A file must belong exclusively to settled room runs.
      if (exclusive.size) {
        const references = yield* sql<{ id: string; eligible: number }>`
          WITH sources AS (
            SELECT run_id,payload_json FROM orchestration_v2_projection_messages WHERE thread_id=${threadId} AND instr(payload_json,'attachments')>0
            UNION ALL SELECT run_id,payload_json FROM orchestration_v2_projection_turn_items WHERE thread_id=${threadId} AND type IN ('user_input_request','dynamic_tool')
          )
          SELECT file.value AS id, MIN(EXISTS(
            SELECT 1 FROM room_deliveries d JOIN room_members m USING(member_id)
            WHERE d.target_run_id=s.run_id AND m.thread_id=${threadId} AND m.environment_id IS NULL
              AND d.state IN ('completed','interrupted')
          )) AS eligible FROM sources s, json_tree(s.payload_json) file
          WHERE file.type='text' AND file.value IN (SELECT value FROM json_each(${encodeIds([...exclusive])})) GROUP BY file.value`;
        exclusive.clear();
        for (const ref of references) if (ref.eligible) exclusive.add(ref.id);
      }
      let bytes = 0;
      let removable = 0;
      for (const attachmentId of ids) {
        if (!owner || parseThreadSegmentFromAttachmentId(attachmentId) !== owner) continue;
        const path = resolveAttachmentPathById({ attachmentsDir, attachmentId });
        if (!path) continue;
        for (const file of [path, `${path}.txt`]) {
          if (!(yield* fs.exists(file))) continue;
          const stat = yield* fs.stat(file);
          if (stat.type !== "File") continue;
          bytes += Number(stat.size);
          if (!exclusive.has(attachmentId)) continue;
          removable += Number(stat.size);
          if (remove) yield* fs.remove(file, { force: true });
        }
      }
      return { bytes, removable };
    },
    Effect.mapError(failure("Could not access room attachments.")),
  );

  const createThread: RoomGateway["Service"]["createThread"] = Effect.fn(
    "RoomGateway.createThread",
  )(function* (input) {
    yield* launch
      .launch({
        commandId: input.commandId,
        threadId: input.threadId,
        projectId: input.projectId,
        title: input.title,
        titleRenamed: true,
        modelSelection: input.role.modelSelection,
        runtimeMode: input.role.runtimeMode,
        interactionMode: input.role.interactionMode,
        workspaceStrategy:
          input.worktreePath === undefined
            ? { type: "root" }
            : {
                type: "existing_worktree",
                worktreePath: input.worktreePath,
                ...(input.worktreeBranch === undefined ? {} : { branch: input.worktreeBranch }),
              },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.mapError(failure("Could not create a room member thread.")));
  });

  const createWorkspace: RoomGateway["Service"]["createWorkspace"] = Effect.fn(
    "RoomGateway.createWorkspace",
  )(function* (input) {
    return yield* taskFolders
      .createRoomWorkspace(input)
      .pipe(Effect.mapError(failure("Could not create the room workspace.")));
  });

  const removeWorkspace: RoomGateway["Service"]["removeWorkspace"] = Effect.fn(
    "RoomGateway.removeWorkspace",
  )(function* (input) {
    yield* taskFolders
      .removeRoomWorkspace(input)
      .pipe(Effect.mapError(failure("Could not remove the room workspace.")));
  });

  const deleteThread: RoomGateway["Service"]["deleteThread"] = Effect.fn(
    "RoomGateway.deleteThread",
  )(function* (input) {
    yield* threads
      .dispatch({
        type: "thread.delete",
        commandId: input.commandId,
        threadId: input.threadId,
      })
      .pipe(Effect.asVoid, Effect.mapError(failure("Could not delete a room member thread.")));
  });

  const sendEnvelope: RoomGateway["Service"]["sendEnvelope"] = Effect.fn(
    "RoomGateway.sendEnvelope",
  )(function* (input) {
    const result = yield* threads
      .sendToThread({
        projectId: input.projectId,
        commandId: input.commandId,
        threadId: input.threadId,
        messageId: input.messageId,
        text: input.text,
        attachments: input.attachments ?? [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(Effect.mapError(failure("Could not deliver a room message.")));
    return { runId: result.run.id };
  });

  const isThreadIdle: RoomGateway["Service"]["isThreadIdle"] = Effect.fn(
    "RoomGateway.isThreadIdle",
  )(function* (threadId) {
    const records = yield* projections
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.mapError(failure("Could not read a room member's work.")));
    return !records.runs.some((run) =>
      ["queued", "preparing", "starting", "running", "waiting"].includes(run.status),
    );
  });

  const readRun: RoomGateway["Service"]["readRun"] = Effect.fn("RoomGateway.readRun")(
    function* (threadId, runId) {
      const records = yield* projections
        .getThreadRecords(threadId, ["runs"], { runIds: [runId] })
        .pipe(Effect.mapError(failure("Could not reconcile a room turn.")));
      return records.runs[0];
    },
  );
  const finalAssistantText: RoomGateway["Service"]["finalAssistantText"] = Effect.fn(
    "RoomGateway.finalAssistantText",
  )(function* (threadId, runId) {
    const records = yield* projections
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
        messageRunIds: [runId],
      })
      .pipe(Effect.mapError(failure("Could not read a room member's response.")));
    // A human steer shares the original run id. Its result belongs to the private transcript.
    if (records.messages.some((message) => message.role === "user" && message.createdBy === "user"))
      return null;
    return (
      records.messages
        .filter((message) => message.role === "assistant" && !message.streaming)
        .map((message) => message.text.trim())
        .filter((text) => text.length > 0)
        .at(-1) ?? ""
    );
  });

  const interruptRun: RoomGateway["Service"]["interruptRun"] = Effect.fn(
    "RoomGateway.interruptRun",
  )(function* (projectId, threadId, runId) {
    const result = yield* threads
      .interruptThread({
        projectId,
        commandId: CommandId.make(`${threadId}:room-stop:${runId}`),
        threadId,
        runId,
        reason: "Stopped by the room owner",
      })
      .pipe(Effect.mapError(failure("Could not stop a room member's turn.")));
    return result.type !== "interrupt_requested";
  });

  return {
    attachments,
    createThread,
    createWorkspace,
    removeWorkspace,
    deleteThread,
    sendEnvelope,
    isThreadIdle,
    readRun,
    finalAssistantText,
    interruptRun,
  };
});

export const layer = Layer.effect(RoomGateway, make);
