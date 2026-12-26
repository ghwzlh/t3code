import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE bot_triggers (
      trigger_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      name TEXT NOT NULL,
      source TEXT NOT NULL,
      event TEXT NOT NULL,
      prompt TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      target TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_triggers_bot ON bot_triggers(bot_id, enabled)`;

  yield* sql`
    CREATE TABLE bot_connectors (
      connector_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_connectors_bot ON bot_connectors(bot_id)`;

  yield* sql`
    CREATE TABLE bot_memory_state (
      bot_id TEXT PRIMARY KEY,
      baseline_content TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE bot_memory_history (
      history_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      content TEXT NOT NULL,
      previous_content TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_memory_history_bot ON bot_memory_history(bot_id, created_at)`;

  yield* sql`
    CREATE TABLE bot_suggestions (
      suggestion_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      title TEXT NOT NULL,
      why TEXT NOT NULL,
      ask TEXT NOT NULL,
      link TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_suggestions_bot ON bot_suggestions(bot_id, status, created_at)`;
});
