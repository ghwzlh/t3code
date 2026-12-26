import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_connector_replies (
      run_id TEXT PRIMARY KEY,
      connector_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      message_id TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_connector_replies_connector ON bot_connector_replies(connector_id)`;
});
