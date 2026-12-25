import { ProjectId, ThreadId } from "@von/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A fresh id for a memory that has no other identity.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { estimateTextTokens } from "@von/provider-core/server/handoffBudget";

export class ProjectMemoryStoreError extends Schema.TaggedError<
  ProjectMemoryStoreError,
  { readonly brand: unique symbol }
>()("ProjectMemoryStoreError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Project memory operation '${this.operation}' failed.`;
  }
}

/** What a memory is about. `episodic` is the automatic one-summary-per-thread record. */
export const ProjectMemoryKind = Schema.Literals([
  "fact",
  "convention",
  "architecture",
  "decision",
  "episodic",
]);
export type ProjectMemoryKind = typeof ProjectMemoryKind.Type;

export const ProjectMemoryRecord = Schema.Struct({
  memoryId: Schema.String,
  projectId: ProjectId,
  kind: ProjectMemoryKind,
  title: Schema.String,
  content: Schema.String,
  sourceThreadId: Schema.NullOr(ThreadId),
  pinned: Schema.Boolean,
  /** 0..3; 3 is worth recalling before almost anything else. */
  importance: Schema.Int,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ProjectMemoryRecord = typeof ProjectMemoryRecord.Type;

const ProjectMemoryDbRow = Schema.Struct({
  memoryId: Schema.String,
  projectId: ProjectId,
  kind: ProjectMemoryKind,
  title: Schema.String,
  content: Schema.String,
  sourceThreadId: Schema.NullOr(ThreadId),
  pinned: Schema.BooleanFromBit,
  importance: Schema.Int,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

/** Leaves room for the instruction line and the rest of the first prompt. */
export const PROJECT_MEMORY_CONTEXT_TOKENS = 1200;

const MAX_TITLE_CHARS = 120;
const MAX_CONTENT_CHARS = 320;
/** A thread summary carries both the request and what came of it, so it gets more room. */
const MAX_EPISODIC_CONTENT_CHARS = 520;
const MAX_PINNED = 12;
const MAX_CORE = 16;
const MAX_EPISODIC = 3;
const MAX_SEARCH_TOKENS = 16;

const normalize = (value: string) => value.toLocaleLowerCase();

const searchTokens = (text: string): ReadonlyArray<string> => {
  const tokens = new Set<string>();
  for (const token of normalize(text).split(/[^\p{L}\p{N}]+/u)) {
    if (token.length < 3 || token.length > 40) continue;
    tokens.add(token);
    if (tokens.size >= MAX_SEARCH_TOKENS) break;
  }
  return [...tokens];
};

const compactText = (value: string, maxChars: number): string => {
  const compact = value.replace(/\s+/gu, " ").trim();
  return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 1).trimEnd()}…`;
};

const memoryLine = (memory: ProjectMemoryRecord): string => {
  const title = compactText(memory.title, MAX_TITLE_CHARS);
  const content = compactText(
    memory.content,
    memory.kind === "episodic" ? MAX_EPISODIC_CONTENT_CHARS : MAX_CONTENT_CHARS,
  );
  return `- [${memory.kind}] ${title}: ${content}`;
};

const matches = (memory: ProjectMemoryRecord, tokens: ReadonlyArray<string>): number => {
  if (tokens.length === 0) return 0;
  const title = normalize(memory.title);
  const content = normalize(memory.content);
  let score = 0;
  for (const token of tokens) {
    if (title.includes(token)) score += 3;
    else if (content.includes(token)) score += 1;
  }
  return score;
};

const byRecency = (a: ProjectMemoryRecord, b: ProjectMemoryRecord): number =>
  a.updatedAt === b.updatedAt
    ? a.memoryId.localeCompare(b.memoryId)
    : a.updatedAt < b.updatedAt
      ? 1
      : -1;

const rank = (
  memories: ReadonlyArray<ProjectMemoryRecord>,
  tokens: ReadonlyArray<string>,
): ReadonlyArray<ProjectMemoryRecord> =>
  [...memories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const score = matches(b, tokens) - matches(a, tokens);
    if (score !== 0) return score;
    if (a.importance !== b.importance) return b.importance - a.importance;
    return byRecency(a, b);
  });

export class ProjectMemoryStore extends Context.Service<
  ProjectMemoryStore,
  {
    readonly search: (input: {
      readonly projectId: ProjectId;
      readonly query?: string | undefined;
      readonly kinds?: ReadonlyArray<ProjectMemoryKind> | undefined;
      readonly limit?: number | undefined;
    }) => Effect.Effect<ReadonlyArray<ProjectMemoryRecord>, ProjectMemoryStoreError>;
    readonly upsert: (input: {
      readonly projectId: ProjectId;
      /** Replaces that memory. Omitted: an entry with the same kind and title is updated instead. */
      readonly memoryId?: string | undefined;
      readonly kind: ProjectMemoryKind;
      readonly title: string;
      readonly content: string;
      readonly sourceThreadId?: ThreadId | null | undefined;
      readonly pinned?: boolean | undefined;
      readonly importance?: number | undefined;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<ProjectMemoryRecord, ProjectMemoryStoreError>;
    readonly remove: (input: {
      readonly projectId: ProjectId;
      readonly memoryId: string;
    }) => Effect.Effect<boolean, ProjectMemoryStoreError>;
    /** The compact recall block for a thread's first prompt; empty when the project has nothing. */
    readonly renderContext: (input: {
      readonly projectId: ProjectId;
      readonly promptText: string;
      readonly maxTokens?: number | undefined;
    }) => Effect.Effect<string, ProjectMemoryStoreError>;
    /** Keeps the newest `keep` automatic thread summaries; pinned ones are never pruned. */
    readonly pruneEpisodic: (input: {
      readonly projectId: ProjectId;
      readonly keep: number;
    }) => Effect.Effect<void, ProjectMemoryStoreError>;
  }
>()("von/orchestration-v2/ProjectMemoryStore") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.mapError((cause) => new ProjectMemoryStoreError({ operation, cause })));

  const selectRows = SqlSchema.findAll({
    Request: Schema.Struct({
      projectId: ProjectId,
      memoryId: Schema.optional(Schema.String),
    }),
    Result: ProjectMemoryDbRow,
    execute: (request) => sql`
      SELECT
        memory_id AS "memoryId",
        project_id AS "projectId",
        kind,
        title,
        content,
        source_thread_id AS "sourceThreadId",
        pinned,
        importance,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM project_memories
      WHERE ${sql.and([
        sql`project_id = ${request.projectId}`,
        ...(request.memoryId === undefined ? [] : [sql`memory_id = ${request.memoryId}`]),
      ])}
      ORDER BY updated_at DESC, memory_id ASC
    `,
  });

  const readProject = (projectId: ProjectId) =>
    selectRows({ projectId }).pipe(NodeSqliteClient.readOnly, mapError("readProject"));

  const search: ProjectMemoryStore["Service"]["search"] = Effect.fn("ProjectMemoryStore.search")(
    function* (input) {
      const tokens = searchTokens(input.query ?? "");
      const rows = yield* readProject(input.projectId);
      const kinds = input.kinds;
      const filtered = kinds === undefined ? rows : rows.filter((row) => kinds.includes(row.kind));
      const ranked = rank(filtered, tokens).filter(
        (row) => tokens.length === 0 || row.pinned || matches(row, tokens) > 0,
      );
      return ranked.slice(0, input.limit ?? 20);
    },
    mapError("search"),
  );

  const findReusableId = Effect.fn("ProjectMemoryStore.findReusableId")(function* (
    projectId: ProjectId,
    kind: ProjectMemoryKind,
    title: string,
  ) {
    const rows = yield* readProject(projectId);
    const wanted = normalize(title.trim());
    return rows.find((row) => row.kind === kind && normalize(row.title.trim()) === wanted)
      ?.memoryId;
  });

  const upsert: ProjectMemoryStore["Service"]["upsert"] = Effect.fn("ProjectMemoryStore.upsert")(
    function* (input) {
      const now = input.now ?? (yield* DateTime.now);
      const timestamp = DateTime.formatIso(now);
      const existingId =
        input.memoryId ?? (yield* findReusableId(input.projectId, input.kind, input.title));
      const memoryId = existingId ?? `mem_${NodeCrypto.randomUUID()}`;
      const importance = input.importance ?? (input.kind === "episodic" ? 1 : 2);
      yield* sql`
        INSERT INTO project_memories (
          memory_id,
          project_id,
          kind,
          title,
          content,
          source_thread_id,
          pinned,
          importance,
          created_at,
          updated_at
        )
        VALUES (
          ${memoryId},
          ${input.projectId},
          ${input.kind},
          ${input.title.trim()},
          ${input.content.trim()},
          ${input.sourceThreadId ?? null},
          ${input.pinned === true ? 1 : 0},
          ${importance},
          ${timestamp},
          ${timestamp}
        )
        ON CONFLICT (memory_id)
        DO UPDATE SET
          kind = excluded.kind,
          title = excluded.title,
          content = excluded.content,
          source_thread_id = COALESCE(excluded.source_thread_id, project_memories.source_thread_id),
          pinned = CASE
            WHEN ${input.pinned === undefined ? 0 : 1} = 1 THEN excluded.pinned
            ELSE project_memories.pinned
          END,
          importance = CASE
            WHEN ${input.importance === undefined ? 0 : 1} = 1 THEN excluded.importance
            ELSE project_memories.importance
          END,
          updated_at = excluded.updated_at
        WHERE project_memories.project_id = excluded.project_id
      `;
      const rows = yield* selectRows({ projectId: input.projectId, memoryId });
      const row = rows[0];
      if (row === undefined) {
        return yield* new ProjectMemoryStoreError({
          operation: "upsert",
          cause: new Error("The memory was not written."),
        });
      }
      return row;
    },
    mapError("upsert"),
  );

  const remove: ProjectMemoryStore["Service"]["remove"] = Effect.fn("ProjectMemoryStore.remove")(
    function* (input) {
      const rows = yield* selectRows({ projectId: input.projectId, memoryId: input.memoryId });
      if (rows.length === 0) return false;
      yield* sql`
        DELETE FROM project_memories
        WHERE project_id = ${input.projectId} AND memory_id = ${input.memoryId}
      `;
      return true;
    },
    mapError("remove"),
  );

  const renderContext: ProjectMemoryStore["Service"]["renderContext"] = Effect.fn(
    "ProjectMemoryStore.renderContext",
  )(function* (input) {
    const rows = yield* readProject(input.projectId);
    if (rows.length === 0) return "";
    const tokens = searchTokens(input.promptText);
    const pinned = rows
      .filter((row) => row.pinned)
      .sort(byRecency)
      .slice(0, MAX_PINNED);
    const pinnedIds = new Set(pinned.map((row) => row.memoryId));
    const core = rows
      .filter((row) => !pinnedIds.has(row.memoryId) && row.kind !== "episodic")
      .sort((a, b) =>
        a.importance === b.importance ? byRecency(a, b) : b.importance - a.importance,
      )
      .slice(0, MAX_CORE);
    const episodic = rank(
      rows.filter((row) => !pinnedIds.has(row.memoryId) && row.kind === "episodic"),
      tokens,
    )
      .filter((row) => matches(row, tokens) > 0)
      .slice(0, MAX_EPISODIC);
    const maxTokens = input.maxTokens ?? PROJECT_MEMORY_CONTEXT_TOKENS;
    const header =
      "Project memory (recalled from earlier threads in this project; may be stale, verify before relying on it):";
    const lines: Array<string> = [];
    let used = estimateTextTokens(header);
    for (const memory of [...pinned, ...core, ...episodic]) {
      const line = memoryLine(memory);
      const cost = estimateTextTokens(line);
      if (used + cost > maxTokens) continue;
      used += cost;
      lines.push(line);
    }
    return lines.length === 0 ? "" : `${header}\n${lines.join("\n")}`;
  }, mapError("renderContext"));

  const pruneEpisodic: ProjectMemoryStore["Service"]["pruneEpisodic"] = (input) =>
    sql`
      DELETE FROM project_memories
      WHERE memory_id IN (
        SELECT memory_id FROM project_memories
        WHERE project_id = ${input.projectId} AND kind = 'episodic' AND pinned = 0
        ORDER BY updated_at DESC, memory_id ASC
        LIMIT -1 OFFSET ${Math.max(0, input.keep)}
      )
    `.pipe(Effect.asVoid, mapError("pruneEpisodic"));

  return ProjectMemoryStore.of({ search, upsert, remove, renderContext, pruneEpisodic });
});

export const layer = Layer.effect(ProjectMemoryStore, make);
