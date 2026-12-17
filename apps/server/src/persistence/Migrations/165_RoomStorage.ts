import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE room_storage (id INTEGER PRIMARY KEY CHECK(id=1), automatic INTEGER NOT NULL DEFAULT 0, warning INTEGER NOT NULL DEFAULT 0)`;
  yield* sql`INSERT INTO room_storage(id) VALUES(1)`;
  yield* sql`ALTER TABLE rooms ADD COLUMN archived_status TEXT`;
  yield* sql`CREATE INDEX room_activity_expiry ON room_activities(kind,created_at) WHERE kind IN ('reasoning','tool')`;
});
