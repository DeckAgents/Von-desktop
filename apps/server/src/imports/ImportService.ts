import {
  ImportArchiveInvalidError,
  ImportPathNotAllowedError,
  ImportSourceUnavailableError,
  IMPORT_SOURCE_LABELS,
  importSourceNotebookKind,
  type ImportCandidateProject,
  type ImportCandidateThread,
  type ImportPreviewInput,
  type ImportPreviewResult,
  type ImportResult,
  type ImportScanResult,
  type ImportSourceId,
  type ImportSourceInput,
  type ImportStartInput,
  type ImportThreadOutcome,
  type ImportedProject,
  type ImportedThread,
  type ProjectId,
} from "@von/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { antigravityAdapter } from "./sources/antigravityAdapter.ts";
import { chatGptAdapter } from "./sources/chatGptAdapter.ts";
import { claudeChatAdapter } from "./sources/claudeChatAdapter.ts";
import { claudeCoworkAdapter } from "./sources/claudeCoworkAdapter.ts";
import { grokBuildAdapter } from "./sources/grokBuildAdapter.ts";
import { kiloCodeAdapter } from "./sources/kiloCodeAdapter.ts";
import { openCodeAdapter } from "./sources/openCodeAdapter.ts";
import type { ImportSourceAdapter, SourceSnapshot } from "./sources/ImportSourceAdapter.ts";
import { importThreadId, SnapshotImporter } from "./SnapshotImporter.ts";

const ADAPTERS: ReadonlyArray<ImportSourceAdapter> = [
  claudeChatAdapter,
  claudeCoworkAdapter,
  chatGptAdapter,
  antigravityAdapter,
  openCodeAdapter,
  kiloCodeAdapter,
  grokBuildAdapter,
];

const isImportSourceUnavailableError = Schema.is(ImportSourceUnavailableError);
const isImportPathNotAllowedError = Schema.is(ImportPathNotAllowedError);

const toImportError = (
  cause: unknown,
  fallbackPath: string,
): ImportSourceUnavailableError | ImportPathNotAllowedError | ImportArchiveInvalidError => {
  if (isImportSourceUnavailableError(cause)) return cause;
  if (isImportPathNotAllowedError(cause)) return cause;
  return new ImportArchiveInvalidError({ path: fallbackPath, reason: String(cause) });
};

const adapterFor = (source: ImportSourceId): ImportSourceAdapter => {
  const adapter = ADAPTERS.find((a) => a.id === source);
  if (adapter === undefined) throw new Error(`No adapter for source '${source}'`);
  return adapter;
};

/** Guard user-supplied paths: must be absolute, no traversal, no `..`. */
function assertPathAllowed(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "") throw new ImportPathNotAllowedError({ path, reason: "empty path" });
  if (trimmed.includes("\0")) throw new ImportPathNotAllowedError({ path, reason: "null byte" });
  // Reject obvious traversal attempts in user-supplied paths.
  const normalized = trimmed.replace(/\\/g, "/");
  if (normalized.split("/").some((seg) => seg === "..")) {
    throw new ImportPathNotAllowedError({ path, reason: "path traversal" });
  }
  return trimmed;
}

async function safeOpen(source: ImportSourceId, input: ImportSourceInput): Promise<SourceSnapshot> {
  const adapter = adapterFor(source);
  const location = input.kind === "path" ? assertPathAllowed(input.path) : undefined;
  try {
    return await adapter.open(location);
  } catch (cause) {
    throw new ImportSourceUnavailableError({
      source,
      reason: String(cause instanceof Error ? cause.message : cause),
    });
  }
}

function toCandidateThread(
  source: ImportSourceId,
  t: ImportedThread,
  alreadyImported: boolean,
): ImportCandidateThread {
  return {
    externalId: t.externalId,
    ...(t.externalProjectId !== undefined ? { externalProjectId: t.externalProjectId } : {}),
    title: t.title,
    messageCount: t.messages.length,
    lastActiveAt: t.updatedAt,
    alreadyImported,
  };
}

function toCandidateProjects(
  source: ImportSourceId,
  snap: SourceSnapshot,
): ImportCandidateProject[] {
  const kind = importSourceNotebookKind(source);
  return snap.projects.map((p: ImportedProject): ImportCandidateProject => ({
    externalId: p.externalId,
    name: p.name,
    kind,
    ...(p.workspaceRoot !== undefined ? { workspaceRoot: p.workspaceRoot } : {}),
    threadCount: p.threadCount,
    lastActiveAt: p.updatedAt,
  }));
}

const make = Effect.gen(function* () {
  const snapshotImporter = yield* SnapshotImporter;

  const scan = Effect.fn("ImportService.scan")(function* (source: ImportSourceId | undefined) {
    const adapters = source !== undefined ? [adapterFor(source)] : ADAPTERS;
    const detections = yield* Effect.forEach(adapters, (adapter) =>
      Effect.promise(async () => {
        try {
          const d = await adapter.detect();
          // counts are unknown until open(); report availability only
          return {
            source: adapter.id,
            availability: d.available ? ("auto" as const) : ("none" as const),
            ...(d.location !== undefined ? { location: d.location } : {}),
            ...(d.versionHint !== undefined ? { versionHint: d.versionHint } : {}),
            projectCount: 0,
            threadCount: 0,
            empty: !d.available,
          };
        } catch {
          return {
            source: adapter.id,
            availability: "none" as const,
            projectCount: 0,
            threadCount: 0,
            empty: true,
          };
        }
      }),
    );
    return {
      detections,
      scannedAt: DateTime.formatIso(DateTime.nowUnsafe()),
    } satisfies ImportScanResult;
  });

  const preview = Effect.fn("ImportService.preview")(function* (input: ImportPreviewInput) {
    const snap = yield* Effect.tryPromise({
      try: () => safeOpen(input.source, input.input),
      catch: (cause) => toImportError(cause, input.input.kind === "path" ? input.input.path : ""),
    });
    return {
      source: input.source,
      projects: toCandidateProjects(input.source, snap),
      threads: snap.threads.map((t) => toCandidateThread(input.source, t, false)),
    } satisfies ImportPreviewResult;
  });

  const start = Effect.fn("ImportService.start")(function* (input: ImportStartInput) {
    const source = input.source;
    const kind = importSourceNotebookKind(source);
    const snap = yield* Effect.tryPromise({
      try: () => safeOpen(source, input.input),
      catch: (cause) => toImportError(cause, input.input.kind === "path" ? input.input.path : ""),
    });

    const modelSelection =
      input.modelSelection ?? (yield* snapshotImporter.defaultModelSelection());

    // filter selection
    const selection = input.selection;
    const threads =
      selection === undefined
        ? snap.threads
        : snap.threads.filter((t) =>
            selection.some(
              (s) =>
                s.externalId === t.externalId &&
                (s.externalProjectId === undefined || s.externalProjectId === t.externalProjectId),
            ),
          );

    // Resolve projects.
    const createdProjectIds: ProjectId[] = [];
    const projectIdForThread = new Map<string, ProjectId>();
    const projectIdByExternal = new Map<string, ProjectId>();

    // Map project-external -> candidate project
    const projectByExternal = new Map<string, ImportedProject>();
    for (const p of snap.projects) projectByExternal.set(p.externalId, p);

    // group threads by externalProjectId
    const groups = new Map<string, ImportedThread[]>();
    for (const t of threads) {
      const key = t.externalProjectId ?? `__source__:${source}`;
      const arr = groups.get(key) ?? [];
      arr.push(t);
      groups.set(key, arr);
    }

    for (const [key, groupThreads] of groups) {
      const candidate = projectByExternal.get(key);
      const projectName = candidate?.name ?? IMPORT_SOURCE_LABELS[source];
      let projectId: ProjectId;
      if (kind === "chat") {
        const created = yield* snapshotImporter
          .createChatNotebook(projectName)
          .pipe(Effect.catch(() => snapshotImporter.createScratchCodeProject(projectName)));
        projectId = created.projectId;
        createdProjectIds.push(projectId);
      } else {
        const root = candidate?.workspaceRoot;
        const existing =
          root !== undefined ? yield* snapshotImporter.findProjectByWorkspaceRoot(root) : null;
        if (existing != null) {
          projectId = existing.id;
        } else {
          const created = yield* snapshotImporter
            .createScratchCodeProject(projectName)
            .pipe(Effect.catch(() => snapshotImporter.createChatNotebook(projectName)));
          projectId = created.projectId;
          createdProjectIds.push(projectId);
        }
      }
      projectIdByExternal.set(key, projectId);
      for (const t of groupThreads) projectIdForThread.set(threadKey(t), projectId);
    }

    // providerInstanceId from modelSelection
    const providerInstanceId = modelSelection.instanceId;

    const outcomes: ImportThreadOutcome[] = [];
    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const thread of threads) {
      const externalId = thread.externalId;
      const key = thread.externalProjectId ?? `__source__:${source}`;
      const projectId = projectIdForThread.get(threadKey(thread)) ?? projectIdByExternal.get(key);
      if (projectId === undefined) {
        failedCount += 1;
        outcomes.push({
          externalId,
          status: "failed",
          reason: "no destination project",
          messageCount: thread.messages.length,
        });
        continue;
      }
      const result = yield* snapshotImporter
        .importSnapshotThread({
          projectId,
          thread,
          modelSelection,
          providerInstanceId,
          workspaceMode: kind,
          worktreePath: null,
          branch: null,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.succeed({
              threadId: importThreadId(source, externalId),
              status: "failed" as const,
              messageCount: 0,
              error: String(cause),
            }),
          ),
        );
      const status = result.status;
      const outcome: ImportThreadOutcome = {
        externalId,
        status,
        threadId: result.threadId,
        projectId,
        messageCount: result.messageCount,
      };
      if (status === "imported") importedCount += 1;
      else if (status === "skipped") skippedCount += 1;
      else failedCount += 1;
      outcomes.push(outcome);
    }

    return {
      source,
      importedCount,
      skippedCount,
      failedCount,
      createdProjectIds,
      outcomes,
    } satisfies ImportResult;
  });

  return { scan, preview, start, ADAPTERS };
});

function threadKey(t: ImportedThread): string {
  return `${t.externalProjectId ?? ""}::${t.externalId}`;
}

export class ImportService extends Context.Service<ImportService, Effect.Success<typeof make>>()(
  "von/imports/ImportService",
) {}

export const layer = Layer.effect(ImportService, make);
