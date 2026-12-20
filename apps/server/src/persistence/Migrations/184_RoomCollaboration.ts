import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE room_messages ADD COLUMN finish_summary TEXT`;
  yield* sql`ALTER TABLE room_messages ADD COLUMN final_answer TEXT`;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN outcome TEXT`;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN started_at TEXT`;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN recheck INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN removed_tools INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE room_deliveries ADD COLUMN removed_failures INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE INDEX room_activity_delivery_page ON room_activities(delivery_id,kind,id)`;
  yield* sql`CREATE INDEX room_delivery_sequence ON room_deliveries(room_id,through_sequence)`;
  yield* sql`CREATE TABLE room_receipts (
    message_id TEXT NOT NULL REFERENCES room_messages(message_id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL, handle TEXT NOT NULL, task TEXT NOT NULL, disposition TEXT NOT NULL, delivery_id TEXT,
    PRIMARY KEY(message_id, ordinal))`;
  yield* sql`CREATE INDEX room_receipt_delivery ON room_receipts(delivery_id)`;
  yield* sql`CREATE TABLE room_memory_history (
    room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
    version INTEGER NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT,
    PRIMARY KEY(room_id,version))`;
  yield* sql`CREATE TRIGGER room_memory_revision AFTER UPDATE OF memory_version ON rooms
    WHEN OLD.memory_version>0 AND NEW.memory_version>OLD.memory_version BEGIN
      INSERT INTO room_memory_history VALUES(OLD.room_id,OLD.memory_version,OLD.memory_content,OLD.memory_updated_at,OLD.memory_updated_by);
    END`;
});
