import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE rooms ADD COLUMN coordinator_id TEXT`;
  yield* sql`ALTER TABLE room_scheduled_messages ADD COLUMN reply_to TEXT`;
  yield* sql`UPDATE rooms SET coordinator_id=(
    SELECT member_id FROM room_members m WHERE m.room_id=rooms.room_id AND m.status='active'
    AND json_extract(m.role_snapshot_json,'$.handle')='lead' LIMIT 1
  )`;
  yield* sql`UPDATE room_messages AS m SET source_message_ids_json=d.source_message_ids_json
    FROM room_deliveries AS d WHERE d.room_id=m.room_id AND d.target_run_id=m.source_run_id
      AND m.source_message_ids_json='[]' AND d.state='completed'`;
});
