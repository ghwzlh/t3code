import {
  RoomId,
  RoomActivity,
  type OrchestrationV2TurnItem,
  type OrchestratorMcpThreadTimelineItem,
  type ThreadId,
  type RunId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import type { SqlClient } from "effect/sql/SqlClient";
import type { KeyedLock } from "@t3tools/shared/KeyedLock";

const encodeActivity = Schema.encodeSync(Schema.fromJsonString(RoomActivity));

export interface ActivityInput {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly deliveryId?: string;
  readonly items: ReadonlyArray<OrchestrationV2TurnItem | OrchestratorMcpThreadTimelineItem>;
}

// The room gets display text only. Command bodies, tool arguments and results stay in the transcript.
function activityText(item: ActivityInput["items"][number]) {
  switch (item.type) {
    case "assistant_message":
    case "reasoning":
      return item.text?.trim() ?? "";
    case "proposed_plan":
      return ("markdown" in item ? item.markdown : item.text)?.trim() ?? "";
    case "dynamic_tool":
      return ("toolName" in item && item.toolName) || item.title || "";
    case "file_change":
      return "fileName" in item ? item.fileName.split(/[\\/]/u).at(-1) : (item.title ?? "");
    case "command_execution":
    case "file_search":
    case "web_search":
    case "subagent":
      return item.title || item.type.replaceAll("_", " ");
    default:
      return undefined;
  }
}

export function roomActivityPreview(value: string, limit = 12000) {
  return value.length > limit
    ? value.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "") + "…"
    : value;
}

export function makeRoomActivity(
  sql: SqlClient,
  locks: KeyedLock<RoomId>,
  changes: PubSub.PubSub<RoomId>,
) {
  const page = Effect.fn("RoomActivity.page")(function* (
    roomId: RoomId,
    first: number,
    before: number,
  ) {
    const rows =
      yield* sql<RoomActivity>`SELECT CAST(a.id AS TEXT) AS id, d.member_id AS memberId, d.target_run_id AS runId,
        a.after_sequence AS afterSequence, a.kind, a.text, a.created_at AS createdAt,
        CASE WHEN a.status='running' AND d.state='completed' THEN 'completed' ELSE a.status END AS status
      FROM room_activities a JOIN room_deliveries d ON a.delivery_id=d.delivery_id
      WHERE a.room_id=${roomId} AND a.after_sequence >= ${first} AND a.after_sequence < ${before}
        AND d.state IN ('accepted','completed','interrupting','interrupted')
      ORDER BY a.after_sequence DESC, a.id DESC LIMIT 100`;
    const result: RoomActivity[] = [];
    let remaining = 96 * 1024;
    for (const row of rows) {
      remaining -= Buffer.byteLength(encodeActivity(row));
      if (remaining < 0) break;
      result.push(row);
    }
    return result.reverse();
  });

  // Coalesced provider events are frequent. A run can only publish through its accepted delivery.
  const record = Effect.fnUntraced(function* ({
    threadId,
    runId,
    deliveryId,
    items,
  }: ActivityInput) {
    const latest = new Map<string, ActivityInput["items"][number]>();
    for (const item of items) {
      if (item.runId !== runId) continue;
      if ("itemId" in item) {
        if (item.sourceThreadId !== threadId || item.visibility !== "local" || item.subagentId)
          continue;
        latest.set(item.itemId, item);
      } else if (item.threadId === threadId) latest.set(item.id, item);
    }
    if (!latest.size) return;
    const [target] = yield* sql<{
      room_id: string;
      delivery_id: string;
    }>`SELECT d.room_id, d.delivery_id FROM room_deliveries d JOIN room_members m USING(member_id)
        WHERE d.target_run_id=${runId} AND m.thread_id=${threadId} AND d.state='accepted'
          AND ${deliveryId === undefined ? sql`m.environment_id IS NULL` : sql`d.delivery_id=${deliveryId}`}`;
    if (!target) return;
    const roomId = RoomId.make(target.room_id);
    const changed = yield* locks.withLock(
      roomId,
      sql.withTransaction(
        Effect.gen(function* () {
          const [active] = yield* sql<{ sequence: number }>`SELECT r.next_sequence-1 AS sequence
        FROM room_deliveries d JOIN rooms r USING(room_id) JOIN room_members m USING(member_id)
        WHERE d.delivery_id=${target.delivery_id} AND d.state='accepted' AND m.status='active'
          AND r.status IN ('active','paused') AND d.epoch=r.epoch AND m.generation=d.generation`;
          if (!active) return false;
          let updated = false;
          for (const [id, item] of latest) {
            const value = activityText(item);
            if (value === undefined) continue;
            const kind =
              item.type === "reasoning"
                ? "reasoning"
                : item.type === "assistant_message" || item.type === "proposed_plan"
                  ? "message"
                  : "tool";
            if (kind === "message" && (!value || "[[NO_REPLY]]".startsWith(value))) continue;
            const status =
              item.status === "completed" || item.status === "failed"
                ? item.status
                : item.status === "interrupted" || item.status === "cancelled"
                  ? "interrupted"
                  : "running";
            const limit = kind === "tool" ? 240 : 12000;
            const text = roomActivityPreview(value, limit);
            const rows =
              yield* sql`INSERT INTO room_activities (room_id,delivery_id,item_id,after_sequence,kind,text,status,created_at)
          VALUES (${roomId},${target.delivery_id},${id},${active.sequence},${kind},${text},${status},${DateTime.formatIso(DateTime.nowUnsafe())})
          ON CONFLICT(delivery_id,item_id) DO UPDATE SET text=excluded.text,status=excluded.status
          WHERE text<>excluded.text OR status<>excluded.status RETURNING id`;
            if (rows.length) updated = true;
          }
          return updated;
        }),
      ),
    );
    if (changed) yield* PubSub.publish(changes, roomId);
  });
  return { page, record };
}
