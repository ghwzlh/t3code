import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE bots (
      bot_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      handle TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      avatar INTEGER,
      accent_color TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      model_selection_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      home_project_id TEXT NOT NULL,
      home_thread_id TEXT NOT NULL UNIQUE,
      folder_path TEXT NOT NULL,
      paused INTEGER NOT NULL DEFAULT 0,
      template_id TEXT,
      setup_json TEXT NOT NULL,
      memory_version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bots_updated ON bots(updated_at)`;

  yield* sql`
    CREATE TABLE bot_items (
      item_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      ask_json TEXT,
      links_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_items_bot_status ON bot_items(bot_id, status, updated_at)`;

  yield* sql`
    CREATE TABLE bot_item_events (
      event_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      actor TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_item_events_item ON bot_item_events(item_id, created_at)`;

  // A bot's scheduled triggers are ordinary scheduled tasks targeted at the bot.
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_trigger_key TEXT`;
  yield* sql`CREATE INDEX idx_scheduled_tasks_bot ON scheduled_tasks(bot_id, created_at)`;
});
