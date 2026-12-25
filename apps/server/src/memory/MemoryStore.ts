// @effect-diagnostics-next-line nodeBuiltinImport:off -- Memory rows need fresh UUID primary keys.
import * as NodeCrypto from "node:crypto";

import {
  type IsoDateTime,
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_RECALL_LIMIT,
  MEMORY_STALE_DAYS,
  MEMORY_TITLE_MAX_LENGTH,
  type MemoryEntry,
  type MemoryId,
  type MemorySource,
  type ProjectId,
} from "@von/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const ENABLED_SETTING_KEY = "memory.enabled";

interface MemoryRow {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly project_id: string | null;
  readonly pinned: number;
  readonly source: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly last_used_at: string | null;
}

export class MemoryStoreError extends Schema.TaggedError<
  MemoryStoreError,
  { readonly brand: unique symbol }
>()("MemoryStoreError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export interface MemoryStoreSaveInput {
  readonly id?: MemoryId | undefined;
  readonly title: string;
  readonly content: string;
  readonly projectId?: ProjectId | null | undefined;
  readonly pinned?: boolean | undefined;
  readonly source?: MemorySource | undefined;
}

export interface MemoryStoreSaveResult {
  readonly memory: MemoryEntry;
  readonly created: boolean;
}

export interface MemoryStoreService {
  readonly isEnabled: () => Effect.Effect<boolean, MemoryStoreError>;
  readonly setEnabled: (enabled: boolean) => Effect.Effect<boolean, MemoryStoreError>;
  readonly list: (input?: {
    readonly projectId?: ProjectId | null | undefined;
    readonly query?: string | undefined;
  }) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryStoreError>;
  readonly search: (input?: {
    readonly projectId?: ProjectId | null | undefined;
    readonly query?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryStoreError>;
  readonly save: (
    input: MemoryStoreSaveInput,
  ) => Effect.Effect<MemoryStoreSaveResult, MemoryStoreError>;
  readonly remove: (id: MemoryId) => Effect.Effect<boolean, MemoryStoreError>;
  readonly clear: () => Effect.Effect<number, MemoryStoreError>;
  readonly renderContext: (input: {
    readonly projectId: ProjectId | null;
    readonly promptText?: string | undefined;
  }) => Effect.Effect<string, MemoryStoreError>;
}

export class MemoryStore extends Context.Service<MemoryStore, MemoryStoreService>()(
  "von/memory/MemoryStore",
) {}

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[^\s"']{6,}/i,
];

/** Blocks obvious secrets, keys, and passwords from ever being written to memory. */
export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

function normalizeText(value: string, maxLength: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) return collapsed;
  return collapsed.slice(0, maxLength).trimEnd();
}

function normalizeTitleKey(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase();
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "have",
  "will",
  "would",
  "could",
  "should",
  "about",
  "what",
  "when",
  "where",
  "which",
  "your",
  "you",
  "are",
  "was",
  "were",
  "been",
  "into",
  "than",
  "then",
  "them",
  "they",
  "just",
  "like",
  "also",
  "very",
  "some",
  "more",
  "here",
  "there",
]);

function extractKeywords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const result = new Set<string>();
  for (const word of words) {
    if (!STOP_WORDS.has(word)) result.add(word);
  }
  return result;
}

function keywordOverlapScore(entry: MemoryEntry, keywords: ReadonlySet<string>): number {
  if (keywords.size === 0) return 0;
  const hay = `${entry.title} ${entry.content}`.toLowerCase();
  let score = 0;
  for (const word of keywords) {
    if (hay.includes(word)) score += 1;
  }
  return score;
}

function rowToEntry(row: MemoryRow): MemoryEntry {
  return {
    id: row.id as MemoryId,
    title: row.title,
    content: row.content,
    projectId: row.project_id as ProjectId | null,
    pinned: row.pinned === 1,
    source: row.source === "auto" ? "auto" : "user",
    createdAt: row.created_at as IsoDateTime,
    updatedAt: row.updated_at as IsoDateTime,
    lastUsedAt: row.last_used_at as IsoDateTime | null,
  };
}

function mapSqlError(operation: string) {
  return (cause: unknown) =>
    new MemoryStoreError({
      operation,
      message: cause instanceof Error ? cause.message : `Memory store '${operation}' failed.`,
      cause,
    });
}

/** Formats recalled entries as a compact notebook block for turn context. */
export function formatMemoryRecallBlock(entries: ReadonlyArray<MemoryEntry>): string {
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => `- **${entry.title}**: ${entry.content}`);
  return [
    "Saved memory (durable notes from earlier conversations; follow the user's latest message if anything conflicts):",
    ...lines,
  ].join("\n");
}

export const make: Effect.Effect<MemoryStoreService, never, SqlClient.SqlClient> = Effect.gen(
  function* () {
    const sql = yield* SqlClient.SqlClient;

    const nowIso = Effect.map(DateTime.now, (now) => DateTime.formatIso(now) as IsoDateTime);

    const pruneStale = (now: DateTime.DateTime) => {
      const cutoffIso = DateTime.formatIso(DateTime.subtract(now, { days: MEMORY_STALE_DAYS }));
      return sql`
        DELETE FROM memories
        WHERE source = 'auto'
          AND pinned = 0
          AND COALESCE(last_used_at, updated_at) < ${cutoffIso}
      `.pipe(Effect.ignore);
    };

    const isEnabled: MemoryStoreService["isEnabled"] = () =>
      sql<{ readonly value: string }>`
        SELECT value FROM memory_settings WHERE key = ${ENABLED_SETTING_KEY} LIMIT 1
      `.pipe(
        Effect.map((rows) => {
          const raw = rows[0]?.value;
          if (raw === undefined) return true;
          return raw !== "false" && raw !== "0";
        }),
        Effect.mapError(mapSqlError("isEnabled")),
      );

    const setEnabled: MemoryStoreService["setEnabled"] = (enabled) =>
      sql`
        INSERT INTO memory_settings (key, value)
        VALUES (${ENABLED_SETTING_KEY}, ${enabled ? "true" : "false"})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `.pipe(Effect.as(enabled), Effect.mapError(mapSqlError("setEnabled")));

    const list: MemoryStoreService["list"] = Effect.fn("MemoryStore.list")(function* (input) {
      const now = yield* DateTime.now;
      yield* pruneStale(now);

      const rows =
        input?.projectId === undefined
          ? yield* sql<MemoryRow>`
              SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
              FROM memories
              ORDER BY pinned DESC, updated_at DESC
            `.pipe(Effect.mapError(mapSqlError("list")))
          : input.projectId === null
            ? yield* sql<MemoryRow>`
                SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
                FROM memories
                WHERE project_id IS NULL
                ORDER BY pinned DESC, updated_at DESC
              `.pipe(Effect.mapError(mapSqlError("list")))
            : yield* sql<MemoryRow>`
                SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
                FROM memories
                WHERE project_id IS NULL OR project_id = ${input.projectId}
                ORDER BY pinned DESC, updated_at DESC
              `.pipe(Effect.mapError(mapSqlError("list")));

      const entries = rows.map(rowToEntry);
      const query = input?.query?.trim().toLowerCase() ?? "";
      if (!query) return entries;
      return entries.filter(
        (entry) =>
          entry.title.toLowerCase().includes(query) || entry.content.toLowerCase().includes(query),
      );
    });

    const search: MemoryStoreService["search"] = Effect.fn("MemoryStore.search")(function* (input) {
      const limit = Math.max(1, Math.min(50, input?.limit ?? MEMORY_RECALL_LIMIT));
      const all = yield* list(
        input?.projectId === undefined ? undefined : { projectId: input.projectId },
      );
      const query = input?.query?.trim() ?? "";
      if (!query) return all.slice(0, limit);

      const keywords = extractKeywords(query);
      const lowered = query.toLowerCase();
      const scored = all
        .map((entry) => {
          const titleMatch = entry.title.toLowerCase().includes(lowered) ? 4 : 0;
          const contentMatch = entry.content.toLowerCase().includes(lowered) ? 2 : 0;
          const overlap = keywordOverlapScore(entry, keywords);
          const score = titleMatch + contentMatch + overlap;
          return { entry, score };
        })
        .filter((item) => item.score > 0)
        .toSorted((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          if (a.entry.pinned !== b.entry.pinned) return a.entry.pinned ? -1 : 1;
          return b.entry.updatedAt.localeCompare(a.entry.updatedAt);
        });
      return scored.slice(0, limit).map((item) => item.entry);
    });

    const save: MemoryStoreService["save"] = Effect.fn("MemoryStore.save")(function* (input) {
      const title = normalizeText(input.title, MEMORY_TITLE_MAX_LENGTH);
      const content = normalizeText(input.content, MEMORY_CONTENT_MAX_LENGTH);
      if (!title) {
        return yield* new MemoryStoreError({
          operation: "save",
          message: "Title cannot be empty.",
        });
      }
      if (!content) {
        return yield* new MemoryStoreError({
          operation: "save",
          message: "Memory cannot be empty.",
        });
      }
      if (looksLikeSecret(title) || looksLikeSecret(content)) {
        return yield* new MemoryStoreError({
          operation: "save",
          message: "Memory cannot contain secrets, keys, or passwords.",
        });
      }

      const now = yield* nowIso;
      const source: MemorySource = input.source ?? "user";
      const projectId: ProjectId | null = input.projectId ?? null;

      // 1. Update explicitly by id if provided and present.
      if (input.id !== undefined) {
        const existingRows = yield* sql<MemoryRow>`
          SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
          FROM memories
          WHERE id = ${input.id}
          LIMIT 1
        `.pipe(Effect.mapError(mapSqlError("save")));
        const existing = existingRows[0];
        if (existing) {
          const nextPinned = input.pinned ?? existing.pinned === 1;
          const nextProjectId = input.projectId === undefined ? existing.project_id : projectId;
          const nextSource: MemorySource =
            source === "user" ? "user" : existing.source === "user" ? "user" : "auto";
          yield* sql`
            UPDATE memories
            SET title = ${title},
                content = ${content},
                project_id = ${nextProjectId},
                pinned = ${nextPinned ? 1 : 0},
                source = ${nextSource},
                updated_at = ${now}
            WHERE id = ${existing.id}
          `.pipe(Effect.mapError(mapSqlError("save")));
          return {
            created: false,
            memory: rowToEntry({
              ...existing,
              title,
              content,
              project_id: nextProjectId,
              pinned: nextPinned ? 1 : 0,
              source: nextSource,
              updated_at: now,
            }),
          };
        }
      }

      // 2. Deduplicate / update in place by normalized title inside the same scope.
      const scopeRows =
        projectId === null
          ? yield* sql<MemoryRow>`
              SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
              FROM memories
              WHERE project_id IS NULL
            `.pipe(Effect.mapError(mapSqlError("save")))
          : yield* sql<MemoryRow>`
              SELECT id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at
              FROM memories
              WHERE project_id = ${projectId}
            `.pipe(Effect.mapError(mapSqlError("save")));

      const titleKey = normalizeTitleKey(title);
      const match = scopeRows.find((row) => normalizeTitleKey(row.title) === titleKey);
      if (match) {
        const nextPinned = input.pinned ?? match.pinned === 1;
        const nextSource: MemorySource =
          source === "user" ? "user" : match.source === "user" ? "user" : "auto";
        yield* sql`
          UPDATE memories
          SET title = ${title},
              content = ${content},
              pinned = ${nextPinned ? 1 : 0},
              source = ${nextSource},
              updated_at = ${now}
          WHERE id = ${match.id}
        `.pipe(Effect.mapError(mapSqlError("save")));
        return {
          created: false,
          memory: rowToEntry({
            ...match,
            title,
            content,
            pinned: nextPinned ? 1 : 0,
            source: nextSource,
            updated_at: now,
          }),
        };
      }

      // 3. Insert a brand-new row.
      const id = NodeCrypto.randomUUID() as MemoryId;
      const pinned = input.pinned ?? false;
      yield* sql`
        INSERT INTO memories (id, title, content, project_id, pinned, source, created_at, updated_at, last_used_at)
        VALUES (${id}, ${title}, ${content}, ${projectId}, ${pinned ? 1 : 0}, ${source}, ${now}, ${now}, NULL)
      `.pipe(Effect.mapError(mapSqlError("save")));

      return {
        created: true,
        memory: {
          id,
          title,
          content,
          projectId,
          pinned,
          source,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: null,
        },
      };
    });

    const remove: MemoryStoreService["remove"] = (id) =>
      sql<{ readonly id: string }>`DELETE FROM memories WHERE id = ${id} RETURNING id`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.mapError(mapSqlError("remove")),
      );

    const clear: MemoryStoreService["clear"] = () =>
      sql<{ readonly id: string }>`DELETE FROM memories RETURNING id`.pipe(
        Effect.map((rows) => rows.length),
        Effect.mapError(mapSqlError("clear")),
      );

    const renderContext: MemoryStoreService["renderContext"] = Effect.fn(
      "MemoryStore.renderContext",
    )(function* (input) {
      const enabled = yield* isEnabled();
      if (!enabled) return "";

      const candidates = yield* list({ projectId: input.projectId });
      if (candidates.length === 0) return "";

      const keywords = extractKeywords(input.promptText ?? "");
      const selected = candidates
        .toSorted((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          const scoreDiff = keywordOverlapScore(b, keywords) - keywordOverlapScore(a, keywords);
          if (scoreDiff !== 0) return scoreDiff;
          const aProject = a.projectId !== null ? 1 : 0;
          const bProject = b.projectId !== null ? 1 : 0;
          if (bProject !== aProject) return bProject - aProject;
          return b.updatedAt.localeCompare(a.updatedAt);
        })
        .slice(0, MEMORY_RECALL_LIMIT);

      const now = yield* nowIso;
      yield* Effect.forEach(
        selected,
        (entry) =>
          sql`UPDATE memories SET last_used_at = ${now} WHERE id = ${entry.id}`.pipe(Effect.ignore),
        { discard: true },
      );

      return formatMemoryRecallBlock(selected);
    });

    return {
      isEnabled,
      setEnabled,
      list,
      search,
      save,
      remove,
      clear,
      renderContext,
    };
  },
);

export const layer: Layer.Layer<MemoryStore, never, SqlClient.SqlClient> = Layer.effect(
  MemoryStore,
  make,
);
