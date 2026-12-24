import {
  type ChatSideMode,
  type DocumentFormat,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@deckcode/contracts";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Filesystem stat/readdir for artifact discovery.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Path resolution for cross-platform workspace files.
import * as NodePath from "node:path";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../runtime/serverActivation.ts";
import { ChatDocumentStore } from "./ChatDocumentStore.ts";

const EXTENSION_TO_FORMAT: Readonly<Record<string, DocumentFormat>> = {
  ".docx": "docx",
  ".doc": "doc",
  ".rtf": "rtf",
  ".odt": "odt",
  ".xlsx": "xlsx",
  ".xls": "xls",
  ".csv": "csv",
  ".ods": "ods",
  ".pptx": "pptx",
  ".ppt": "ppt",
  ".odp": "odp",
  ".pdf": "pdf",
  ".md": "md",
  ".markdown": "md",
  ".html": "html",
  ".htm": "html",
  ".zip": "zip",
};

const IGNORED_DIRECTORY_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "out",
  "target",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".svelte-kit",
  ".parcel-cache",
  "vendor",
  ".idea",
  ".vscode",
]);

const RECENT_SCAN_MAX_DEPTH = 4;
const RECENT_SCAN_MAX_ENTRIES = 600;
const RECENT_MTIME_SLACK_MS = 2_000;

/** Maps a file path's extension to a supported `DocumentFormat`, or `null` if not an artifact. */
export function artifactFormatFromPath(filePath: string): DocumentFormat | null {
  const ext = NodePath.extname(filePath).toLowerCase();
  return EXTENSION_TO_FORMAT[ext] ?? null;
}

/** Returns true when any path segment is a build, cache, or dependency directory to ignore. */
export function isIgnoredArtifactPath(filePath: string): boolean {
  const segments = filePath.split(/[\\/]+/u);
  for (const segment of segments) {
    if (segment.length > 0 && IGNORED_DIRECTORY_SEGMENTS.has(segment.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * Decides whether a file path should be indexed as an Artifact for the given mode:
 * - Markdown (`.md`, `.markdown`): **Chat mode only**.
 * - All other supported document formats (`.docx`, `.doc`, `.rtf`, `.odt`, `.pptx`, `.ppt`, `.odp`,
 *   `.pdf`, `.xlsx`, `.xls`, `.csv`, `.ods`, `.html`, `.htm`, `.zip`): **Chat and Code modes**.
 */
export function shouldIndexArtifact(input: {
  readonly filePath: string;
  readonly sourceMode: ChatSideMode;
  readonly relativePath?: string | undefined;
}): DocumentFormat | null {
  const format = artifactFormatFromPath(input.filePath);
  if (format === null) return null;
  if (isIgnoredArtifactPath(input.relativePath ?? input.filePath)) return null;
  if (format === "md" && input.sourceMode !== "chat") return null;
  return format;
}

async function scanRecentlyModifiedArtifacts(options: {
  readonly rootDir: string;
  readonly sinceMs: number;
  readonly sourceMode: ChatSideMode;
}): Promise<ReadonlyArray<string>> {
  const matches: string[] = [];
  let visited = 0;

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > RECENT_SCAN_MAX_DEPTH || visited >= RECENT_SCAN_MAX_ENTRIES) return;
    let entries;
    try {
      entries = await NodeFSP.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= RECENT_SCAN_MAX_ENTRIES) return;
      visited += 1;
      const fullPath = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORY_SEGMENTS.has(entry.name.toLowerCase())) continue;
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const rel = NodePath.relative(options.rootDir, fullPath);
        if (
          shouldIndexArtifact({
            filePath: fullPath,
            sourceMode: options.sourceMode,
            relativePath: rel,
          }) === null
        ) {
          continue;
        }
        try {
          const stat = await NodeFSP.stat(fullPath);
          if (stat.mtimeMs >= options.sinceMs) {
            matches.push(fullPath);
          }
        } catch {
          // File disappeared between readdir and stat.
        }
      }
    }
  };

  await walk(options.rootDir, 0);
  return matches;
}

function isWithinDirectory(rootDir: string, targetPath: string): boolean {
  const rel = NodePath.relative(rootDir, targetPath);
  return rel.length > 0 && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
}

/**
 * Automatically indexes document files created or updated by AI agents during runs across both
 * Chat and Code modes. Listens to `run.updated` (completed) and `checkpoint.captured` events so
 * files created via native Write/Edit tools, shell/Python scripts, or `create_document` all appear
 * on the Artifacts page.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const chatDocuments = yield* ChatDocumentStore;
  const homeDir = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const documentsRoot = NodePath.resolve(NodePath.join(homeDir, "Documents", "Von"));

  const indexCandidatePaths = Effect.fn("ArtifactIndexer.indexCandidatePaths")(function* (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly workspaceRoot: string;
    readonly sourceMode: ChatSideMode;
    readonly candidatePaths: ReadonlyArray<string>;
  }) {
    if (input.candidatePaths.length === 0) return;
    const resolvedRoot = NodePath.resolve(input.workspaceRoot);
    const seen = new Set<string>();

    for (const rawPath of input.candidatePaths) {
      const trimmed = rawPath.trim();
      if (trimmed.length === 0) continue;
      const absPath = NodePath.isAbsolute(trimmed)
        ? NodePath.resolve(trimmed)
        : NodePath.resolve(resolvedRoot, trimmed);
      const dedupeKey = platform === "win32" ? absPath.toLowerCase() : absPath;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const inWorkspace = isWithinDirectory(resolvedRoot, absPath);
      const inDocumentsRoot =
        input.sourceMode === "chat" && isWithinDirectory(documentsRoot, absPath);
      if (!inWorkspace && !inDocumentsRoot) continue;

      const relFromWorkspace = inWorkspace
        ? NodePath.relative(resolvedRoot, absPath).split(NodePath.sep).join("/")
        : NodePath.relative(documentsRoot, absPath).split(NodePath.sep).join("/");

      const format = shouldIndexArtifact({
        filePath: absPath,
        sourceMode: input.sourceMode,
        relativePath: relFromWorkspace,
      });
      if (format === null) continue;

      const stat = yield* Effect.tryPromise({
        try: () => NodeFSP.stat(absPath),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null));
      if (stat === null || !stat.isFile()) continue;

      const relativePath = inDocumentsRoot
        ? `Von/${NodePath.relative(documentsRoot, absPath).split(NodePath.sep).join("/")}`
        : relFromWorkspace;

      yield* chatDocuments.register({
        projectId: input.projectId,
        threadId: input.threadId,
        logicalName: relFromWorkspace,
        fileName: NodePath.basename(absPath),
        format,
        template: null,
        relativePath,
        absolutePath: absPath,
        sizeBytes: stat.size,
        sourceMode: input.sourceMode,
      });
    }
  });

  const resolveThreadTarget = Effect.fn("ArtifactIndexer.resolveThreadTarget")(function* (
    threadId: ThreadId,
    explicitCwd?: string | undefined,
  ) {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.deletedAt !== null) return null;
    const projectOpt = yield* projects.getById(thread.projectId);
    if (Option.isNone(projectOpt)) return null;
    const project = projectOpt.value;
    const kindOpt = yield* chatDocuments.projectKind(thread.projectId);
    const isChatThread =
      thread.workspaceMode === "chat" ||
      Option.getOrElse(kindOpt, () => "code" as const) === "chat";
    const sourceMode: ChatSideMode = isChatThread ? "chat" : "code";
    const workspaceRoot = explicitCwd ?? thread.worktreePath ?? project.workspaceRoot;
    return {
      projectId: thread.projectId,
      threadId,
      workspaceRoot,
      sourceMode,
    };
  });

  const captureFromCompletedRun = Effect.fn("ArtifactIndexer.captureFromCompletedRun")(function* (
    threadId: ThreadId,
    runId: RunId,
    startedAtMs: number | null,
  ) {
    const target = yield* resolveThreadTarget(threadId);
    if (target === null) return;

    const records = yield* projections.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunId: runId,
    });
    const candidatePaths: string[] = [];
    for (const item of records.turnItems) {
      if (item.type !== "file_change") continue;
      candidatePaths.push(item.fileName);
      if (item.changes !== undefined) {
        for (const change of item.changes) {
          candidatePaths.push(change.path);
        }
      }
    }

    // Also scan recently modified matching documents in the workspace (catches files written by
    // python/shell commands in non-git folders or Chat notebooks without a git checkpoint).
    if (startedAtMs !== null) {
      const recent = yield* Effect.tryPromise({
        try: () =>
          scanRecentlyModifiedArtifacts({
            rootDir: NodePath.resolve(target.workspaceRoot),
            sinceMs: startedAtMs - RECENT_MTIME_SLACK_MS,
            sourceMode: target.sourceMode,
          }),
        catch: () => [] as ReadonlyArray<string>,
      }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
      candidatePaths.push(...recent);
    }

    yield* indexCandidatePaths({ ...target, candidatePaths });
  });

  const captureFromCheckpoint = Effect.fn("ArtifactIndexer.captureFromCheckpoint")(function* (
    threadId: ThreadId,
    scopeId: string,
    files: ReadonlyArray<{ readonly path: string; readonly kind: string }>,
  ) {
    const context = yield* projections.getCheckpointContext(threadId);
    const scopeCwd = context.checkpointScopes.find((scope) => scope.id === scopeId)?.cwd;
    const target = yield* resolveThreadTarget(threadId, scopeCwd);
    if (target === null) return;

    const candidatePaths = files
      .filter((file) => {
        const kind = file.kind.toLowerCase();
        return kind !== "d" && kind !== "deleted" && kind !== "delete";
      })
      .map((file) => file.path);

    yield* indexCandidatePaths({ ...target, candidatePaths });
  });

  const quietly = <A, E, R>(label: string, threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(label, { threadId, cause: Cause.pretty(cause) }),
      ),
      Effect.asVoid,
    );

  const start = Effect.fn("ArtifactIndexer.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type === "run.updated" && event.payload.status === "completed") {
          const startedAt = event.payload.startedAt ?? event.payload.requestedAt;
          const startedAtMs = startedAt ? DateTime.toEpochMillis(startedAt) : null;
          return quietly(
            "artifact indexing failed after run completion",
            event.threadId,
            captureFromCompletedRun(event.threadId, event.payload.id, startedAtMs),
          );
        }
        if (
          event.type === "checkpoint.captured" &&
          event.payload.status === "ready" &&
          event.payload.runId !== null &&
          event.payload.files.length > 0
        ) {
          return quietly(
            "artifact indexing failed after checkpoint capture",
            event.threadId,
            captureFromCheckpoint(event.threadId, event.payload.scopeId, event.payload.files),
          );
        }
        return Effect.void;
      }),
    );
  });

  return { start, indexCandidatePaths };
});
