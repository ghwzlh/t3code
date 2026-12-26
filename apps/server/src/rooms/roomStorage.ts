import {
  ROOM_STORAGE_WARNING_BYTES,
  RoomError,
  RoomId,
  type RoomStorageAction,
  type RoomStorageReport,
} from "@t3tools/contracts/rooms";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { KeyedLock } from "@t3tools/shared/KeyedLock";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import type * as SqlClient from "effect/sql/SqlClient";
import type { RoomGateway } from "./RoomGateway.ts";
import { roomStatus, type RoomRow } from "./roomRows.ts";

export const roomBusy = (
  sql: SqlClient.SqlClient,
) => sql`EXISTS(SELECT 1 FROM room_scheduled_messages s WHERE s.room_id=rooms.room_id)
 OR EXISTS(SELECT 1 FROM room_deliveries d WHERE d.room_id=rooms.room_id AND (d.state IN ('pending','failed','accepted','uncertain','stopping','interrupting') OR d.outcome='finishing'))`;

const isRoomError = Schema.is(RoomError);
const failure = (cause: unknown) =>
  isRoomError(cause)
    ? cause
    : new RoomError({ code: "unavailable", message: "Could not manage room storage.", cause });

export function makeRoomStorage(
  sql: SqlClient.SqlClient,
  locks: KeyedLock<RoomId>,
  changes: PubSub.PubSub<RoomId>,
  gateway: RoomGateway["Service"],
  roomAttachments: (
    roomId: RoomId,
    remove: boolean,
    directoryEntries?: ReadonlyArray<string>,
  ) => Effect.Effect<{ bytes: number; removable: number }>,
  readAttachmentDirectory: () => Effect.Effect<ReadonlyArray<string>>,
) {
  const expired = () => {
    const now = DateTime.nowUnsafe();
    const cutoff = (days: number) => DateTime.formatIso(DateTime.subtract(now, { days }));
    return sql`a.kind IN ('tool','reasoning') AND d.state IN ('completed','cancelled','interrupted')
      AND a.created_at < ${cutoff(7)}
      AND d.updated_at < CASE a.kind WHEN 'tool' THEN ${cutoff(7)} ELSE ${cutoff(30)} END
      AND a.created_at < CASE a.kind WHEN 'tool' THEN ${cutoff(7)} ELSE ${cutoff(30)} END`;
  };
  const clean = Effect.fn("RoomStorage.clean")(function* (automatic: boolean) {
    const filter = expired();
    const touched = new Set<RoomId>();
    while (true) {
      const rows = yield* sql.withTransaction(
        Effect.gen(function* () {
          const batch = yield* sql<{
            id: number;
            room_id: string;
          }>`SELECT a.id,a.room_id FROM room_activities a JOIN room_deliveries d USING(delivery_id)
          WHERE ${filter} AND (${automatic ? 1 : 0}=0 OR (SELECT automatic FROM room_storage)=1) LIMIT 128`;
          if (!batch.length) return batch;
          const ids = sql.in(batch.map(({ id }) => id));
          // Keep timeline identity, inline artifacts, fork history and every message. Only compact the exact local run mirrored in the room.
          yield* sql`UPDATE orchestration_v2_projection_turn_items AS i SET payload_json=CASE i.type
          WHEN 'reasoning' THEN json_set(i.payload_json,'$.text','')
          WHEN 'command_execution' THEN json_remove(json_set(i.payload_json,'$.input',''),'$.output')
          WHEN 'dynamic_tool' THEN json_remove(json_set(i.payload_json,'$.input',NULL),'$.output')
          ELSE json_remove(i.payload_json,'$.results','$.pattern','$.patterns') END
          FROM room_activities a JOIN room_deliveries d USING(delivery_id) JOIN room_members m ON m.member_id=d.member_id
          WHERE a.id IN ${ids} AND m.environment_id IS NULL AND i.thread_id=m.thread_id AND i.run_id=d.target_run_id AND i.turn_item_id=a.item_id
          AND i.status IN ('completed','failed','interrupted','cancelled') AND i.inline_work_output=0
          AND ((a.kind='reasoning' AND i.type='reasoning') OR (a.kind='tool' AND i.type IN ('command_execution','dynamic_tool','file_search','web_search')))
          AND i.payload_json NOT LIKE '%attachmentId%' AND i.payload_json NOT LIKE '%preview_recording_stop%'
          AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_context_transfers t WHERE t.source_thread_id=i.thread_id AND t.type='fork')`;
          yield* sql`UPDATE room_deliveries SET removed_tools=removed_tools+t.n,removed_failures=removed_failures+t.failed
            FROM (SELECT delivery_id,COUNT(*) n,SUM(status='failed') failed FROM room_activities WHERE id IN ${ids} AND kind='tool' GROUP BY delivery_id) t
            WHERE room_deliveries.delivery_id=t.delivery_id`;
          yield* sql`DELETE FROM room_activities WHERE id IN ${ids}`;
          return batch;
        }),
      );
      for (const row of rows) touched.add(RoomId.make(row.room_id));
      if (rows.length < 128) break;
      yield* Effect.yieldNow;
    }
    for (const id of touched) yield* PubSub.publish(changes, id);
  });

  const files = Effect.fn("RoomStorage.files")(function* (
    id: RoomId,
    remove: boolean,
    directoryEntries?: ReadonlyArray<string>,
  ) {
    const members = yield* sql<{
      thread_id: string;
    }>`SELECT thread_id FROM room_members WHERE room_id=${id} AND environment_id IS NULL`;
    const ids = members.map((member) => ThreadId.make(member.thread_id));
    if (remove)
      for (const threadId of ids) {
        if (!(yield* gateway.isThreadIdle(threadId)))
          return yield* new RoomError({
            code: "conflict",
            message: "A room member is still working.",
          });
      }
    const shared = yield* roomAttachments(id, remove, directoryEntries);
    let attachmentBytes = shared.bytes,
      removableBytes = shared.removable;
    for (const threadId of ids) {
      const usage = yield* gateway.attachments(threadId, remove);
      attachmentBytes += usage.bytes;
      removableBytes += usage.removable;
    }
    return { attachmentBytes, removableBytes };
  });

  const report = Effect.fn("RoomStorage.report")(function* () {
    const [policy] = yield* sql<{ automatic: number }>`SELECT automatic FROM room_storage`;
    const rooms: RoomStorageReport["rooms"][number][] = [];
    let bytes = 0;
    const rows = yield* sql<{
      room_id: string;
      title: string;
      status: RoomRow["status"];
      busy: number;
      messages: number;
      messageBytes: number;
      activityBytes: number;
      threadBytes: number;
      memory: string;
      firstText: string | null;
      lastText: string | null;
    }>`
      SELECT room_id,title,status,(${roomBusy(sql)}) AS busy,next_sequence-1 AS messages,
        substr(memory_content,1,320) AS memory,
        (SELECT substr(text,1,140) FROM room_messages WHERE room_id=rooms.room_id ORDER BY sequence LIMIT 1) AS firstText,
        (SELECT substr(text,1,240) FROM room_messages WHERE room_id=rooms.room_id ORDER BY sequence DESC LIMIT 1) AS lastText,
        octet_length(memory_content)+COALESCE((SELECT SUM(octet_length(text)) FROM room_messages WHERE room_id=rooms.room_id),0) AS messageBytes,
        COALESCE((SELECT SUM(octet_length(text)) FROM room_activities WHERE room_id=rooms.room_id),0) AS activityBytes,
        COALESCE((SELECT SUM(COALESCE((SELECT SUM(octet_length(payload_json)) FROM orchestration_v2_projection_messages WHERE thread_id=m.thread_id),0)
          + COALESCE((SELECT SUM(octet_length(payload_json)) FROM orchestration_v2_projection_turn_items WHERE thread_id=m.thread_id),0))
          FROM room_members m WHERE m.room_id=rooms.room_id AND m.environment_id IS NULL),0) AS threadBytes
      FROM rooms ORDER BY updated_at DESC`;
    const directoryEntries = rows.length ? yield* readAttachmentDirectory() : [];
    for (const row of rows) {
      const id = RoomId.make(row.room_id);
      const attachments = yield* files(id, false, directoryEntries);
      const { title, messages, messageBytes, activityBytes, threadBytes } = row;
      bytes += messageBytes + activityBytes + threadBytes + attachments.attachmentBytes;
      const summary = [
        ...new Set(
          [row.memory, row.firstText, row.messages > 1 ? row.lastText : null].filter(Boolean),
        ),
      ].join(" · ");
      rooms.push({
        id,
        title,
        status: roomStatus(row),
        busy: !!row.busy,
        messages,
        messageBytes,
        activityBytes,
        threadBytes,
        summary,
        ...attachments,
      });
    }
    const [count] = yield* sql<{
      n: number;
    }>`SELECT COUNT(*) AS n FROM room_activities a JOIN room_deliveries d USING(delivery_id) WHERE ${expired()}`;
    const warning = bytes >= ROOM_STORAGE_WARNING_BYTES ? 1 : 0;
    const updated =
      yield* sql`UPDATE room_storage SET warning=${warning} WHERE warning<>${warning} RETURNING id`;
    if (updated.length) for (const room of rooms) yield* PubSub.publish(changes, room.id);
    return {
      rooms,
      automatic: !!policy?.automatic,
      bytes,
      expired: count?.n ?? 0,
    } satisfies RoomStorageReport;
  }, Effect.mapError(failure));
  const manage = Effect.fn("RoomStorage.manage")(function* (input: RoomStorageAction) {
    if (input.action === "automatic") {
      yield* sql`UPDATE room_storage SET automatic=${input.enabled ? 1 : 0}`;
    } else if (input.action === "clean") yield* clean(false);
    else
      yield* locks.withLock(
        input.roomId,
        Effect.gen(function* () {
          const archived =
            yield* sql`SELECT 1 FROM rooms WHERE room_id=${input.roomId} AND status='archived'`;
          if (!archived.length)
            return yield* new RoomError({ code: "conflict", message: "Archive the room first." });
          yield* files(input.roomId, true);
        }),
      );
  }, Effect.mapError(failure));
  const sweep = Effect.fn("RoomStorage.sweep")(function* () {
    const [policy] = yield* sql<{ automatic: number }>`SELECT automatic FROM room_storage`;
    if (policy?.automatic) yield* clean(true);
    yield* report();
  }, Effect.mapError(failure));
  return { report, manage, sweep };
}
