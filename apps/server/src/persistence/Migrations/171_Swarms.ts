import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE swarms (
      id TEXT PRIMARY KEY,
      coordinator_thread_id TEXT NOT NULL UNIQUE,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      stall_monitor_enabled INTEGER NOT NULL DEFAULT 1,
      plan_json TEXT,
      latest_seq INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX idx_swarms_coordinator_thread ON swarms(coordinator_thread_id)`;

  yield* sql`
    CREATE TABLE swarm_members (
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      state TEXT NOT NULL,
      thread_id TEXT NOT NULL UNIQUE,
      added_by TEXT,
      group_name TEXT,
      model_selection_json TEXT,
      workspace TEXT NOT NULL,
      worktree_path TEXT,
      branch TEXT,
      brief TEXT NOT NULL,
      waiting_since_seq INTEGER,
      waiting_mentions_only INTEGER NOT NULL DEFAULT 1,
      last_read_seq INTEGER NOT NULL DEFAULT 0,
      last_post_seq INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (swarm_id, name)
    )
  `;
  yield* sql`CREATE INDEX idx_swarm_members_thread ON swarm_members(thread_id)`;

  yield* sql`
    CREATE TABLE swarm_channels (
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      topic TEXT,
      created_by TEXT NOT NULL,
      subscribers_json TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (swarm_id, name)
    )
  `;

  yield* sql`
    CREATE TABLE swarm_messages (
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      channel TEXT NOT NULL,
      sender TEXT NOT NULL,
      text TEXT NOT NULL,
      mentions_json TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      refs_json TEXT NOT NULL,
      screenshots_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (swarm_id, seq)
    )
  `;
  yield* sql`CREATE INDEX idx_swarm_messages_swarm_seq ON swarm_messages(swarm_id, seq)`;
  yield* sql`CREATE INDEX idx_swarm_messages_swarm_channel_seq ON swarm_messages(swarm_id, channel, seq)`;
});
