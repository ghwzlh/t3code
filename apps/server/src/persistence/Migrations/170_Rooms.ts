import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE room_roles (
      role_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      handle TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      instructions TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      model_selection_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      built_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE rooms (
      room_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      objective TEXT NOT NULL,
      room_thread_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      turns_used INTEGER NOT NULL,
      max_turns INTEGER NOT NULL,
      max_depth INTEGER NOT NULL,
      max_targets INTEGER NOT NULL,
      unmentioned_policy TEXT NOT NULL,
      default_member_id TEXT,
      last_speaker_member_id TEXT,
      pause_reason TEXT,
      finish_requested_by TEXT,
      next_sequence INTEGER NOT NULL,
      memory_content TEXT NOT NULL,
      memory_version INTEGER NOT NULL,
      memory_updated_at TEXT NOT NULL,
      memory_updated_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX rooms_project_status ON rooms (project_id, status, updated_at)`;

  yield* sql`
    CREATE TABLE room_members (
      member_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      thread_id TEXT NOT NULL UNIQUE,
      environment_id TEXT,
      role_snapshot_json TEXT NOT NULL,
      status TEXT NOT NULL,
      generation INTEGER NOT NULL,
      unread_from INTEGER NOT NULL,
      last_spoke_at TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX room_members_room ON room_members (room_id, status)`;

  yield* sql`
    CREATE TABLE room_messages (
      message_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      sender_json TEXT NOT NULL,
      text TEXT NOT NULL,
      source_thread_id TEXT,
      source_run_id TEXT,
      source_message_ids_json TEXT NOT NULL,
      depth INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (room_id, sequence)
    )
  `;
  yield* sql`CREATE INDEX room_messages_room_sequence ON room_messages (room_id, sequence)`;

  yield* sql`
    CREATE TABLE room_deliveries (
      delivery_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      epoch INTEGER NOT NULL,
      from_sequence INTEGER NOT NULL,
      through_sequence INTEGER NOT NULL,
      source_message_ids_json TEXT NOT NULL,
      depth INTEGER NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      target_message_id TEXT NOT NULL UNIQUE,
      target_command_id TEXT NOT NULL,
      target_run_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (room_id, member_id, epoch, from_sequence, through_sequence)
    )
  `;
  yield* sql`
    CREATE INDEX room_deliveries_pending ON room_deliveries (room_id, member_id, state, created_at)
  `;
  yield* sql`CREATE INDEX room_deliveries_run ON room_deliveries (target_run_id)`;

  yield* sql`
    CREATE TABLE room_publications (
      room_id TEXT NOT NULL,
      source_run_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (room_id, source_run_id)
    )
  `;
});
