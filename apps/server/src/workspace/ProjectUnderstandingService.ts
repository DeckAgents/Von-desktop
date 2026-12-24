// @effect-diagnostics nodeBuiltinImport:off -- Local workspace indexer scans project files on disk.
import {
  ProjectId,
  ProjectUnderstandingError,
  type ProjectUnderstandingRelatedFile,
  type ProjectUnderstandingState,
} from "@von/contracts";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeStringList = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-electron",
  "build",
  ".next",
  ".turbo",
  ".vite-plus",
  "coverage",
  "target",
]);

const SKIP_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".db",
  ".sqlite",
]);

const MAX_INDEXABLE_BYTES = 256 * 1024;

/** Local domain synonym clusters so meaning-based queries find related modules without network calls. */
const CONCEPT_CLUSTERS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    "refund",
    "refunds",
    "billing",
    "invoice",
    "invoices",
    "payment",
    "payments",
    "stripe",
    "charge",
  ],
  ["auth", "login", "oauth", "session", "token", "jwt", "password", "signup", "signin"],
  ["memory", "fact", "facts", "profile", "recall", "remember", "preference"],
  ["review", "diff", "merge", "approval", "inbox", "risk", "pr"],
  ["skill", "skills", "plugin", "plugins", "scanner", "safety", "sandbox"],
  ["search", "research", "citation", "citations", "tavily", "brave", "exa", "searxng"],
];

export function expandQueryTerms(query: string): ReadonlySet<string> {
  const baseTerms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  const expanded = new Set<string>(baseTerms);
  for (const term of baseTerms) {
    for (const cluster of CONCEPT_CLUSTERS) {
      if (cluster.includes(term)) {
        for (const related of cluster) expanded.add(related);
      }
    }
  }
  return expanded;
}

export function extractSymbolsAndImports(content: string): {
  readonly symbols: ReadonlyArray<string>;
  readonly imports: ReadonlyArray<string>;
} {
  const symbols = new Set<string>();
  const imports = new Set<string>();
  for (const match of content.matchAll(
    /\b(?:export\s+)?(?:async\s+)?(?:function|class|const|interface|type)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
  )) {
    if (match[1]) symbols.add(match[1]);
  }
  for (const match of content.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
    if (match[1]) imports.add(match[1]);
  }
  return {
    symbols: [...symbols].slice(0, 60),
    imports: [...imports].slice(0, 40),
  };
}

async function collectWorkspaceFiles(
  rootDir: string,
  relDir = "",
): Promise<
  Array<{ readonly relativePath: string; readonly fullPath: string; readonly mtimeMs: number }>
> {
  const dirPath = relDir ? NodePath.join(rootDir, relDir) : rootDir;
  const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  const results: Array<{ relativePath: string; fullPath: string; mtimeMs: number }> = [];
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    const full = NodePath.join(rootDir, rel);
    if (entry.isDirectory()) {
      const nested = await collectWorkspaceFiles(rootDir, rel);
      results.push(...nested);
    } else if (entry.isFile()) {
      const ext = NodePath.extname(entry.name).toLowerCase();
      if (SKIP_EXTS.has(ext)) continue;
      const stat = await NodeFSP.stat(full).catch(() => null);
      if (!stat || stat.size > MAX_INDEXABLE_BYTES) continue;
      results.push({ relativePath: rel, fullPath: full, mtimeMs: Math.trunc(stat.mtimeMs) });
    }
  }
  return results;
}

export class ProjectUnderstandingService extends Context.Service<
  ProjectUnderstandingService,
  {
    readonly getStatus: (
      projectId: ProjectId,
    ) => Effect.Effect<ProjectUnderstandingState, ProjectUnderstandingError>;
    readonly setPaused: (input: {
      readonly projectId: ProjectId;
      readonly paused: boolean;
    }) => Effect.Effect<ProjectUnderstandingState, ProjectUnderstandingError>;
    readonly indexWorkspace: (input: {
      readonly projectId: ProjectId;
      readonly workspacePath: string;
    }) => Effect.Effect<ProjectUnderstandingState, ProjectUnderstandingError>;
    readonly queryRelated: (input: {
      readonly projectId: ProjectId;
      readonly query: string;
      readonly limit?: number | undefined;
    }) => Effect.Effect<ReadonlyArray<ProjectUnderstandingRelatedFile>, ProjectUnderstandingError>;
  }
>()("von/workspace/ProjectUnderstandingService") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProjectUnderstandingError({
              operation,
              detail: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );

  const getStatus: ProjectUnderstandingService["Service"]["getStatus"] = Effect.fn(
    "ProjectUnderstandingService.getStatus",
  )(function* (projectId) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<{
      readonly status: "idle" | "reading" | "ready" | "paused" | "disabled";
      readonly progressPercent: number;
      readonly paused: number;
      readonly disabled: number;
      readonly fileCount: number;
      readonly symbolCount: number;
      readonly updatedAt: string;
    }>`
      SELECT
        status,
        progress_percent AS "progressPercent",
        paused,
        disabled,
        file_count AS "fileCount",
        symbol_count AS "symbolCount",
        updated_at AS "updatedAt"
      FROM project_understanding_state
      WHERE project_id = ${projectId}
    `.pipe(NodeSqliteClient.readOnly, mapError("getStatus"));
    const row = rows[0];
    if (!row) {
      return {
        projectId,
        status: "idle" as const,
        progressPercent: 0,
        paused: false,
        disabled: false,
        fileCount: 0,
        symbolCount: 0,
        updatedAt: now,
      };
    }
    return {
      projectId,
      status: row.status,
      progressPercent: row.progressPercent,
      paused: row.paused !== 0,
      disabled: row.disabled !== 0,
      fileCount: row.fileCount,
      symbolCount: row.symbolCount,
      updatedAt: row.updatedAt,
    };
  }, mapError("getStatus"));

  const setPaused: ProjectUnderstandingService["Service"]["setPaused"] = Effect.fn(
    "ProjectUnderstandingService.setPaused",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const current = yield* getStatus(input.projectId);
    const nextStatus = input.paused ? "paused" : current.fileCount > 0 ? "ready" : "idle";
    yield* sql`
      INSERT INTO project_understanding_state (
        project_id, status, progress_percent, paused, disabled, file_count, symbol_count, updated_at
      )
      VALUES (
        ${input.projectId}, ${nextStatus}, ${current.progressPercent},
        ${input.paused ? 1 : 0}, ${current.disabled ? 1 : 0},
        ${current.fileCount}, ${current.symbolCount}, ${now}
      )
      ON CONFLICT (project_id) DO UPDATE SET
        status = excluded.status,
        paused = excluded.paused,
        updated_at = excluded.updated_at
    `.pipe(mapError("setPaused"));
    return yield* getStatus(input.projectId);
  }, mapError("setPaused"));

  const indexWorkspace: ProjectUnderstandingService["Service"]["indexWorkspace"] = Effect.fn(
    "ProjectUnderstandingService.indexWorkspace",
  )(function* (input) {
    const current = yield* getStatus(input.projectId);
    if (current.paused || current.disabled) return current;

    const files = yield* Effect.tryPromise({
      try: () => collectWorkspaceFiles(input.workspacePath),
      catch: (err) =>
        new ProjectUnderstandingError({
          operation: "indexWorkspace",
          detail: err instanceof Error ? err.message : String(err),
        }),
    });

    const existingRows = yield* sql<{
      readonly relativePath: string;
      readonly mtimeMs: number;
    }>`
      SELECT relative_path AS "relativePath", mtime_ms AS "mtimeMs"
      FROM project_understanding_files
      WHERE project_id = ${input.projectId}
    `.pipe(NodeSqliteClient.readOnly, mapError("indexWorkspace:existing"));
    const existingMtime = new Map(existingRows.map((r) => [r.relativePath, r.mtimeMs]));

    let totalSymbols = 0;
    for (const file of files) {
      const prevMtime = existingMtime.get(file.relativePath);
      if (prevMtime === file.mtimeMs) continue;
      const content = yield* Effect.tryPromise({
        try: () => NodeFSP.readFile(file.fullPath, "utf8"),
        catch: () => "",
      }).pipe(Effect.orElseSucceed(() => ""));
      const { symbols, imports } = extractSymbolsAndImports(content);
      totalSymbols += symbols.length;
      const keywordsText = [file.relativePath, ...symbols, ...imports].join(" ").toLowerCase();
      const symbolsJson = yield* encodeStringList(symbols).pipe(mapError("indexWorkspace:symbols"));
      const importsJson = yield* encodeStringList(imports).pipe(mapError("indexWorkspace:imports"));
      yield* sql`
        INSERT INTO project_understanding_files (
          project_id, relative_path, mtime_ms, symbols_json, imports_json, keywords_text
        )
        VALUES (
          ${input.projectId}, ${file.relativePath}, ${file.mtimeMs},
          ${symbolsJson}, ${importsJson}, ${keywordsText}
        )
        ON CONFLICT (project_id, relative_path) DO UPDATE SET
          mtime_ms = excluded.mtime_ms,
          symbols_json = excluded.symbols_json,
          imports_json = excluded.imports_json,
          keywords_text = excluded.keywords_text
      `.pipe(mapError("indexWorkspace:upsertFile"));
    }

    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO project_understanding_state (
        project_id, status, progress_percent, paused, disabled, file_count, symbol_count, updated_at
      )
      VALUES (
        ${input.projectId}, 'ready', 100, 0, 0, ${files.length}, ${totalSymbols}, ${now}
      )
      ON CONFLICT (project_id) DO UPDATE SET
        status = 'ready',
        progress_percent = 100,
        file_count = excluded.file_count,
        symbol_count = MAX(project_understanding_state.symbol_count, excluded.symbol_count),
        updated_at = excluded.updated_at
    `.pipe(mapError("indexWorkspace:state"));

    return yield* getStatus(input.projectId);
  }, mapError("indexWorkspace"));

  const queryRelated: ProjectUnderstandingService["Service"]["queryRelated"] = Effect.fn(
    "ProjectUnderstandingService.queryRelated",
  )(function* (input) {
    const terms = expandQueryTerms(input.query);
    if (terms.size === 0) return [];
    const rows = yield* sql<{
      readonly relativePath: string;
      readonly keywordsText: string;
    }>`
      SELECT relative_path AS "relativePath", keywords_text AS "keywordsText"
      FROM project_understanding_files
      WHERE project_id = ${input.projectId}
    `.pipe(NodeSqliteClient.readOnly, mapError("queryRelated"));

    const rawTerms = new Set(
      input.query
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((t) => t.length >= 2),
    );

    const scored: Array<ProjectUnderstandingRelatedFile> = [];
    for (const row of rows) {
      let score = 0;
      let directMatch = false;
      for (const term of terms) {
        if (row.keywordsText.includes(term)) {
          const isDirect = rawTerms.has(term);
          if (isDirect) directMatch = true;
          score += isDirect ? 3 : 1;
        }
      }
      if (score > 0) {
        scored.push({
          relativePath: row.relativePath,
          score,
          reason: directMatch ? "Matches symbol or path" : "Related concept",
          related: !directMatch,
        });
      }
    }

    return scored
      .toSorted((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath))
      .slice(0, input.limit ?? 12);
  }, mapError("queryRelated"));

  return ProjectUnderstandingService.of({
    getStatus,
    setPaused,
    indexWorkspace,
    queryRelated,
  });
});

export const layer = Layer.effect(ProjectUnderstandingService, make);
