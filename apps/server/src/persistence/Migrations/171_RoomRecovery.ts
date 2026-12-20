import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN envelope TEXT`;
  yield* sql`CREATE INDEX room_delivery_recovery ON room_deliveries(state,room_id,member_id)`;
  yield* sql`CREATE INDEX rooms_stopping ON rooms(status,room_id)`;
  yield* sql`UPDATE room_deliveries SET state='uncertain' WHERE state IN ('pending','failed') AND attempts>0 AND member_id IN (SELECT member_id FROM room_members WHERE environment_id IS NOT NULL)`;
});
