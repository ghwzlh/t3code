import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  Swarm,
  SwarmChannel,
  SwarmChannelName,
  SwarmError,
  SwarmFrame,
  SwarmId,
  SwarmMember,
  SwarmMemberRole,
  SwarmMemberState,
  SwarmMessage,
  SwarmMessageTag,
  SwarmPlan,
  SwarmScreenshot,
  SwarmStatus,
  SwarmWorkspaceMode,
} from "@t3tools/contracts/swarm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

interface SwarmRow {
  readonly id: string;
  readonly coordinator_thread_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly status: string;
  readonly stall_monitor_enabled: number;
  readonly plan_json: string | null;
  readonly latest_seq: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface SwarmMemberRow {
  readonly swarm_id: string;
  readonly name: string;
  readonly role: string;
  readonly state: string;
  readonly thread_id: string;
  readonly added_by: string | null;
  readonly group_name: string | null;
  readonly model_selection_json: string | null;
  readonly workspace: string;
  readonly worktree_path: string | null;
  readonly branch: string | null;
  readonly brief: string;
  readonly waiting_since_seq: number | null;
  readonly waiting_mentions_only: number;
  readonly last_read_seq: number;
  readonly last_post_seq: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface SwarmChannelRow {
  readonly swarm_id: string;
  readonly name: string;
  readonly topic: string | null;
  readonly created_by: string;
  readonly subscribers_json: string;
  readonly archived: number;
  readonly created_at: string;
}

interface SwarmMessageRow {
  readonly swarm_id: string;
  readonly seq: number;
  readonly channel: string;
  readonly sender: string;
  readonly text: string;
  readonly mentions_json: string;
  readonly tags_json: string;
  readonly refs_json: string;
  readonly screenshots_json: string;
  readonly created_at: string;
}

const ModelSelectionJson = Schema.fromJsonString(ModelSelection);
const SwarmPlanJson = Schema.fromJsonString(SwarmPlan);
const StringArrayJson = Schema.fromJsonString(Schema.Array(Schema.String));
const TagArrayJson = Schema.fromJsonString(Schema.Array(SwarmMessageTag));
const IntArrayJson = Schema.fromJsonString(Schema.Array(NonNegativeInt));
const ScreenshotsJson = Schema.fromJsonString(Schema.Array(SwarmScreenshot));

const decodeModelSelection = Schema.decodeUnknownSync(ModelSelectionJson);
const encodeModelSelection = Schema.encodeSync(ModelSelectionJson);
const decodePlan = Schema.decodeUnknownSync(SwarmPlanJson);
const encodePlan = Schema.encodeSync(SwarmPlanJson);
const decodeStringArray = Schema.decodeUnknownSync(StringArrayJson);
const encodeStringArray = Schema.encodeSync(StringArrayJson);
const decodeTagArray = Schema.decodeUnknownSync(TagArrayJson);
const encodeTagArray = Schema.encodeSync(TagArrayJson);
const decodeIntArray = Schema.decodeUnknownSync(IntArrayJson);
const encodeIntArray = Schema.encodeSync(IntArrayJson);
const decodeScreenshots = Schema.decodeUnknownSync(ScreenshotsJson);
const encodeScreenshots = Schema.encodeSync(ScreenshotsJson);
const isSwarmError = Schema.is(SwarmError);

const parseJsonOrDefault = <A>(raw: string | null, decode: (u: unknown) => A, fallback: A): A => {
  if (raw === null) return fallback;
  try {
    return decode(raw);
  } catch {
    return fallback;
  }
};

const rowToMember = (row: SwarmMemberRow): SwarmMember => ({
  name: row.name,
  role: row.role as SwarmMemberRole,
  state: row.state as SwarmMemberState,
  threadId: ThreadId.make(row.thread_id),
  addedBy: row.added_by,
  groupName: row.group_name,
  modelSelection: parseJsonOrDefault(row.model_selection_json, decodeModelSelection, null),
  workspace: row.workspace as SwarmWorkspaceMode,
  worktreePath: row.worktree_path,
  branch: row.branch,
  brief: row.brief,
  waitingSinceSeq:
    row.waiting_since_seq === null ? null : NonNegativeInt.make(row.waiting_since_seq),
  waitingMentionsOnly: row.waiting_mentions_only !== 0,
  lastReadSeq: NonNegativeInt.make(row.last_read_seq),
  lastPostSeq: NonNegativeInt.make(row.last_post_seq),
  createdAt: IsoDateTime.make(row.created_at),
  updatedAt: IsoDateTime.make(row.updated_at),
});

const rowToChannel = (row: SwarmChannelRow): SwarmChannel => ({
  name: row.name as SwarmChannelName,
  ...(row.topic === null ? {} : { topic: row.topic }),
  createdBy: row.created_by,
  subscribers: parseJsonOrDefault(row.subscribers_json, decodeStringArray, []),
  archived: row.archived !== 0,
  createdAt: IsoDateTime.make(row.created_at),
});

const rowToMessage = (row: SwarmMessageRow): SwarmMessage => ({
  seq: NonNegativeInt.make(row.seq),
  swarmId: SwarmId.make(row.swarm_id),
  channel: row.channel as SwarmChannelName,
  sender: row.sender,
  text: row.text,
  mentions: parseJsonOrDefault(row.mentions_json, decodeStringArray, []),
  tags: parseJsonOrDefault(row.tags_json, decodeTagArray, []),
  refs: parseJsonOrDefault(row.refs_json, decodeIntArray, []),
  screenshots: parseJsonOrDefault(row.screenshots_json, decodeScreenshots, []),
  createdAt: IsoDateTime.make(row.created_at),
});

const dbError =
  (message: string) =>
  (_cause: unknown): SwarmError =>
    new SwarmError({ code: "unavailable", message });

export interface CreateSwarmRecordInput {
  readonly id: SwarmId;
  readonly coordinatorThreadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly stallMonitorEnabled: boolean;
  readonly plan: SwarmPlan | null;
  readonly coordinatorModelSelection: ModelSelection | null;
  readonly coordinatorWorktreePath: string | null;
  readonly coordinatorBranch: string | null;
  readonly now: IsoDateTime;
}

export interface UpdateSwarmMetaInput {
  readonly swarmId: SwarmId;
  readonly title?: string;
  readonly status?: SwarmStatus;
  readonly stallMonitorEnabled?: boolean;
  readonly plan?: SwarmPlan | null;
  readonly now: IsoDateTime;
}

export interface AppendSwarmMessageInput {
  readonly swarmId: SwarmId;
  readonly channel: SwarmChannelName;
  readonly sender: string;
  readonly text: string;
  readonly mentions: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<SwarmMessageTag>;
  readonly refs: ReadonlyArray<number>;
  readonly screenshots: ReadonlyArray<{ readonly path: string; readonly caption: string }>;
  readonly now: IsoDateTime;
}

export interface UpdateSwarmMemberPatch {
  readonly state?: SwarmMemberState;
  readonly modelSelection?: ModelSelection | null;
  readonly worktreePath?: string | null;
  readonly branch?: string | null;
  readonly waitingSinceSeq?: number | null;
  readonly waitingMentionsOnly?: boolean;
  readonly lastReadSeq?: number;
  readonly lastPostSeq?: number;
  readonly updatedAt: IsoDateTime;
}

export class SwarmStore extends Context.Service<
  SwarmStore,
  {
    readonly getByCoordinatorThreadId: (
      threadId: ThreadId,
    ) => Effect.Effect<Swarm | null, SwarmError>;
    readonly getById: (swarmId: SwarmId) => Effect.Effect<Swarm | null, SwarmError>;
    readonly findMembershipByThreadId: (threadId: ThreadId) => Effect.Effect<
      {
        readonly swarmId: SwarmId;
        readonly coordinatorThreadId: ThreadId;
        readonly member: SwarmMember;
      } | null,
      SwarmError
    >;
    readonly createSwarm: (input: CreateSwarmRecordInput) => Effect.Effect<Swarm, SwarmError>;
    readonly updateSwarmMeta: (input: UpdateSwarmMetaInput) => Effect.Effect<Swarm, SwarmError>;
    readonly appendMessage: (input: AppendSwarmMessageInput) => Effect.Effect<
      {
        readonly message: SwarmMessage;
        readonly coordinatorThreadId: ThreadId;
        readonly updatedSender: SwarmMember | null;
      },
      SwarmError
    >;
    readonly listMessages: (input: {
      readonly swarmId: SwarmId;
      readonly channel?: SwarmChannelName;
      readonly since?: number;
      readonly limit?: number;
      readonly seqs?: ReadonlyArray<number>;
    }) => Effect.Effect<ReadonlyArray<SwarmMessage>, SwarmError>;
    readonly upsertMember: (input: {
      readonly swarmId: SwarmId;
      readonly coordinatorThreadId: ThreadId;
      readonly member: SwarmMember;
    }) => Effect.Effect<SwarmMember, SwarmError>;
    readonly updateMember: (input: {
      readonly swarmId: SwarmId;
      readonly coordinatorThreadId: ThreadId;
      readonly name: string;
      readonly patch: UpdateSwarmMemberPatch;
    }) => Effect.Effect<SwarmMember, SwarmError>;
    readonly upsertChannel: (input: {
      readonly swarmId: SwarmId;
      readonly coordinatorThreadId: ThreadId;
      readonly channel: SwarmChannel;
    }) => Effect.Effect<SwarmChannel, SwarmError>;
    readonly subscribe: (coordinatorThreadId: ThreadId) => Stream.Stream<SwarmFrame, SwarmError>;
    readonly publish: (coordinatorThreadId: ThreadId, frame: SwarmFrame) => Effect.Effect<void>;
  }
>()("t3/swarm/SwarmStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const hubs = new Map<ThreadId, PubSub.PubSub<SwarmFrame>>();

  const getOrCreateHub = (coordinatorThreadId: ThreadId) =>
    Effect.suspend(() => {
      const existing = hubs.get(coordinatorThreadId);
      if (existing) return Effect.succeed(existing);
      return PubSub.unbounded<SwarmFrame>().pipe(
        Effect.tap((created) =>
          Effect.sync(() => {
            hubs.set(coordinatorThreadId, created);
          }),
        ),
      );
    });

  const publish = (coordinatorThreadId: ThreadId, frame: SwarmFrame): Effect.Effect<void> => {
    const hub = hubs.get(coordinatorThreadId);
    if (!hub) return Effect.void;
    return PubSub.publish(hub, frame).pipe(Effect.asVoid, Effect.ignoreCause);
  };

  const hydrateSwarm = Effect.fn("SwarmStore.hydrateSwarm")(function* (row: SwarmRow) {
    const [memberRows, channelRows, messageRows] = yield* Effect.all([
      sql<SwarmMemberRow>`
        SELECT * FROM swarm_members WHERE swarm_id = ${row.id} ORDER BY created_at ASC, name ASC
      `,
      sql<SwarmChannelRow>`
        SELECT * FROM swarm_channels WHERE swarm_id = ${row.id} ORDER BY created_at ASC, name ASC
      `,
      sql<SwarmMessageRow>`
        SELECT * FROM swarm_messages WHERE swarm_id = ${row.id} ORDER BY seq ASC
      `,
    ]).pipe(Effect.mapError(dbError("Failed to load swarm state.")));

    return {
      id: SwarmId.make(row.id),
      coordinatorThreadId: ThreadId.make(row.coordinator_thread_id),
      projectId: ProjectId.make(row.project_id),
      title: row.title,
      status: row.status as SwarmStatus,
      stallMonitorEnabled: row.stall_monitor_enabled !== 0,
      plan: parseJsonOrDefault(row.plan_json, decodePlan, null),
      members: memberRows.map(rowToMember),
      channels: channelRows.map(rowToChannel),
      messages: messageRows.map(rowToMessage),
      latestSeq: NonNegativeInt.make(row.latest_seq),
      createdAt: IsoDateTime.make(row.created_at),
      updatedAt: IsoDateTime.make(row.updated_at),
    } satisfies Swarm;
  });

  const getByCoordinatorThreadId: SwarmStore["Service"]["getByCoordinatorThreadId"] = Effect.fn(
    "SwarmStore.getByCoordinatorThreadId",
  )(function* (threadId) {
    const rows = yield* sql<SwarmRow>`
      SELECT * FROM swarms WHERE coordinator_thread_id = ${threadId} LIMIT 1
    `.pipe(Effect.mapError(dbError("Failed to query swarm by thread.")));
    const row = rows[0];
    if (!row) return null;
    return yield* hydrateSwarm(row);
  });

  const getById: SwarmStore["Service"]["getById"] = Effect.fn("SwarmStore.getById")(
    function* (swarmId) {
      const rows = yield* sql<SwarmRow>`
        SELECT * FROM swarms WHERE id = ${swarmId} LIMIT 1
      `.pipe(Effect.mapError(dbError("Failed to query swarm by id.")));
      const row = rows[0];
      if (!row) return null;
      return yield* hydrateSwarm(row);
    },
  );

  const findMembershipByThreadId: SwarmStore["Service"]["findMembershipByThreadId"] = Effect.fn(
    "SwarmStore.findMembershipByThreadId",
  )(function* (threadId) {
    const rows = yield* sql<SwarmMemberRow & { readonly coordinator_thread_id: string }>`
      SELECT m.*, s.coordinator_thread_id
      FROM swarm_members m
      INNER JOIN swarms s ON s.id = m.swarm_id
      WHERE m.thread_id = ${threadId}
      LIMIT 1
    `.pipe(Effect.mapError(dbError("Failed to query swarm membership.")));
    const row = rows[0];
    if (!row) return null;
    return {
      swarmId: SwarmId.make(row.swarm_id),
      coordinatorThreadId: ThreadId.make(row.coordinator_thread_id),
      member: rowToMember(row),
    };
  });

  const createSwarm: SwarmStore["Service"]["createSwarm"] = Effect.fn("SwarmStore.createSwarm")(
    function* (input) {
      const planJson = input.plan === null ? null : encodePlan(input.plan);
      const modelJson =
        input.coordinatorModelSelection === null
          ? null
          : encodeModelSelection(input.coordinatorModelSelection);

      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO swarms (
                id, coordinator_thread_id, project_id, title, status,
                stall_monitor_enabled, plan_json, latest_seq, created_at, updated_at
              ) VALUES (
                ${input.id}, ${input.coordinatorThreadId}, ${input.projectId}, ${input.title},
                ${"active"}, ${input.stallMonitorEnabled ? 1 : 0}, ${planJson}, ${0},
                ${input.now}, ${input.now}
              )
            `;
            yield* sql`
              INSERT INTO swarm_channels (
                swarm_id, name, topic, created_by, subscribers_json, archived, created_at
              ) VALUES (
                ${input.id}, ${SWARM_DEFAULT_CHANNEL}, ${"Primary swarm coordination board"},
                ${SWARM_COORDINATOR_NAME}, ${encodeStringArray([SWARM_COORDINATOR_NAME])}, ${0},
                ${input.now}
              )
            `;
            yield* sql`
              INSERT INTO swarm_members (
                swarm_id, name, role, state, thread_id, added_by, group_name,
                model_selection_json, workspace, worktree_path, branch, brief,
                waiting_since_seq, waiting_mentions_only, last_read_seq, last_post_seq,
                created_at, updated_at
              ) VALUES (
                ${input.id}, ${SWARM_COORDINATOR_NAME}, ${"coordinator"}, ${"working"},
                ${input.coordinatorThreadId}, ${null}, ${null},
                ${modelJson}, ${"inherit"}, ${input.coordinatorWorktreePath},
                ${input.coordinatorBranch}, ${""},
                ${null}, ${1}, ${0}, ${0},
                ${input.now}, ${input.now}
              )
            `;
          }),
        )
        .pipe(Effect.mapError(dbError("Failed to create swarm.")));

      const swarm = yield* getById(input.id);
      if (swarm === null) {
        return yield* new SwarmError({ code: "unavailable", message: "Created swarm missing." });
      }
      yield* publish(input.coordinatorThreadId, { type: "snapshot", swarm });
      return swarm;
    },
  );

  const updateSwarmMeta: SwarmStore["Service"]["updateSwarmMeta"] = Effect.fn(
    "SwarmStore.updateSwarmMeta",
  )(function* (input) {
    const existing = yield* getById(input.swarmId);
    if (existing === null) {
      return yield* new SwarmError({
        code: "not_found",
        message: `Swarm ${input.swarmId} not found.`,
      });
    }
    const nextTitle = input.title ?? existing.title;
    const nextStatus = input.status ?? existing.status;
    const nextStallMonitorEnabled = input.stallMonitorEnabled ?? existing.stallMonitorEnabled;
    const nextPlan = input.plan === undefined ? existing.plan : input.plan;
    const planJson = nextPlan === null ? null : encodePlan(nextPlan);

    yield* sql`
      UPDATE swarms
      SET title = ${nextTitle},
          status = ${nextStatus},
          stall_monitor_enabled = ${nextStallMonitorEnabled ? 1 : 0},
          plan_json = ${planJson},
          updated_at = ${input.now}
      WHERE id = ${input.swarmId}
    `.pipe(Effect.mapError(dbError("Failed to update swarm.")));

    const updated: Swarm = {
      ...existing,
      title: nextTitle,
      status: nextStatus,
      stallMonitorEnabled: nextStallMonitorEnabled,
      plan: nextPlan,
      updatedAt: input.now,
    };

    yield* publish(existing.coordinatorThreadId, {
      type: "meta",
      swarmId: existing.id,
      title: updated.title,
      status: updated.status,
      plan: updated.plan,
      stallMonitorEnabled: updated.stallMonitorEnabled,
      updatedAt: updated.updatedAt,
    });
    return updated;
  });

  const appendMessage: SwarmStore["Service"]["appendMessage"] = Effect.fn(
    "SwarmStore.appendMessage",
  )(function* (input) {
    const result = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const swarmRows = yield* sql<{
            readonly coordinator_thread_id: string;
            readonly latest_seq: number;
          }>`
            SELECT coordinator_thread_id, latest_seq FROM swarms WHERE id = ${input.swarmId} LIMIT 1
          `;
          const swarmRow = swarmRows[0];
          if (!swarmRow) {
            return yield* new SwarmError({
              code: "not_found",
              message: `Swarm ${input.swarmId} not found.`,
            });
          }

          const nextSeq = NonNegativeInt.make(swarmRow.latest_seq + 1);
          const screenshots: ReadonlyArray<SwarmScreenshot> = input.screenshots.map((shot) => ({
            seq: nextSeq,
            sender: input.sender,
            path: shot.path,
            caption: shot.caption,
            createdAt: input.now,
          }));

          yield* sql`
            UPDATE swarms
            SET latest_seq = ${nextSeq}, updated_at = ${input.now}
            WHERE id = ${input.swarmId}
          `;
          yield* sql`
            INSERT INTO swarm_messages (
              swarm_id, seq, channel, sender, text,
              mentions_json, tags_json, refs_json, screenshots_json, created_at
            ) VALUES (
              ${input.swarmId}, ${nextSeq}, ${input.channel}, ${input.sender}, ${input.text},
              ${encodeStringArray(input.mentions)}, ${encodeTagArray(input.tags)},
              ${encodeIntArray(input.refs.map((r) => NonNegativeInt.make(r)))}, ${encodeScreenshots(screenshots)}, ${input.now}
            )
          `;

          yield* sql`
            UPDATE swarm_members
            SET last_post_seq = ${nextSeq},
                last_read_seq = MAX(last_read_seq, ${nextSeq}),
                updated_at = ${input.now}
            WHERE swarm_id = ${input.swarmId} AND name = ${input.sender}
          `;

          const senderRows = yield* sql<SwarmMemberRow>`
            SELECT * FROM swarm_members
            WHERE swarm_id = ${input.swarmId} AND name = ${input.sender}
            LIMIT 1
          `;

          const message: SwarmMessage = {
            seq: nextSeq,
            swarmId: input.swarmId,
            channel: input.channel,
            sender: input.sender,
            text: input.text,
            mentions: [...input.mentions],
            tags: [...input.tags],
            refs: input.refs.map((ref) => NonNegativeInt.make(ref)),
            screenshots: [...screenshots],
            createdAt: input.now,
          };

          return {
            message,
            coordinatorThreadId: ThreadId.make(swarmRow.coordinator_thread_id),
            updatedSender: senderRows[0] ? rowToMember(senderRows[0]) : null,
          };
        }),
      )
      .pipe(
        Effect.mapError((error) =>
          isSwarmError(error) ? error : dbError("Failed to append swarm message.")(error),
        ),
      );

    yield* publish(result.coordinatorThreadId, {
      type: "message",
      swarmId: input.swarmId,
      message: result.message,
    });
    if (result.updatedSender !== null) {
      yield* publish(result.coordinatorThreadId, {
        type: "member",
        swarmId: input.swarmId,
        member: result.updatedSender,
      });
    }
    return result;
  });

  const listMessages: SwarmStore["Service"]["listMessages"] = Effect.fn("SwarmStore.listMessages")(
    function* (input) {
      const limit = Math.max(1, Math.min(input.limit ?? 50, 200));
      if (input.seqs !== undefined && input.seqs.length > 0) {
        const seqSet = new Set(input.seqs);
        const rows = yield* sql<SwarmMessageRow>`
          SELECT * FROM swarm_messages WHERE swarm_id = ${input.swarmId} ORDER BY seq ASC
        `;
        return rows.filter((row) => seqSet.has(row.seq)).map(rowToMessage);
      }

      if (input.since !== undefined) {
        const rows =
          input.channel !== undefined
            ? yield* sql<SwarmMessageRow>`
                SELECT * FROM swarm_messages
                WHERE swarm_id = ${input.swarmId}
                  AND channel = ${input.channel}
                  AND seq > ${input.since}
                ORDER BY seq ASC
                LIMIT ${limit}
              `
            : yield* sql<SwarmMessageRow>`
                SELECT * FROM swarm_messages
                WHERE swarm_id = ${input.swarmId}
                  AND seq > ${input.since}
                ORDER BY seq ASC
                LIMIT ${limit}
              `;
        return rows.map(rowToMessage);
      }

      const rows =
        input.channel !== undefined
          ? yield* sql<SwarmMessageRow>`
              SELECT * FROM (
                SELECT * FROM swarm_messages
                WHERE swarm_id = ${input.swarmId} AND channel = ${input.channel}
                ORDER BY seq DESC
                LIMIT ${limit}
              ) ORDER BY seq ASC
            `
          : yield* sql<SwarmMessageRow>`
              SELECT * FROM (
                SELECT * FROM swarm_messages
                WHERE swarm_id = ${input.swarmId}
                ORDER BY seq DESC
                LIMIT ${limit}
              ) ORDER BY seq ASC
            `;
      return rows.map(rowToMessage);
    },
    Effect.mapError(dbError("Failed to list swarm messages.")),
  );

  const upsertMember: SwarmStore["Service"]["upsertMember"] = Effect.fn("SwarmStore.upsertMember")(
    function* (input) {
      const { member } = input;
      const modelJson =
        member.modelSelection === null ? null : encodeModelSelection(member.modelSelection);

      yield* sql`
        INSERT INTO swarm_members (
          swarm_id, name, role, state, thread_id, added_by, group_name,
          model_selection_json, workspace, worktree_path, branch, brief,
          waiting_since_seq, waiting_mentions_only, last_read_seq, last_post_seq,
          created_at, updated_at
        ) VALUES (
          ${input.swarmId}, ${member.name}, ${member.role}, ${member.state}, ${member.threadId},
          ${member.addedBy}, ${member.groupName}, ${modelJson}, ${member.workspace},
          ${member.worktreePath}, ${member.branch}, ${member.brief},
          ${member.waitingSinceSeq}, ${member.waitingMentionsOnly ? 1 : 0},
          ${member.lastReadSeq}, ${member.lastPostSeq}, ${member.createdAt}, ${member.updatedAt}
        )
        ON CONFLICT(swarm_id, name) DO UPDATE SET
          role = excluded.role,
          state = excluded.state,
          thread_id = excluded.thread_id,
          added_by = excluded.added_by,
          group_name = excluded.group_name,
          model_selection_json = excluded.model_selection_json,
          workspace = excluded.workspace,
          worktree_path = excluded.worktree_path,
          branch = excluded.branch,
          brief = excluded.brief,
          waiting_since_seq = excluded.waiting_since_seq,
          waiting_mentions_only = excluded.waiting_mentions_only,
          last_read_seq = excluded.last_read_seq,
          last_post_seq = excluded.last_post_seq,
          updated_at = excluded.updated_at
      `.pipe(Effect.mapError(dbError("Failed to save swarm member.")));

      yield* publish(input.coordinatorThreadId, {
        type: "member",
        swarmId: input.swarmId,
        member,
      });
      return member;
    },
  );

  const updateMember: SwarmStore["Service"]["updateMember"] = Effect.fn("SwarmStore.updateMember")(
    function* (input) {
      const rows = yield* sql<SwarmMemberRow>`
        SELECT * FROM swarm_members
        WHERE swarm_id = ${input.swarmId} AND name = ${input.name}
        LIMIT 1
      `.pipe(Effect.mapError(dbError("Failed to load swarm member.")));
      const row = rows[0];
      if (!row) {
        return yield* new SwarmError({
          code: "not_found",
          message: `Swarm member "${input.name}" not found.`,
        });
      }
      const existing = rowToMember(row);
      const next: SwarmMember = {
        ...existing,
        state: input.patch.state ?? existing.state,
        modelSelection:
          input.patch.modelSelection === undefined
            ? existing.modelSelection
            : input.patch.modelSelection,
        worktreePath:
          input.patch.worktreePath === undefined ? existing.worktreePath : input.patch.worktreePath,
        branch: input.patch.branch === undefined ? existing.branch : input.patch.branch,
        waitingSinceSeq:
          input.patch.waitingSinceSeq === undefined
            ? existing.waitingSinceSeq
            : input.patch.waitingSinceSeq === null
              ? null
              : NonNegativeInt.make(input.patch.waitingSinceSeq),
        waitingMentionsOnly: input.patch.waitingMentionsOnly ?? existing.waitingMentionsOnly,
        lastReadSeq:
          input.patch.lastReadSeq === undefined
            ? existing.lastReadSeq
            : NonNegativeInt.make(input.patch.lastReadSeq),
        lastPostSeq:
          input.patch.lastPostSeq === undefined
            ? existing.lastPostSeq
            : NonNegativeInt.make(input.patch.lastPostSeq),
        updatedAt: input.patch.updatedAt,
      };
      return yield* upsertMember({
        swarmId: input.swarmId,
        coordinatorThreadId: input.coordinatorThreadId,
        member: next,
      });
    },
  );

  const upsertChannel: SwarmStore["Service"]["upsertChannel"] = Effect.fn(
    "SwarmStore.upsertChannel",
  )(function* (input) {
    const { channel } = input;
    yield* sql`
      INSERT INTO swarm_channels (
        swarm_id, name, topic, created_by, subscribers_json, archived, created_at
      ) VALUES (
        ${input.swarmId}, ${channel.name}, ${channel.topic ?? null}, ${channel.createdBy},
        ${encodeStringArray(channel.subscribers)}, ${channel.archived ? 1 : 0}, ${channel.createdAt}
      )
      ON CONFLICT(swarm_id, name) DO UPDATE SET
        topic = excluded.topic,
        subscribers_json = excluded.subscribers_json,
        archived = excluded.archived
    `.pipe(Effect.mapError(dbError("Failed to save swarm channel.")));

    yield* publish(input.coordinatorThreadId, {
      type: "channel",
      swarmId: input.swarmId,
      channel,
    });
    return channel;
  });

  const subscribe: SwarmStore["Service"]["subscribe"] = (coordinatorThreadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const hub = yield* getOrCreateHub(coordinatorThreadId);
        const subscription = yield* PubSub.subscribe(hub);
        const snapshot = yield* getByCoordinatorThreadId(coordinatorThreadId);
        const initial: SwarmFrame = { type: "snapshot", swarm: snapshot };
        return Stream.concat(Stream.make(initial), Stream.fromSubscription(subscription));
      }),
    );

  return SwarmStore.of({
    getByCoordinatorThreadId,
    getById,
    findMembershipByThreadId,
    createSwarm,
    updateSwarmMeta,
    appendMessage,
    listMessages,
    upsertMember,
    updateMember,
    upsertChannel,
    subscribe,
    publish,
  });
});

export const layer = Layer.effect(SwarmStore, make);
