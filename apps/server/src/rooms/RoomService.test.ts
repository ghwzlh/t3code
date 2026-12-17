import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import {
  MessageId,
  ProviderInstanceId,
  ROOM_ENVELOPE_MAX_BYTES,
  ROOM_STORAGE_WARNING_BYTES,
  RoomMemberId,
  RoomRoleId,
  RunId,
  TurnItemId,
  type OrchestrationV2TurnItem,
  type RoomRoleSaveInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";

import UnlimitedMigration from "../persistence/Migrations/164_UnlimitedRoomTurns.ts";
import StorageMigration from "../persistence/Migrations/165_RoomStorage.ts";
import ScheduleMigration from "../persistence/Migrations/163_RoomScheduledMessages.ts";
import ActivityMigration from "../persistence/Migrations/162_RoomActivities.ts";
import RecoveryMigration from "../persistence/Migrations/156_RoomRecovery.ts";
import AvatarMigration from "../persistence/Migrations/157_RoomRoleAvatar.ts";
import RoomsMigration from "../persistence/Migrations/155_Rooms.ts";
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
  }) => Effect.Effect<
    A,
    E,
    RoomService.RoomService | RoomRoles.RoomRoleStore | SqlClient.SqlClient
  >,
) =>
  Effect.gen(function* () {
    const attachmentBytes = yield* Ref.make(0);
    const sent = yield* Ref.make<ReadonlyArray<SentEnvelope>>([]);
    const finalText = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
    const deletedThreads = yield* Ref.make<ReadonlyArray<RoomGateway.DeleteRoomThreadInput>>([]);
    const gateway = RoomGateway.RoomGateway.of({
      attachments: (threadId, remove) =>
        Effect.gen(function* () {
          const bytes = threadId.endsWith(":0") ? yield* Ref.get(attachmentBytes) : 0;
          if (remove) yield* Ref.set(attachmentBytes, 0);
          return { bytes, removable: bytes };
        }),
      createThread: () => Effect.void,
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
    return yield* use({ sent, finalText, deletedThreads, attachmentBytes }).pipe(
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
              ),
            ),
          ),
          Layer.provideMerge(database),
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
    objective: "Implement, test, and fix until the tests pass.",
    members: members.map((roleId) => ({ roleId: roleId as RoomRoleId })),
  });
});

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
        ["Check the project", "read_file", "Checking @test"],
      );
      assert.equal(live.activities?.[1]?.status, "completed");
      assert.notInclude(JSON.stringify(live.activities), "hidden");
      assert.equal(live.turnsUsed, 1);
      const answer = {
        ...base,
        id: TurnItemId.make("answer"),
        ordinal: 4,
        type: "assistant_message",
        messageId: MessageId.make("answer"),
        text: "Done. @test please verify.",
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
        ["Check the project", "read_file", "Checking @test"],
      );
      assert.equal(after.messages.length, 2);
      assert.equal(after.messages[1]?.sender.memberId, member!.id);
      assert.equal(after.messages[1]?.text, "Done. @test please verify.");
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
          finalText: "@test verify",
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
          finalText: "@test verify",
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
