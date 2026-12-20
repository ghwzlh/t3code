import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE room_messages ADD COLUMN attachments_json TEXT`;
  yield* sql`ALTER TABLE room_scheduled_messages ADD COLUMN attachments_json TEXT`;
});
