import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable, idempotent token usage ledger and daily rollups for live accounting.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS token_usage_events (
      event_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      thread_id TEXT,
      turn_id TEXT,
      session_id TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      day_utc TEXT NOT NULL,
      uncached_input_tokens INTEGER NOT NULL DEFAULT 0,
      cached_input_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      cache_savings_usd REAL NOT NULL DEFAULT 0,
      cost_source TEXT NOT NULL DEFAULT 'rate_table',
      source_kind TEXT NOT NULL DEFAULT 'live',
      updated_at_ms INTEGER NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS token_usage_events_timestamp_idx
    ON token_usage_events (timestamp_ms DESC)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS token_usage_events_day_idx
    ON token_usage_events (day_utc, provider, model)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS token_usage_events_thread_idx
    ON token_usage_events (thread_id)
    WHERE thread_id IS NOT NULL
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS token_usage_daily_rollups (
      day_utc TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      uncached_input_tokens INTEGER NOT NULL DEFAULT 0,
      cached_input_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      cache_savings_usd REAL NOT NULL DEFAULT 0,
      records INTEGER NOT NULL DEFAULT 0,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (day_utc, provider, model)
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS token_usage_daily_rollups_day_idx
    ON token_usage_daily_rollups (day_utc)
  `;
});
