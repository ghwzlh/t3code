import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bot_items ADD COLUMN waiting_since_at TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN waiting_check_back_at TEXT`;
  yield* sql`CREATE INDEX bot_items_waiting ON bot_items(status, waiting_since_at)`;
});
