import { RoomId, RoomActivity } from "@t3tools/contracts/rooms";
import { type OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { type OrchestratorMcpThreadTimelineItem } from "@t3tools/contracts/orchestratorMcp";
import { type ThreadId, type RunId } from "@t3tools/contracts/baseSchemas";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import { dynamicToolTitle } from "@t3tools/shared/toolActivity";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import type * as SqlClient from "effect/sql/SqlClient";
import type { KeyedLock } from "@t3tools/shared/KeyedLock";

const encodeActivity = Schema.encodeSync(Schema.fromJsonString(RoomActivity));

const fileList = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeFiles = Schema.decodeSync(fileList);
const encodeFiles = Schema.encodeSync(fileList);
export type ActivityRow = Omit<RoomActivity, "itemType" | "commandDescription" | "changedFiles"> & {
  itemType: RoomActivity["itemType"] | null;
  commandDescription: string | null;
  changedFiles: string | null;
};
export function roomActivityFromRow(row: ActivityRow): RoomActivity {
  return {
    ...row,
    itemType: row.itemType ?? undefined,
    commandDescription: row.commandDescription ?? undefined,
    changedFiles:
      row.changedFiles && Buffer.byteLength(row.changedFiles) <= 12000
        ? decodeFiles(row.changedFiles)
        : undefined,
  };
}

export interface ActivityInput {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly deliveryId?: string;
  readonly items: ReadonlyArray<OrchestrationV2TurnItem | OrchestratorMcpThreadTimelineItem>;
}

type ActivityItem = ActivityInput["items"][number];

function stringField(item: ActivityItem, key: string): string | undefined {
  const value = (item as unknown as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

// The room gets display text only. Tool arguments and results stay in the transcript.
function activityText(item: ActivityItem) {
  switch (item.type) {
    case "reasoning":
    case "assistant_message":
      return item.text?.trim() ?? "";
    case "proposed_plan":
      return ("markdown" in item ? item.markdown : item.text)?.trim() ?? "";
    case "dynamic_tool": {
      const toolName = stringField(item, "toolName");
      const input = (item as unknown as Record<string, unknown>).input;
      const title = stringField(item, "title");
      const definition = resolveT3McpToolDefinition(toolName, input);
      if (definition !== null) return definition.displayName;
      const derived = dynamicToolTitle(toolName, input, title);
      return derived ?? title ?? toolName ?? "dynamic tool";
    }
    case "file_change": {
      const fileName = stringField(item, "fileName");
      return fileName === undefined
        ? (item.title ?? "")
        : (fileName.split(/[\\/]/u).at(-1) ?? fileName);
    }
    case "command_execution": {
      const description =
        stringField(item, "description") ?? stringField(item, "commandDescription");
      const command = stringField(item, "input") ?? stringField(item, "commandInput");
      return command ?? description ?? item.title?.trim() ?? "Command";
    }
    case "file_search": {
      const title = item.title?.trim();
      if (title) return title;
      return stringField(item, "pattern") ?? stringField(item, "query") ?? "Searched files";
    }
    case "web_search": {
      const title = item.title?.trim();
      if (title) return title;
      const patterns =
        "patterns" in item && Array.isArray(item.patterns)
          ? item.patterns
              .filter((pattern): pattern is string => typeof pattern === "string")
              .join(", ")
          : undefined;
      return (
        stringField(item, "query") ?? (patterns && patterns.length > 0 ? patterns : "Web search")
      );
    }
    case "subagent":
      return item.title?.trim() || "Subagent";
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
  sql: SqlClient.SqlClient,
  locks: KeyedLock<RoomId>,
  changes: PubSub.PubSub<RoomId>,
) {
  const page = Effect.fn("RoomActivity.page")(function* (
    roomId: RoomId,
    first: number,
    before: number,
  ) {
    const rows =
      yield* sql<ActivityRow>`SELECT CAST(a.id AS TEXT) AS id, d.member_id AS memberId, d.target_run_id AS runId,
        a.item_id AS sourceItemId, a.after_sequence AS afterSequence, a.kind, a.item_type AS itemType, a.command_description AS commandDescription, a.changed_files AS changedFiles, a.text, a.created_at AS createdAt,
        CASE WHEN a.status='running' AND d.state='completed' THEN 'completed' ELSE a.status END AS status
      FROM room_activities a JOIN room_deliveries d ON a.delivery_id=d.delivery_id
      WHERE a.room_id=${roomId} AND (a.kind<>'reasoning' OR a.text<>'') AND a.after_sequence >= ${first} AND a.after_sequence < ${before}
        AND d.state IN ('accepted','completed','interrupting','interrupted')
      ORDER BY a.after_sequence DESC, a.id DESC LIMIT 100`;
    const result: RoomActivity[] = [];
    let remaining = 96 * 1024;
    for (const data of rows) {
      const row = roomActivityFromRow(data);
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
        WHERE d.target_run_id=${runId} AND m.thread_id=${threadId} AND (d.state='accepted' OR d.outcome='finishing')
          AND ${deliveryId === undefined ? sql`m.environment_id IS NULL` : sql`d.delivery_id=${deliveryId}`}`;
    if (!target) return;
    const roomId = RoomId.make(target.room_id);
    const changed = yield* locks.withLock(
      roomId,
      sql.withTransaction(
        Effect.gen(function* () {
          const [active] = yield* sql<{
            sequence: number;
            finishing: number;
          }>`SELECT r.next_sequence-1 AS sequence,d.outcome='finishing' AS finishing
        FROM room_deliveries d JOIN rooms r USING(room_id) JOIN room_members m USING(member_id)
        WHERE d.delivery_id=${target.delivery_id} AND m.status='active'
          AND ((d.state='accepted' AND r.status IN ('active','paused')) OR (d.outcome='finishing' AND r.status IN ('active','paused','completed'))) AND d.epoch=r.epoch AND m.generation=d.generation`;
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
            if (active.finishing && kind !== "tool") continue;
            if (kind === "message" && (!value || "[[NO_REPLY]]".startsWith(value))) continue;
            const status =
              item.status === "completed" || item.status === "failed"
                ? item.status
                : item.status === "interrupted" || item.status === "cancelled"
                  ? "interrupted"
                  : "running";
            const text = roomActivityPreview(value);
            const description =
              item.type === "command_execution"
                ? (
                    stringField(item, "description") ?? stringField(item, "commandDescription")
                  )?.slice(0, 1000)
                : undefined;
            const paths =
              item.type === "file_change" && "fileName" in item
                ? item.changes?.length
                  ? item.changes.slice(0, 100).map((change) => change.path)
                  : [item.fileName]
                : undefined;
            const files = paths
              ? encodeFiles(paths.map((path) => roomActivityPreview(path, 1024)))
              : null;
            const rows =
              yield* sql`INSERT INTO room_activities (room_id,delivery_id,item_id,after_sequence,kind,item_type,command_description,changed_files,text,status,created_at)
          VALUES (${roomId},${target.delivery_id},${id},${active.sequence},${kind},${kind === "tool" ? item.type : null},${description ?? null},${files},${text},${status},${DateTime.formatIso(DateTime.nowUnsafe())})
          ON CONFLICT(delivery_id,item_id) DO UPDATE SET text=excluded.text,status=excluded.status,item_type=excluded.item_type,
            command_description=excluded.command_description,changed_files=excluded.changed_files
          WHERE text<>excluded.text OR status<>excluded.status OR item_type IS NOT excluded.item_type
            OR command_description IS NOT excluded.command_description OR changed_files IS NOT excluded.changed_files RETURNING id`;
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
