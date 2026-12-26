import {
  makeRoomExchange,
  roomReadResult,
  type RoomOperation,
  type RoomReply,
  type RemoteTurn,
} from "./roomExchange.ts";
import { makeRoomStorage, roomBusy } from "./roomStorage.ts";
import { makeRoomActivity, roomActivityPreview, type ActivityInput } from "./roomActivity.ts";
import { makeRoomRecovery } from "./roomRecovery.ts";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadSendResult,
} from "@t3tools/contracts/orchestratorMcp";
import {
  ROOM_DEFAULT_MAX_DEPTH,
  ROOM_DEFAULT_MAX_TURNS,
  ROOM_MAX_MEMBERS,
  ROOM_MAX_TARGETS,
  Room,
  type RoomCreateInput,
  type RoomLifecycleInput,
  roomTurnLimitReached,
  RoomError,
  RoomId,
  RoomMemberId,
  type RoomMember,
  type RoomMemberActionInput,
  RoomMessageId,
  type RoomFrame,
  type RoomGetInput,
  type RoomSummary,
  type RoomSummaryMember,
  type RoomPostInput,
  type RoomScheduleInput,
  RoomRoleSnapshot,
  RoomRoleId,
  type RoomUpdateInput,
  roomMemberThreadId,
} from "@t3tools/contracts/rooms";
import type * as Stream from "effect/Stream";
import { subscribeRoom } from "./roomSubscription.ts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import {
  assembleRoom,
  decodeMember,
  decodeMessage,
  decodeSources,
  roomStatus,
  type RoomRow,
  type DeliveryRow,
  type MemberRow,
  type MessageRow,
} from "./roomRows.ts";
import * as RoomRoles from "./RoomRoles.ts";
import * as RoomGateway from "./RoomGateway.ts";
import { makeRoomCollaboration } from "./roomCollaboration.ts";
import {
  roomCoordinationSignal,
  declinedRoomRequests,
  roomDirectives,
  decideRoomRouting,
  parseRoomMentions,
  roomAssignments,
} from "@t3tools/contracts/rooms";
import { formatRoomEnvelope, lastFittingSequence, snapshotOfRole } from "./roomContext.ts";
import { isRoomTerminal, lookupRemoteDelivery } from "./roomDelivery.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as FileSystem from "effect/FileSystem";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerConfig from "../config.ts";
import {
  attachmentIsPendingUpload,
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { attachmentStoragePaths } from "../attachmentPaths.ts";

const encodeAttachments = Schema.encodeSync(Schema.fromJsonString(Schema.Array(ChatAttachment)));
const decodeAttachments = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(ChatAttachment)),
);
const RemoteLaunchResult = Schema.Struct({ threadId: ThreadId });

const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown)) as (
  value: unknown,
) => string;

const asError =
  (code: RoomError["code"], message: string) =>
  (cause: unknown): RoomError =>
    new RoomError({ code, message, cause });

const isRoomError = Schema.is(RoomError);

const mapInternalFailure =
  (message: string) =>
  (cause: unknown): RoomError =>
    isRoomError(cause) ? cause : asError("unavailable", message)(cause);

function assignmentLines(text: string, handle: string) {
  return roomAssignments(text)
    .filter((assignment) => assignment.handle === handle)
    .map(({ task }) => task);
}

function activeIds(room: Room) {
  return room.members.filter((member) => member.status === "active").map((member) => member.id);
}

function roomWorkspace(room: Pick<Room, "worktreePath" | "worktreeBranch">) {
  return room.worktreePath === undefined || room.worktreePath === null
    ? undefined
    : {
        worktreePath: room.worktreePath,
        ...(room.worktreeBranch === undefined || room.worktreeBranch === null
          ? {}
          : { worktreeBranch: room.worktreeBranch }),
      };
}

function toMentionMembers(room: Room) {
  return room.members.map((member) => ({
    id: member.id,
    threadId: member.threadId,
    name: member.role.name,
    handle: member.role.handle,
    status: member.status,
  }));
}

export interface RoomTerminalInput {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly userMessageId: MessageId;
  readonly status: "completed" | "failed" | "cancelled" | "interrupted" | "rolled_back";
  /** A linked member's final response, already read from its owning environment. */
  readonly finalText?: string | null;
  readonly finalItemId?: string;
  readonly deliveryId?: string;
}

export interface RoomFinishServiceInput {
  readonly roomId: RoomId;
  readonly memberId: RoomMemberId;
  readonly summary: string;
  readonly reviewedThrough?: number | undefined;
}

export class RoomService extends Context.Service<
  RoomService,
  {
    readonly storage: ReturnType<typeof makeRoomStorage>;
    readonly remote: ReturnType<typeof makeRoomExchange>;
    readonly list: (projectId?: string) => Effect.Effect<ReadonlyArray<RoomSummary>, RoomError>;
    readonly get: (
      roomId: RoomId,
      beforeSequence?: number,
      options?: RoomGetInput,
    ) => Effect.Effect<Room, RoomError>;
    readonly forThread: (
      threadId: ThreadId,
    ) => Effect.Effect<{ readonly room: Room; readonly member: RoomMember } | null, RoomError>;
    readonly create: (input: RoomCreateInput) => Effect.Effect<Room, RoomError>;
    readonly update: (input: RoomUpdateInput) => Effect.Effect<Room, RoomError>;
    readonly schedule: (input: RoomScheduleInput) => Effect.Effect<Room, RoomError>;
    readonly post: (input: RoomPostInput) => Effect.Effect<Room, RoomError>;
    readonly addMember: (input: {
      readonly roomId: RoomId;
      readonly roleId: string;
      readonly environmentId?: EnvironmentId;
      readonly projectId?: string;
      readonly name?: string;
      readonly handle?: string;
    }) => Effect.Effect<Room, RoomError>;
    readonly memberAction: (input: RoomMemberActionInput) => Effect.Effect<Room, RoomError>;
    readonly lifecycle: (input: RoomLifecycleInput) => Effect.Effect<Room, RoomError>;
    readonly remove: (roomId: RoomId) => Effect.Effect<void, RoomError>;
    readonly updateMemory: (input: {
      readonly roomId: RoomId;
      readonly memberId?: RoomMemberId;
      readonly content: string;
      readonly expectedVersion: number;
    }) => Effect.Effect<Room, RoomError>;
    readonly finish: (input: RoomFinishServiceInput) => Effect.Effect<Room, RoomError>;
    readonly drain: (roomId: RoomId) => Effect.Effect<void, never>;
    readonly recordActivity: (input: ActivityInput) => Effect.Effect<void>;
    readonly runTerminal: (input: RoomTerminalInput) => Effect.Effect<void, never>;
    readonly pendingForThread: (threadId: ThreadId) => Effect.Effect<RoomId | undefined, RoomError>;
    readonly pendingRoomIds: Effect.Effect<ReadonlyArray<RoomId>, RoomError>;
    readonly recoverDeliveries: Effect.Effect<void, never>;
    readonly subscribe: (roomId: RoomId) => Stream.Stream<RoomFrame, RoomError>;
    readonly changes: PubSub.PubSub<RoomId>;
  }
>()("t3/rooms/RoomService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const attachmentContext = yield* Effect.context<
    ServerConfig.ServerConfig | DocumentText.DocumentText | FileSystem.FileSystem
  >();
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const roles = yield* RoomRoles.RoomRoleStore;
  const gateway = yield* RoomGateway.RoomGateway;
  const peers = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  const serviceScope = yield* Effect.scope;
  const roomLocks = yield* KeyedLock.make<RoomId>();
  const changes = yield* PubSub.unbounded<RoomId>();
  const now = () => DateTime.formatIso(DateTime.nowUnsafe());

  const attachmentNotice = (attachments: ReadonlyArray<ChatAttachment>) =>
    attachments.map((attachment) => `[Attachment: ${attachment.name}]`).join("\n");
  const readAttachmentDirectory = () =>
    fileSystem
      .readDirectory(config.attachmentsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  /**
   * Bytes of the files this room owns. A file's room-prefix id names ownership outright, so the
   * delete path sweeps every prefixed file — including one a crash left between claim and insert.
   */
  const roomAttachments = Effect.fn("RoomService.roomAttachments")(function* (
    roomId: RoomId,
    remove: boolean,
    directoryEntries?: ReadonlyArray<string>,
  ) {
    const owner = toSafeThreadAttachmentSegment(roomId);
    if (!owner) return { bytes: 0, removable: 0 };
    const entries = directoryEntries ?? (yield* readAttachmentDirectory());
    const stems = new Set<string>();
    for (const entry of entries) {
      if (entry.endsWith(".part")) continue;
      const dot = entry.lastIndexOf(".");
      const stem = dot > 0 ? entry.slice(0, dot) : entry;
      if (stem.startsWith(`${owner}-`) && parseThreadSegmentFromAttachmentId(stem) === owner)
        stems.add(stem);
    }
    let bytes = 0;
    let removable = 0;
    for (const stem of stems) {
      const path = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: stem,
      });
      if (!path) continue;
      for (const stored of attachmentStoragePaths(path)) {
        if (!(yield* fileSystem.exists(stored).pipe(Effect.orElseSucceed(() => false)))) continue;
        const stat = yield* fileSystem.stat(stored).pipe(Effect.orElseSucceed(() => null));
        if (stat?.type !== "File") continue;
        bytes += Number(stat.size);
        removable += Number(stat.size);
        if (remove) yield* fileSystem.remove(stored, { force: true }).pipe(Effect.ignore);
      }
    }
    return { bytes, removable };
  });
  const discardRoomAttachments = Effect.fn("RoomService.discardRoomAttachments")(function* (
    attachments: ReadonlyArray<ChatAttachment>,
    roomId: RoomId,
  ) {
    const owner = toSafeThreadAttachmentSegment(roomId);
    if (!owner) return;
    for (const attachment of attachments) {
      if (parseThreadSegmentFromAttachmentId(attachment.id) !== owner) continue;
      const referenced = yield* sql`
        SELECT 1 FROM room_messages m, json_each(m.attachments_json) a
        WHERE m.room_id=${roomId} AND m.attachments_json IS NOT NULL AND json_extract(a.value,'$.id')=${attachment.id}
        UNION ALL
        SELECT 1 FROM room_scheduled_messages s, json_each(s.attachments_json) a
        WHERE s.room_id=${roomId} AND s.attachments_json IS NOT NULL AND json_extract(a.value,'$.id')=${attachment.id}
        LIMIT 1
      `.pipe(Effect.orElseSucceed(() => [{ referenced: 1 }]));
      if (referenced.length) continue;
      const path = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: attachment.id,
      });
      if (!path) continue;
      yield* Effect.forEach(
        attachmentStoragePaths(path),
        (stored) => fileSystem.remove(stored, { force: true }).pipe(Effect.ignore),
        { discard: true },
      );
    }
  });

  const collectScheduledAttachments = Effect.fnUntraced(function* (roomId: RoomId) {
    const rows = yield* sql<{
      attachments_json: string;
    }>`SELECT attachments_json FROM room_scheduled_messages WHERE room_id=${roomId} AND attachments_json IS NOT NULL`;
    return rows.flatMap((row) => decodeAttachments(row.attachments_json));
  });
  const storage = makeRoomStorage(
    sql,
    roomLocks,
    changes,
    gateway,
    roomAttachments,
    readAttachmentDirectory,
  );
  const collaboration = makeRoomCollaboration(sql);
  const activity = makeRoomActivity(sql, roomLocks, changes);
  const recordActivity = (input: ActivityInput) =>
    activity
      .record(input)
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Recording room activity failed", { cause }),
        ),
      );
  const memberRows = (roomId: RoomId) =>
    sql<MemberRow>`SELECT * FROM room_members WHERE room_id = ${roomId} ORDER BY created_at, member_id`;

  const messageRows = (roomId: RoomId, beforeSequence?: number) =>
    sql<MessageRow>`
      SELECT m.*, (SELECT d.through_sequence FROM room_deliveries d
        JOIN room_members member ON member.member_id = d.member_id
        WHERE d.target_run_id = m.source_run_id AND d.room_id = m.room_id
          AND member.thread_id = m.source_thread_id LIMIT 1) AS through_sequence
      FROM room_messages m
      WHERE m.room_id = ${roomId} AND sequence < ${beforeSequence ?? Number.MAX_SAFE_INTEGER}
      ORDER BY sequence DESC LIMIT 40
    `;

  const get = Effect.fn("RoomService.get")(function* (roomId: RoomId, beforeSequence?: number) {
    const [row] = yield* sql<
      RoomRow & { has_work: number; warning: number }
    >`SELECT rooms.*, (SELECT warning FROM room_storage) AS warning, EXISTS(
      SELECT 1 FROM room_deliveries d WHERE d.room_id=rooms.room_id AND d.state IN ('pending','uncertain','accepted')
    ) AS has_work FROM rooms WHERE room_id = ${roomId}`.pipe(
      Effect.mapError(asError("unavailable", "Could not read the room.")),
    );
    if (row === undefined) {
      return yield* new RoomError({ code: "not_found", message: "Room not found." });
    }
    const [members, messages] = yield* Effect.all([
      memberRows(roomId),
      messageRows(roomId, beforeSequence),
    ]).pipe(Effect.mapError(asError("unavailable", "Could not read the room.")));
    const page: MessageRow[] = [];
    let remaining = 256 * 1024;
    for (const message of messages) {
      remaining -= Buffer.byteLength(encodeJson(decodeMessage(message))) + 1;
      if (remaining < 0 && page.length) break;
      page.push(message);
    }
    return {
      ...assembleRoom(row, members, page.reverse()),
      hasWork: !!row.has_work,
      storageWarning: !!row.warning,
    };
  });

  const detail = Effect.fn("RoomService.detail")(function* (
    roomId: RoomId,
    beforeSequence?: number,
    options?: RoomGetInput,
  ) {
    const base = yield* get(roomId, beforeSequence);
    const readError = asError("unavailable", "Could not read room collaboration.");
    if (options?.tools)
      return {
        ...base,
        messages: [],
        ...(yield* collaboration.tools(base, options.tools).pipe(Effect.mapError(readError))),
      };
    if (options?.memoryVersion)
      return {
        ...base,
        messages: [],
        memoryRevision: yield* collaboration
          .revision(base, options.memoryVersion)
          .pipe(Effect.mapError(readError)),
      };
    const room = {
      ...base,
      ...(yield* collaboration.snapshot(base, beforeSequence).pipe(Effect.mapError(readError))),
    };
    const activities = yield* activity
      .page(
        roomId,
        room.messages[0]?.sequence ?? room.nextSequence,
        beforeSequence ?? room.nextSequence,
      )
      .pipe(Effect.mapError(asError("unavailable", "Could not read room activity.")));
    if (beforeSequence !== undefined) return { ...room, activities };
    const tasks = yield* sql<{
      memberId: RoomMemberId;
      runId: string | null;
      throughSequence: number;
      pending: number;
    }>`
      SELECT member_id AS memberId, MAX(CASE WHEN state='accepted' THEN target_run_id END) AS runId,
        COALESCE(MAX(CASE WHEN state='accepted' THEN through_sequence END), MAX(through_sequence)) AS throughSequence,
        SUM(CASE WHEN state='accepted' THEN 0 ELSE 1 END) AS pending
      FROM room_deliveries WHERE room_id=${roomId} AND state IN ('pending','uncertain','accepted')
      GROUP BY member_id ORDER BY member_id`.pipe(
      Effect.mapError(asError("unavailable", "Could not load room tasks.")),
    );
    const scheduled = yield* sql<{
      id: string;
      text: string;
      attachments_json: string | null;
      sendAt: string;
      failed: number;
    }>`SELECT id, text, attachments_json, send_at AS sendAt, failed FROM room_scheduled_messages WHERE room_id=${roomId} ORDER BY send_at, id`.pipe(
      Effect.mapError(asError("unavailable", "Could not load scheduled room messages.")),
    );
    return {
      ...room,
      activities,
      tasks: tasks.map((task) => ({ ...task, runId: task.runId ?? undefined })),
      scheduled: scheduled.map(({ text, attachments_json, ...item }) => ({
        ...item,
        preview: [
          text.slice(0, 100),
          attachments_json ? attachmentNotice(decodeAttachments(attachments_json)) : "",
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 200),
        failed: !!item.failed,
      })),
    };
  });

  const forThread = Effect.fn("RoomService.forThread")(function* (threadId: ThreadId) {
    const [binding] = yield* sql<{ readonly room_id: string; readonly member_id: string }>`
      SELECT room_id, member_id FROM room_members
      WHERE thread_id = ${threadId} AND environment_id IS NULL AND status = 'active'
      LIMIT 1
    `.pipe(Effect.mapError(asError("unavailable", "Could not read the room membership.")));
    if (binding === undefined) return null;
    const room = yield* detail(RoomId.make(binding.room_id));
    const member = room.members.find((candidate) => candidate.id === binding.member_id);
    return member === undefined ? null : { room, member };
  });

  const list = Effect.fn("RoomService.list")(function* (projectId?: string) {
    const rows = yield* sql<
      Pick<
        RoomRow,
        "room_id" | "title" | "status" | "project_id" | "turns_used" | "max_turns" | "updated_at"
      >
    >`
      SELECT room_id, project_id, title, status, turns_used, max_turns, updated_at FROM rooms
      WHERE status != 'archived' ${projectId === undefined ? sql`` : sql`AND project_id = ${projectId}`}
      ORDER BY updated_at DESC
    `.pipe(Effect.mapError(asError("unavailable", "Could not list rooms.")));
    if (rows.length === 0) return [];
    const allMembers = yield* sql<MemberRow>`
      SELECT * FROM room_members
      WHERE room_id IN ${sql.in(rows.map((row) => row.room_id))}
      ORDER BY created_at, member_id
    `.pipe(Effect.mapError(asError("unavailable", "Could not list room members.")));
    const membersByRoom = new Map<string, RoomSummaryMember[]>();
    for (const memberRow of allMembers) {
      const member = decodeMember(memberRow);
      const summaryMember: RoomSummaryMember = {
        id: member.id,
        threadId: member.threadId,
        name: member.role.name,
        handle: member.role.handle,
        avatar: member.role.avatar,
        accentColor: member.role.accentColor,
        providerInstanceId: member.role.providerInstanceId,
        status: member.status,
        ...(member.environmentId === undefined ? {} : { environmentId: member.environmentId }),
      };
      const existing = membersByRoom.get(memberRow.room_id);
      if (existing) existing.push(summaryMember);
      else membersByRoom.set(memberRow.room_id, [summaryMember]);
    }
    return rows.map((row): RoomSummary => ({
      id: RoomId.make(row.room_id),
      projectId: row.project_id,
      title: row.title,
      status: roomStatus(row),
      turnsUsed: row.turns_used,
      maxTurns: row.max_turns,
      members: membersByRoom.get(row.room_id) ?? [],
      updatedAt: row.updated_at,
    }));
  });

  const insertMember = Effect.fnUntraced(function* (
    roomId: RoomId,
    projectId: ProjectId,
    role: RoomRoleSnapshot,
    index: number,
    createdAt: string,
    workspace?: { readonly worktreePath?: string; readonly worktreeBranch?: string },
  ) {
    const memberId = RoomMemberId.make(`member:${roomId}:${index}`);
    const threadId = roomMemberThreadId(roomId, index);
    yield* Effect.gen(function* () {
      yield* gateway
        .createThread({
          projectId,
          threadId,
          commandId: CommandId.make(`command:${roomId}:member:${index}:create`),
          title: `${role.name} · ${role.handle}`,
          role,
          ...(workspace?.worktreePath === undefined
            ? {}
            : { worktreePath: workspace.worktreePath }),
          ...(workspace?.worktreeBranch === undefined
            ? {}
            : { worktreeBranch: workspace.worktreeBranch }),
        })
        .pipe(Effect.mapError((error) => error));
      yield* sql`
        INSERT INTO room_members (
          member_id, room_id, thread_id, role_snapshot_json, status, generation,
          unread_from, last_spoke_at, created_at
        )
        VALUES (${memberId}, ${roomId}, ${threadId}, ${encodeJson(role)}, 'active', 1, 0, NULL, ${createdAt})
      `.pipe(Effect.mapError(asError("conflict", "Could not add the room member.")));
    }).pipe(
      Effect.onError(() =>
        gateway
          .deleteThread({
            threadId,
            commandId: CommandId.make(`command:${roomId}:rollback-thread:${threadId}`),
          })
          .pipe(Effect.ignore),
      ),
    );
    return decodeMember({
      member_id: memberId,
      room_id: roomId,
      thread_id: threadId,
      environment_id: null,
      role_snapshot_json: encodeJson(role),
      status: "active",
      generation: 1,
      unread_from: 0,
      last_spoke_at: null,
      created_at: createdAt,
    });
  });

  const requirePeers = Effect.fromOption(
    peers,
    () =>
      new RoomError({
        code: "unavailable",
        message: "Linked environments are unavailable on this environment.",
      }),
  );

  const remoteThreadStatus = Effect.fn("RoomService.remoteThreadStatus")(function* (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    role: RoomRoleSnapshot,
  ) {
    const client = yield* requirePeers;
    return yield* client
      .call({
        environmentId,
        tool: "t3_thread_read",
        arguments: { threadId, view: "messages", limit: 1 },
        limits: { runtimeMode: role.runtimeMode, interactionMode: role.interactionMode },
        success: OrchestratorMcpThreadReadResult,
      })
      .pipe(
        Effect.map(
          (result) =>
            result.thread.status === "idle" ||
            (!result.thread.activeRunId && isRoomTerminal(result.thread.status)),
        ),
      );
  });

  const createRemoteMember = Effect.fn("RoomService.createRemoteMember")(function* (input: {
    readonly room: Room;
    readonly role: RoomRoleSnapshot;
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly index: number;
    readonly createdAt: string;
  }) {
    const client = yield* requirePeers;
    const memberId = RoomMemberId.make(
      `member:${input.room.id}:${input.environmentId}:${input.index}`,
    );
    const launchRequestId = `room-member:${input.room.id}:${input.environmentId}:${input.index}`;
    const [existing] = yield* sql<MemberRow>`
      SELECT * FROM room_members WHERE member_id = ${memberId}
    `.pipe(Effect.mapError(asError("unavailable", "Could not read the remote room member.")));
    if (existing !== undefined) return decodeMember(existing);
    const launched = yield* client
      .call({
        environmentId: input.environmentId,
        tool: "t3_thread_launch",
        arguments: {
          environmentId: input.environmentId,
          projectId: input.projectId,
          title: `${input.role.name} · ${input.role.handle}`,
          modelSelection: input.role.modelSelection,
          runtimeMode: input.role.runtimeMode,
          interactionMode: input.role.interactionMode,
          workspaceStrategy: { type: "root" },
          clientRequestId: launchRequestId,
        },
        limits: {
          runtimeMode: input.role.runtimeMode,
          interactionMode: input.role.interactionMode,
        },
        success: RemoteLaunchResult,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new RoomError({
              code: "unavailable",
              message: `Could not create a member on the linked environment: ${cause.message}`,
              cause,
            }),
        ),
      );
    yield* sql`
      INSERT INTO room_members (
        member_id, room_id, thread_id, environment_id, role_snapshot_json, status,
        generation, unread_from, last_spoke_at, created_at
      )
      VALUES (
        ${memberId}, ${input.room.id}, ${launched.threadId}, ${input.environmentId},
        ${encodeJson(input.role)}, 'active', 1, 0, NULL, ${input.createdAt}
      )
      ON CONFLICT(member_id) DO NOTHING
    `.pipe(Effect.mapError(asError("conflict", "Could not add the remote room member.")));
    const [persisted] = yield* sql<MemberRow>`
      SELECT * FROM room_members WHERE member_id = ${memberId}
    `.pipe(Effect.mapError(asError("unavailable", "Could not read the remote room member.")));
    if (persisted === undefined) {
      return yield* new RoomError({
        code: "unavailable",
        message: "The remote room member could not be recorded.",
      });
    }
    return decodeMember(persisted);
  });

  const interruptMemberRun = Effect.fn("RoomService.interruptMemberRun")(function* (
    room: Room,
    member: RoomMember,
    runId: RunId,
  ) {
    if (member.environmentId === undefined) {
      return yield* gateway.interruptRun(ProjectId.make(room.projectId), member.threadId, runId);
    }
    const client = yield* requirePeers;
    const response = yield* client.call({
      environmentId: member.environmentId,
      tool: "t3_thread_interrupt",
      arguments: { threadId: member.threadId, runId, reason: "Stopped by the room owner" },
      limits: {
        runtimeMode: member.role.runtimeMode,
        interactionMode: member.role.interactionMode,
      },
      success: OrchestratorMcpThreadInterruptResult,
    });
    return response.status !== "interrupt_requested";
  });

  const settleStop = (deliveryId: string) =>
    sql`UPDATE room_deliveries SET state=CASE WHEN state='interrupting' THEN 'interrupted' ELSE 'cancelled' END,
      envelope=NULL,updated_at=${now()} WHERE delivery_id=${deliveryId} AND state IN ('interrupting','stopping')`;

  const confirmStops = Effect.fn("RoomService.confirmStops")(
    function* (roomId: RoomId) {
      const room = yield* get(roomId);
      const rows =
        yield* sql<DeliveryRow>`SELECT * FROM room_deliveries WHERE room_id=${roomId} AND state IN ('stopping','interrupting')`;
      for (const row of rows) {
        const member = room.members.find((item) => item.id === row.member_id);
        if (!member) continue;
        const done = yield* Effect.gen(function* () {
          let runId = row.target_run_id;
          if (!runId) {
            if (!member.environmentId) return false;
            const found = yield* lookupRemoteDelivery(
              yield* requirePeers,
              member.environmentId,
              member,
              row.delivery_id,
            );
            if (!found) return true;
            runId = found.runId;
            yield* sql`UPDATE room_deliveries SET target_run_id=${runId}, envelope=NULL WHERE delivery_id=${row.delivery_id}`;
          }
          return yield* interruptMemberRun(room, member, RunId.make(runId));
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Room stop awaiting confirmation", { cause }).pipe(Effect.as(false)),
          ),
        );
        if (done) yield* settleStop(row.delivery_id);
      }
      if (room.status === "stopping") {
        const changed =
          yield* sql`UPDATE rooms SET status=CASE WHEN status='archiving' THEN 'archived' ELSE 'stopped' END,updated_at=${now()} WHERE room_id=${roomId} AND NOT EXISTS (SELECT 1 FROM room_deliveries WHERE room_id=${roomId} AND state IN ('stopping','interrupting')) RETURNING room_id`;
        if (changed.length) yield* PubSub.publish(changes, roomId);
      }
    },
    Effect.mapError(mapInternalFailure("Could not confirm room stop.")),
  );

  const create = Effect.fn("RoomService.create")(function* (input: RoomCreateInput) {
    const snapshots = yield* Effect.forEach(input.members, (spec) =>
      roles.snapshot(spec.roleId).pipe(
        Effect.flatMap((role) =>
          role === null
            ? new RoomError({
                code: "not_found",
                message: `Role ${spec.roleId} was not found.`,
              })
            : Effect.succeed({
                ...snapshotOfRole(role),
                name: spec.name ?? role.name,
                handle: spec.handle ?? role.handle,
              }),
        ),
      ),
    );
    const handles = new Set<string>();
    for (const role of snapshots) {
      if (handles.has(role.handle)) {
        return yield* new RoomError({
          code: "invalid_request",
          message: `The handle @${role.handle} is used more than once.`,
        });
      }
      handles.add(role.handle);
    }
    if (snapshots.length > ROOM_MAX_MEMBERS) {
      return yield* new RoomError({
        code: "limit_exceeded",
        message: `A room may have at most ${ROOM_MAX_MEMBERS} members.`,
      });
    }
    if (input.coordinatorHandle && !handles.has(input.coordinatorHandle)) {
      return yield* new RoomError({
        code: "invalid_request",
        message: "Choose an active coordinator.",
      });
    }
    const uuid = yield* random.uuidV4();
    const roomId = RoomId.make(`room:${uuid}`);
    const roomThreadId = ThreadId.make(`thread:room:${uuid}`);
    const projectId = ProjectId.make(input.projectId);
    const createdAt = now();
    const workspace = yield* gateway.createWorkspace({
      projectId,
      branch: `t3/room-${uuid.slice(0, 8)}`,
    });
    const workspaceFields =
      workspace === null
        ? undefined
        : { worktreePath: workspace.worktreePath, worktreeBranch: workspace.branch };
    const attemptedThreadIds: ThreadId[] = [];
    const members: RoomMember[] = [];
    const cleanupCreate = Effect.gen(function* () {
      yield* sql`DELETE FROM room_members WHERE room_id = ${roomId}`.pipe(Effect.ignore);
      for (const threadId of attemptedThreadIds) {
        yield* gateway
          .deleteThread({
            threadId,
            commandId: CommandId.make(`command:${roomId}:cleanup-thread:${threadId}`),
          })
          .pipe(Effect.ignore);
      }
      if (workspace !== null) {
        yield* gateway
          .removeWorkspace({ worktreePath: workspace.worktreePath })
          .pipe(Effect.ignore);
      }
    });
    yield* Effect.gen(function* () {
      for (const [index, role] of snapshots.entries()) {
        attemptedThreadIds.push(roomMemberThreadId(roomId, index));
        members.push(
          yield* insertMember(roomId, projectId, role, index, createdAt, workspaceFields),
        );
      }
      const coordinator =
        input.coordinatorHandle === null ||
        (input.coordinatorHandle === undefined && members.length === 1)
          ? undefined
          : (members.find((member) => member.role.handle === (input.coordinatorHandle ?? "lead")) ??
            (members.length > 1 ? members[0] : undefined));
      const defaultMemberId =
        input.unmentionedPolicy === "member" && members.length === 1 ? members[0]?.id : undefined;
      yield* sql`
        INSERT INTO rooms (
          room_id, project_id, title, objective, room_thread_id, worktree_path, worktree_branch,
          status, epoch, turns_used, max_turns, max_depth, max_targets, coordinator_id,
          unmentioned_policy, default_member_id, last_speaker_member_id, pause_reason,
          finish_requested_by, next_sequence, memory_content, memory_version, memory_updated_at,
          memory_updated_by, created_at, updated_at
        )
        VALUES (
          ${roomId}, ${projectId}, ${input.title}, ${input.objective}, ${roomThreadId},
          ${workspace?.worktreePath ?? null}, ${workspace?.branch ?? null},
          'active', 1, 0, ${input.maxTurns ?? ROOM_DEFAULT_MAX_TURNS},
          ${input.maxDepth ?? ROOM_DEFAULT_MAX_DEPTH}, ${ROOM_MAX_TARGETS}, ${coordinator?.id ?? null},
          ${input.unmentionedPolicy ?? "none"}, ${defaultMemberId ?? null}, NULL, NULL, NULL, 1,
          '', 0, ${createdAt}, NULL, ${createdAt}, ${createdAt}
        )
      `.pipe(Effect.mapError(asError("unavailable", "Could not save the room.")));
    }).pipe(Effect.onError(() => cleanupCreate));

    yield* Effect.annotateCurrentSpan({ "room.id": roomId, members: members.length });
    return yield* get(roomId);
  });

  const cancelRequests = (roomId: RoomId) =>
    sql`UPDATE room_receipts SET disposition='cancelled' WHERE disposition='requested' AND message_id IN (SELECT message_id FROM room_messages WHERE room_id=${roomId})`;

  const resetEpoch = Effect.fnUntraced(function* (room: Room, at: string) {
    const scheduledAttachments = yield* collectScheduledAttachments(room.id);
    yield* sql`DELETE FROM room_scheduled_messages WHERE room_id=${room.id}`;
    yield* cancelRequests(room.id);
    yield* sql`UPDATE rooms SET epoch=epoch+1, turns_used=0, last_speaker_member_id=NULL, finish_requested_by=NULL WHERE room_id=${room.id}`;
    yield* sql`UPDATE room_deliveries SET
      state=CASE WHEN state IN ('accepted','uncertain') OR outcome='finishing' THEN 'stopping' ELSE 'cancelled' END,
      outcome=CASE WHEN outcome='finishing' THEN NULL ELSE outcome END,
      envelope=NULL,
      updated_at=${at}
      WHERE room_id=${room.id} AND (state IN ('pending','failed','accepted','uncertain') OR outcome='finishing')`;
    yield* sql`UPDATE room_members SET unread_from=${room.nextSequence - 1} WHERE room_id=${room.id}`;
    return scheduledAttachments;
  });

  const update = Effect.fn("RoomService.update")(function* (input: RoomUpdateInput) {
    const room = yield* get(input.roomId);
    const at = now();
    if (input.coordinatorId && !activeIds(room).includes(input.coordinatorId)) {
      return yield* new RoomError({
        code: "invalid_request",
        message: "Choose an active coordinator.",
      });
    }
    const reset = input.objective !== undefined && input.objective !== room.objective;
    const discarded = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const scheduledAttachments = reset ? yield* resetEpoch(room, at) : [];
          if (!reset && input.coordinatorId === null) yield* cancelRequests(room.id);
          yield* sql`
      UPDATE rooms SET
        title = ${input.title ?? room.title},
        objective = ${input.objective ?? room.objective},
        max_turns = ${input.maxTurns ?? room.maxTurns},
        max_depth = ${input.maxDepth ?? room.maxDepth},
        coordinator_id = ${input.coordinatorId === undefined ? (room.coordinatorId ?? null) : input.coordinatorId},
        unmentioned_policy = ${input.unmentionedPolicy ?? room.unmentionedPolicy},
        default_member_id = ${
          input.defaultMemberId === undefined
            ? (room.defaultMemberId ?? null)
            : input.defaultMemberId
        },
        updated_at = ${at}
      WHERE room_id = ${room.id}
    `;
          return scheduledAttachments;
        }),
      )
      .pipe(Effect.mapError(asError("unavailable", "Could not update the room.")));
    if (discarded.length) yield* discardRoomAttachments(discarded, room.id);
    if (reset) yield* confirmStops(room.id);
    return yield* get(room.id);
  });

  const insertDelivery = Effect.fnUntraced(function* (input: {
    readonly roomId: RoomId;
    readonly member: RoomMember;
    readonly epoch: number;
    readonly fromSequence: number;
    readonly throughSequence: number;
    readonly sourceMessageIds: ReadonlyArray<string>;
    readonly depth: number;
    readonly createdAt: string;
  }) {
    const deliveryId = `delivery:${input.roomId}:${input.member.id}:${input.epoch}:${input.throughSequence}:${input.depth}`;
    yield* sql`
      INSERT INTO room_deliveries (
        delivery_id, room_id, member_id, generation, epoch, from_sequence, through_sequence,
        source_message_ids_json, depth, state, target_message_id, target_command_id,
        target_run_id, error, created_at, updated_at
      )
      VALUES (
        ${deliveryId}, ${input.roomId}, ${input.member.id}, ${input.member.generation},
        ${input.epoch}, ${input.fromSequence}, ${input.throughSequence},
        ${encodeJson(input.sourceMessageIds)}, ${input.depth}, 'pending',
        ${`message:${deliveryId}`}, ${`command:${deliveryId}`}, NULL, NULL,
        ${input.createdAt}, ${input.createdAt}
      )
      ON CONFLICT(delivery_id) DO NOTHING
    `;
    return deliveryId;
  });

  const validateReply = Effect.fnUntraced(function* (roomId: RoomId, replyTo?: RoomMessageId) {
    if (
      replyTo &&
      !(yield* sql`SELECT 1 FROM room_messages WHERE room_id=${roomId} AND message_id=${replyTo}`.pipe(
        Effect.mapError(asError("unavailable", "Could not read reply source.")),
      )).length
    ) {
      return yield* new RoomError({
        code: "invalid_request",
        message: "The reply source is missing from this room.",
      });
    }
  });

  const schedule = Effect.fn("RoomService.schedule")(
    function* (input: RoomScheduleInput) {
      const room = yield* get(input.roomId);
      if ("cancelId" in input) {
        const [pending] = yield* sql<{
          readonly attachments_json: string | null;
        }>`SELECT attachments_json FROM room_scheduled_messages WHERE room_id=${room.id} AND id=${input.cancelId}`;
        const removed =
          yield* sql`DELETE FROM room_scheduled_messages WHERE room_id=${room.id} AND id=${input.cancelId} RETURNING id`;
        if (!removed.length)
          return yield* new RoomError({
            code: "conflict",
            message: "This scheduled message is no longer pending.",
          });
        yield* discardRoomAttachments(
          pending?.attachments_json ? decodeAttachments(pending.attachments_json) : [],
          room.id,
        );
      } else {
        const attachments = input.attachments ?? [];
        if (input.text.trim() === "" && attachments.length === 0)
          return yield* new RoomError({
            code: "invalid_request",
            message: "Write a message or attach a file.",
          });
        if (room.status !== "active")
          return yield* new RoomError({
            code: "invalid_request",
            message: "Resume the room before scheduling a message.",
          });
        yield* validateReply(room.id, input.replyTo);
        // Claim at schedule time: a pending upload expires in 24 hours, and the file must
        // outlive that window so the message can still send its contents when it comes due.
        const { claimed, rollback } = yield* claimPostAttachments(room.id, attachments);
        const sendAt = DateTime.formatIso(
          DateTime.addDuration(DateTime.nowUnsafe(), input.halfHours * 1_800_000),
        );
        const id = yield* random.uuidV4();
        yield* sql`INSERT INTO room_scheduled_messages (id,room_id,text,reply_to,attachments_json,send_at) VALUES (${id},${room.id},${input.text},${input.replyTo ?? null},${claimed.attachments.length ? encodeAttachments(claimed.attachments) : null},${sendAt})`.pipe(
          Effect.mapError(asError("unavailable", "Could not schedule the room message.")),
          Effect.onError(() => rollback),
        );
      }
      return yield* detail(input.roomId);
    },
    Effect.mapError(mapInternalFailure("Could not update the scheduled message.")),
  );

  const claimPostAttachments = Effect.fn("RoomService.claimPostAttachments")(function* (
    roomId: RoomId,
    attachments: ReadonlyArray<ChatAttachment>,
  ) {
    const owner = toSafeThreadAttachmentSegment(roomId);
    for (const attachment of attachments) {
      if (
        !attachmentIsPendingUpload(attachment) &&
        (!owner || parseThreadSegmentFromAttachmentId(attachment.id) !== owner)
      ) {
        return yield* new RoomError({
          code: "invalid_request",
          message: `Attachment '${attachment.name}' does not belong to this room.`,
        });
      }
    }
    const claimed = yield* claimPendingAttachments({ threadId: roomId, attachments }).pipe(
      Effect.provide(attachmentContext),
      Effect.mapError(
        (cause) => new RoomError({ code: "invalid_request", message: cause.message, cause }),
      ),
    );
    return {
      claimed,
      rollback: releaseClaimedAttachments(claimed.claimedPaths).pipe(
        Effect.provide(attachmentContext),
        Effect.orDie,
      ),
    };
  });

  const post = Effect.fn("RoomService.post")(function* (
    input: RoomPostInput,
    scheduledId?: string,
  ) {
    const initial = yield* get(input.roomId);
    const attachments = input.attachments ?? [];
    if (input.text.trim() === "" && attachments.length === 0)
      return yield* new RoomError({
        code: "invalid_request",
        message: "Write a message or attach a file.",
      });
    if (initial.status !== "active" && initial.status !== "completed") {
      return yield* new RoomError({
        code: "invalid_request",
        message: `The room is ${initial.status}; resume it before sending.`,
      });
    }
    yield* validateReply(initial.id, input.replyTo);
    const epoch = input.startNewEpoch === true ? initial.epoch + 1 : initial.epoch;
    const turnsUsed =
      input.startNewEpoch ||
      (initial.status === "completed" && roomTurnLimitReached(initial.maxTurns, initial.turnsUsed))
        ? 0
        : initial.turnsUsed;
    const parsed = parseRoomMentions(input.text, toMentionMembers(initial), { kind: "human" });
    const lastSpeaker =
      initial.coordinatorId ?? (input.startNewEpoch ? undefined : initial.lastSpeakerMemberId);
    const routing = decideRoomRouting({
      sender: "human",
      status: "active",
      turnsUsed,
      maxTurns: initial.maxTurns,
      depth: 0,
      maxDepth: initial.maxDepth,
      mentionedIds: parsed.targets,
      mentionAll: parsed.mentionAll,
      unmentionedPolicy: input.replyTo ? "none" : initial.unmentionedPolicy,
      ...(initial.defaultMemberId === undefined
        ? {}
        : { defaultMemberId: initial.defaultMemberId }),
      ...(lastSpeaker ? { lastSpeakerMemberId: lastSpeaker } : {}),
      activeMemberIds: activeIds(initial),
      maxTargets: initial.maxTargets,
    });
    if (!routing.ok) {
      return yield* new RoomError({ code: "invalid_request", message: routing.reason });
    }
    const createdAt = now();
    const messageId = RoomMessageId.make(`room-message:${initial.id}:${initial.nextSequence}`);
    const sequence = initial.nextSequence;
    const targets = initial.members.filter((member) => routing.targets.includes(member.id));
    const { claimed, rollback } = yield* claimPostAttachments(initial.id, attachments);
    const discarded = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO room_messages (
              message_id, room_id, sequence, sender_json, text, attachments_json, source_thread_id, source_run_id,
              source_message_ids_json, depth, created_at
            )
            VALUES (
              ${messageId}, ${initial.id}, ${sequence}, ${encodeJson({ kind: "human" })},
              ${input.text}, ${claimed.attachments.length ? encodeAttachments(claimed.attachments) : null}, NULL, NULL, ${encodeJson(input.replyTo ? [input.replyTo] : [])}, 0, ${createdAt}
            )
          `;
          // Remove a scheduled message in the same transaction as publication to survive restarts.
          if (scheduledId) yield* sql`DELETE FROM room_scheduled_messages WHERE id=${scheduledId}`;
          const scheduledAttachments = input.startNewEpoch
            ? yield* resetEpoch(initial, createdAt)
            : [];
          yield* sql`
            UPDATE rooms SET
              next_sequence = ${sequence + 1},
              finish_requested_by = NULL,
              turns_used = ${turnsUsed},
              status = 'active',
              pause_reason = NULL,
              updated_at = ${createdAt}
            WHERE room_id = ${initial.id}
          `;
          for (const member of targets) {
            yield* insertDelivery({
              roomId: initial.id,
              member,
              epoch,
              fromSequence: input.startNewEpoch ? sequence - 1 : member.unreadFrom,
              throughSequence: sequence,
              sourceMessageIds: [messageId],
              depth: 1,
              createdAt,
            });
          }
          return scheduledAttachments;
        }),
      )
      .pipe(
        Effect.mapError(asError("unavailable", "Could not post the room message.")),
        Effect.onError(() => rollback),
      );
    if (discarded.length) yield* discardRoomAttachments(discarded, initial.id);
    if (input.startNewEpoch) yield* confirmStops(initial.id);
    return yield* get(initial.id);
  });

  const cancelPending = (roomId: RoomId, reason: string) =>
    sql`
      UPDATE room_deliveries SET state = 'cancelled', error = ${reason}, updated_at = ${now()}
      WHERE room_id = ${roomId} AND state IN ('pending','failed')
    `.pipe(Effect.mapError(mapInternalFailure("Could not cancel room deliveries.")));

  const pauseWithReason = (roomId: RoomId, reason: string) =>
    sql`
      UPDATE rooms SET status = 'paused', pause_reason = ${reason}, updated_at = ${now()}
      WHERE room_id = ${roomId}
    `;

  const recordSendFailure = Effect.fn("RoomService.recordSendFailure")(function* (
    roomId: RoomId,
    deliveryId: string,
    message: string,
  ) {
    yield* sql`
      UPDATE room_deliveries SET
        error = ${message},
        attempts = attempts + 1,
        state = CASE WHEN attempts + 1 >= 5 AND state='pending' THEN 'failed' ELSE state END,
        updated_at = ${now()}
      WHERE delivery_id = ${deliveryId} AND state IN ('pending','uncertain')
    `.pipe(Effect.orDie);
    const [failed] = yield* sql<{ readonly attempts: number }>`
      SELECT attempts FROM room_deliveries WHERE delivery_id = ${deliveryId}
    `.pipe(Effect.orElseSucceed(() => []));
    if (failed && failed.attempts >= 5) {
      yield* pauseWithReason(
        roomId,
        `A remote member could not be reached after 5 attempts: ${message}`,
      ).pipe(Effect.orDie);
    }
  });

  const { watchRemoteDelivery, recoverDeliveries } = yield* makeRoomRecovery({
    sql,
    requirePeers,
    serviceScope,
    roomLocks,
    changes,
    now,
    get,
    gateway,
    recordActivity,
    confirmStops,
    runTerminal: (input) => runTerminal(input),
    handleRemoteOperation: (turn, op) => handleRemoteOperation(turn, op),
  });
  const acceptDelivery = Effect.fnUntraced(function* (
    roomId: RoomId,
    member: RoomMember,
    delivery: DeliveryRow,
    result: { readonly runId: RunId; readonly messageId?: MessageId },
  ) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          UPDATE room_deliveries SET
            state = 'accepted', started_at=${now()}, envelope=NULL,
            target_run_id = ${result.runId},
            target_message_id = ${result.messageId ? `${delivery.delivery_id}:${result.messageId}` : delivery.target_message_id},
            error = NULL,
            attempts = 0,
            updated_at = ${now()}
          WHERE delivery_id = ${delivery.delivery_id} AND state IN ('uncertain','pending')
        `;
        yield* sql`
          UPDATE rooms SET turns_used = turns_used + 1, updated_at = ${now()}
          WHERE room_id = ${roomId}
        `;
      }),
    );
    if (member.environmentId !== undefined) {
      yield* watchRemoteDelivery({
        roomId,
        member,
        deliveryId: delivery.delivery_id,
        runId: result.runId,
      }).pipe(Effect.forkIn(serviceScope));
    }
  });
  const drainLocked = Effect.fnUntraced(function* (roomId: RoomId) {
    const due = yield* sql<{
      id: string;
      text: string;
      attachments_json: string | null;
      reply_to: string | null;
    }>`SELECT s.id,s.text,s.reply_to,s.attachments_json FROM room_scheduled_messages s JOIN rooms r USING(room_id)
      WHERE s.room_id=${roomId} AND r.status='active' AND s.failed=0 AND s.send_at<=${now()} ORDER BY s.send_at,s.id LIMIT 10`;
    for (const item of due) {
      yield* post(
        {
          roomId,
          text: item.text,
          replyTo: item.reply_to ? RoomMessageId.make(item.reply_to) : undefined,
          attachments: item.attachments_json ? decodeAttachments(item.attachments_json) : [],
        },
        item.id,
      ).pipe(
        Effect.catchIf(
          (error) => error.code === "invalid_request",
          () =>
            sql`UPDATE room_scheduled_messages SET failed=1 WHERE id=${item.id}`.pipe(
              Effect.asVoid,
            ),
        ),
      );
      yield* PubSub.publish(changes, roomId);
    }
    const attempted = new Set<string>();
    for (let pass = 0; pass < ROOM_MAX_MEMBERS; pass += 1) {
      const room = yield* get(roomId).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Reading a room before delivery failed", { roomId, cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
      if (room === null || room.status !== "active") return;

      const pending = yield* sql<DeliveryRow>`
        SELECT * FROM room_deliveries
        WHERE room_id = ${roomId} AND state IN ('pending','uncertain')
        ORDER BY state='uncertain' DESC,through_sequence, delivery_id
      `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<DeliveryRow>));
      if (
        roomTurnLimitReached(room.maxTurns, room.turnsUsed) &&
        !pending.some((row) => row.state === "uncertain")
      ) {
        if (
          pending.length ||
          !(yield* sql`SELECT 1 FROM room_deliveries WHERE room_id=${roomId} AND state='accepted' LIMIT 1`)
            .length
        )
          yield* pauseWithReason(roomId, "Autonomous turn budget exhausted.");
        return;
      }
      let sent = false;
      let extraUncertain = 0;
      const roomStillActive = () =>
        sql<Pick<RoomRow, "status">>`SELECT status FROM rooms WHERE room_id=${roomId}`.pipe(
          Effect.map(([current]) => current?.status === "active"),
        );
      for (const delivery of pending) {
        if (attempted.has(delivery.member_id)) continue;
        const member = room.members.find((candidate) => candidate.id === delivery.member_id);
        if (
          member === undefined ||
          member.status !== "active" ||
          delivery.epoch !== room.epoch ||
          member.generation !== Number(delivery.generation)
        ) {
          yield* sql`
            UPDATE room_deliveries SET state = 'cancelled', updated_at = ${now()}
            WHERE delivery_id = ${delivery.delivery_id}
          `;
          continue;
        }
        attempted.add(delivery.member_id);
        // Batch reports only after parallel workers settle. Direct human requests stay actionable.
        if (
          delivery.member_id === room.coordinatorId &&
          delivery.depth > 1 &&
          delivery.state === "pending" &&
          !pending.some((row) => row.member_id === room.coordinatorId && row.depth === 1) &&
          (yield* sql`SELECT 1 FROM room_deliveries WHERE room_id=${roomId} AND member_id<>${room.coordinatorId}
            AND epoch=${room.epoch} AND state IN ('pending','accepted','uncertain') LIMIT 1`).length
        )
          continue;
        // One drain per member at a time; later messages wait for this turn to finish.
        const accepted = yield* sql<{ readonly one: number }>`
          SELECT 1 AS one FROM room_deliveries
          WHERE room_id = ${roomId} AND member_id = ${member.id} AND state IN ('accepted','stopping','interrupting')
          LIMIT 1
        `.pipe(Effect.orElseSucceed(() => []));
        if (accepted.length > 0) continue;
        const failedRead = (cause: { message: string }) =>
          recordSendFailure(roomId, delivery.delivery_id, cause.message).pipe(
            Effect.as(false as const),
          );
        if (member.environmentId && delivery.state === "uncertain") {
          const found = yield* requirePeers.pipe(
            Effect.flatMap((client) =>
              lookupRemoteDelivery(client, member.environmentId!, member, delivery.delivery_id),
            ),
            Effect.catch(failedRead),
          );
          if (found === false) {
            if (!(yield* roomStillActive())) return;
            continue;
          }
          if (found) {
            yield* acceptDelivery(roomId, member, delivery, found);
            sent = true;
            break;
          }
        }
        // Each unconfirmed send reserves one turn until its receipt is reconciled.
        if (
          room.maxTurns > 0 &&
          room.turnsUsed +
            pending.filter((row) => row.state === "uncertain" && row !== delivery).length +
            extraUncertain >=
            room.maxTurns
        )
          continue;
        const idle =
          member.environmentId === undefined
            ? yield* gateway.isThreadIdle(member.threadId).pipe(Effect.orElseSucceed(() => false))
            : yield* remoteThreadStatus(member.environmentId, member.threadId, member.role).pipe(
                Effect.catch((cause) => failedRead(cause).pipe(Effect.as(null))),
              );
        if (idle === null) {
          if (!(yield* roomStillActive())) return;
          continue;
        }
        if (!idle) continue;
        // Freeze the batch before sending. A retry must keep its original upper bound and id.
        if (delivery.attempts === 0 && delivery.error === null && delivery.envelope === null) {
          const candidates = pending.filter(
            (row) =>
              row.member_id === member.id &&
              row.epoch === room.epoch &&
              row.generation === member.generation,
          );
          const last = candidates.at(-1)!.through_sequence;
          const range =
            last === delivery.through_sequence
              ? []
              : yield* sql<MessageRow>`
            SELECT * FROM room_messages WHERE room_id=${roomId}
            AND sequence BETWEEN ${delivery.through_sequence} AND ${last} ORDER BY sequence LIMIT 256`;
          const fits = range.length ? lastFittingSequence(range.map(decodeMessage)) : last;
          const batch = pending.filter(
            (row) =>
              row.member_id === member.id &&
              row.generation === member.generation &&
              row.epoch === room.epoch &&
              row.through_sequence <= fits &&
              row.envelope === null &&
              row.attempts === 0 &&
              row.error === null,
          );
          if (batch.length > 1) {
            const upper = Math.max(...batch.map((row) => row.through_sequence));
            const depth = Math.max(...batch.map((row) => row.depth));
            yield* sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`UPDATE room_receipts SET delivery_id=${delivery.delivery_id} WHERE delivery_id IN ${sql.in(batch.map((row) => row.delivery_id))}`;
                yield* sql`DELETE FROM room_deliveries WHERE member_id=${member.id} AND delivery_id<>${delivery.delivery_id} AND generation=${member.generation} AND epoch=${room.epoch} AND state='pending' AND attempts=0 AND error IS NULL AND envelope IS NULL AND through_sequence<=${upper}`;
                yield* sql`UPDATE room_deliveries SET through_sequence=${upper},depth=${depth},source_message_ids_json=${encodeJson(batch.flatMap((row) => decodeSources(row.source_message_ids_json)))} WHERE delivery_id=${delivery.delivery_id}`;
              }),
            );
          }
        }
        const [frozen] =
          yield* sql<DeliveryRow>`SELECT * FROM room_deliveries WHERE delivery_id=${delivery.delivery_id} AND state IN ('pending','uncertain')`;
        if (!frozen) continue;
        const unreadRows = yield* sql<MessageRow>`
          SELECT * FROM room_messages
          WHERE room_id = ${roomId} AND sequence > ${member.unreadFrom}
            AND sequence <= ${frozen.through_sequence}
          ORDER BY sequence DESC LIMIT 256
        `;
        const messages = [...unreadRows].reverse().map(decodeMessage);
        if (messages.length === 0) {
          yield* sql`
            UPDATE room_deliveries SET state = 'cancelled', error = 'No unread messages.',
              updated_at = ${now()}
            WHERE delivery_id = ${delivery.delivery_id}
          `;
          continue;
        }
        const envelope =
          frozen.envelope ??
          formatRoomEnvelope({
            recheck: !!frozen.recheck,
            room,
            member,
            members: room.members,
            triggers: new Set(decodeSources(frozen.source_message_ids_json)),
            messages,
          });
        const attachments = messages.flatMap((message) => message.attachments ?? []);
        const remoteNotice =
          member.environmentId !== undefined && attachments.length > 0
            ? `\n\nAttachments are named below, but this text-only handoff cannot read their contents:\n${attachmentNotice(attachments)}`
            : "";
        let result: { readonly runId: RunId; readonly messageId?: MessageId } | null = null;
        if (member.environmentId === undefined) {
          result = yield* gateway
            .sendEnvelope({
              projectId: ProjectId.make(room.projectId),
              threadId: member.threadId,
              messageId: MessageId.make(delivery.target_message_id),
              commandId: CommandId.make(delivery.target_command_id),
              text: envelope,
              attachments,
            })
            .pipe(
              Effect.catch((cause) =>
                recordSendFailure(roomId, delivery.delivery_id, cause.message).pipe(
                  Effect.as(null),
                ),
              ),
            );
        } else {
          const client = yield* requirePeers;
          yield* sql`UPDATE room_deliveries SET state='uncertain',envelope=${envelope},updated_at=${now()} WHERE delivery_id=${delivery.delivery_id}`;
          if (delivery.state !== "uncertain") extraUncertain += 1;
          result = yield* client
            .call({
              environmentId: member.environmentId,
              tool: "t3_thread_send",
              arguments: {
                environmentId: member.environmentId,
                threadId: member.threadId,
                message: envelope + remoteNotice,
                mode: "queue",
                clientRequestId: delivery.delivery_id,
              },
              limits: {
                runtimeMode: member.role.runtimeMode,
                interactionMode: member.role.interactionMode,
              },
              success: OrchestratorMcpThreadSendResult,
            })
            .pipe(
              Effect.map((sent) => ({ runId: sent.runId, messageId: sent.messageId })),
              Effect.catch((cause) =>
                recordSendFailure(roomId, delivery.delivery_id, cause.message).pipe(
                  Effect.as(null),
                ),
              ),
            );
        }
        if (result === null) {
          if (!(yield* roomStillActive())) return;
          continue;
        }
        yield* acceptDelivery(roomId, member, delivery, result);
        sent = true;
        break;
      }
      if (!sent) return;
    }
  });

  const drain = (roomId: RoomId): Effect.Effect<void, never> =>
    roomLocks.withLock(roomId, drainLocked(roomId)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Room delivery drain failed", { roomId, cause }),
      ),
      Effect.asVoid,
    );

  const runTerminal = Effect.fn("RoomService.runTerminal")(function* (input: RoomTerminalInput) {
    const candidates = yield* sql<DeliveryRow>`
      SELECT d.* FROM room_deliveries d JOIN room_members m USING(member_id)
      WHERE m.thread_id=${input.threadId} AND ${input.deliveryId === undefined ? sql`m.environment_id IS NULL` : sql`d.delivery_id=${input.deliveryId}`}
      AND (target_run_id = ${input.runId}
         OR (target_run_id IS NULL AND target_message_id = ${input.userMessageId}))
      ORDER BY d.created_at DESC LIMIT 1
    `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<DeliveryRow>));
    const candidate = candidates[0];
    if (!candidate) return;
    const roomId = RoomId.make(candidate.room_id);
    yield* roomLocks.withLock(
      roomId,
      Effect.gen(function* () {
        const [delivery] =
          yield* sql<DeliveryRow>`SELECT * FROM room_deliveries WHERE delivery_id=${candidate.delivery_id}`.pipe(
            Effect.orDie,
          );
        if (delivery?.outcome === "finishing") {
          const final =
            input.status !== "completed"
              ? ""
              : input.finalText !== undefined
                ? input.finalText
                : yield* gateway
                    .finalAssistantText(input.threadId, input.runId)
                    .pipe(Effect.orElseSucceed(() => undefined));
          if (final === undefined) return;
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                if (final?.trim() && final.trim() !== "[[NO_REPLY]]")
                  yield* sql`UPDATE room_messages SET
                  text=CASE WHEN length(trim(finish_summary))<length(trim(${final})) THEN ${final} ELSE finish_summary END,
                  final_answer=CASE WHEN length(trim(finish_summary))>=length(trim(${final})) AND instr(finish_summary,trim(${final}))=0 THEN ${final} ELSE NULL END
                  WHERE room_id=${roomId} AND source_run_id=${input.runId} AND source_thread_id=${input.threadId} AND finish_summary IS NOT NULL
              AND EXISTS(SELECT 1 FROM room_members m JOIN rooms r USING(room_id) WHERE m.member_id=${delivery.member_id} AND m.generation=${delivery.generation} AND r.epoch=${delivery.epoch} AND r.status IN ('active','completed','paused'))`;
                yield* sql`UPDATE room_deliveries SET outcome=${input.status},updated_at=${now()} WHERE delivery_id=${delivery.delivery_id}`;
              }),
            )
            .pipe(Effect.orDie);
          return;
        }
        if (delivery?.state === "interrupting" || delivery?.state === "stopping") {
          yield* settleStop(delivery.delivery_id).pipe(Effect.orDie);
          yield* sql`UPDATE rooms SET status=CASE WHEN status='archiving' THEN 'archived' ELSE 'stopped' END,updated_at=${now()}
            WHERE room_id=${roomId} AND status IN ('stopping','archiving')
            AND NOT EXISTS (SELECT 1 FROM room_deliveries WHERE room_id=${roomId} AND state IN ('stopping','interrupting'))`.pipe(
            Effect.orDie,
          );
          return;
        }
        if (
          delivery === undefined ||
          (delivery.state !== "accepted" && delivery.state !== "pending")
        ) {
          return;
        }
        const room = yield* get(RoomId.make(delivery.room_id)).pipe(
          Effect.orElseSucceed(() => null),
        );
        if (room === null) return;
        const member = room.members.find((candidate) => candidate.id === delivery.member_id);
        if (member === undefined) return;
        if (
          room.status === "stopping" ||
          room.status === "stopped" ||
          room.status === "archived" ||
          member.status !== "active" ||
          room.epoch !== delivery.epoch ||
          room.status === "completed" ||
          member.generation !== delivery.generation
        ) {
          yield* sql`
        UPDATE room_deliveries SET state = 'cancelled', updated_at = ${now()}
        WHERE delivery_id = ${delivery.delivery_id}
      `.pipe(Effect.orDie);
          return;
        }
        const finalText =
          input.status !== "completed"
            ? ""
            : input.finalText !== undefined
              ? input.finalText
              : yield* gateway
                  .finalAssistantText(member.threadId, input.runId)
                  .pipe(Effect.orElseSucceed(() => undefined));
        if (finalText === undefined) return;
        if (finalText === null) {
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`UPDATE room_members SET status='muted',generation=generation+1 WHERE member_id=${member.id}`;
                if (member.id === room.coordinatorId) yield* cancelRequests(room.id);
                yield* sql`UPDATE rooms SET coordinator_id=NULL WHERE room_id=${room.id} AND coordinator_id=${member.id}`;
                yield* sql`UPDATE room_deliveries SET state='cancelled' WHERE member_id=${member.id} AND state IN ('pending','accepted','failed')`;
              }),
            )
            .pipe(Effect.orDie);
          return;
        }
        const noReply = finalText.trim() === "[[NO_REPLY]]";
        const createdAt = now();
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const already = yield* sql`
            SELECT 1 FROM room_publications
            WHERE room_id = ${room.id} AND source_run_id = ${input.runId}
          `;
              if (already.length > 0) {
                yield* sql`
              UPDATE room_deliveries SET state = 'completed', updated_at = ${createdAt}
              WHERE delivery_id = ${delivery.delivery_id}
            `;
                return;
              }
              if (input.status !== "completed") {
                yield* sql`UPDATE room_activities SET status=${input.status === "failed" ? "failed" : "interrupted"}
                  WHERE delivery_id=${delivery.delivery_id} AND status='running'`;
              }
              if (input.finalItemId !== undefined) {
                yield* sql`DELETE FROM room_activities WHERE delivery_id=${delivery.delivery_id} AND item_id=${input.finalItemId} AND kind='message'`;
              } else if (finalText.trim()) {
                yield* sql`DELETE FROM room_activities WHERE id=(
                  SELECT id FROM room_activities WHERE delivery_id=${delivery.delivery_id} AND kind='message' ORDER BY id DESC LIMIT 1
                ) AND text=${roomActivityPreview(finalText.trim())}`;
              }
              let waiting = false;
              let publicMessageId = "no-reply";
              const consumed = delivery.through_sequence;
              if (!noReply) {
                const messageId = `room-message:${room.id}:${room.nextSequence}`;
                publicMessageId = messageId;

                const text =
                  finalText.trim() === ""
                    ? `${member.role.name} could not produce a response (${input.status}).`
                    : finalText;
                const sender =
                  finalText.trim() === ""
                    ? { kind: "system" as const }
                    : {
                        kind: "agent" as const,
                        memberId: member.id,
                        memberName: member.role.name,
                        roleName: member.role.name,
                        generation: delivery.generation,
                      };
                yield* sql`
              INSERT INTO room_messages (
                message_id, room_id, sequence, sender_json, text, source_thread_id, source_run_id,
                source_message_ids_json, depth, created_at
              )
              VALUES (
                ${messageId}, ${room.id}, ${room.nextSequence}, ${encodeJson(sender)},
                ${text}, ${member.threadId}, ${input.runId}, ${delivery.source_message_ids_json},
                ${delivery.depth}, ${createdAt}
              )
            `;
                yield* sql`
              UPDATE rooms SET
                next_sequence = ${room.nextSequence + 1},
                last_speaker_member_id = ${
                  finalText.trim() === "" ? (room.lastSpeakerMemberId ?? null) : member.id
                },
                updated_at = ${createdAt}
              WHERE room_id = ${room.id}
            `;
                if (
                  (finalText.trim() !== "" || !!room.coordinatorId) &&
                  (room.status === "active" || room.status === "paused")
                ) {
                  const signal = roomCoordinationSignal(finalText);
                  const parsed = parseRoomMentions(finalText, toMentionMembers(room), {
                    kind: "agent",
                    memberId: member.id,
                  });
                  const fresh = yield* get(room.id);
                  const reporting = fresh.coordinatorId && fresh.coordinatorId !== member.id;
                  const superseded =
                    !reporting &&
                    (yield* sql`
                    SELECT 1 FROM room_deliveries d JOIN json_each(d.source_message_ids_json) s
                    JOIN room_messages m ON m.message_id=s.value
                    WHERE d.room_id=${room.id} AND d.member_id=${member.id} AND d.epoch=${room.epoch}
                    AND d.state='pending' AND m.sequence>${consumed} AND json_extract(m.sender_json,'$.kind')='human' LIMIT 1`)
                      .length > 0;
                  waiting = signal === "wait" && !superseded && member.id === fresh.coordinatorId;
                  // Queued reports remain in public history and unread context for the next human turn.
                  if (waiting)
                    yield* sql`UPDATE room_deliveries SET state='completed',outcome='ignored',updated_at=${createdAt}
                    WHERE room_id=${room.id} AND member_id=${member.id} AND epoch=${room.epoch}
                    AND state='pending' AND depth>1 AND attempts=0 AND envelope IS NULL`;
                  const awaitingHuman =
                    reporting &&
                    (yield* sql`SELECT 1 FROM room_deliveries
                    WHERE room_id=${room.id} AND member_id=${fresh.coordinatorId} AND epoch=${room.epoch}
                    AND outcome='waiting' AND through_sequence >= (SELECT COALESCE(MAX(sequence),0) FROM room_messages
                      WHERE room_id=${room.id} AND json_extract(sender_json,'$.kind')='human') LIMIT 1`)
                      .length > 0;
                  const exhausted = roomTurnLimitReached(fresh.maxTurns, fresh.turnsUsed);
                  const depthLimit = delivery.depth >= fresh.maxDepth;
                  const routing = decideRoomRouting({
                    sender: "member",
                    status: "active",
                    turnsUsed: exhausted ? 0 : fresh.turnsUsed,
                    maxTurns: fresh.maxTurns,
                    depth: depthLimit ? 0 : delivery.depth,
                    maxDepth: fresh.maxDepth,
                    mentionedIds:
                      reporting && fresh.coordinatorId
                        ? awaitingHuman
                          ? []
                          : [fresh.coordinatorId]
                        : superseded || signal === "wait"
                          ? []
                          : parsed.targets,
                    mentionAll: parsed.mentionAll,
                    unmentionedPolicy: fresh.unmentionedPolicy,
                    activeMemberIds: activeIds(fresh),
                    maxTargets: fresh.maxTargets,
                  });
                  const sent = new Map<string, string>();
                  const duplicates = new Map<string, string>();
                  if (routing.ok) {
                    if (routing.targets.length && (exhausted || depthLimit))
                      yield* pauseWithReason(
                        room.id,
                        exhausted
                          ? "Autonomous turn budget exhausted."
                          : "Relay depth limit exhausted.",
                      );
                    for (const targetId of routing.targets) {
                      const target = fresh.members.find((candidate) => candidate.id === targetId);
                      if (target === undefined || target.status !== "active") continue;
                      if (!reporting) {
                        const open = yield* sql<{
                          text: string;
                          delivery_id: string;
                        }>`SELECT m.text,d.delivery_id FROM room_deliveries d
                          JOIN json_each(d.source_message_ids_json) s JOIN room_messages m ON m.message_id=s.value
                          WHERE d.room_id=${room.id} AND d.epoch=${fresh.epoch} AND d.member_id=${target.id}
                          AND d.state IN ('pending','accepted','uncertain') AND m.source_thread_id=${member.threadId}`;
                        const tasks = assignmentLines(finalText, target.role.handle);
                        for (const row of open)
                          for (const task of assignmentLines(row.text, target.role.handle))
                            duplicates.set(target.role.handle + ":" + task, row.delivery_id);
                        if (
                          tasks.length &&
                          tasks.every((task) => duplicates.has(target.role.handle + ":" + task))
                        )
                          continue;
                      }
                      const dispatched = yield* insertDelivery({
                        roomId: room.id,
                        member: target,
                        epoch: fresh.epoch,
                        fromSequence: target.unreadFrom,
                        throughSequence: room.nextSequence,
                        sourceMessageIds: [messageId],
                        depth: routing.nextDepth,
                        createdAt,
                      });
                      sent.set(target.role.handle, dispatched);
                    }
                  }
                  if (fresh.coordinatorId === member.id && !superseded) {
                    for (const { handle, task } of declinedRoomRequests(finalText))
                      yield* sql`UPDATE room_receipts SET disposition='declined' WHERE disposition='requested' AND handle=${handle} AND task=${task} AND message_id IN (SELECT message_id FROM room_messages WHERE room_id=${room.id} AND sequence<=${consumed})`;
                  }
                  let unresolved = false;
                  for (const [ordinal, { kind, handle, task }] of roomDirectives(
                    finalText,
                  ).entries()) {
                    const key = handle + ":" + task;
                    const duplicate = duplicates.get(key);
                    const valid =
                      task &&
                      !(
                        kind === "request" &&
                        fresh.members.some(
                          (m) => m.id === fresh.coordinatorId && m.role.handle === handle,
                        )
                      ) &&
                      fresh.members.some(
                        (m) =>
                          m.id !== member.id && m.status === "active" && m.role.handle === handle,
                      );
                    const id =
                      valid && !reporting && kind === "assign"
                        ? (duplicate ?? sent.get(handle))
                        : undefined;
                    const disposition = !valid
                      ? "invalid"
                      : kind === "request"
                        ? reporting
                          ? "requested"
                          : "ignored"
                        : reporting
                          ? "ignored"
                          : superseded || signal === "wait"
                            ? "superseded"
                            : duplicate
                              ? "duplicate"
                              : id
                                ? "dispatched"
                                : "undelivered";
                    if (disposition === "invalid" || disposition === "undelivered")
                      unresolved = true;
                    yield* sql`INSERT INTO room_receipts(message_id,ordinal,handle,task,disposition,delivery_id) VALUES(${messageId},${ordinal},${handle},${task},${disposition},${id ?? null})`;
                    if (id) {
                      duplicates.set(key, id);
                      yield* sql`UPDATE room_receipts SET disposition='dispatched',delivery_id=${id} WHERE disposition='requested' AND handle=${handle} AND task=${task}
                        AND message_id IN (SELECT message_id FROM room_messages WHERE room_id=${room.id} AND sequence<=${consumed})`;
                    }
                  }
                  if (
                    fresh.coordinatorId === member.id &&
                    input.status === "completed" &&
                    room.status === "active" &&
                    !exhausted &&
                    !depthLimit &&
                    !superseded &&
                    !delivery.recheck &&
                    !sent.size &&
                    (!declinedRoomRequests(finalText).length ||
                      unresolved ||
                      signal === "continue") &&
                    (unresolved || delivery.depth > 1 || signal === "continue") &&
                    signal !== "wait" &&
                    !(yield* sql`SELECT 1 FROM room_deliveries WHERE room_id=${room.id} AND delivery_id<>${delivery.delivery_id} AND
                       (state IN ('pending','uncertain','accepted','failed','interrupting','stopping') OR (recheck=1 AND through_sequence>=(SELECT COALESCE(MAX(sequence),0) FROM room_messages WHERE room_id=${room.id} AND json_extract(sender_json,'$.kind')='human'))) LIMIT 1`)
                      .length
                  ) {
                    const check = yield* insertDelivery({
                      roomId: room.id,
                      member,
                      epoch: room.epoch,
                      fromSequence: consumed,
                      throughSequence: room.nextSequence,
                      sourceMessageIds: [messageId],
                      depth: delivery.depth + 1,
                      createdAt,
                    });
                    yield* sql`UPDATE room_deliveries SET recheck=1 WHERE delivery_id=${check}`;
                  }
                }
              }
              yield* sql`
            UPDATE room_members SET unread_from = MAX(unread_from, ${consumed})
            WHERE member_id = ${member.id} AND generation = ${delivery.generation}
          `;
              yield* sql`
            INSERT INTO room_publications (room_id, source_run_id, message_id, created_at)
            VALUES (${room.id}, ${input.runId}, ${publicMessageId}, ${createdAt})
          `;
              yield* sql`
            UPDATE room_deliveries SET state = 'completed', outcome=${noReply ? "silent" : waiting ? "waiting" : input.status}, target_run_id = ${input.runId},
              updated_at = ${createdAt}
            WHERE delivery_id = ${delivery.delivery_id}
          `;
            }),
          )
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Publishing a room response failed", {
                roomId: room.id,
                runId: input.runId,
                cause,
              }),
            ),
          );
      }),
    );
    yield* drain(roomId);
    yield* PubSub.publish(changes, roomId);
  });

  const addMember = Effect.fn("RoomService.addMember")(function* (input: {
    readonly roomId: RoomId;
    readonly roleId: string;
    readonly environmentId?: EnvironmentId;
    readonly projectId?: string;
    readonly name?: string;
    readonly handle?: string;
  }) {
    const room = yield* get(input.roomId);
    if (room.status === "archived") {
      return yield* new RoomError({ code: "invalid_request", message: "The room is archived." });
    }
    const role = yield* roles.snapshot(RoomRoleId.make(input.roleId));
    if (role === null) {
      return yield* new RoomError({ code: "not_found", message: "The role was not found." });
    }
    const roleSnapshot: RoomRoleSnapshot = {
      ...snapshotOfRole(role),
      name: input.name ?? role.name,
      handle: input.handle ?? role.handle,
    };
    if (
      room.members.some(
        (member) => member.status !== "removed" && member.role.handle === roleSnapshot.handle,
      )
    ) {
      return yield* new RoomError({
        code: "conflict",
        message: `The handle @${roleSnapshot.handle} is already used in this room.`,
      });
    }
    if (room.members.filter((member) => member.status !== "removed").length >= ROOM_MAX_MEMBERS) {
      return yield* new RoomError({
        code: "limit_exceeded",
        message: `A room may have at most ${ROOM_MAX_MEMBERS} members.`,
      });
    }
    const index = room.members.length;
    if (input.environmentId !== undefined) {
      if (input.projectId === undefined) {
        return yield* new RoomError({
          code: "invalid_request",
          message: "A remote member needs its linked projectId.",
        });
      }
      yield* createRemoteMember({
        room,
        role: roleSnapshot,
        environmentId: input.environmentId,
        projectId: ProjectId.make(input.projectId),
        index,
        createdAt: now(),
      });
    } else {
      yield* insertMember(
        room.id,
        ProjectId.make(room.projectId),
        roleSnapshot,
        index,
        now(),
        roomWorkspace(room),
      );
    }
    return yield* get(room.id);
  });

  const memberAction = Effect.fn("RoomService.memberAction")(function* (
    input: RoomMemberActionInput,
  ) {
    const room = yield* get(input.roomId);
    const member = room.members.find((candidate) => candidate.id === input.memberId);
    if (member === undefined) {
      return yield* new RoomError({ code: "not_found", message: "Member not found." });
    }
    const at = now();
    const takeOver = input.action === "takeover";
    const active = input.action === "resume" || input.action === "unmute";
    if (member.status === "removed")
      return yield* new RoomError({
        code: "invalid_request",
        message: "Add a new member to rejoin.",
      });
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          if (!active) {
            yield* sql`UPDATE room_deliveries SET
              state=CASE WHEN (state IN ('accepted','uncertain') OR outcome='finishing') AND ${takeOver ? 0 : 1}=1 THEN 'stopping' ELSE 'cancelled' END,
              outcome=CASE WHEN outcome='finishing' THEN NULL ELSE outcome END,
              envelope=NULL,
              updated_at=${at}
              WHERE member_id=${member.id} AND (state IN ('pending','failed','accepted','uncertain') OR outcome='finishing')`;
          }
          yield* sql`UPDATE room_members SET status=${active ? "active" : input.action === "remove" ? "removed" : "muted"},generation=generation+${active ? 0 : 1} WHERE member_id=${member.id}`;
          if (!active && member.id === room.coordinatorId) {
            yield* cancelRequests(room.id);
            yield* sql`UPDATE rooms SET coordinator_id=NULL WHERE room_id=${room.id}`;
          }
          yield* sql`UPDATE rooms SET updated_at=${at} WHERE room_id=${room.id}`;
        }),
      )
      .pipe(Effect.mapError(mapInternalFailure("Could not update the room member.")));
    if (!active && !takeOver) yield* confirmStops(room.id);
    return yield* get(room.id);
  });

  const lifecycle = Effect.fn("RoomService.lifecycle")(function* (input: RoomLifecycleInput) {
    const room = yield* get(input.roomId);
    const at = now();
    if (room.status === "stopping")
      return yield* new RoomError({ code: "conflict", message: "Waiting for stop confirmation." });
    if (input.action === "archive" || input.action === "restore") {
      const result = yield* (
        input.action === "restore"
          ? sql`UPDATE rooms SET status=COALESCE(archived_status,'paused'), archived_status=NULL, updated_at=${at}
          WHERE room_id=${room.id} AND status='archived' RETURNING room_id`
          : sql`UPDATE rooms SET archived_status=status, status='archived', updated_at=${at}
          WHERE room_id=${room.id} AND status NOT IN ('archived','archiving','stopping') AND NOT (${roomBusy(sql)}) RETURNING room_id`
      ).pipe(Effect.mapError(mapInternalFailure("Could not change the room archive.")));
      if (!result.length)
        return yield* new RoomError({
          code: "conflict",
          message: "Room state changed or work is pending. Refresh and try again.",
        });
      return yield* get(room.id);
    }
    if (room.status === "archived")
      return yield* new RoomError({ code: "conflict", message: "Restore the room first." });
    if (input.action === "resume") {
      yield* sql`
        UPDATE rooms SET turns_used=CASE WHEN max_turns>0 AND turns_used>=max_turns THEN 0 ELSE turns_used END, status = 'active', pause_reason = NULL, finish_requested_by = NULL,
          updated_at = ${at}
        WHERE room_id = ${room.id}
      `.pipe(Effect.mapError(mapInternalFailure("Could not resume the room.")));
      yield* sql`
        UPDATE room_deliveries SET state = CASE WHEN state='failed' THEN 'pending' ELSE state END, attempts = 0, updated_at = ${at}
        WHERE room_id = ${room.id} AND state IN ('failed','uncertain') AND epoch=${room.epoch}
      `.pipe(Effect.mapError(mapInternalFailure("Could not retry failed room deliveries.")));
    } else if (input.action === "pause") {
      yield* sql`
        UPDATE rooms SET status = 'paused', pause_reason = ${input.reason ?? "Paused by user"},
          updated_at = ${at}
        WHERE room_id = ${room.id}
      `.pipe(Effect.mapError(mapInternalFailure("Could not pause the room.")));
    } else {
      const discarded = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            if (input.action === "interrupt") {
              // A later wake must not redeliver a cancelled task as unread input.
              yield* sql`UPDATE room_members SET unread_from=MAX(unread_from, COALESCE((
                SELECT MAX(d.through_sequence) FROM room_deliveries d
                WHERE d.room_id=${room.id} AND d.member_id=room_members.member_id
                  AND d.state IN ('pending','uncertain','accepted')
              ),unread_from)) WHERE room_id=${room.id}`;
              yield* cancelPending(room.id, "Interrupted by user");
              yield* cancelRequests(room.id);
              yield* sql`UPDATE room_activities SET status='interrupted' WHERE room_id=${room.id} AND status='running'
                AND delivery_id IN (SELECT delivery_id FROM room_deliveries WHERE room_id=${room.id} AND state='accepted')`;
              yield* sql`UPDATE room_deliveries SET state='interrupting',outcome=CASE WHEN outcome='finishing' THEN NULL ELSE outcome END,envelope=NULL,updated_at=${at}
                WHERE room_id=${room.id} AND (state IN ('accepted','uncertain') OR outcome='finishing')`;
              return [] as ReadonlyArray<ChatAttachment>;
            }
            const scheduledAttachments = yield* collectScheduledAttachments(room.id);
            yield* sql`DELETE FROM room_scheduled_messages WHERE room_id=${room.id}`;
            yield* cancelPending(room.id, "The room was stopped.");
            yield* cancelRequests(room.id);
            yield* sql`UPDATE room_deliveries SET state='stopping',outcome=CASE WHEN outcome='finishing' THEN NULL ELSE outcome END,envelope=NULL,updated_at=${at}
              WHERE room_id=${room.id} AND (state IN ('accepted','uncertain') OR outcome='finishing')`;
            yield* sql`UPDATE rooms SET status='stopping',pause_reason=${input.reason ?? "Stopped by user"},updated_at=${at} WHERE room_id=${room.id}`;
            return scheduledAttachments;
          }),
        )
        .pipe(Effect.mapError(mapInternalFailure("Could not stop the room.")));
      if (discarded.length) yield* discardRoomAttachments(discarded, room.id);
      yield* confirmStops(room.id);
    }
    return yield* get(room.id);
  });

  const remove = Effect.fn("RoomService.remove")(function* (roomId: RoomId) {
    const room = yield* get(roomId);
    const localMembers = room.members.filter((member) => member.environmentId === undefined);
    const activeRemoteDeliveries = yield* sql<{ readonly delivery_id: string }>`
      SELECT d.delivery_id FROM room_deliveries d
      JOIN room_members m ON m.member_id = d.member_id
      WHERE d.room_id = ${roomId} AND m.environment_id IS NOT NULL
        AND (d.state IN ('accepted','uncertain','stopping','interrupting') OR d.outcome = 'finishing')
      LIMIT 1
    `.pipe(Effect.mapError(asError("unavailable", "Could not read the room deliveries.")));
    if (activeRemoteDeliveries.length > 0) {
      const at = now();
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE room_deliveries SET
              state=CASE WHEN state='interrupting' THEN 'interrupting' ELSE 'stopping' END,
              outcome=CASE WHEN outcome='finishing' THEN NULL ELSE outcome END,
              envelope=NULL,
              updated_at=${at}
              WHERE room_id=${roomId}
                AND member_id IN (SELECT member_id FROM room_members WHERE room_id=${roomId} AND environment_id IS NOT NULL)
                AND (state IN ('accepted','uncertain','stopping','interrupting') OR outcome='finishing')`;
            yield* sql`UPDATE rooms SET status='stopping', pause_reason='Deleting room', updated_at=${at}
              WHERE room_id=${roomId} AND status NOT IN ('stopping','archiving')`;
          }),
        )
        .pipe(Effect.mapError(asError("unavailable", "Could not stop remote room members.")));
      yield* confirmStops(roomId);
      const remainingRemote = yield* sql<{ readonly delivery_id: string }>`
        SELECT d.delivery_id FROM room_deliveries d
        JOIN room_members m ON m.member_id = d.member_id
        WHERE d.room_id = ${roomId} AND m.environment_id IS NOT NULL
          AND d.state IN ('stopping','interrupting')
        LIMIT 1
      `.pipe(Effect.mapError(asError("unavailable", "Could not verify remote room stops.")));
      if (remainingRemote.length > 0) {
        yield* PubSub.publish(changes, roomId);
        return yield* new RoomError({
          code: "conflict",
          message:
            "Waiting for remote room members to stop before deleting the room. Try again once they settle.",
        });
      }
    }
    const discarded = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const scheduledAttachments = yield* collectScheduledAttachments(roomId);
          yield* sql`DELETE FROM room_scheduled_messages WHERE room_id=${roomId}`;
          yield* sql`DELETE FROM room_publications WHERE room_id = ${roomId}`;
          yield* sql`DELETE FROM room_activities WHERE room_id = ${roomId}`;
          yield* sql`DELETE FROM room_deliveries WHERE room_id = ${roomId}`;
          yield* sql`DELETE FROM room_messages WHERE room_id = ${roomId}`;
          yield* sql`DELETE FROM room_members WHERE room_id = ${roomId}`;
          yield* sql`DELETE FROM rooms WHERE room_id = ${roomId}`;
          return scheduledAttachments;
        }),
      )
      .pipe(Effect.mapError(asError("unavailable", "Could not delete the room.")));
    if (discarded.length) yield* discardRoomAttachments(discarded, roomId);
    yield* roomAttachments(roomId, true);
    for (const member of localMembers) {
      yield* gateway
        .deleteThread({
          threadId: member.threadId,
          commandId: CommandId.make(`command:${roomId}:delete-thread:${member.threadId}`),
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not delete a room member thread", {
              roomId,
              threadId: member.threadId,
              cause,
            }),
          ),
        );
    }
    if (room.worktreePath !== undefined && room.worktreePath !== null) {
      yield* gateway.removeWorkspace({ worktreePath: room.worktreePath }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not remove the room workspace", {
            roomId,
            worktreePath: room.worktreePath,
            cause,
          }),
        ),
      );
    }
    yield* PubSub.publish(changes, roomId);
  });

  const requireCurrentTurn = Effect.fnUntraced(function* (
    room: Room,
    memberId: RoomMemberId,
    remote?: RemoteTurn,
  ) {
    const member = room.members.find(
      (m) =>
        m.id === memberId &&
        m.status === "active" &&
        (remote
          ? m.environmentId !== undefined &&
            m.environmentId === remote.member.environmentId &&
            m.generation === remote.member.generation
          : m.environmentId === undefined),
    );
    const [delivery] = yield* sql<DeliveryRow>`
      SELECT * FROM room_deliveries
      WHERE room_id=${room.id} AND member_id=${memberId} AND state='accepted'
        AND generation=${member?.generation ?? 0} AND epoch=${room.epoch} LIMIT 1
    `.pipe(Effect.mapError(mapInternalFailure("Could not verify the room turn.")));
    if (member && room.status === "active" && delivery?.target_run_id) {
      if (remote) {
        if (delivery.target_run_id === remote.runId && delivery.delivery_id === remote.deliveryId)
          return { member, delivery };
        return yield* new RoomError({ code: "forbidden", message: "This remote turn has ended." });
      }
      const run = yield* gateway.readRun(member.threadId, RunId.make(delivery.target_run_id));
      if (
        run &&
        !isRoomTerminal(run.status) &&
        run.status !== "queued" &&
        (yield* gateway.finalAssistantText(member.threadId, run.id)) !== null
      )
        return { member, delivery };
    }
    return yield* new RoomError({
      code: "forbidden",
      message: "This member no longer has an active room turn.",
    });
  });

  const updateMemory = Effect.fn("RoomService.updateMemory")(function* (
    input: {
      readonly roomId: RoomId;
      readonly memberId?: RoomMemberId;
      readonly content: string;
      readonly expectedVersion: number;
    },
    remote?: RemoteTurn,
  ) {
    const room = yield* get(input.roomId);
    if (input.memberId) yield* requireCurrentTurn(room, input.memberId, remote);
    if (room.memory.version !== input.expectedVersion) {
      return yield* new RoomError({
        code: "conflict",
        message: "Shared memory changed since it was read. Read it again before saving.",
      });
    }
    const at = now();
    const changed = yield* sql`
      UPDATE rooms SET memory_content = ${input.content}, memory_version = memory_version + 1,
        memory_updated_at = ${at}, memory_updated_by = ${input.memberId ?? null}, updated_at = ${at}
      WHERE room_id = ${room.id} AND memory_version = ${input.expectedVersion} RETURNING room_id
    `.pipe(Effect.mapError(mapInternalFailure("Could not update the shared room memory.")));
    if (!changed.length)
      return yield* new RoomError({
        code: "conflict",
        message: "Shared memory changed. Read it again before saving.",
      });
    return yield* get(room.id);
  });

  const finish = Effect.fn("RoomService.finish")(function* (
    input: RoomFinishServiceInput,
    remote?: RemoteTurn,
  ) {
    const room = yield* get(input.roomId);
    const { member, delivery } = yield* requireCurrentTurn(room, input.memberId, remote);
    if (room.coordinatorId && member.id !== room.coordinatorId) {
      return yield* new RoomError({
        code: "forbidden",
        message: "Only the coordinator can finish this room. Report your result instead.",
      });
    }
    if (
      !input.summary.trim() ||
      (input.reviewedThrough ?? delivery.through_sequence) !== room.nextSequence - 1 ||
      (yield* sql`
      SELECT 1 FROM room_deliveries WHERE room_id=${room.id} AND delivery_id<>${delivery.delivery_id}
      AND state IN ('pending','accepted','uncertain','failed','interrupting','stopping')
      UNION ALL SELECT 1 FROM room_scheduled_messages WHERE room_id=${room.id}
      UNION ALL SELECT 1 FROM room_receipts JOIN room_messages USING(message_id) WHERE room_id=${room.id} AND disposition='requested' LIMIT 1`.pipe(
        Effect.mapError(asError("unavailable", "Could not check outstanding tasks.")),
      )).length
    ) {
      return yield* new RoomError({
        code: "conflict",
        message:
          "Resolve collaboration requests with /assign or /decline and wait for pending work and scheduled messages. Read room_read and pass the latest message number as reviewedThrough with a nonempty summary.",
      });
    }
    const at = now();
    const messageId = RoomMessageId.make(`room-message:${room.id}:${room.nextSequence}`);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
          INSERT INTO room_messages (
            message_id, room_id, sequence, sender_json, text, source_thread_id, source_run_id,
            source_message_ids_json, depth, created_at
          )
          VALUES (
            ${messageId}, ${room.id}, ${room.nextSequence},
            ${encodeJson({
              kind: "agent",
              memberId: member.id,
              memberName: member.role.name,
              roleName: member.role.name,
              generation: member.generation,
            })},
            ${input.summary}, ${member.threadId}, ${delivery.target_run_id}, ${delivery.source_message_ids_json}, ${delivery.depth}, ${at}
          )
        `;
          yield* sql`
          UPDATE rooms SET next_sequence = ${room.nextSequence + 1}, status = 'completed',
            finish_requested_by = ${member.id}, last_speaker_member_id = ${member.id},
            updated_at = ${at}
          WHERE room_id = ${room.id}
        `;
          yield* sql`UPDATE room_members SET unread_from=${room.nextSequence - 1} WHERE member_id=${member.id}`;

          yield* sql`UPDATE room_messages SET finish_summary=${input.summary} WHERE message_id=${messageId}`;
          yield* sql`UPDATE room_deliveries SET state='completed',attempts=0,outcome='finishing',updated_at=${at} WHERE delivery_id=${delivery.delivery_id}`;
        }),
      )
      .pipe(Effect.mapError(mapInternalFailure("Could not complete the room.")));
    return yield* get(room.id);
  });

  const handleRemoteOperation = (
    turn: RemoteTurn,
    operation: RoomOperation,
  ): Effect.Effect<RoomReply, RoomError> =>
    roomLocks.withLock(
      turn.roomId,
      Effect.gen(function* () {
        const identity = { roomId: turn.roomId, memberId: turn.member.id };
        if (operation.kind === "read") {
          const room = yield* detail(turn.roomId);
          yield* requireCurrentTurn(room, turn.member.id, turn);
          return { snapshot: roomReadResult(room) };
        }
        const updated =
          operation.kind === "memory"
            ? yield* updateMemory(
                {
                  ...identity,
                  content: operation.content,
                  expectedVersion: operation.expectedVersion,
                },
                turn,
              )
            : yield* finish(
                {
                  ...identity,
                  summary: operation.summary,
                  reviewedThrough: operation.reviewedThrough,
                },
                turn,
              );
        yield* PubSub.publish(changes, turn.roomId);
        return operation.kind === "memory"
          ? { version: updated.memory.version }
          : { status: updated.status };
      }),
    );
  const pendingRoomIds = sql<{ readonly room_id: string }>`
    SELECT DISTINCT d.room_id FROM room_deliveries d JOIN rooms r ON r.room_id=d.room_id
    WHERE d.state IN ('pending','uncertain') AND r.status='active'
    UNION SELECT s.room_id FROM room_scheduled_messages s JOIN rooms r USING(room_id)
    WHERE s.failed=0 AND s.send_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND r.status='active'
  `.pipe(
    Effect.map((rows) => rows.map((row) => RoomId.make(row.room_id))),
    Effect.mapError(asError("unavailable", "Could not find pending room deliveries.")),
  );

  const announce = <A extends Room>(effect: Effect.Effect<A, RoomError>) =>
    effect.pipe(Effect.tap((room) => PubSub.publish(changes, room.id)));

  return RoomService.of({
    storage,
    remote: makeRoomExchange(gateway, () => random.uuidV4()),
    list,
    get: detail,
    recordActivity,
    forThread,
    create: Effect.fn("RoomService.createRoom")(function* (input: RoomCreateInput) {
      return yield* announce(create(input));
    }),
    update: Effect.fn("RoomService.updateRoom")(function* (input: RoomUpdateInput) {
      return yield* announce(roomLocks.withLock(input.roomId, update(input)));
    }),
    schedule: Effect.fn("RoomService.scheduleMessage")((input: RoomScheduleInput) =>
      announce(roomLocks.withLock(input.roomId, schedule(input))),
    ),
    post: Effect.fn("RoomService.postRoomMessage")(function* (input: RoomPostInput) {
      yield* announce(roomLocks.withLock(input.roomId, post(input)));
      yield* drain(input.roomId);
      return yield* announce(get(input.roomId));
    }),
    addMember: Effect.fn("RoomService.addRoomMember")(function* (input: {
      readonly roomId: RoomId;
      readonly roleId: string;
      readonly environmentId?: EnvironmentId;
      readonly projectId?: string;
      readonly name?: string;
      readonly handle?: string;
    }) {
      return yield* announce(roomLocks.withLock(input.roomId, addMember(input)));
    }),
    memberAction: Effect.fn("RoomService.roomMemberAction")(function* (
      input: RoomMemberActionInput,
    ) {
      return yield* announce(roomLocks.withLock(input.roomId, memberAction(input)));
    }),
    lifecycle: Effect.fn("RoomService.roomLifecycle")(function* (input: RoomLifecycleInput) {
      const room = yield* announce(roomLocks.withLock(input.roomId, lifecycle(input)));
      if (input.action === "resume") {
        yield* drain(input.roomId);
        yield* PubSub.publish(changes, input.roomId);
        return yield* get(input.roomId);
      }
      return room;
    }),
    remove: Effect.fn("RoomService.removeRoom")(function* (roomId: RoomId) {
      yield* roomLocks.withLock(roomId, remove(roomId));
    }),
    updateMemory: Effect.fn("RoomService.updateRoomMemory")(function* (input: {
      readonly roomId: RoomId;
      readonly memberId?: RoomMemberId;
      readonly content: string;
      readonly expectedVersion: number;
    }) {
      return yield* announce(roomLocks.withLock(input.roomId, updateMemory(input)));
    }),
    finish: Effect.fn("RoomService.finishRoom")(function* (input: RoomFinishServiceInput) {
      return yield* announce(roomLocks.withLock(input.roomId, finish(input)));
    }),
    drain: Effect.fn("RoomService.drainRoom")(function* (roomId: RoomId) {
      yield* drain(roomId);
      yield* PubSub.publish(changes, roomId);
    }),
    runTerminal,
    pendingForThread: Effect.fn("RoomService.pendingForThread")(function* (threadId: ThreadId) {
      const [row] = yield* sql<{
        room_id: string;
      }>`SELECT m.room_id FROM room_members m JOIN room_deliveries d ON d.member_id=m.member_id AND d.room_id=m.room_id
        WHERE m.thread_id=${threadId} AND m.environment_id IS NULL AND d.state='pending' LIMIT 1`.pipe(
        Effect.mapError(mapInternalFailure("Could not check pending room work.")),
      );
      return row ? RoomId.make(row.room_id) : undefined;
    }),
    pendingRoomIds,
    recoverDeliveries,
    changes,
    subscribe: subscribeRoom(changes, detail),
  });
});

export const layer = Layer.effect(RoomService, make);
