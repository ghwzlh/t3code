import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE room_activities ADD COLUMN item_type TEXT`;
  yield* sql`ALTER TABLE room_activities ADD COLUMN command_description TEXT`;
  yield* sql`ALTER TABLE room_activities ADD COLUMN changed_files TEXT`;
  const [projection] =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type='table' AND name='orchestration_v2_projection_turn_items'`;
  if (!projection) return;
  // Match the local transcript exactly. Remote environments can reuse the same item IDs.
  yield* sql`UPDATE room_activities AS a SET
    item_type=CASE WHEN a.kind='tool' THEN i.type END,
    command_description=CASE WHEN i.type='command_execution' AND json_valid(i.payload_json)
      THEN substr(json_extract(i.payload_json,'$.description'),1,1000) END,
    changed_files=CASE WHEN i.type='file_change' AND json_valid(i.payload_json) THEN
      CASE WHEN json_array_length(i.payload_json,'$.changes')>0
        THEN (SELECT json_group_array(path) FROM (SELECT substr(json_extract(value,'$.path'),1,1024) path FROM json_each(i.payload_json,'$.changes') WHERE type='object' AND json_type(value,'$.path')='text' LIMIT 100))
        ELSE json_array(COALESCE(json_extract(i.payload_json,'$.fileName'),a.text)) END END,
    text=CASE WHEN a.kind='reasoning' THEN COALESCE(substr(json_extract(i.payload_json,'$.text'),1,12000),'') ELSE a.text END
    FROM room_deliveries d JOIN room_members m ON m.member_id=d.member_id
    JOIN orchestration_v2_projection_turn_items i ON i.thread_id=m.thread_id AND i.run_id=d.target_run_id
    WHERE m.environment_id IS NULL AND d.delivery_id=a.delivery_id AND d.room_id=a.room_id AND i.turn_item_id=a.item_id
    AND ((a.kind='reasoning' AND i.type='reasoning' AND a.text='' AND json_valid(i.payload_json))
      OR (a.kind='tool' AND i.type IN ('command_execution','file_change','file_search','web_search','dynamic_tool','subagent')))`;
});
