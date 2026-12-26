import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE room_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL REFERENCES room_deliveries(delivery_id) ON DELETE CASCADE,
      item_id TEXT NOT NULL,
      after_sequence INTEGER NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(delivery_id, item_id)
    )`;
  yield* sql`CREATE INDEX room_activities_page ON room_activities (room_id, after_sequence, id)`;
});
