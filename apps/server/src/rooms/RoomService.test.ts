import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { MessageId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ROOM_ENVELOPE_MAX_BYTES,
  ROOM_STORAGE_WARNING_BYTES,
  RoomMemberId,
  RoomRoleId,
  type RoomRoleSaveInput,
} from "@t3tools/contracts/rooms";
import { type OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";

import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import {
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import CoordinationMigration from "../persistence/Migrations/199_RoomCoordination.ts";
import RoomActivityPresentationMigration from "../persistence/Migrations/202_RoomActivityPresentation.ts";
import RoomCollaborationMigration from "../persistence/Migrations/201_RoomCollaboration.ts";
import RoomWorkspaceMigration from "../persistence/Migrations/200_RoomWorkspace.ts";
import AttachmentMigration from "../persistence/Migrations/198_RoomAttachments.ts";

import UnlimitedMigration from "../persistence/Migrations/196_UnlimitedRoomTurns.ts";
import StorageMigration from "../persistence/Migrations/197_RoomStorage.ts";
import ScheduleMigration from "../persistence/Migrations/195_RoomScheduledMessages.ts";
import ActivityMigration from "../persistence/Migrations/194_RoomActivities.ts";
import RecoveryMigration from "../persistence/Migrations/188_RoomRecovery.ts";
import AvatarMigration from "../persistence/Migrations/189_RoomRoleAvatar.ts";
import RoomsMigration from "../persistence/Migrations/187_Rooms.ts";
import * as RoomGateway from "./RoomGateway.ts";
import * as RoomRoles from "./RoomRoles.ts";
import * as RoomService from "./RoomService.ts";

interface SentEnvelope extends RoomGateway.SendRoomEnvelopeInput {
  readonly runId: RunId;
}

const roleInput = (
  handle: string,
  name: string,
  overrides: Partial<RoomRoleSaveInput> = {},
): RoomRoleSaveInput => ({
  name,
  handle,
  description: `${name} role`,
  instructions: `You are ${name}; mention the next member when work is ready.`,
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  ...overrides,
});

const withRoom = <A, E>(
  use: (fake: {
    readonly attachmentBytes: Ref.Ref<number>;
    readonly sent: Ref.Ref<ReadonlyArray<SentEnvelope>>;
    readonly finalText: Ref.Ref<ReadonlyMap<string, string>>;
    readonly deletedThreads: Ref.Ref<ReadonlyArray<RoomGateway.DeleteRoomThreadInput>>;
    readonly createdThreads: Ref.Ref<ReadonlyArray<RoomGateway.CreateRoomThreadInput>>;
    readonly createdWorkspaces: Ref.Ref<
      ReadonlyArray<{ readonly projectId: string; readonly branch: string }>
    >;
    readonly removedWorkspaces: Ref.Ref<ReadonlyArray<{ readonly worktreePath: string }>>;
  }) => Effect.Effect<
    A,
    E,
    | RoomService.RoomService
    | RoomRoles.RoomRoleStore
    | SqlClient.SqlClient
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const attachmentBytes = yield* Ref.make(0);
    const sent = yield* Ref.make<ReadonlyArray<SentEnvelope>>([]);
    const finalText = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
    const deletedThreads = yield* Ref.make<ReadonlyArray<RoomGateway.DeleteRoomThreadInput>>([]);
    const createdThreads = yield* Ref.make<ReadonlyArray<RoomGateway.CreateRoomThreadInput>>([]);
    const createdWorkspaces = yield* Ref.make<
      ReadonlyArray<{ readonly projectId: string; readonly branch: string }>
    >([]);
    const removedWorkspaces = yield* Ref.make<ReadonlyArray<{ readonly worktreePath: string }>>([]);
    const gateway = RoomGateway.RoomGateway.of({
      attachments: (threadId, remove) =>
        Effect.gen(function* () {
          const bytes = threadId.endsWith(":0") ? yield* Ref.get(attachmentBytes) : 0;
          if (remove) yield* Ref.set(attachmentBytes, 0);
          return { bytes, removable: bytes };
        }),
      createThread: (input) =>
        Ref.update(createdThreads, (all) => [...all, input]).pipe(Effect.asVoid),
      createWorkspace: (input) =>
        Ref.update(createdWorkspaces, (all) => [...all, input]).pipe(
          Effect.as({
            worktreePath: `/worktrees/${input.projectId}/${input.branch}`,
            branch: input.branch,
          }),
        ),
      removeWorkspace: (input) =>
        Ref.update(removedWorkspaces, (all) => [...all, input]).pipe(Effect.asVoid),
      deleteThread: (input) =>
        Ref.update(deletedThreads, (all) => [...all, input]).pipe(Effect.asVoid),
      sendEnvelope: (input) => {
        const runId = RunId.make(`run:${input.messageId}`);
        return Ref.update(sent, (all) => [...all, { ...input, runId }]).pipe(Effect.as({ runId }));
      },
      readRun: (threadId, runId) =>
        Effect.gen(function* () {
          const wake = (yield* Ref.get(sent)).find(
            (event) => event.threadId === threadId && event.runId === runId,
          );
          if (!wake) return undefined;
          return {
            id: runId,
            userMessageId: wake.messageId,
            status: (yield* Ref.get(finalText)).has(runId)
              ? ("completed" as const)
              : ("running" as const),
          };
        }),
      isThreadIdle: () => Effect.succeed(true),
      finalAssistantText: (threadId, runId) =>
        Ref.get(finalText).pipe(
          Effect.map((texts) => texts.get(`${threadId}:${runId}`) ?? texts.get(runId) ?? ""),
        ),
      interruptRun: () => Effect.succeed(true),
    });
    const database = NodeSqliteClient.layer({ filename: ":memory:" });
    return yield* use({
      sent,
      finalText,
      deletedThreads,
      attachmentBytes,
      createdThreads,
      createdWorkspaces,
      removedWorkspaces,
    }).pipe(
      Effect.provide(
        RoomService.layer.pipe(
          Layer.provideMerge(RoomRoles.layer),
          Layer.provideMerge(Layer.succeed(RoomGateway.RoomGateway, gateway)),
          Layer.provideMerge(
            Layer.effectDiscard(
              RoomsMigration.pipe(
                Effect.andThen(RecoveryMigration),
                Effect.andThen(AvatarMigration),
                Effect.andThen(ActivityMigration),
                Effect.andThen(ScheduleMigration),
                Effect.andThen(StorageMigration),
                Effect.andThen(AttachmentMigration),
                Effect.andThen(CoordinationMigration),
                Effect.andThen(RoomWorkspaceMigration),
                Effect.andThen(RoomCollaborationMigration),
                Effect.andThen(RoomActivityPresentationMigration),
              ),
            ),
          ),
          Layer.provideMerge(database),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-room-" })),
          Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
          Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
      Effect.scoped,
    );
  });

const makeRoles = (roles: RoomRoles.RoomRoleStore["Service"]) =>
  Effect.gen(function* () {
    yield* roles.save(roleInput("dev", "Developer"));
    yield* roles.save(roleInput("test", "Tester", { runtimeMode: "auto" }));
  });

const createRoom = Effect.fn("test.createRoom")(function* (
  members: ReadonlyArray<string> = ["dev", "test"],
) {
  const service = yield* RoomService.RoomService;
  return yield* service.create({
    projectId: "project:room-test",
    title: "Ship the change",
    coordinatorHandle: null,
    objective: "Implement, test, and fix until the tests pass.",
    members: members.map((roleId) => ({ roleId: roleId as RoomRoleId })),
  });
});

it.effect(
  "persists, schedules and deletes owned attachments while keeping failed sends retryable",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const service = yield* RoomService.RoomService;
        const config = yield* ServerConfig.ServerConfig;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const room = yield* createRoom(["dev"]);
        yield* sql`CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT,thread_id TEXT,run_id TEXT,type TEXT,status TEXT,inline_work_output INTEGER,payload_json TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_context_transfers (source_thread_id TEXT,type TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_messages (thread_id TEXT,payload_json TEXT)`;
        yield* service.update({
          roomId: room.id,
          unmentionedPolicy: "member",
          defaultMemberId: room.members[0]!.id,
        });
        const pendingId = createPendingAttachmentId();
        const attachment = {
          type: "image" as const,
          id: ChatAttachmentId.make(pendingId),
          name: "diagram.png",
          mimeType: "image/png",
          sizeBytes: 4,
        };
        yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fs.writeFile(
          path.join(config.attachmentsDir, `${pendingId}.png`),
          new Uint8Array([1, 2, 3, 4]),
        );
        const settle = Effect.fn("test.settle")(function* () {
          for (let pass = 0; pass < 4; pass += 1) {
            yield* service.drain(room.id);
            for (const turn of yield* Ref.get(sent)) {
              yield* service.runTerminal({
                ...turn,
                userMessageId: turn.messageId,
                status: "completed",
                finalText: "[[NO_REPLY]]",
              });
            }
            yield* Ref.set(sent, []);
            const busy = yield* sql<{ one: number }>`
            SELECT 1 AS one FROM room_deliveries WHERE room_id=${room.id}
              AND state IN ('pending','uncertain','accepted')
          `;
            if (busy.length === 0) return;
          }
        });
        const empty = yield* Effect.flip(service.post({ roomId: room.id, text: "" }));
        assert.equal(empty.code, "invalid_request");
        const posted = yield* service.post({
          roomId: room.id,
          text: "",
          attachments: [attachment],
        });
        const saved = posted.messages.find((message) => message.attachments?.length)!
          .attachments![0]!;
        assert.deepEqual(
          posted.messages.map((message) => message.text),
          [""],
        );
        assert.equal(saved.name, "diagram.png");
        assert.equal(
          parseThreadSegmentFromAttachmentId(saved.id),
          toSafeThreadAttachmentSegment(room.id),
        );
        assert.equal(yield* fs.exists(path.join(config.attachmentsDir, `${saved.id}.png`)), true);
        const wake = (yield* Ref.get(sent))[0]!;
        assert.match(wake.text, /diagram\.png/u);
        assert.deepEqual(wake.attachments, [saved]);
        yield* settle();
        const failed = yield* Effect.flip(
          service.post({
            roomId: room.id,
            text: "",
            attachments: [{ ...attachment, sizeBytes: 3 }],
          }),
        );
        assert.equal(failed.code, "invalid_request");
        assert.match(failed.message, /cannot be sent/u);
        // The pending upload survives a failed claim, so the composer's retry can resend it.
        assert.equal(yield* fs.exists(path.join(config.attachmentsDir, `${pendingId}.png`)), true);
        const emptySchedule = yield* Effect.flip(
          service.schedule({ roomId: room.id, text: "", halfHours: 1 }),
        );
        assert.equal(emptySchedule.code, "invalid_request");
        const queuedPendingId = createPendingAttachmentId();
        yield* fs.writeFile(
          path.join(config.attachmentsDir, `${queuedPendingId}.png`),
          new Uint8Array([5, 6, 7, 8]),
        );
        yield* service.schedule({
          roomId: room.id,
          text: "",
          attachments: [{ ...attachment, id: ChatAttachmentId.make(queuedPendingId) }],
          halfHours: 1,
        });
        const queued = yield* service.get(room.id);
        assert.include(queued.scheduled![0]!.preview, "diagram.png");
        const queuedStored = yield* sql<{
          readonly attachments_json: string;
        }>`SELECT attachments_json FROM room_scheduled_messages WHERE room_id=${room.id}`;
        const queuedOwned = JSON.parse(queuedStored[0]!.attachments_json)[0].id as string;
        assert.equal(
          parseThreadSegmentFromAttachmentId(queuedOwned),
          toSafeThreadAttachmentSegment(room.id),
        );
        // The pending upload expiring before the message is due must not lose the scheduled file.
        yield* fs.remove(path.join(config.attachmentsDir, `${queuedPendingId}.png`), {
          force: true,
        });
        yield* sql`UPDATE room_scheduled_messages SET send_at='2020-01-01T00:00:00.000Z'`;
        yield* service.drain(room.id);
        const published = yield* service.get(room.id);
        assert.deepEqual(published.scheduled, []);
        assert.equal(published.messages.filter((message) => message.attachments?.length).length, 2);
        assert.equal(
          yield* fs.exists(path.join(config.attachmentsDir, `${queuedOwned}.png`)),
          true,
        );
        yield* settle();
        yield* service.lifecycle({ roomId: room.id, action: "archive" });
        const storage = yield* service.storage.report();
        assert.equal(storage.rooms[0]!.attachmentBytes, 8);
        yield* service.storage.manage({ action: "attachments", roomId: room.id });
        assert.equal(yield* fs.exists(path.join(config.attachmentsDir, `${saved.id}.png`)), false);
        assert.equal(
          yield* fs.exists(path.join(config.attachmentsDir, `${queuedOwned}.png`)),
          false,
        );
      }),
    ),
);

it.effect("delivers due room messages once and never publishes cancelled drafts", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      const service = yield* RoomService.RoomService;
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const room = yield* createRoom();
      const sql = yield* SqlClient.SqlClient;
      const queued = yield* service.schedule({
        roomId: room.id,
        text: "@dev later",
        halfHours: 10,
      });
      assert.isAtLeast(
        Date.parse(queued.scheduled![0]!.sendAt) - Date.parse(room.createdAt),
        18_000_000,
      );
      yield* service.schedule({ roomId: room.id, text: "@dev keep", halfHours: 1 });
      yield* service.schedule({ roomId: room.id, cancelId: queued.scheduled![0]!.id });
      yield* service.drain(room.id);
      assert.deepEqual(yield* service.pendingRoomIds, []);
      assert.deepEqual((yield* service.get(room.id)).messages, []);
      yield* sql`UPDATE room_scheduled_messages SET send_at='2020-01-01T00:00:00.000Z'`;
      assert.deepEqual(yield* service.pendingRoomIds, [room.id]);
      yield* Effect.all([service.drain(room.id), service.drain(room.id)], { concurrency: 2 });
      const after = yield* service.get(room.id);
      assert.deepEqual(after.scheduled, []);
      assert.deepEqual(
        after.messages.map((message) => message.text),
        ["@dev keep"],
      );
      assert.lengthOf(yield* Ref.get(sent), 1);
    }),
  ),
);

it.effect(
  "routes the first unmentioned message to a solo role without broadcasting after a member joins",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        const service = yield* RoomService.RoomService;
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const room = yield* service.create({
          projectId: "project:room-test",
          title: "Review",
          objective: "",
          members: [{ roleId: RoomRoleId.make("dev") }],
          unmentionedPolicy: "member",
        });
        assert.equal(room.defaultMemberId, room.members[0]?.id);
        yield* service.addMember({ roomId: room.id, roleId: RoomRoleId.make("test") });
        yield* service.post({ roomId: room.id, text: "Please review this change" });
        yield* service.drain(room.id);
        const turns = yield* Ref.get(sent);
        assert.equal(turns.length, 1);
        assert.equal(turns[0]?.threadId, room.members[0]?.threadId);
      }),
    ),
);

it.effect("posts a human message, wakes its member, and publishes one response", () =>
  withRoom(({ sent, finalText }) =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* makeRoles(roles);
      const room = yield* createRoom();
      assert.equal(room.members.length, 2);

      const posted = yield* service.post({
        roomId: room.id,
        text: "@dev implement the change",
      });
      assert.equal(posted.messages.length, 1);
      assert.deepEqual(yield* service.pendingRoomIds, []);
      yield* service.drain(room.id);
      const first = yield* Ref.get(sent);
      assert.equal(first.length, 1);
      assert.match(first[0]?.text ?? "", /@dev implement the change/u);
      assert.match(first[0]?.text ?? "", /Role instructions:/u);

      const member = posted.members.find((candidate) => candidate.role.handle === "dev");
      assert.isDefined(member);
      const turn = first[0]!;
      const base = {
        threadId: turn.threadId,
        runId: turn.runId,
        status: "running",
        title: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        startedAt: null,
        completedAt: null,
        updatedAt: DateTime.nowUnsafe(),
      } as const;
      const tool = {
        ...base,
        id: TurnItemId.make("tool"),
        ordinal: 2,
        type: "dynamic_tool",
        toolName: "read_file",
        input: { private: "hidden" },
      } as const;
      const command = "Get-Content test.ps1\n".repeat(60).trim();
      const items: OrchestrationV2TurnItem[] = [
        {
          ...base,
          id: TurnItemId.make("thinking"),
          ordinal: 1,
          type: "reasoning",
          text: "Check the project",
          streaming: true,
        },
        tool,
        { ...tool, status: "completed", output: "hidden" },
        {
          ...base,
          id: TurnItemId.make("room-read"),
          ordinal: 4,
          status: "completed",
          type: "dynamic_tool",
          toolName: "mcp__t3-code__room_read",
          input: {},
        },
        {
          ...base,
          id: TurnItemId.make("tokensave-context"),
          ordinal: 5,
          status: "completed",
          type: "dynamic_tool",
          title: "Tokensave context",
          toolName: "tokensave.tokensave_context",
          input: { query: "hidden" },
        },
        {
          ...base,
          id: TurnItemId.make("command"),
          ordinal: 6,
          status: "completed",
          type: "command_execution",
          title: null,
          input: command,
          description: "Inspect files",
        },
        {
          ...base,
          id: TurnItemId.make("files"),
          ordinal: 7,
          type: "file_change",
          fileName: "src/run.ts",
          changes: [
            { path: "src/run.ts", operation: "edit" },
            { path: "test/run.ts", operation: "edit" },
          ],
        },
        {
          ...base,
          id: TurnItemId.make("progress"),
          ordinal: 3,
          type: "assistant_message",
          messageId: MessageId.make("progress"),
          text: "Checking @test",
          streaming: false,
        },
      ];
      yield* service.recordActivity({ ...turn, items });
      const live = yield* service.get(room.id);
      assert.deepEqual(
        live.activities?.map((item) => item.text),
        [
          "Check the project",
          "read_file",
          "Read the agent room",
          "Tokensave context",
          command,
          "run.ts",
          "Checking @test",
        ],
      );
      assert.equal(live.activities?.[1]?.status, "completed");
      assert.equal(live.activities?.[4]?.sourceItemId, "command");
      assert.equal(live.runs?.[0]?.thoughts, 1);
      assert.equal(live.runs?.[0]?.tools, 5);
      assert.deepEqual(live.activities?.[5]?.changedFiles, ["src/run.ts", "test/run.ts"]);
      assert.equal(live.activities?.[4]?.itemType, "command_execution");
      assert.equal(live.activities?.[4]?.commandDescription, "Inspect files");
      assert.equal(live.activities?.[1]?.itemType, "dynamic_tool");
      const details = yield* service.get(room.id, undefined, {
        roomId: room.id,
        tools: { deliveryId: live.runs![0]!.id, includeReasoning: true },
      });
      assert.deepEqual(
        details.activities,
        live.activities?.filter((item) => item.kind !== "message"),
      );
      assert.notInclude(JSON.stringify(live.activities), "hidden");
      assert.equal(live.turnsUsed, 1);
      const answer = {
        ...base,
        id: TurnItemId.make("answer"),
        ordinal: 4,
        type: "assistant_message",
        messageId: MessageId.make("answer"),
        text: "Done.\n/assign @test please verify.",
        streaming: false,
      } as const;
      yield* service.recordActivity({ ...turn, items: [answer] });
      yield* Ref.set(finalText, new Map([[turn.runId, answer.text]]));
      yield* service.runTerminal({
        threadId: member!.threadId,
        runId: first[0]!.runId,
        userMessageId: MessageId.make(`message:${first[0]!.messageId}`),
        status: "completed",
      });

      yield* service.recordActivity({
        ...turn,
        items: [{ ...answer, text: "late private update" }],
      });
      const after = yield* service.get(room.id);
      assert.deepEqual(
        after.activities?.map((item) => item.text),
        [
          "Check the project",
          "read_file",
          "Read the agent room",
          "Tokensave context",
          command,
          "run.ts",
          "Checking @test",
        ],
      );
      assert.equal(after.messages.length, 2);
      assert.equal(after.messages[1]?.sender.memberId, member!.id);
      assert.equal(after.messages[1]?.text, answer.text);
      assert.deepEqual(after.messages[1]?.sourceMessageIds, [after.messages[0]!.id]);
      assert.equal(after.turnsUsed, 2);
      const next = (yield* Ref.get(sent))[1]!;
      assert.notInclude(next.text, "Checking @test");
      yield* service.memberAction({
        roomId: room.id,
        memberId: after.members.find((candidate) => candidate.threadId === next.threadId)!.id,
        action: "takeover",
      });
      yield* service.recordActivity({
        ...next,
        items: [{ ...tool, threadId: next.threadId, runId: next.runId, toolName: "private tool" }],
      });
      assert.deepEqual((yield* service.get(room.id)).activities, after.activities);
      assert.equal(after.members.find((candidate) => candidate.id === member!.id)?.unreadFrom, 1);
    }),
  ),
);

it.effect(
  "cleans only expired work for settled deliveries and restores archived rooms without losing history",
  () =>
    withRoom(({ sent, attachmentBytes }) =>
      Effect.gen(function* () {
        const service = yield* RoomService.RoomService;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT,thread_id TEXT,run_id TEXT,type TEXT,status TEXT,inline_work_output INTEGER,payload_json TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_context_transfers (source_thread_id TEXT,type TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_messages (thread_id TEXT,payload_json TEXT)`;
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const { id: roomId } = yield* createRoom();
        yield* service.schedule({ roomId, text: "later", halfHours: 1 });
        assert.equal(
          (yield* Effect.flip(service.lifecycle({ roomId, action: "archive" }))).code,
          "conflict",
        );
        const scheduled = (yield* service.get(roomId)).scheduled!;
        assert.lengthOf(scheduled, 1);
        yield* sql`DELETE FROM room_scheduled_messages`;
        yield* service.post({ roomId, text: "@dev hello" });
        const turn = (yield* Ref.get(sent))[0]!;
        const at = DateTime.formatIso(DateTime.subtract(DateTime.nowUnsafe(), { days: 10 }));
        for (const kind of ["reasoning", "tool", "message"]) {
          yield* sql`INSERT INTO room_activities(room_id,delivery_id,item_id,after_sequence,kind,text,status,created_at)
      SELECT room_id,delivery_id,${kind},1,${kind},${kind},'completed',${at} FROM room_deliveries`;
        }
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items VALUES ('tool',${turn.threadId},${turn.runId},'command_execution','completed',0,'{"input":"x","output":"y"}'),('tool2',${turn.threadId},'private','command_execution','completed',0,'{"input":"x","output":"y"}')`;
        yield* sql`UPDATE room_deliveries SET updated_at=${at}`;
        yield* service.storage.manage({ action: "clean" });
        assert.lengthOf((yield* service.get(roomId)).activities!, 3);
        yield* service.runTerminal({
          ...turn,
          userMessageId: turn.messageId,
          status: "completed",
          finalText: "Done",
        });
        yield* sql`UPDATE room_deliveries SET updated_at=${at}`;
        yield* service.storage.sweep();
        const report = yield* service.storage.report();
        assert.isFalse(report.automatic);
        assert.equal(report.expired, 1);
        yield* Ref.set(attachmentBytes, ROOM_STORAGE_WARNING_BYTES - report.bytes);
        yield* service.storage.sweep();
        assert.isTrue((yield* service.get(roomId)).storageWarning);
        assert.equal(
          (yield* Effect.flip(service.storage.manage({ action: "attachments", roomId }))).code,
          "conflict",
        );
        assert.include(report.rooms[0]!.summary, "Done");
        yield* service.storage.manage({ action: "clean" });
        assert.equal((yield* service.get(roomId)).runs?.[0]?.removed, 1);
        assert.equal((yield* service.get(roomId)).runs?.[0]?.tools, 1);
        assert.deepEqual(
          (yield* service.get(roomId)).activities?.map((a) => a.kind),
          ["reasoning", "message"],
        );
        const items = yield* sql<{
          payload_json: string;
        }>`SELECT payload_json FROM orchestration_v2_projection_turn_items ORDER BY turn_item_id`;
        assert.deepEqual(
          items.map((i) => JSON.parse(i.payload_json)),
          [{ input: "" }, { input: "x", output: "y" }],
        );
        yield* sql`UPDATE room_deliveries SET updated_at='2001-01-01'`;
        yield* sql`UPDATE room_activities SET created_at='2001-01-01'`;
        yield* service.storage.manage({ action: "automatic", enabled: true });
        yield* service.storage.sweep();
        assert.deepEqual(
          (yield* service.get(roomId)).activities?.map((a) => a.kind),
          ["message"],
        );
        yield* service.lifecycle({ roomId, action: "pause" });
        yield* service.lifecycle({ roomId, action: "archive" });
        assert.isEmpty(yield* service.list());
        assert.equal((yield* service.storage.report()).rooms[0]?.status, "archived");
        assert.isAbove(yield* Ref.get(attachmentBytes), 0);
        yield* service.storage.manage({ action: "attachments", roomId });
        assert.equal(yield* Ref.get(attachmentBytes), 0);
        yield* service.storage.sweep();
        assert.isFalse((yield* service.get(roomId)).storageWarning);
        const restored = yield* service.lifecycle({ roomId, action: "restore" });
        assert.equal(restored.status, "paused");
        assert.deepEqual(
          restored.messages.map((m) => m.text),
          ["@dev hello", "Done"],
        );
      }),
    ),
);

it.effect("lists room summaries with member visuals", () =>
  withRoom(() =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const created = yield* createRoom();
      const summary = (yield* service.list()).find((room) => room.id === created.id)!;
      assert.equal(summary.members.length, 2);
      const dev = summary.members.find((member) => member.handle === "dev")!;
      assert.equal(dev.providerInstanceId, "codex");
      assert.equal(
        dev.threadId,
        created.members.find((member) => member.role.handle === "dev")!.threadId,
      );
      assert.equal(summary.updatedAt, created.updatedAt);
    }),
  ),
);

it.effect("retains pending delivery on pause and validates memory versions", () =>
  withRoom(() =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* makeRoles(roles);
      const room = yield* createRoom(["dev"]);
      yield* service.post({ roomId: room.id, text: "@dev start" });
      const paused = yield* service.lifecycle({ roomId: room.id, action: "pause" });
      assert.equal(paused.status, "paused");
      yield* service.drain(room.id);
      assert.deepEqual(yield* service.pendingRoomIds, []);
      yield* service.lifecycle({ roomId: room.id, action: "resume" });
      yield* service.drain(room.id);
      assert.equal((yield* service.get(room.id)).turnsUsed, 1);
      const dev = paused.members[0]!;
      const changed = yield* service.updateMemory({
        roomId: room.id,
        memberId: dev.id,
        content: "Tests use pnpm.",
        expectedVersion: 0,
      });
      assert.equal(changed.memory.version, 1);
      yield* service.updateMemory({
        roomId: room.id,
        content: "## Decisions\nVerified",
        expectedVersion: 1,
      });
      const revision = yield* service.get(room.id, undefined, {
        roomId: room.id,
        memoryVersion: 1,
      });
      assert.equal(revision.memory.version, 2);
      assert.equal(revision.memoryRevision?.updatedBy, dev.id);
      assert.equal(revision.memoryRevision?.content, "Tests use pnpm.");
      const conflict = yield* Effect.flip(
        service.updateMemory({
          roomId: room.id,
          memberId: dev.id,
          content: "stale",
          expectedVersion: 0,
        }),
      );
      assert.equal(conflict.code, "conflict");
    }),
  ),
);

it.effect(
  "keeps requests passive, checks stalled work once and requires resolution before finish",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const service = yield* RoomService.RoomService;
        yield* (yield* RoomRoles.RoomRoleStore).save(roleInput("reviewer", "Reviewer"));
        const { id: roomId, members } = yield* createRoom(["dev", "test", "reviewer"]);
        const lead = members[0]!;
        yield* service.update({ roomId, coordinatorId: lead.id });
        const complete = (wake: SentEnvelope, finalText: string) =>
          service.runTerminal({
            ...wake,
            userMessageId: wake.messageId,
            status: "completed",
            finalText,
          });
        yield* service.post({ roomId, text: "@test start" });
        yield* complete((yield* Ref.get(sent))[0]!, "/request @reviewer review");
        const room = yield* service.get(roomId);
        assert.equal(room.receipts?.[0]?.status, "requested");
        assert.equal(
          (yield* Effect.flip(service.finish({ roomId, memberId: lead.id, summary: "too early" })))
            .code,
          "conflict",
        );
        yield* complete((yield* Ref.get(sent))[1]!, "Progress report");
        const check = (yield* Ref.get(sent))[2]!;
        assert.include(check.text, "One-time coordination check");
        yield* complete(check, "/decline @reviewer review\n/continue");
        assert.equal((yield* Ref.get(sent)).length, 3);
        assert.equal((yield* service.get(roomId)).receipts?.[0]?.status, "declined");
        yield* service.post({ roomId, text: "@dev @test another task" });
        const pair = (yield* Ref.get(sent)).slice(-2);
        yield* complete(
          pair.find((wake) => wake.threadId === lead.threadId)!,
          "/wait need confirmation",
        );
        yield* complete(
          pair.find((wake) => wake.threadId !== lead.threadId)!,
          "/request @reviewer review again",
        );
        assert.equal((yield* Ref.get(sent)).length, 5);
        assert.equal((yield* service.get(roomId)).receipts?.at(-1)?.status, "requested");
        yield* service.post({ roomId, text: "@dev approved" });
        yield* complete((yield* Ref.get(sent)).at(-1)!, "/assign @reviewer review again");
        const accepted = yield* service.get(roomId);
        assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, members[2]!.threadId);
        assert.deepEqual(
          accepted.receipts?.slice(-2).map((item) => item.status),
          ["accepted", "accepted"],
        );
        assert.equal(accepted.receipts?.at(-1)?.deliveryId, accepted.receipts?.at(-2)?.deliveryId);
      }),
    ),
);

it.effect(
  "keeps old requests visible on coordinator handover and retires them in free discussion",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        const roles = yield* RoomRoles.RoomRoleStore;
        yield* makeRoles(roles);
        yield* roles.save(roleInput("reviewer", "Reviewer"));
        const service = yield* RoomService.RoomService;
        const { id: roomId, members } = yield* createRoom(["dev", "test", "reviewer"]);
        yield* service.update({ roomId, coordinatorId: members[0]!.id });
        yield* service.post({ roomId, text: "@test start" });
        const complete = (wake: SentEnvelope, finalText: string) =>
          service.runTerminal({
            ...wake,
            userMessageId: wake.messageId,
            status: "completed",
            finalText,
          });
        yield* complete((yield* Ref.get(sent))[0]!, "/request @reviewer review");
        yield* complete((yield* Ref.get(sent))[1]!, "/wait for approval");
        for (let i = 0; i < 3; i++) yield* service.post({ roomId, text: "X".repeat(90_000) });
        yield* service.update({ roomId, coordinatorId: members[1]!.id });
        const handover = (yield* service.forThread(members[1]!.threadId))!.room;
        assert.isAbove(handover.messages[0]!.sequence, 2);
        assert.equal(handover.receipts?.[0]?.sequence, 2);
        assert.equal(handover.receipts?.[0]?.status, "requested");
        yield* service.update({ roomId, coordinatorId: null });
        const earlier = yield* service.get(roomId, 4);
        assert.equal(earlier.receipts?.[0]?.status, "cancelled");
        assert.equal((yield* Ref.get(sent)).length, 2);
      }),
    ),
);

it.effect("pages individual tool runs without losing failures or interrupted history", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom();
      yield* service.post({ roomId, text: "@dev work" });
      const wake = (yield* Ref.get(sent))[0]!;
      const sql = yield* SqlClient.SqlClient;
      const deliveryId = (yield* service.get(roomId)).runs![0]!.id;
      yield* sql`WITH RECURSIVE items(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM items WHERE n<489)
 INSERT INTO room_activities(room_id,delivery_id,item_id,after_sequence,kind,text,status,created_at)
 SELECT ${roomId},${deliveryId},'item-'||n,1,'tool','test',CASE WHEN n<=26 THEN 'failed' ELSE 'completed' END,'2026-01-01T00:00:00.000Z' FROM items`;
      const run = (yield* service.get(roomId)).runs![0]!;
      assert.equal(run.runId, wake.runId);
      assert.equal(run.tools, 489);
      assert.equal(run.failures, 26);
      const latest = yield* service.get(roomId, undefined, { roomId, tools: { deliveryId } });
      assert.equal(latest.activities?.length, 30);
      assert.isTrue(latest.moreTools);
      const older = yield* service.get(roomId, undefined, {
        roomId,
        tools: { deliveryId, beforeId: Number(latest.activities![0]!.id) },
      });
      assert.equal(older.activities?.at(-1)?.sourceItemId, "item-459");
      yield* service.lifecycle({ roomId, action: "interrupt" });
      const errors = yield* service.get(roomId, undefined, {
        roomId,
        tools: { deliveryId, failuresOnly: true },
      });
      assert.equal(errors.activities?.length, 26);
      assert.isFalse(errors.moreTools);
      assert.equal((yield* service.get(roomId)).runs?.[0]?.status, "interrupted");
      const other = yield* createRoom();
      assert.deepEqual(
        (yield* service.get(other.id, undefined, { roomId: other.id, tools: { deliveryId } }))
          .activities,
        [],
      );
    }),
  ),
);

it.effect("collects parallel reports once and lets only an up-to-date coordinator finish", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      yield* makeRoles(roles);
      yield* roles.save(roleInput("lead", "Lead"));
      const service = yield* RoomService.RoomService;
      const room = yield* service.create({
        projectId: "project:room-test",
        title: "Team",
        objective: "Ship",
        members: ["dev", "lead", "test"].map((id) => ({ roleId: RoomRoleId.make(id) })),
      });
      const roomId = room.id;
      const lead = room.members[1]!;
      assert.equal(room.coordinatorId, lead.id);
      const complete = (wake: SentEnvelope, finalText: string) =>
        service.runTerminal({
          ...wake,
          userMessageId: wake.messageId,
          status: "completed",
          finalText,
        });
      yield* service.post({ roomId, text: "@lead start" });
      const first = (yield* Ref.get(sent))[0]!;
      yield* complete(first, "/assign @dev implement\n/assign @test verify");
      const [, dev, test] = yield* Ref.get(sent);
      assert.equal((yield* service.get(roomId)).tasks?.length, 2);
      assert.equal(
        (yield* Effect.flip(
          service.finish({ roomId, memberId: room.members[0]!.id, summary: "premature" }),
        )).code,
        "forbidden",
      );
      yield* complete(test!, "Checked @dev\n/assign @dev repeat");
      assert.equal((yield* Ref.get(sent)).length, 3);
      yield* complete(dev!, "Ready @test");
      const results = yield* Ref.get(sent);
      assert.equal(results.length, 4);
      assert.equal(results[3]?.threadId, lead.threadId);
      assert.include(results[3]!.text, "Checked @dev");
      assert.include(results[3]!.text, "Ready @test");
      const finish = { roomId, memberId: lead.id, summary: "Verified" };
      const queued = yield* service.schedule({ roomId, text: "one more check", halfHours: 1 });
      assert.equal((yield* Effect.flip(service.finish(finish))).code, "conflict");
      yield* service.schedule({ roomId, cancelId: queued.scheduled![0]!.id });
      const note = yield* service.post({ roomId, text: "FYI", replyTo: queued.messages[0]!.id });
      assert.equal((yield* Effect.flip(service.finish(finish))).code, "conflict");
      const finished = yield* service.finish({ ...finish, reviewedThrough: note.nextSequence - 1 });
      assert.deepEqual(
        finished.messages.at(-1)?.sourceMessageIds,
        finished.messages.slice(2, 4).map((m) => m.id),
      );
      assert.equal(finished.messages.at(-1)?.sourceRunId, results[3]?.runId);
      yield* complete(results[3]!, "Done");
      const updated = yield* service.get(roomId);
      assert.equal(updated.messages.length, finished.messages.length);
      assert.equal(updated.messages.at(-1)?.text, "Verified");
      assert.equal(updated.messages.at(-1)?.finalAnswer, "Done");
    }),
  ),
);

it.effect("delivers assignments even when parallel reports span multiple batches", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      yield* makeRoles(roles);
      yield* roles.save(roleInput("lead", "Lead"));
      yield* roles.save(roleInput("design", "Design"));
      const service = yield* RoomService.RoomService;
      const room = yield* service.create({
        projectId: "project:room-test",
        title: "Team",
        objective: "Ship",
        members: ["dev", "lead", "test", "design"].map((id) => ({ roleId: RoomRoleId.make(id) })),
      });
      const roomId = room.id;
      const lead = room.members[1]!;
      assert.equal(room.coordinatorId, lead.id);
      const complete = (wake: SentEnvelope, finalText: string) =>
        service.runTerminal({
          ...wake,
          userMessageId: wake.messageId,
          status: "completed",
          finalText,
        });
      yield* service.post({ roomId, text: "@lead start" });
      const first = (yield* Ref.get(sent))[0]!;
      yield* complete(first, "/assign @dev implement\n/assign @test verify\n/assign @design UI");
      for (const wake of (yield* Ref.get(sent)).slice(1)) yield* complete(wake, "A".repeat(6800));
      const reports = (yield* Ref.get(sent))[4]!;
      yield* complete(reports, "/assign @test review");
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, room.members[2]!.threadId);
      const receipts = (yield* service.get(roomId)).receipts!;
      assert.deepEqual(
        receipts.map((row) => row.status),
        ["completed", "completed", "completed", "accepted"],
      );
      assert.equal(receipts.at(-1)?.handle, "test");
      yield* complete((yield* Ref.get(sent)).at(-1)!, "Review finished");
      const next = (yield* Ref.get(sent)).at(-1)!;
      assert.equal(next.threadId, lead.threadId);
      yield* complete(next, "/wait confirm rollout");
      assert.isFalse((yield* service.get(roomId)).hasWork);
      yield* service.post({ roomId, text: "@lead review again" });
      yield* complete(
        (yield* Ref.get(sent)).at(-1)!,
        "/assign @dev implement\n/assign @test verify\n/assign @design UI",
      );
      for (const wake of (yield* Ref.get(sent)).slice(-3)) yield* complete(wake, "B".repeat(6800));
      const waiting = yield* Ref.get(sent);
      assert.equal(waiting.at(-1)!.threadId, lead.threadId);
      yield* complete(waiting.at(-1)!, "/wait need a decision");
      yield* service.drain(roomId);
      assert.equal((yield* Ref.get(sent)).length, waiting.length);
      assert.isFalse((yield* service.get(roomId)).hasWork);
      yield* service.post({ roomId, text: "@lead approved" });
      assert.equal((yield* Ref.get(sent)).length, waiting.length + 1);
      assert.include((yield* Ref.get(sent)).at(-1)!.text, "approved");
    }),
  ),
);

it.effect("routes corrections to the coordinator and suppresses superseded assignments", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId, members } = yield* createRoom();
      const [lead, worker] = members;
      yield* service.update({ roomId, coordinatorId: lead!.id, unmentionedPolicy: "last_speaker" });
      yield* service.post({ roomId, text: "@test check" });
      const complete = (wake: SentEnvelope, finalText: string) =>
        service.runTerminal({
          ...wake,
          userMessageId: wake.messageId,
          status: "completed",
          finalText,
        });
      yield* complete((yield* Ref.get(sent))[0]!, "Ready");
      const report = (yield* Ref.get(sent))[1]!;
      assert.equal(report.threadId, lead!.threadId);
      yield* service.post({ roomId, text: "Cancel the rollout" });
      yield* complete(report, "/assign @test start rollout");
      const wakes = yield* Ref.get(sent);
      assert.deepEqual(
        wakes.map((wake) => wake.threadId),
        [worker!.threadId, lead!.threadId, lead!.threadId],
      );
      assert.include(wakes[2]!.text, "Cancel the rollout");
      assert.equal((yield* service.get(roomId)).receipts?.at(-1)?.status, "superseded");
      assert.equal((yield* service.get(roomId)).tasks?.length, 1);
      yield* complete(wakes[2]!, "/wait confirm rollout\n/assign @test rollout\n/continue");
      assert.equal((yield* Ref.get(sent)).length, 3);
      assert.equal((yield* service.get(roomId)).tasks?.length, 0);
      yield* service.post({ roomId, text: "@dev approved" });
      yield* complete((yield* Ref.get(sent))[3]!, "~~~\n/wait\n~~~\n/assign @test rollout");
      assert.equal((yield* Ref.get(sent))[4]?.threadId, worker!.threadId);
    }),
  ),
);

it.effect("keeps quotes passive, ignores prose mentions and deduplicates open assignments", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom();
      yield* service.update({ roomId, unmentionedPolicy: "all" });
      const posted = yield* service.post({ roomId, text: "@dev start" });
      const complete = (wake: SentEnvelope, finalText: string) =>
        service.runTerminal({
          ...wake,
          userMessageId: wake.messageId,
          status: "completed",
          finalText,
        });
      yield* complete((yield* Ref.get(sent))[0]!, "Thanks @test");
      const reply = yield* service.post({ roomId, text: "FYI", replyTo: posted.messages[0]!.id });
      assert.deepEqual(reply.messages[2]?.sourceMessageIds, [posted.messages[0]!.id]);
      assert.equal((yield* Ref.get(sent)).length, 1);
      for (const text of ["@dev assign", "@dev confirm"]) {
        yield* service.post({ roomId, text });
        yield* complete(
          (yield* Ref.get(sent)).at(-1)!,
          text === "@dev assign" ? "/assign @test run checks" : "/ASSIGN ＠TEST run   checks",
        );
      }
      assert.equal((yield* service.get(roomId)).receipts?.at(-1)?.status, "duplicate");
      assert.equal((yield* service.get(roomId)).tasks?.[0]?.pending, 0);
      yield* complete((yield* Ref.get(sent))[2]!, "Done");
      assert.equal((yield* Ref.get(sent)).length, 4);
    }),
  ),
);

it.effect("completes a room when a member finishes and preserves the timeline", () =>
  withRoom(() =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* makeRoles(roles);
      const room = yield* createRoom();
      const member = room.members.find((candidate) => candidate.role.handle === "test")!;
      yield* service.post({ roomId: room.id, text: "@test verify" });
      yield* service.drain(room.id);
      const finished = yield* service.finish({
        roomId: room.id,
        memberId: RoomMemberId.make(member.id),
        summary: "Tests pass. No further work.",
      });
      assert.equal(finished.status, "completed");
      assert.equal(finished.finishRequestedBy, member.id);
      assert.equal(finished.messages.at(-1)?.text, "Tests pass. No further work.");
      assert.equal(finished.messages.at(-1)?.throughSequence, 1);
      const followUp = yield* service.post({ roomId: room.id, text: "@test check again" });
      assert.equal(followUp.status, "active");
      assert.isUndefined(followUp.finishRequestedBy);
      assert.equal(followUp.epoch, finished.epoch);
      assert.deepEqual(followUp.messages.slice(0, -1), finished.messages);
      assert.equal(followUp.messages.at(-1)?.text, "@test check again");
      const finalText = "Complete public plan. ".repeat(500);
      const input = {
        threadId: member.threadId,
        runId: RunId.make(finished.messages.at(-1)!.sourceRunId!),
        userMessageId: MessageId.make("user"),
        status: "completed" as const,
        finalText,
      };
      yield* service.runTerminal(input);
      yield* service.runTerminal(input);
      const updated = yield* service.get(room.id);
      assert.equal(updated.messages.length, 3);
      assert.equal(updated.messages[1]?.text, finalText);
      assert.equal(updated.messages[1]?.finishSummary, "Tests pass. No further work.");
      assert.equal(updated.status, "active");
    }),
  ),
);

it.effect(
  "removes the legacy 40-turn cap while preserving explicit budgets and manual pauses",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const service = yield* RoomService.RoomService;
        const room = yield* createRoom();
        assert.equal(room.maxTurns, 0);
        const paused = yield* createRoom();
        const custom = yield* createRoom();
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE rooms SET max_turns=40,turns_used=40,status='paused',pause_reason='Autonomous turn budget exhausted.' WHERE room_id=${room.id}`;
        yield* sql`UPDATE rooms SET max_turns=40,status='paused',pause_reason='Paused by user' WHERE room_id=${paused.id}`;
        yield* service.update({ roomId: custom.id, maxTurns: 5 });
        yield* UnlimitedMigration;
        assert.equal((yield* service.get(paused.id)).status, "paused");
        assert.equal((yield* service.get(custom.id)).maxTurns, 5);
        const posted = yield* service.post({ roomId: room.id, text: "@dev continue" });
        assert.equal(posted.turnsUsed, 41);
        const first = (yield* Ref.get(sent))[0]!;
        yield* service.runTerminal({
          ...first,
          userMessageId: first.messageId,
          status: "completed",
          finalText: "/assign @test verify",
        });
        const next = yield* service.get(room.id);
        assert.equal(next.status, "active");
        assert.equal(next.turnsUsed, 42);
      }),
    ),
);

it.effect(
  "interrupts current and pending work without losing scheduled messages or accepting late replies",
  () =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const service = yield* RoomService.RoomService;
        const { id: roomId } = yield* createRoom();
        yield* service.schedule({ roomId, text: "@dev scheduled", halfHours: 2 });
        const posted = yield* service.post({ roomId, text: "@all first task" });
        assert.isTrue(posted.hasWork);
        yield* service.post({ roomId, text: "@dev pending task" });
        const first = yield* Ref.get(sent);
        assert.lengthOf(first, 2);
        const interrupted = yield* service.lifecycle({ roomId, action: "interrupt" });
        assert.equal(interrupted.status, "active");
        assert.isFalse(interrupted.hasWork);
        for (const turn of first)
          yield* service.runTerminal({
            ...turn,
            userMessageId: turn.messageId,
            status: "completed",
            finalText: "@test late reply",
          });
        const after = yield* service.get(roomId);
        assert.lengthOf(after.scheduled!, 1);
        assert.lengthOf(after.messages, 2);
        yield* service.post({ roomId, text: "@dev new task" });
        const all = yield* Ref.get(sent);
        assert.lengthOf(all, 3);
        assert.include(all[2]!.text, "new task");
        assert.notInclude(all[2]!.text, "pending task");
        yield* service.runTerminal({
          ...all[2]!,
          userMessageId: all[2]!.messageId,
          status: "completed",
          finalText: "Done",
        });
        assert.isFalse((yield* service.get(roomId)).hasWork);
      }),
    ),
);

it.effect("rejects human posting after stop until the room is resumed", () =>
  withRoom(() =>
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* makeRoles(roles);
      const room = yield* createRoom(["dev"]);
      yield* service.lifecycle({ roomId: room.id, action: "stop" });
      const refused = yield* Effect.flip(
        service.post({ roomId: room.id, text: "@dev resume work" }),
      );
      assert.equal(refused.code, "invalid_request");
      yield* service.lifecycle({ roomId: room.id, action: "resume" });
      const resumed = yield* service.post({
        roomId: room.id,
        text: "@dev continue",
        startNewEpoch: true,
      });
      assert.equal(resumed.status, "active");
      assert.equal(resumed.epoch, 2);
    }),
  ),
);

it.effect("coalesces busy mentions without consuming them or cancelling other members", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId, members } = yield* createRoom();
      yield* service.post({ roomId, text: "@dev first" });
      yield* service.drain(roomId);
      const [first] = yield* Ref.get(sent);
      assert.isDefined(first);
      for (const text of ["@dev second", "@dev third"]) yield* service.post({ roomId, text });
      yield* service.memberAction({
        roomId,
        memberId: members.find((m) => m.role.handle === "test")!.id,
        action: "mute",
      });
      yield* service.runTerminal({
        ...first!,
        userMessageId: first!.messageId,
        status: "completed",
        finalText: "First done",
      });
      const results = yield* Ref.get(sent);
      assert.equal(results.length, 2);
      assert.include(results[1]!.text, "@dev second");
      assert.include(results[1]!.text, "@dev third");
      assert.deepEqual(yield* service.pendingRoomIds, []);
    }),
  ),
);
it.effect("discards old replies and wakes when the objective changes", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom();
      yield* service.post({ roomId, text: "@dev first" });
      yield* service.drain(roomId);
      const [first] = yield* Ref.get(sent);
      yield* service.post({ roomId, text: "@dev stale" });
      yield* service.post({ roomId, text: "@dev fresh", startNewEpoch: true });
      yield* service.runTerminal({
        ...first!,
        userMessageId: first!.messageId,
        status: "completed",
        finalText: "@test old answer",
      });
      yield* service.drain(roomId);
      const results = yield* Ref.get(sent);
      assert.equal(results.length, 2);
      assert.include(results[1]!.text, "@dev fresh");
      assert.notInclude(results[1]!.text, "@dev stale");
      assert.equal((yield* service.get(roomId)).messages.length, 3);
    }),
  ),
);

it.effect("reconciles a missed local completion exactly once and isolates a private takeover", () =>
  withRoom(({ sent, finalText }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId, members } = yield* createRoom(["dev"]);
      yield* service.post({ roomId, text: "@dev implement" });
      yield* service.drain(roomId);
      const first = (yield* Ref.get(sent))[0]!;
      yield* Ref.set(finalText, new Map([[first.runId, "Implementation ready"]]));
      yield* service.recoverDeliveries;
      yield* service.recoverDeliveries;
      assert.deepEqual(
        (yield* service.get(roomId)).messages.map((m) => m.text),
        ["@dev implement", "Implementation ready"],
      );
      yield* service.post({ roomId, text: "@dev follow up" });
      yield* service.drain(roomId);
      const second = (yield* Ref.get(sent))[1]!;
      yield* service.memberAction({ roomId, memberId: members[0]!.id, action: "takeover" });
      yield* service.memberAction({ roomId, memberId: members[0]!.id, action: "unmute" });
      yield* service.runTerminal({
        ...second,
        userMessageId: second.messageId,
        status: "completed",
        finalText: "Private reply",
      });
      assert.equal((yield* service.get(roomId)).messages.length, 3);
      yield* service.post({ roomId, text: "@dev stale" });
      const changed = yield* service.update({ roomId, objective: "New work" });
      const stale = { roomId, memberId: members[0]!.id };
      assert.equal(
        (yield* Effect.flip(service.finish({ ...stale, summary: "old" }))).code,
        "forbidden",
      );
      assert.equal(
        (yield* Effect.flip(service.updateMemory({ ...stale, content: "old", expectedVersion: 0 })))
          .code,
        "forbidden",
      );
      assert.equal(changed.epoch, 2);
      assert.equal(changed.turnsUsed, 0);
      assert.deepEqual(yield* service.pendingRoomIds, []);
    }),
  ),
);

it.effect("keeps the latest wake within the byte budget and pages history in order", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom(["dev"]);
      yield* service.updateMemory({ roomId, expectedVersion: 0, content: "记忆".repeat(24000) });
      for (let index = 0; index < 41; index++)
        yield* service.post({ roomId, text: "中".repeat(1500) });
      yield* service.post({ roomId, text: "@dev latest" });
      yield* service.drain(roomId);
      const text = (yield* Ref.get(sent))[0]!.text;
      assert.include(text, "@dev latest");
      assert.isAtMost(new TextEncoder().encode(text).length, ROOM_ENVELOPE_MAX_BYTES);
      assert.equal((yield* service.list())[0]?.id, roomId);
      const recent = yield* service.get(roomId);
      assert.equal(recent.messages.length, 40);
      const earlier = yield* service.get(roomId, recent.messages[0]!.sequence);
      assert.deepEqual(
        earlier.messages.map((m) => m.sequence),
        [1, 2],
      );
    }),
  ),
);

it.effect("splits a backlog at the envelope boundary without acknowledging unseen wakes", () =>
  withRoom(({ sent }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom();
      yield* service.post({ roomId, text: "@dev first" });
      yield* service.drain(roomId);
      for (let i = 0; i < 4; i++)
        yield* service.post({ roomId, text: `@dev wake${i} ${"a".repeat(4050)}` });
      for (let i = 0; i < 5; i++) {
        const turn = (yield* Ref.get(sent))[i];
        if (!turn) break;
        yield* service.runTerminal({
          ...turn,
          userMessageId: turn.messageId,
          status: "completed",
          finalText: "[[NO_REPLY]]",
        });
      }
      const markers = (yield* Ref.get(sent)).flatMap(
        (turn) => turn.text.match(/wake[0-9]/gu) ?? [],
      );
      assert.deepEqual(markers, ["wake0", "wake1", "wake2", "wake3"]);
      assert.deepEqual(yield* service.pendingRoomIds, []);
    }),
  ),
);
it.effect("deletes a room with its content and local member threads", () =>
  withRoom(({ sent, deletedThreads }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const { id: roomId } = yield* createRoom();
      const posted = yield* service.post({ roomId, text: "@dev implement" });
      yield* service.drain(roomId);
      const turn = (yield* Ref.get(sent))[0]!;
      yield* service.runTerminal({
        ...turn,
        userMessageId: turn.messageId,
        status: "completed",
        finalText: "Done.",
      });
      const counts = () =>
        sql<{
          readonly rooms: number;
          readonly members: number;
          readonly messages: number;
          readonly deliveries: number;
          readonly publications: number;
        }>`
          SELECT
            (SELECT COUNT(*) FROM rooms WHERE room_id=${roomId}) AS rooms,
            (SELECT COUNT(*) FROM room_members WHERE room_id=${roomId}) AS members,
            (SELECT COUNT(*) FROM room_messages WHERE room_id=${roomId}) AS messages,
            (SELECT COUNT(*) FROM room_deliveries WHERE room_id=${roomId}) AS deliveries,
            (SELECT COUNT(*) FROM room_publications WHERE room_id=${roomId}) AS publications
        `.pipe(
          Effect.map((rows) => ({
            rooms: Number(rows[0]?.rooms),
            members: Number(rows[0]?.members),
            messages: Number(rows[0]?.messages),
            deliveries: Number(rows[0]?.deliveries),
            publications: Number(rows[0]?.publications),
          })),
        );
      assert.deepEqual(yield* counts(), {
        rooms: 1,
        members: 2,
        messages: 2,
        deliveries: 1,
        publications: 1,
      });

      yield* service.remove(roomId);

      const error = yield* Effect.flip(service.get(roomId));
      assert.equal(error.code, "not_found");
      assert.deepEqual(yield* service.list(), []);
      assert.deepEqual(yield* counts(), {
        rooms: 0,
        members: 0,
        messages: 0,
        deliveries: 0,
        publications: 0,
      });
      const deleted = yield* Ref.get(deletedThreads);
      assert.deepEqual(
        deleted.map((input) => input.threadId).sort(),
        posted.members.map((candidate) => candidate.threadId).sort(),
      );
    }),
  ),
);

it.effect("keeps each room in its own worktree and reuses it for added members", () =>
  withRoom(({ createdThreads, createdWorkspaces, removedWorkspaces }) =>
    Effect.gen(function* () {
      yield* makeRoles(yield* RoomRoles.RoomRoleStore);
      const service = yield* RoomService.RoomService;
      const first = yield* service.create({
        projectId: "project:jet-lps",
        title: "Jet LPS",
        objective: "Change jet-lps.",
        members: [{ roleId: RoomRoleId.make("dev") }],
      });
      const second = yield* service.create({
        projectId: "project:t3code",
        title: "T3 Code",
        objective: "Change t3code.",
        members: [{ roleId: RoomRoleId.make("dev") }],
      });
      assert.isDefined(first.worktreePath);
      assert.isDefined(second.worktreePath);
      assert.notEqual(first.worktreePath, second.worktreePath);
      const workspaces = yield* Ref.get(createdWorkspaces);
      assert.equal(workspaces.length, 2);
      assert.equal(first.worktreeBranch, workspaces[0]?.branch);
      assert.equal(second.worktreeBranch, workspaces[1]?.branch);

      const firstMemberThread = (yield* Ref.get(createdThreads)).find(
        (input) => input.threadId === first.members[0]?.threadId,
      );
      const secondMemberThread = (yield* Ref.get(createdThreads)).find(
        (input) => input.threadId === second.members[0]?.threadId,
      );
      assert.equal(firstMemberThread?.projectId, "project:jet-lps");
      assert.equal(firstMemberThread?.worktreePath, first.worktreePath);
      assert.equal(firstMemberThread?.worktreeBranch, first.worktreeBranch);
      assert.equal(secondMemberThread?.projectId, "project:t3code");
      assert.equal(secondMemberThread?.worktreePath, second.worktreePath);
      assert.equal(secondMemberThread?.worktreeBranch, second.worktreeBranch);

      const withMember = yield* service.addMember({
        roomId: first.id,
        roleId: "test",
      });
      const addedMember = withMember.members.find((member) => member.role.handle === "test");
      const addedThread = (yield* Ref.get(createdThreads)).find(
        (input) => input.threadId === addedMember?.threadId,
      );
      assert.equal(addedThread?.worktreePath, first.worktreePath);
      assert.equal(addedThread?.worktreeBranch, first.worktreeBranch);

      yield* service.remove(first.id);
      assert.deepEqual(yield* Ref.get(removedWorkspaces), [
        { worktreePath: first.worktreePath ?? "" },
      ]);
    }),
  ),
);

it.effect.each(["maxTurns", "maxDepth"] as const)(
  "resumes a handoff blocked by %s exactly once",
  (limit) =>
    withRoom(({ sent }) =>
      Effect.gen(function* () {
        yield* makeRoles(yield* RoomRoles.RoomRoleStore);
        const service = yield* RoomService.RoomService;
        const { id: roomId } = yield* createRoom();
        yield* service.update({ roomId, [limit]: 1 });
        yield* service.post({ roomId, text: "@dev implement" });
        yield* service.drain(roomId);
        const first = (yield* Ref.get(sent))[0]!;
        yield* service.runTerminal({
          ...first,
          userMessageId: first.messageId,
          status: "completed",
          finalText: "/assign @test verify",
        });
        assert.equal((yield* service.get(roomId)).status, "paused");
        assert.equal((yield* Ref.get(sent)).length, 1);
        yield* service.lifecycle({ roomId, action: "resume" });
        yield* service.drain(roomId);
        const results = yield* Ref.get(sent);
        assert.equal(results.length, 2);
        assert.include(results[1]!.text, "@test verify");
      }),
    ),
);
