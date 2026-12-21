import type {
  OrchestrationProjectShell,
  OrchestrationV2ArchivedShellSnapshot,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@deckcode/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { isVonHttpError } from "./errors.ts";
import type { VonEventBus } from "./events.ts";
import type { VonHttpClient } from "./http.ts";
import {
  mapProjectInfoToProjectShell,
  mapSessionInfoToThreadShell,
  toNonNegativeInt,
  toPositiveInt,
  toVonProjectId,
  toVonThreadId,
} from "./projection.ts";
import type { VonProjectInfo, VonSessionInfo } from "./types.ts";

export interface VonProjectCache {
  readonly getByPath: (worktreePath: string) => ProjectId | undefined;
  readonly setProjects: (projects: ReadonlyArray<VonProjectInfo>) => void;
  readonly upsertProject: (project: VonProjectInfo) => void;
  readonly list: () => ReadonlyArray<VonProjectInfo>;
  readonly clear: () => void;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function createVonProjectCache(): VonProjectCache {
  const byId = new Map<string, VonProjectInfo>();
  const byPath = new Map<string, ProjectId>();

  const indexProject = (project: VonProjectInfo) => {
    byId.set(project.id, project);
    const id = toVonProjectId(project.id);
    byPath.set(normalizePath(project.canonical), id);
    for (const sandbox of project.sandboxes) {
      byPath.set(normalizePath(sandbox), id);
    }
  };

  return {
    getByPath: (worktreePath) => byPath.get(normalizePath(worktreePath)),
    setProjects: (projects) => {
      byId.clear();
      byPath.clear();
      for (const project of projects) {
        indexProject(project);
      }
    },
    upsertProject: (project) => {
      indexProject(project);
    },
    list: () => Array.from(byId.values()),
    clear: () => {
      byId.clear();
      byPath.clear();
    },
  };
}

export interface FetchShellSnapshotOptions {
  readonly projectCache?: VonProjectCache | undefined;
  readonly limit?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export async function fetchAllSessions(
  http: Pick<VonHttpClient, "listSessions">,
  options: {
    readonly archived?: boolean | undefined;
    readonly limit?: number | undefined;
    readonly signal?: AbortSignal | undefined;
  } = {},
): Promise<ReadonlyArray<VonSessionInfo>> {
  const sessions: Array<VonSessionInfo> = [];
  let cursor: string | undefined;
  const pageLimit = options.limit ?? 200;
  for (let i = 0; i < 20; i += 1) {
    const page = await http.listSessions(
      {
        limit: pageLimit,
        order: "desc",
        ...(options.archived !== undefined ? { archived: options.archived } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      },
      options.signal,
    );
    sessions.push(...page.data);
    const next = page.cursor.next;
    if (!next || page.data.length === 0) break;
    cursor = next;
  }
  return sessions;
}

export async function fetchShellSnapshot(
  http: Pick<VonHttpClient, "listProjects" | "listSessions" | "getActiveSessions">,
  options: FetchShellSnapshotOptions = {},
): Promise<{
  readonly snapshot: OrchestrationV2ShellSnapshot;
  readonly sessionsById: Map<string, VonSessionInfo>;
  readonly activeIds: Set<string>;
}> {
  const [projects, sessions, activeMap] = await Promise.all([
    http.listProjects({ signal: options.signal }),
    fetchAllSessions(http, { limit: options.limit, signal: options.signal }),
    http.getActiveSessions(options.signal),
  ]);

  options.projectCache?.setProjects(projects);

  const activeIds = new Set<string>(Object.keys(activeMap));
  const sessionsById = new Map<string, VonSessionInfo>();
  const threads: Array<OrchestrationV2ThreadShell> = [];
  const archivedThreads: Array<OrchestrationV2ThreadShell> = [];

  for (const session of sessions) {
    sessionsById.set(session.id, session);
    const shell = mapSessionInfoToThreadShell(session, {
      isRunning: activeIds.has(session.id),
    });
    if (session.time.archived !== undefined) {
      archivedThreads.push(shell);
    } else {
      threads.push(shell);
    }
  }

  return {
    snapshot: {
      schemaVersion: toPositiveInt(1),
      snapshotSequence: toNonNegativeInt(0),
      threads,
      archivedThreads,
      projects: projects.map(mapProjectInfoToProjectShell),
    },
    sessionsById,
    activeIds,
  };
}

export async function fetchArchivedShellSnapshot(
  http: Pick<VonHttpClient, "listProjects" | "listSessions" | "getActiveSessions">,
  signal?: AbortSignal,
): Promise<OrchestrationV2ArchivedShellSnapshot> {
  const [projects, sessions, activeMap] = await Promise.all([
    http.listProjects({ archived: true, signal }),
    fetchAllSessions(http, { archived: true, signal }),
    http.getActiveSessions(signal),
  ]);
  const activeIds = new Set(Object.keys(activeMap));
  const archivedProjects = projects
    .filter((project) => project.time.archived !== undefined)
    .map(mapProjectInfoToProjectShell);

  return {
    schemaVersion: toPositiveInt(1),
    snapshotSequence: toNonNegativeInt(0),
    threads: sessions.map((session) =>
      mapSessionInfoToThreadShell(session, { isRunning: activeIds.has(session.id) }),
    ),
    projects: archivedProjects,
  };
}

export async function resolveProjectIdByPath(
  http: Pick<VonHttpClient, "listProjects">,
  cache: VonProjectCache,
  worktreePath: string,
  signal?: AbortSignal,
): Promise<ProjectId | undefined> {
  const cached = cache.getByPath(worktreePath);
  if (cached !== undefined) return cached;
  const projects = await http.listProjects({ signal });
  cache.setProjects(projects);
  return cache.getByPath(worktreePath);
}

/**
 * Resolve titles for a batch of thread IDs using the in-memory session cache
 * first, falling back to `GET /api/session/:id` for unloaded IDs (omitting 404s).
 */
export async function resolveThreadTitles(
  http: Pick<VonHttpClient, "getSession" | "listSessions">,
  threadIds: ReadonlyArray<ThreadId>,
  knownTitles?: ReadonlyMap<string, string>,
  signal?: AbortSignal,
): Promise<Record<ThreadId, string>> {
  const result: Record<ThreadId, string> = {};
  const missing: Array<ThreadId> = [];

  for (const id of threadIds) {
    const cached = knownTitles?.get(id);
    if (cached !== undefined) {
      result[id] = cached;
    } else {
      missing.push(id);
    }
  }

  if (missing.length === 0) return result;

  await Promise.all(
    missing.map(async (id) => {
      try {
        const session = await http.getSession(id, signal);
        result[toVonThreadId(session.id)] = session.title ?? "";
      } catch (error) {
        if (isVonHttpError(error) && error.status === 404) return;
        throw error;
      }
    }),
  );

  return result;
}

export interface SubscribeShellOptions {
  readonly http: Pick<
    VonHttpClient,
    "listProjects" | "listSessions" | "getActiveSessions" | "getSession"
  >;
  readonly eventBus: VonEventBus;
  readonly projectCache?: VonProjectCache;
}

/**
 * Subscribe to the Von project & session shell stream.
 * Emits initial `snapshot` + `synchronized`, then applies live `session.*` and
 * `project.updated` events with monotonic sequence numbers, and re-snapshots
 * automatically on SSE reconnect or durable-sequence gap.
 */
export function subscribeVonShell(
  options: SubscribeShellOptions,
): Stream.Stream<OrchestrationV2ShellStreamItem, Error> {
  return Stream.callback<OrchestrationV2ShellStreamItem, Error>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        let sequence = 0;
        let disposed = false;
        let resyncing = false;
        let sessionsById = new Map<string, VonSessionInfo>();
        let activeIds = new Set<string>();

        const nextSeq = () => {
          sequence += 1;
          return toNonNegativeInt(sequence);
        };

        const emit = (item: OrchestrationV2ShellStreamItem) => {
          if (disposed) return;
          Queue.offerUnsafe(queue, item);
        };

        const emitThreadUpdated = (session: VonSessionInfo) => {
          sessionsById.set(session.id, session);
          const location: "active" | "archive" =
            session.time.archived !== undefined ? "archive" : "active";
          emit({
            kind: "thread.updated",
            sequence: nextSeq(),
            location,
            thread: mapSessionInfoToThreadShell(session, {
              isRunning: activeIds.has(session.id),
            }),
          });
        };

        const loadSnapshot = async (isInitial: boolean) => {
          if (disposed || resyncing) return;
          resyncing = true;
          try {
            const loaded = await fetchShellSnapshot(options.http, {
              projectCache: options.projectCache,
              signal: controller.signal,
            });
            if (disposed) return;
            sessionsById = loaded.sessionsById;
            activeIds = loaded.activeIds;
            const snapshotSequence = nextSeq();
            emit({
              kind: "snapshot",
              snapshot: {
                ...loaded.snapshot,
                snapshotSequence,
              },
            });
            if (isInitial) {
              emit({ kind: "synchronized" });
            }
          } catch (error) {
            if (disposed || controller.signal.aborted) return;
            Queue.failCauseUnsafe(
              queue,
              Cause.fail(error instanceof Error ? error : new Error(String(error))),
            );
          } finally {
            resyncing = false;
          }
        };

        const removeListener = options.eventBus.addListener((busItem) => {
          if (disposed) return;
          if (busItem.kind === "resync") {
            void loadSnapshot(false);
            return;
          }
          const { event } = busItem;
          const data = event.data;

          switch (event.type) {
            case "project.updated": {
              const info = data as unknown as VonProjectInfo;
              if (typeof info.id === "string" && typeof info.canonical === "string") {
                options.projectCache?.upsertProject(info);
                const project: OrchestrationProjectShell = mapProjectInfoToProjectShell(info);
                emit({
                  kind: "project.updated",
                  sequence: nextSeq(),
                  project,
                });
              }
              break;
            }

            case "session.created": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              void options.http
                .getSession(sessionID, controller.signal)
                .then((session) => {
                  if (!disposed) emitThreadUpdated(session);
                })
                .catch(() => undefined);
              break;
            }

            case "session.deleted": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              const previous = sessionsById.get(sessionID);
              sessionsById.delete(sessionID);
              activeIds.delete(sessionID);
              emit({
                kind: "thread.removed",
                sequence: nextSeq(),
                location: previous?.time.archived !== undefined ? "archive" : "active",
                threadId: toVonThreadId(sessionID),
              });
              break;
            }

            case "session.renamed": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              const title = typeof data.title === "string" ? data.title : undefined;
              if (!sessionID || title === undefined) break;
              const existing = sessionsById.get(sessionID);
              const nowMs = event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
              if (existing !== undefined) {
                emitThreadUpdated({
                  ...existing,
                  title,
                  time: { ...existing.time, updated: nowMs },
                });
              } else {
                void options.http
                  .getSession(sessionID, controller.signal)
                  .then((session) => {
                    if (!disposed) emitThreadUpdated(session);
                  })
                  .catch(() => undefined);
              }
              break;
            }

            case "session.archived": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              const existing = sessionsById.get(sessionID);
              const nowMs = event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
              if (existing !== undefined) {
                emitThreadUpdated({
                  ...existing,
                  time: {
                    ...existing.time,
                    archived: nowMs,
                    updated: nowMs,
                  },
                });
              }
              break;
            }

            case "session.unarchived": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              const existing = sessionsById.get(sessionID);
              const nowMs = event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
              if (existing !== undefined) {
                const { archived: _archived, ...restTime } = existing.time;
                emitThreadUpdated({
                  ...existing,
                  time: { ...restTime, updated: nowMs },
                });
              }
              break;
            }

            case "session.execution.started": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              activeIds.add(sessionID);
              const existing = sessionsById.get(sessionID);
              const nowMs = event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
              if (existing !== undefined) {
                emitThreadUpdated({
                  ...existing,
                  time: { ...existing.time, busy: nowMs, updated: nowMs },
                });
              }
              break;
            }

            case "session.execution.succeeded":
            case "session.execution.failed":
            case "session.execution.interrupted": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              if (!sessionID) break;
              activeIds.delete(sessionID);
              const outcome: NonNullable<VonSessionInfo["outcome"]> =
                event.type === "session.execution.succeeded"
                  ? "succeeded"
                  : event.type === "session.execution.failed"
                    ? "failed"
                    : "interrupted";
              const existing = sessionsById.get(sessionID);
              const nowMs = event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
              if (existing !== undefined) {
                emitThreadUpdated({
                  ...existing,
                  outcome,
                  time: { ...existing.time, idle: nowMs, updated: nowMs },
                });
              }
              break;
            }

            case "session.viewed": {
              const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
              const idle = typeof data.idle === "number" ? data.idle : undefined;
              if (!sessionID || idle === undefined) break;
              const existing = sessionsById.get(sessionID);
              if (existing !== undefined) {
                emitThreadUpdated({
                  ...existing,
                  time: { ...existing.time, viewed: idle },
                });
              }
              break;
            }

            default:
              break;
          }
        });

        options.eventBus.start();
        void loadSnapshot(true);

        return () => {
          disposed = true;
          controller.abort();
          removeListener();
        };
      }),
      (cleanup) => Effect.sync(cleanup),
    ),
  );
}
