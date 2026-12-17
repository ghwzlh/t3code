import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN auth_status TEXT NOT NULL DEFAULT 'relay'`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN account_label TEXT`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN external_id TEXT`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN webhook_external_id TEXT`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}'`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN last_error TEXT`;
  yield* sql`ALTER TABLE bot_connectors ADD COLUMN updated_at TEXT`;
  yield* sql`
    CREATE TABLE bot_connector_oauth_states (
      state TEXT PRIMARY KEY,
      connector_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      code_verifier TEXT,
      redirect_uri TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE bot_connector_deliveries (
      connector_id TEXT NOT NULL,
      external_delivery_id TEXT NOT NULL,
      received_at TEXT NOT NULL,
      PRIMARY KEY (connector_id, external_delivery_id)
    )
  `;
  yield* sql`
    CREATE TABLE bot_connector_poll_state (
      connector_id TEXT PRIMARY KEY,
      cursor_json TEXT NOT NULL,
      last_polled_at TEXT,
      last_error TEXT
    )
  `;
});
