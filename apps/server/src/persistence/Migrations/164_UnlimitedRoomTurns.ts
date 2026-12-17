import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Never restart unattended work on upgrade. Only reopen exhausted rooms with no queued handoff.
  yield* sql`UPDATE rooms SET status='active', pause_reason=NULL
    WHERE max_turns=40 AND status='paused' AND pause_reason='Autonomous turn budget exhausted.'
      AND NOT EXISTS (SELECT 1 FROM room_deliveries d WHERE d.room_id=rooms.room_id AND d.state IN ('pending','uncertain','accepted','failed','stopping'))
      AND NOT EXISTS (SELECT 1 FROM room_scheduled_messages s WHERE s.room_id=rooms.room_id)`;
  yield* sql`UPDATE rooms SET max_turns=0, pause_reason=CASE WHEN pause_reason='Autonomous turn budget exhausted.' THEN NULL ELSE pause_reason END WHERE max_turns=40`;
});
