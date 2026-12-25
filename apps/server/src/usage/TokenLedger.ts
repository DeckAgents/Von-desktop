import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface TokenUsageLedgerEvent {
  readonly eventKey: string;
  readonly provider: string;
  readonly model: string;
  readonly threadId?: string | null;
  readonly turnId?: string | null;
  readonly sessionId: string;
  readonly timestampMs: number;
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly costUsd?: number;
  readonly cacheSavingsUsd?: number;
  readonly costSource?: "provider" | "rate_table" | "unpriced";
  readonly sourceKind?: "live" | "transcript";
}

export interface TokenUsageRollupRow {
  readonly dayUtc: string;
  readonly provider: string;
  readonly model: string;
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly cacheSavingsUsd: number;
  readonly records: number;
}

function toUtcDay(timestampMs: number): string {
  const dateTime = DateTime.make(timestampMs);
  if (dateTime._tag === "None") return "1970-01-01";
  const parts = DateTime.toPartsUtc(dateTime.value);
  const year = parts.year;
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export class TokenLedger extends Context.Service<
  TokenLedger,
  {
    readonly recordEvent: (event: TokenUsageLedgerEvent) => Effect.Effect<boolean>;
    readonly readDailyRollups: (
      sinceDayUtc: string,
      untilDayUtc: string,
    ) => Effect.Effect<readonly TokenUsageRollupRow[]>;
  }
>()("von/usage/TokenLedger") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const recordEvent = Effect.fn("TokenLedger.recordEvent")(function* (
    event: TokenUsageLedgerEvent,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const uncached = Math.max(0, Math.round(event.uncachedInputTokens));
    const cached = Math.max(0, Math.round(event.cachedInputTokens));
    const creation = Math.max(0, Math.round(event.cacheCreationTokens));
    const output = Math.max(0, Math.round(event.outputTokens));
    const reasoning = Math.max(0, Math.round(event.reasoningTokens));
    const total = uncached + cached + creation + output + reasoning;
    if (total <= 0) return false;

    const costUsd = Math.max(0, event.costUsd ?? 0);
    const cacheSavingsUsd = Math.max(0, event.cacheSavingsUsd ?? 0);
    const dayUtc = toUtcDay(event.timestampMs);
    const costSource = event.costSource ?? "rate_table";
    const sourceKind = event.sourceKind ?? "live";

    const changed = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const existingRows = yield* sql<{
            readonly day_utc: string;
            readonly provider: string;
            readonly model: string;
            readonly uncached_input_tokens: number;
            readonly cached_input_tokens: number;
            readonly cache_creation_tokens: number;
            readonly output_tokens: number;
            readonly reasoning_tokens: number;
            readonly total_tokens: number;
            readonly cost_usd: number;
            readonly cache_savings_usd: number;
          }>`
            SELECT
              day_utc,
              provider,
              model,
              uncached_input_tokens,
              cached_input_tokens,
              cache_creation_tokens,
              output_tokens,
              reasoning_tokens,
              total_tokens,
              cost_usd,
              cache_savings_usd
            FROM token_usage_events
            WHERE event_key = ${event.eventKey}
          `;
          const prev = existingRows[0];

          if (
            prev &&
            prev.total_tokens >= total &&
            prev.cost_usd >= costUsd &&
            prev.uncached_input_tokens === uncached &&
            prev.output_tokens === output
          ) {
            return false;
          }

          yield* sql`
            INSERT INTO token_usage_events (
              event_key,
              provider,
              model,
              thread_id,
              turn_id,
              session_id,
              timestamp_ms,
              day_utc,
              uncached_input_tokens,
              cached_input_tokens,
              cache_creation_tokens,
              output_tokens,
              reasoning_tokens,
              total_tokens,
              cost_usd,
              cache_savings_usd,
              cost_source,
              source_kind,
              updated_at_ms
            ) VALUES (
              ${event.eventKey},
              ${event.provider},
              ${event.model},
              ${event.threadId ?? null},
              ${event.turnId ?? null},
              ${event.sessionId},
              ${event.timestampMs},
              ${dayUtc},
              ${uncached},
              ${cached},
              ${creation},
              ${output},
              ${reasoning},
              ${total},
              ${costUsd},
              ${cacheSavingsUsd},
              ${costSource},
              ${sourceKind},
              ${nowMs}
            )
            ON CONFLICT(event_key) DO UPDATE SET
              provider = excluded.provider,
              model = excluded.model,
              thread_id = excluded.thread_id,
              turn_id = excluded.turn_id,
              session_id = excluded.session_id,
              timestamp_ms = excluded.timestamp_ms,
              day_utc = excluded.day_utc,
              uncached_input_tokens = excluded.uncached_input_tokens,
              cached_input_tokens = excluded.cached_input_tokens,
              cache_creation_tokens = excluded.cache_creation_tokens,
              output_tokens = excluded.output_tokens,
              reasoning_tokens = excluded.reasoning_tokens,
              total_tokens = excluded.total_tokens,
              cost_usd = excluded.cost_usd,
              cache_savings_usd = excluded.cache_savings_usd,
              cost_source = excluded.cost_source,
              source_kind = excluded.source_kind,
              updated_at_ms = excluded.updated_at_ms
          `;

          if (prev) {
            yield* sql`
              UPDATE token_usage_daily_rollups
              SET
                uncached_input_tokens = MAX(0, uncached_input_tokens - ${prev.uncached_input_tokens}),
                cached_input_tokens = MAX(0, cached_input_tokens - ${prev.cached_input_tokens}),
                cache_creation_tokens = MAX(0, cache_creation_tokens - ${prev.cache_creation_tokens}),
                output_tokens = MAX(0, output_tokens - ${prev.output_tokens}),
                reasoning_tokens = MAX(0, reasoning_tokens - ${prev.reasoning_tokens}),
                total_tokens = MAX(0, total_tokens - ${prev.total_tokens}),
                cost_usd = MAX(0, cost_usd - ${prev.cost_usd}),
                cache_savings_usd = MAX(0, cache_savings_usd - ${prev.cache_savings_usd}),
                records = MAX(0, records - 1),
                updated_at_ms = ${nowMs}
              WHERE day_utc = ${prev.day_utc} AND provider = ${prev.provider} AND model = ${prev.model}
            `;
          }

          yield* sql`
            INSERT INTO token_usage_daily_rollups (
              day_utc,
              provider,
              model,
              uncached_input_tokens,
              cached_input_tokens,
              cache_creation_tokens,
              output_tokens,
              reasoning_tokens,
              total_tokens,
              cost_usd,
              cache_savings_usd,
              records,
              updated_at_ms
            ) VALUES (
              ${dayUtc},
              ${event.provider},
              ${event.model},
              ${uncached},
              ${cached},
              ${creation},
              ${output},
              ${reasoning},
              ${total},
              ${costUsd},
              ${cacheSavingsUsd},
              1,
              ${nowMs}
            )
            ON CONFLICT(day_utc, provider, model) DO UPDATE SET
              uncached_input_tokens = uncached_input_tokens + excluded.uncached_input_tokens,
              cached_input_tokens = cached_input_tokens + excluded.cached_input_tokens,
              cache_creation_tokens = cache_creation_tokens + excluded.cache_creation_tokens,
              output_tokens = output_tokens + excluded.output_tokens,
              reasoning_tokens = reasoning_tokens + excluded.reasoning_tokens,
              total_tokens = total_tokens + excluded.total_tokens,
              cost_usd = cost_usd + excluded.cost_usd,
              cache_savings_usd = cache_savings_usd + excluded.cache_savings_usd,
              records = records + 1,
              updated_at_ms = excluded.updated_at_ms
          `;

          return true;
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("TokenLedger.recordEvent failed", {
            eventKey: event.eventKey,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );

    return changed;
  });

  const readDailyRollups = Effect.fn("TokenLedger.readDailyRollups")(function* (
    sinceDayUtc: string,
    untilDayUtc: string,
  ) {
    const rows = yield* sql<{
      readonly day_utc: string;
      readonly provider: string;
      readonly model: string;
      readonly uncached_input_tokens: number;
      readonly cached_input_tokens: number;
      readonly cache_creation_tokens: number;
      readonly output_tokens: number;
      readonly reasoning_tokens: number;
      readonly total_tokens: number;
      readonly cost_usd: number;
      readonly cache_savings_usd: number;
      readonly records: number;
    }>`
      SELECT
        day_utc,
        provider,
        model,
        uncached_input_tokens,
        cached_input_tokens,
        cache_creation_tokens,
        output_tokens,
        reasoning_tokens,
        total_tokens,
        cost_usd,
        cache_savings_usd,
        records
      FROM token_usage_daily_rollups
      WHERE day_utc >= ${sinceDayUtc} AND day_utc <= ${untilDayUtc}
      ORDER BY day_utc ASC
    `.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("TokenLedger.readDailyRollups failed", { cause }).pipe(
          Effect.as([] as const),
        ),
      ),
    );
    return rows.map((row) => ({
      dayUtc: row.day_utc,
      provider: row.provider,
      model: row.model,
      uncachedInputTokens: row.uncached_input_tokens,
      cachedInputTokens: row.cached_input_tokens,
      cacheCreationTokens: row.cache_creation_tokens,
      outputTokens: row.output_tokens,
      reasoningTokens: row.reasoning_tokens,
      totalTokens: row.total_tokens,
      costUsd: row.cost_usd,
      cacheSavingsUsd: row.cache_savings_usd,
      records: row.records,
    }));
  });

  return { recordEvent, readDailyRollups } as const;
});

export const layer = Layer.effect(TokenLedger, make);
