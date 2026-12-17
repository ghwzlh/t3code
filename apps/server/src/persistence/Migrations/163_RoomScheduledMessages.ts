import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE room_scheduled_messages (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
    text TEXT NOT NULL, send_at TEXT NOT NULL, failed INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX room_scheduled_due ON room_scheduled_messages (send_at) WHERE failed=0`;
  yield* sql`CREATE INDEX room_scheduled_room ON room_scheduled_messages (room_id,send_at)`;
});
