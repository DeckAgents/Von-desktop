import * as NodeCrypto from "node:crypto";
import { BotId, type BotMemoryFact, IsoDateTime } from "@deckcode/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class BotMemoryServiceError extends Schema.TaggedError<BotMemoryServiceError>()(
  "BotMemoryServiceError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Bot memory operation '${this.operation}' failed.`;
  }
}

interface BotMemoryRow {
  readonly fact_id: string;
  readonly bot_id: string;
  readonly text: string;
  readonly learned_at: string;
}

export interface BotMemoryServiceShape {
  readonly listForBot: (
    botId: BotId,
  ) => Effect.Effect<readonly BotMemoryFact[], BotMemoryServiceError>;
  readonly addForBot: (
    botId: BotId,
    text: string,
  ) => Effect.Effect<BotMemoryFact, BotMemoryServiceError>;
  readonly deleteFact: (factId: string) => Effect.Effect<boolean, BotMemoryServiceError>;
}

export class BotMemoryService extends Context.Service<BotMemoryService, BotMemoryServiceShape>()(
  "deck/memory/BotMemoryService",
) {}

const decodeBotId = Schema.decodeSync(BotId);
const decodeIsoDateTime = Schema.decodeSync(IsoDateTime);

const makeBotMemoryService = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listForBot: BotMemoryServiceShape["listForBot"] = Effect.fn("BotMemoryService.listForBot")(
    function* (botId: BotId) {
      const rows = yield* sql<BotMemoryRow>`
        SELECT fact_id, bot_id, text, learned_at
        FROM memory_facts
        WHERE bot_id = ${botId} AND deleted_at IS NULL
        ORDER BY learned_at DESC
      `;
      return rows.map((row) => ({
        factId: row.fact_id,
        botId: decodeBotId(row.bot_id),
        text: row.text,
        createdAt: decodeIsoDateTime(row.learned_at),
      }));
    },
    Effect.mapError((cause) => new BotMemoryServiceError({ operation: "listForBot", cause })),
  );

  const addForBot: BotMemoryServiceShape["addForBot"] = Effect.fn("BotMemoryService.addForBot")(
    function* (botId: BotId, text: string) {
      const now = new Date().toISOString();
      const factId = `bmf_${NodeCrypto.randomUUID()}`;
      yield* sql`
        INSERT INTO memory_facts (
          fact_id, scope, owner_project_id, bot_id, text, kind, category, source,
          confidence, pinned, sensitive, source_label, source_thread_id, importance,
          learned_at, last_used_at, deleted_at
        ) VALUES (
          ${factId}, 'work', NULL, ${botId}, ${text}, 'detail', 'project', 'stated',
          'certain', 0, 0, 'Bot memory', NULL, 2,
          ${now}, NULL, NULL
        )
      `;
      return {
        factId,
        botId,
        text,
        createdAt: decodeIsoDateTime(now),
      };
    },
    Effect.mapError((cause) => new BotMemoryServiceError({ operation: "addForBot", cause })),
  );

  const deleteFact: BotMemoryServiceShape["deleteFact"] = Effect.fn("BotMemoryService.deleteFact")(
    function* (factId: string) {
      const now = new Date().toISOString();
      const existing = yield* sql<{ readonly fact_id: string }>`
        SELECT fact_id FROM memory_facts WHERE fact_id = ${factId} AND deleted_at IS NULL
      `;
      if (existing.length === 0) return false;
      yield* sql`
        UPDATE memory_facts SET deleted_at = ${now} WHERE fact_id = ${factId}
      `;
      return true;
    },
    Effect.mapError((cause) => new BotMemoryServiceError({ operation: "deleteFact", cause })),
  );

  return BotMemoryService.of({
    listForBot,
    addForBot,
    deleteFact,
  });
});

export const BotMemoryServiceLayer = Layer.effect(BotMemoryService, makeBotMemoryService);
