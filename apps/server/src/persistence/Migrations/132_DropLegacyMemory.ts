import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Drops tables belonging to the removed legacy chat and project memory systems.
 * Keeps `memory_settings` because ResearchService and SafetyService still store settings there.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`DROP TABLE IF EXISTS project_memories`;
  yield* sql`DROP TABLE IF EXISTS memory_facts`;
  yield* sql`DROP TABLE IF EXISTS memory_profile`;
  yield* sql`DROP TABLE IF EXISTS memory_suggestions`;
  yield* sql`DROP TABLE IF EXISTS memory_behavior_signals`;
});
