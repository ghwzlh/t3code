import {
  roomDirectives,
  type Room,
  type RoomRun,
  type RoomReceipt,
  type RoomGetInput,
  RoomActivity,
  type RoomMemory,
  RoomMessageId,
} from "@t3tools/contracts/rooms";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { type ActivityRow, roomActivityFromRow } from "./roomActivity.ts";

const decodeSources = Schema.decodeSync(Schema.fromJsonString(Schema.Array(RoomMessageId)));
const encodeActivity = Schema.encodeSync(Schema.fromJsonString(RoomActivity));
export function makeRoomCollaboration(sql: SqlClient.SqlClient) {
  const snapshot = Effect.fnUntraced(function* (room: Room, before = room.nextSequence) {
    const first = room.messages[0]?.sequence ?? before;
    const rows = yield* sql<
      Omit<RoomRun, "sourceMessageIds" | "runId" | "recheck" | "stoppedByUser"> & {
        sources: string;
        runId: string | null;
        recheck: number;
        stoppedByUser: number;
      }
    >`
      SELECT d.delivery_id id,d.member_id memberId,d.target_run_id runId,d.through_sequence throughSequence,
        d.source_message_ids_json sources,d.recheck, (d.state IN ('interrupting','interrupted') OR COALESCE(d.error='Interrupted by user',0)) stoppedByUser,
        CASE WHEN d.outcome='finishing' THEN 'completed' ELSE COALESCE(d.outcome,d.state) END status,
        COALESCE(d.started_at,d.created_at) startedAt,d.updated_at updatedAt,
        d.removed_tools removed,d.removed_tools+COUNT(a.id) FILTER(WHERE a.kind='tool') tools,
        COUNT(a.id) FILTER(WHERE a.kind='reasoning') thoughts,
        d.removed_failures+COUNT(a.id) FILTER(WHERE a.kind='tool' AND a.status='failed') failures
      FROM room_deliveries d LEFT JOIN room_activities a ON a.delivery_id=d.delivery_id AND (a.kind='tool' OR (a.kind='reasoning' AND a.text<>''))
      WHERE d.room_id=${room.id} AND (d.through_sequence BETWEEN ${first} AND ${before - 1}
        OR d.target_run_id IN (SELECT source_run_id FROM room_messages WHERE room_id=${room.id} AND sequence BETWEEN ${first} AND ${before - 1})
        OR (${before}= ${room.nextSequence} AND d.state IN ('pending','uncertain','accepted','failed','interrupting'))
        OR d.delivery_id IN (SELECT r.delivery_id FROM room_receipts r JOIN room_messages m USING(message_id) WHERE m.room_id=${room.id} AND m.sequence BETWEEN ${first} AND ${before - 1}))
      GROUP BY d.delivery_id ORDER BY d.through_sequence,d.created_at,d.delivery_id`;
    const runs: RoomRun[] = rows.map(({ sources, runId, recheck, stoppedByUser, ...row }) => ({
      ...row,
      runId: runId ?? undefined,
      recheck: !!recheck,
      stoppedByUser: !!stoppedByUser,
      sourceMessageIds: decodeSources(sources),
    }));
    const dispositions = yield* sql<{
      message_id: string;
      ordinal: number;
      disposition: string;
      delivery_id: string | null;
    }>`SELECT r.message_id,r.ordinal,r.disposition,r.delivery_id FROM room_receipts r JOIN room_messages m USING(message_id) WHERE m.room_id=${room.id} AND m.sequence BETWEEN ${first} AND ${before - 1}`;
    const index = new Map(dispositions.map((d) => [d.message_id + ":" + d.ordinal, d]));
    const receipts: RoomReceipt[] = [];
    for (const message of room.messages) {
      if (message.sender.kind !== "agent" || message.finishSummary) continue;
      for (const [ordinal, directive] of roomDirectives(message.text).entries()) {
        const record = index.get(message.id + ":" + ordinal);
        const member = room.members.find((m) => m.role.handle === directive.handle);
        const run = record
          ? runs.find((run) => run.id === record.delivery_id)
          : runs.find(
              (run) => run.memberId === member?.id && run.sourceMessageIds.includes(message.id),
            );
        receipts.push({
          ...directive,
          task: directive.task.slice(0, 500),
          messageId: message.id,
          sequence: message.sequence,
          ordinal,
          deliveryId: run?.id,
          status:
            record?.disposition === "duplicate"
              ? "duplicate"
              : (run?.status ?? record?.disposition ?? "undelivered"),
        });
      }
    }
    if (before === room.nextSequence) {
      const pending =
        yield* sql<RoomReceipt>`SELECT m.message_id AS messageId,m.sequence,r.ordinal,r.handle,r.task,'request' AS kind,r.disposition AS status
        FROM room_receipts r JOIN room_messages m USING(message_id) WHERE m.room_id=${room.id} AND m.sequence<${first} AND r.disposition='requested' ORDER BY m.sequence DESC LIMIT 40`;
      receipts.unshift(...pending);
    }
    return { runs, receipts };
  });
  const tools = Effect.fnUntraced(function* (
    room: Room,
    input: NonNullable<RoomGetInput["tools"]>,
  ) {
    const rows =
      yield* sql<ActivityRow>`SELECT CAST(a.id AS TEXT) id,d.member_id memberId,d.target_run_id runId,
      a.item_id sourceItemId,a.after_sequence afterSequence,a.kind,a.item_type itemType,a.command_description commandDescription,a.changed_files changedFiles,a.text,a.created_at createdAt,
      CASE WHEN a.status='running' AND d.state='completed' THEN 'completed' ELSE a.status END status
      FROM room_activities a JOIN room_deliveries d USING(delivery_id)
      WHERE d.room_id=${room.id} AND a.room_id=d.room_id AND a.delivery_id=${input.deliveryId} AND d.target_run_id IS NOT NULL
      ${input.includeReasoning && !input.failuresOnly ? sql`AND (a.kind='tool' OR (a.kind='reasoning' AND a.text<>''))` : sql`AND a.kind='tool'`}
      AND a.id<${input.beforeId ?? Number.MAX_SAFE_INTEGER} ${input.failuresOnly ? sql`AND a.status='failed'` : sql``} ORDER BY a.id DESC LIMIT 31`;
    const activities: RoomActivity[] = [];
    let budget = 96 * 1024;
    for (const row of rows) {
      const item = roomActivityFromRow(row);
      budget -= Buffer.byteLength(encodeActivity(item));
      if (activities.length && (budget < 0 || activities.length === 30)) break;
      activities.push(item);
    }
    return { activities: activities.reverse(), moreTools: rows.length > activities.length };
  });
  const revision = Effect.fnUntraced(function* (room: Room, version: number) {
    if (version === room.memory.version) return room.memory;
    const [row] = yield* sql<
      Omit<RoomMemory, "updatedBy"> & { updatedBy: RoomMemory["updatedBy"] | null }
    >`SELECT content,version,updated_at updatedAt,updated_by updatedBy FROM room_memory_history WHERE room_id=${room.id} AND version=${version}`;
    return row ? { ...row, updatedBy: row.updatedBy ?? undefined } : undefined;
  });
  return { snapshot, tools, revision };
}
