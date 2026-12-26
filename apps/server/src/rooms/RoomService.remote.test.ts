import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomRoleId, type RoomRoleSaveInput } from "@t3tools/contracts/rooms";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";

import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import AttachmentMigration from "../persistence/Migrations/198_RoomAttachments.ts";
import CoordinationMigration from "../persistence/Migrations/199_RoomCoordination.ts";
import RoomActivityPresentationMigration from "../persistence/Migrations/202_RoomActivityPresentation.ts";
import RoomCollaborationMigration from "../persistence/Migrations/201_RoomCollaboration.ts";
import RoomWorkspaceMigration from "../persistence/Migrations/200_RoomWorkspace.ts";
import StorageMigration from "../persistence/Migrations/197_RoomStorage.ts";
import ScheduleMigration from "../persistence/Migrations/195_RoomScheduledMessages.ts";
import ActivityMigration from "../persistence/Migrations/194_RoomActivities.ts";
import RecoveryMigration from "../persistence/Migrations/188_RoomRecovery.ts";
import AvatarMigration from "../persistence/Migrations/189_RoomRoleAvatar.ts";
import RoomsMigration from "../persistence/Migrations/187_Rooms.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import { readRemoteReply } from "./roomDelivery.ts";
import * as RoomGateway from "./RoomGateway.ts";
import * as RoomRoles from "./RoomRoles.ts";
import * as RoomService from "./RoomService.ts";

const environmentId = EnvironmentId.make("environment:remote");
const projectId = "project:remote";
const remoteThreadId = ThreadId.make("thread:remote-member");

const role = (handle: string, name: string): RoomRoleSaveInput => ({
  name,
  handle,
  description: `${name} role`,
  instructions: `You are ${name}.`,
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "auto",
  interactionMode: "default",
});

it.live("retries remote send failures, pauses after five, and resumes from failed", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make<ReadonlyArray<{ tool: string; args: unknown }>>([]);
    const privateSteer = yield* Ref.make(false);
    const failuresLeft = yield* Ref.make(5);
    const peer = PeerMcpClient.PeerMcpClient.of({
      call: (input) =>
        Effect.gen(function* () {
          yield* Ref.update(calls, (all) => [...all, { tool: input.tool, args: input.arguments }]);
          switch (input.tool) {
            case "t3_thread_launch":
              return { threadId: remoteThreadId } as never;
            case "t3_thread_read":
              if (
                input.arguments["view"] === "activity" &&
                input.arguments["beforePosition"] === 25
              )
                return {
                  earlierPosition: null,
                  items: [
                    {
                      sourceThreadId: remoteThreadId,
                      runId: "run:remote",
                      itemId: "older-tool",
                      visibility: "local",
                      type: "dynamic_tool",
                      title: "Earlier",
                      status: "failed",
                    },
                  ],
                } as never;
              if (input.arguments["view"] === "activity")
                return {
                  earlierPosition: 25,
                  items: [
                    {
                      sourceThreadId: remoteThreadId,
                      runId: "run:remote",
                      itemId: "remote-thought",
                      visibility: "local",
                      type: "reasoning",
                      text: "Checking task IDs",
                      status: "completed",
                    },
                    {
                      sourceThreadId: remoteThreadId,
                      runId: "run:remote",
                      itemId: "remote-tool",
                      visibility: "local",
                      type: "dynamic_tool",
                      title: "Read",
                      text: "private output",
                      status: "completed",
                    },
                    {
                      sourceThreadId: remoteThreadId,
                      runId: "run:remote",
                      itemId: "reply",
                      visibility: "local",
                      type: "assistant_message",
                      text: "Remote ",
                      nextTextOffset: 7,
                      status: "completed",
                    },
                  ],
                } as never;
              if (input.arguments["itemId"] === "reply")
                return { items: [{ itemId: "reply", text: "finished." }] } as never;
              return (
                input.arguments["limit"] === 1
                  ? {
                      thread: {
                        status: (yield* Ref.get(calls)).some((c) => c.tool === "t3_thread_wait")
                          ? "completed"
                          : "idle",
                        activeRunId: null,
                      },
                    }
                  : input.arguments["beforePosition"] === undefined
                    ? {
                        items: [
                          {
                            type: "assistant_message",
                            itemId: "reply",
                            runId: "run:remote",
                            text: "Remote ",
                            nextTextOffset: 7,
                          },
                        ],
                        earlierPosition: 101,
                      }
                    : {
                        earlierPosition: null,
                        items: [
                          {
                            type: "user_message",
                            runId: "run:remote",
                            createdBy: "agent",
                            messageId: "message:remote",
                          },
                          ...((yield* Ref.get(privateSteer))
                            ? [{ type: "user_message", createdBy: "user", runId: "run:remote" }]
                            : []),
                        ],
                      }
              ) as never;
            case "t3_thread_interrupt": {
              const attempt = (yield* Ref.get(calls)).filter((c) => c.tool === input.tool).length;
              if (attempt === 1)
                return yield* Effect.fail({
                  _tag: "OrchestratorMcpFailure",
                  code: "orchestration_error",
                  message: "peer offline",
                } as never);
              return {
                threadId: remoteThreadId,
                runId: "run:second",
                status: attempt === 2 ? "interrupt_requested" : "cancelled",
              } as never;
            }
            case "t3_thread_wait":
              if (input.arguments["runId"] === "run:second") return yield* Effect.never;
              return {
                threadId: remoteThreadId,
                runId: "run:remote",
                status: "completed",
                timedOut: false,
              } as never;
            case "t3_thread_send": {
              const left = yield* Ref.get(failuresLeft);
              if (left > 0) {
                yield* Ref.set(failuresLeft, left - 1);
                return yield* Effect.fail({
                  _tag: "OrchestratorMcpFailure",
                  code: "orchestration_error",
                  message: "peer unavailable",
                } as never);
              }
              return {
                threadId: remoteThreadId,
                messageId: "message:remote",
                runId:
                  (yield* Ref.get(calls)).filter((c) => c.tool === input.tool).length === 7
                    ? "run:second"
                    : "run:remote",
                status: "running",
                delivery: "started",
              } as never;
            }
            default:
              return {} as never;
          }
        }),
    });
    const gateway = RoomGateway.RoomGateway.of({
      attachments: () => Effect.succeed({ bytes: 0, removable: 0 }),
      createThread: () => Effect.void,
      createWorkspace: () => Effect.succeed(null),
      removeWorkspace: () => Effect.void,
      deleteThread: () => Effect.void,
      sendEnvelope: () => Effect.die("local send unused"),
      readRun: () => Effect.undefined,
      isThreadIdle: () => Effect.succeed(true),
      finalAssistantText: () => Effect.succeed(""),
      interruptRun: () => Effect.succeed(true),
    });
    const database = NodeSqliteClient.layer({ filename: ":memory:" });
    const services = RoomService.layer.pipe(
      Layer.provideMerge(RoomRoles.layer),
      Layer.provideMerge(Layer.succeed(RoomGateway.RoomGateway, gateway)),
      Layer.provideMerge(Layer.succeed(PeerMcpClient.PeerMcpClient, peer)),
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
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-remote-room-" })),
      Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
      Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    );
    yield* Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* roles.save(role("dev", "Developer"));
      yield* roles.save(role("remote", "Remote tester"));
      const room = yield* service.create({
        projectId: "project:room",
        title: "Remote room",
        objective: "Test remotely.",
        members: [{ roleId: RoomRoleId.make("dev") }],
      });
      const added = yield* service.addMember({
        roomId: room.id,
        roleId: "remote",
        environmentId,
        projectId,
      });
      const remote = added.members.find((member) => member.role.handle === "remote");
      assert.isDefined(remote);
      assert.equal(remote?.environmentId, environmentId);
      assert.equal(remote?.threadId, remoteThreadId);

      yield* Effect.scoped(
        Effect.gen(function* () {
          const changes = yield* PubSub.subscribe(service.changes);
          yield* service.post({ roomId: room.id, text: "@remote verify it" });
          for (let attempt = 0; attempt < 5; attempt += 1) {
            yield* service.drain(room.id);
          }
          const paused = yield* service.get(room.id);
          assert.equal(paused.status, "paused");
          assert.match(paused.pauseReason ?? "", /5 attempts/u);

          yield* service.lifecycle({ roomId: room.id, action: "resume" });
          yield* service.drain(room.id);
          let published = false;
          for (let event = 0; event < 50 && !published; event += 1) {
            yield* PubSub.take(changes);
            const current = yield* service.get(room.id);
            published = current.messages.some((message) => message.text === "Remote finished.");
          }
          assert.isTrue(published);
          assert.deepEqual(
            (yield* service.get(room.id)).activities?.map((item) => item.text),
            ["Earlier", "Checking task IDs", "Read"],
          );
          yield* Ref.set(privateSteer, true);
          assert.isNull(
            yield* readRemoteReply(
              peer,
              environmentId,
              remote!,
              RunId.make("run:remote"),
              "message:remote",
            ),
          );
          yield* service.post({ roomId: room.id, text: "@remote retest" });
          yield* service.drain(room.id);
          const sent = (yield* Ref.get(calls)).filter((call) => call.tool === "t3_thread_send");
          assert.equal(sent.length, 7);
          const launch = (yield* Ref.get(calls)).find((call) => call.tool === "t3_thread_launch");
          assert.isDefined(launch);
          assert.isString((launch.args as { clientRequestId?: unknown }).clientRequestId);
          const stopping = yield* service.lifecycle({
            roomId: room.id,
            action: "stop",
            reason: "Archived",
          });
          assert.equal(stopping.status, "stopping");
          yield* service.recoverDeliveries;
          assert.equal((yield* service.get(room.id)).status, "stopping");
          yield* service.recoverDeliveries;
          assert.equal((yield* service.get(room.id)).status, "stopped");
        }),
      );
    }).pipe(Effect.provide(services), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.each(["read", "receipt"] as const)("handles a lost remote %s", (failure) =>
  Effect.gen(function* () {
    let active = false;
    let interrupts = 0;
    let requestId = "";
    const peer = PeerMcpClient.PeerMcpClient.of({
      call: (input) =>
        Effect.gen(function* () {
          if (input.tool === "t3_thread_launch") return { threadId: remoteThreadId } as never;
          if (input.tool === "t3_thread_read" && failure === "receipt")
            return {
              thread: {
                status: active ? "running" : "idle",
                activeRunId: active ? "run:lost" : null,
              },
              items: active
                ? [
                    {
                      type: "user_message",
                      createdBy: "agent",
                      messageId: `message:mcp:peer:thread-send:${encodeURIComponent(requestId)}`,
                      runId: "run:lost",
                    },
                  ]
                : [],
            } as never;
          if (input.tool === "t3_thread_send") {
            active = true;
            requestId = String(input.arguments["clientRequestId"]);
          }
          if (input.tool === "t3_thread_interrupt") {
            assert.equal(input.arguments["runId"], "run:lost");
            active = false;
            interrupts++;
            return { status: "cancelled" } as never;
          }
          return yield* Effect.fail({
            message: "peer unavailable",
            code: "orchestration_error",
          } as never);
        }),
    });
    const gateway = RoomGateway.RoomGateway.of({
      attachments: () => Effect.succeed({ bytes: 0, removable: 0 }),
      createThread: () => Effect.void,
      createWorkspace: () => Effect.succeed(null),
      removeWorkspace: () => Effect.void,
      deleteThread: () => Effect.void,
      sendEnvelope: () => Effect.die("local send unused"),
      readRun: () => Effect.undefined,
      isThreadIdle: () => Effect.succeed(true),
      finalAssistantText: () => Effect.succeed(""),
      interruptRun: () => Effect.succeed(true),
    });
    const database = NodeSqliteClient.layer({ filename: ":memory:" });
    const services = RoomService.layer.pipe(
      Layer.provideMerge(RoomRoles.layer),
      Layer.provideMerge(Layer.succeed(RoomGateway.RoomGateway, gateway)),
      Layer.provideMerge(Layer.succeed(PeerMcpClient.PeerMcpClient, peer)),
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
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-remote-room-" })),
      Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
      Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    );
    yield* Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const service = yield* RoomService.RoomService;
      yield* roles.save(role("dev", "Developer"));
      yield* roles.save(role("remote", "Remote tester"));
      const room = yield* service.create({
        projectId: "project:room",
        title: "Remote room",
        objective: "Test remotely.",
        members: [{ roleId: RoomRoleId.make("dev") }],
      });
      const added = yield* service.addMember({
        roomId: room.id,
        roleId: "remote",
        environmentId,
        projectId,
      });
      const remote = added.members.find((member) => member.role.handle === "remote");
      assert.isDefined(remote);
      assert.equal(remote?.environmentId, environmentId);
      assert.equal(remote?.threadId, remoteThreadId);

      yield* service.post({ roomId: room.id, text: "@remote verify" });
      if (failure === "read") {
        for (let i = 0; i < 5; i++) yield* service.drain(room.id);
        assert.equal((yield* service.get(room.id)).status, "paused");
        assert.include((yield* service.get(room.id)).pauseReason ?? "", "peer unavailable");
      } else {
        assert.isTrue(active);
        const result = yield* service.lifecycle({ roomId: room.id, action: "interrupt" });
        assert.equal(result.status, "active");
        assert.isFalse(result.hasWork);
        assert.equal(interrupts, 1);
        assert.isFalse(active);
      }
    }).pipe(Effect.provide(services), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer)),
);
