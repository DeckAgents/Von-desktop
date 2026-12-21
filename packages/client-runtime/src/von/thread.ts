import type {
  OrchestrationGetFullThreadDiffInput,
  OrchestrationGetFullThreadDiffResult,
  OrchestrationGetTurnDiffInput,
  OrchestrationGetTurnDiffResult,
  OrchestrationThreadSearchMatch,
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2GetNativeChildWorkResult,
  OrchestrationV2GetOlderSettledThreadsInput,
  OrchestrationV2NativeChildStep,
  OrchestrationV2NativeChildWork,
  OrchestrationV2OlderSettledThreadsPage,
  OrchestrationV2SearchThreadInput,
  OrchestrationV2SearchThreadResult,
  OrchestrationV2SearchThreadsInput,
  OrchestrationV2SearchThreadsResult,
  OrchestrationV2ThreadFamily,
  OrchestrationV2ThreadLinkMetadata,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
  OrchestrationV2WorktreeThreadIds,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@deckcode/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { isVonHttpError } from "./errors.ts";
import type { VonEventBus } from "./events.ts";
import type { VonHttpClient } from "./http.ts";
import {
  buildThreadProjectionSnapshot,
  createInitialThreadStreamState,
  mapSessionInfoToThreadShell,
  mapVonMessageToTurnItems,
  toNonNegativeInt,
  toTrimmedNonEmpty,
  toVonIsoDateTime,
  toVonMessageId,
  toVonProjectId,
  toVonThreadId,
  translateVonEventToDomainEvents,
  type VonThreadStreamState,
} from "./projection.ts";
import type { VonFileDiff, VonSessionInfo, VonSessionMessage } from "./types.ts";

export interface ThreadSnapshotBundle {
  readonly session: VonSessionInfo;
  readonly isRunning: boolean;
  readonly projection: OrchestrationV2ThreadProjection;
}

/**
 * Assemble a complete `OrchestrationV2ThreadProjection` snapshot from Von's
 * session, messages, inbox, permissions, forms, active map, and subagent jobs.
 */
export async function fetchThreadSnapshot(
  http: Pick<
    VonHttpClient,
    | "getSession"
    | "getAllSessionMessages"
    | "getSessionInbox"
    | "getSessionPermissions"
    | "getSessionForms"
    | "getActiveSessions"
    | "listJobs"
  >,
  threadId: string,
  signal?: AbortSignal,
): Promise<ThreadSnapshotBundle> {
  const [session, messages, inbox, permissions, forms, activeMap, jobs] = await Promise.all([
    http.getSession(threadId, signal),
    http.getAllSessionMessages(threadId, signal),
    http.getSessionInbox(threadId, signal).catch(() => []),
    http.getSessionPermissions(threadId, signal).catch(() => []),
    http.getSessionForms(threadId, signal).catch(() => []),
    http.getActiveSessions(signal).catch(() => ({})),
    http
      .listJobs({ sessionID: threadId, kind: "subagent", descendants: true }, signal)
      .catch(() => []),
  ]);

  const isRunning = Object.prototype.hasOwnProperty.call(activeMap, session.id);
  const projection = buildThreadProjectionSnapshot({
    session,
    messages,
    inbox,
    permissions,
    forms,
    jobs,
    isRunning,
  });

  return { session, isRunning, projection };
}

export interface SubscribeThreadOptions {
  readonly http: Pick<
    VonHttpClient,
    | "getSession"
    | "getAllSessionMessages"
    | "getSessionInbox"
    | "getSessionPermissions"
    | "getSessionForms"
    | "getActiveSessions"
    | "listJobs"
  >;
  readonly eventBus: VonEventBus;
  readonly threadId: ThreadId;
  readonly afterSequence?: number | undefined;
}

/**
 * Subscribe to a Von session stream: emits snapshot + synchronized, fans in
 * session and child subagent events monotonically, and re-snapshots on gaps/reconnects.
 */
export function subscribeVonThread(
  options: SubscribeThreadOptions,
): Stream.Stream<OrchestrationV2ThreadStreamItem, Error> {
  return Stream.callback<OrchestrationV2ThreadStreamItem, Error>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        let disposed = false;
        let resyncing = false;
        let streamState: VonThreadStreamState | null = null;
        let currentSequence = options.afterSequence ?? 0;

        const emit = (item: OrchestrationV2ThreadStreamItem) => {
          if (disposed) return;
          Queue.offerUnsafe(queue, item);
        };

        const loadSnapshot = async (isInitial: boolean) => {
          if (disposed || resyncing) return;
          resyncing = true;
          try {
            const bundle = await fetchThreadSnapshot(
              options.http,
              options.threadId,
              controller.signal,
            );
            if (disposed) return;
            currentSequence += 1;
            const snapshotSequence = toNonNegativeInt(currentSequence);
            streamState = createInitialThreadStreamState(
              bundle.projection,
              bundle.session,
              bundle.isRunning,
              currentSequence,
            );
            emit({
              kind: "snapshot",
              snapshotSequence,
              projection: bundle.projection,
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
          if (streamState === null) return;
          const translated = translateVonEventToDomainEvents(busItem.event, streamState);
          streamState = translated.state;
          currentSequence = streamState.nextSequence;
          for (const entry of translated.items) {
            emit({
              kind: "event",
              sequence: entry.sequence,
              event: entry.event,
            });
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

/**
 * Retrieve a single turn item by extracting the matching item from its owning
 * Von message (format `<messageID>:text:<n>`, `<messageID>:reasoning:<n>`,
 * `<messageID>:tool:<toolID>`, or `<messageID>`).
 */
export async function fetchTurnItem(
  http: Pick<VonHttpClient, "getSessionMessage">,
  threadId: ThreadId,
  itemId: TurnItemId,
  signal?: AbortSignal,
): Promise<OrchestrationV2TurnItem | null> {
  const raw = String(itemId);
  const messageId = raw.split(":")[0] ?? raw;
  if (!messageId.startsWith("msg_")) return null;
  try {
    const message = await http.getSessionMessage(threadId, messageId, signal);
    const mapped = mapVonMessageToTurnItems(message, {
      threadId,
      runId: null,
      nodeId: null,
      ordinal: 0,
    });
    return mapped.turnItems.find((item) => item.id === itemId) ?? mapped.turnItems[0] ?? null;
  } catch (error) {
    if (isVonHttpError(error) && error.status === 404) return null;
    throw error;
  }
}

export async function fetchThreadFamily(
  http: Pick<VonHttpClient, "getSessionFamily" | "getActiveSessions">,
  threadId: ThreadId,
  signal?: AbortSignal,
): Promise<OrchestrationV2ThreadFamily> {
  try {
    const [family, activeMap] = await Promise.all([
      http.getSessionFamily(threadId, signal),
      http.getActiveSessions(signal).catch(() => ({})),
    ]);
    const activeIds = new Set(Object.keys(activeMap));
    const rootId = family[0]?.id ? toVonThreadId(family[0].id) : threadId;
    return {
      snapshotSequence: toNonNegativeInt(0),
      threads: family.map((session) =>
        mapSessionInfoToThreadShell(session, {
          isRunning: activeIds.has(session.id),
          rootThreadId: rootId,
        }),
      ),
    };
  } catch (error) {
    if (isVonHttpError(error) && error.status === 404) {
      return { snapshotSequence: toNonNegativeInt(0), threads: [] };
    }
    throw error;
  }
}

export async function fetchNativeChildWork(
  http: Pick<VonHttpClient, "listJobs" | "getAllSessionMessages">,
  threadId: ThreadId,
  signal?: AbortSignal,
): Promise<OrchestrationV2GetNativeChildWorkResult> {
  const jobs = await http
    .listJobs({ sessionID: threadId, kind: "subagent", descendants: true }, signal)
    .catch(() => []);
  const children: Array<OrchestrationV2NativeChildWork> = await Promise.all(
    jobs
      .filter((job) => job.kind === "subagent")
      .map(async (job) => {
        const childId = job.childSessionID ?? job.id;
        let steps: ReadonlyArray<OrchestrationV2NativeChildStep> | null = null;
        if (job.childSessionID !== undefined) {
          try {
            const messages = await http.getAllSessionMessages(job.childSessionID, signal);
            steps = messagesToChildSteps(messages);
          } catch {
            steps = null;
          }
        }
        return {
          conversationId: toTrimmedNonEmpty(childId, job.id),
          role: job.agent ?? "subagent",
          prompt: job.description ?? job.title ?? "",
          steps,
          truncated: false,
        };
      }),
  );
  return { children };
}

function messagesToChildSteps(
  messages: ReadonlyArray<VonSessionMessage>,
): ReadonlyArray<OrchestrationV2NativeChildStep> {
  const steps: Array<OrchestrationV2NativeChildStep> = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    if (msg.type === "user") {
      steps.push({
        index: toNonNegativeInt(i),
        type: "user",
        status: "completed",
        text: (msg as Extract<VonSessionMessage, { readonly type: "user" }>).text,
        toolCalls: [],
      });
    } else if (msg.type === "assistant") {
      const assistant = msg as Extract<VonSessionMessage, { readonly type: "assistant" }>;
      const text = assistant.content
        .filter(
          (p): p is { readonly type: "text"; readonly text: string } =>
            p.type === "text" && typeof p.text === "string",
        )
        .map((p) => p.text)
        .join("");
      const toolCalls = assistant.content
        .filter(
          (
            p,
          ): p is {
            readonly type: "tool";
            readonly id: string;
            readonly name: string;
            readonly state: { readonly status: string; readonly input?: unknown };
          } => p.type === "tool" && typeof p.name === "string",
        )
        .map((p) => ({
          name: p.name,
          input:
            typeof p.state.input === "string" ? p.state.input : JSON.stringify(p.state.input ?? {}),
        }));
      steps.push({
        index: toNonNegativeInt(i),
        type: "assistant",
        status: assistant.time.completed !== undefined ? "completed" : "running",
        text: text.length > 0 ? text : null,
        toolCalls,
      });
    }
  }
  return steps;
}

function formatFileDiffs(diffs: ReadonlyArray<VonFileDiff>): string {
  return diffs
    .map((entry) => entry.patch)
    .filter((patch) => patch.length > 0)
    .join("\n");
}

function collectUserMessageIds(messages: ReadonlyArray<VonSessionMessage>): ReadonlyArray<string> {
  return messages.filter((msg) => msg.type === "user").map((msg) => msg.id);
}

export async function fetchTurnDiff(
  http: Pick<VonHttpClient, "getAllSessionMessages" | "getSessionDiff">,
  input: OrchestrationGetTurnDiffInput,
  signal?: AbortSignal,
): Promise<OrchestrationGetTurnDiffResult> {
  const messages = await http.getAllSessionMessages(input.threadId, signal);
  const userIds = collectUserMessageIds(messages);
  if (userIds.length === 0) {
    return {
      threadId: input.threadId,
      fromTurnCount: input.fromTurnCount,
      toTurnCount: input.toTurnCount,
      diff: "",
    };
  }
  const fromIdx = Math.min(Math.max(0, input.fromTurnCount - 1), userIds.length - 1);
  const toIdx = Math.min(Math.max(fromIdx, input.toTurnCount - 1), userIds.length - 1);
  const fromId = userIds[fromIdx]!;
  const toId = userIds[toIdx];
  const diffs = await http.getSessionDiff(
    input.threadId,
    {
      from: fromId,
      ...(toIdx > fromIdx && toId !== undefined ? { to: toId } : {}),
    },
    signal,
  );
  return {
    threadId: input.threadId,
    fromTurnCount: input.fromTurnCount,
    toTurnCount: input.toTurnCount,
    diff: formatFileDiffs(diffs),
  };
}

export async function fetchFullThreadDiff(
  http: Pick<VonHttpClient, "getAllSessionMessages" | "getSessionDiff">,
  input: OrchestrationGetFullThreadDiffInput,
  signal?: AbortSignal,
): Promise<OrchestrationGetFullThreadDiffResult> {
  const messages = await http.getAllSessionMessages(input.threadId, signal);
  const userIds = collectUserMessageIds(messages);
  if (userIds.length === 0) {
    return {
      threadId: input.threadId,
      fromTurnCount: toNonNegativeInt(0),
      toTurnCount: input.toTurnCount,
      diff: "",
    };
  }
  const firstId = userIds[0]!;
  const lastId = userIds[userIds.length - 1]!;
  const diffs = await http.getSessionDiff(
    input.threadId,
    {
      from: firstId,
      ...(lastId !== firstId ? { to: lastId } : {}),
    },
    signal,
  );
  return {
    threadId: input.threadId,
    fromTurnCount: toNonNegativeInt(0),
    toTurnCount: input.toTurnCount,
    diff: formatFileDiffs(diffs),
  };
}

/**
 * Search across Von sessions. Falls back cleanly to title-only
 * `GET /api/session?search=<text>` when `GET /api/experimental/session/search`
 * returns `503` (e.g. `sqlite_fts` index not yet built).
 */
export async function searchVonThreads(
  http: Pick<VonHttpClient, "searchSessions" | "listSessions" | "getActiveSessions">,
  input: OrchestrationV2SearchThreadsInput,
  signal?: AbortSignal,
): Promise<OrchestrationV2SearchThreadsResult> {
  if (input.titlesOnly === true) {
    return searchThreadsTitleFallback(http, input, signal);
  }
  try {
    const response = await http.searchSessions(
      {
        query: input.query,
        ...(input.projectIds && input.projectIds.length === 1
          ? { project: input.projectIds[0] }
          : {}),
        ...(input.limit !== undefined ? { limit: Math.min(input.limit, 20) } : {}),
      },
      signal,
    );
    const matches: Array<OrchestrationThreadSearchMatch> = [];
    for (const result of response.results ?? []) {
      const firstMatch = result.matches[0];
      const snippet = (firstMatch?.snippet ?? result.title).slice(0, 240);
      matches.push({
        threadId: toVonThreadId(result.sessionID),
        projectId: toVonProjectId(""),
        source: firstMatch?.type === "user" ? "user" : "assistant",
        snippet,
        messageCreatedAt: firstMatch?.time ? toVonIsoDateTime(firstMatch.time) : null,
        hits: result.matches.length,
        ...(firstMatch?.messageID ? { messageId: toVonMessageId(firstMatch.messageID) } : {}),
      });
    }
    return { matches };
  } catch (error) {
    if (isVonHttpError(error) && error.status === 503) {
      return searchThreadsTitleFallback(http, input, signal);
    }
    throw error;
  }
}

async function searchThreadsTitleFallback(
  http: Pick<VonHttpClient, "listSessions" | "getActiveSessions">,
  input: OrchestrationV2SearchThreadsInput,
  signal?: AbortSignal,
): Promise<OrchestrationV2SearchThreadsResult> {
  const [page, activeMap] = await Promise.all([
    http.listSessions(
      {
        search: input.query,
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      },
      signal,
    ),
    http.getActiveSessions(signal).catch(() => ({})),
  ]);
  const activeIds = new Set(Object.keys(activeMap));
  const projectFilter = input.projectIds ? new Set<ProjectId>(input.projectIds) : null;
  const filtered = projectFilter
    ? page.data.filter((s) => projectFilter.has(toVonProjectId(s.projectID)))
    : page.data;

  return {
    matches: filtered.map((session) => ({
      threadId: toVonThreadId(session.id),
      projectId: toVonProjectId(session.projectID),
      source: "user" as const,
      snippet: (session.title ?? "").slice(0, 240),
      messageCreatedAt: toVonIsoDateTime(session.time.updated),
    })),
    threads: filtered.map((session) =>
      mapSessionInfoToThreadShell(session, { isRunning: activeIds.has(session.id) }),
    ),
  };
}

export async function searchVonThread(
  http: Pick<VonHttpClient, "searchSessions">,
  input: OrchestrationV2SearchThreadInput,
  signal?: AbortSignal,
): Promise<OrchestrationV2SearchThreadResult> {
  try {
    const response = await http.searchSessions(
      {
        sessionID: input.threadId,
        query: input.query,
      },
      signal,
    );
    const hits = (response.results ?? []).flatMap((result) => result.matches);
    const total = hits.length;
    const requestedIndex = input.index ?? 0;
    const clampedIndex = total === 0 ? 0 : Math.min(Math.max(0, requestedIndex), total - 1);
    const active = hits[clampedIndex];
    return {
      complete: true,
      snapshotSequence: toNonNegativeInt(0),
      totalMatches: toNonNegativeInt(total),
      activeIndex: toNonNegativeInt(clampedIndex),
      match: active?.messageID
        ? {
            entryId: toTrimmedNonEmpty(active.messageID, active.messageID),
            runId: null,
            occurrence: toNonNegativeInt(clampedIndex),
          }
        : null,
    };
  } catch (error) {
    if (isVonHttpError(error) && error.status === 503) {
      return {
        complete: true,
        snapshotSequence: toNonNegativeInt(0),
        totalMatches: toNonNegativeInt(0),
        activeIndex: toNonNegativeInt(0),
        match: null,
      };
    }
    throw error;
  }
}

export async function fetchWorktreeThreadIds(
  http: Pick<VonHttpClient, "listSessions">,
  worktreePath: string,
  signal?: AbortSignal,
): Promise<OrchestrationV2WorktreeThreadIds> {
  const page = await http.listSessions({ directory: worktreePath, archived: false }, signal);
  return {
    threadIds: page.data.map((session) => toVonThreadId(session.id)),
  };
}

export async function fetchThreadLinkMetadata(
  http: Pick<VonHttpClient, "getSession">,
  threadId: ThreadId,
  signal?: AbortSignal,
): Promise<OrchestrationV2ThreadLinkMetadata | null> {
  try {
    const session = await http.getSession(threadId, signal);
    return {
      title: session.title ?? "",
      projectId: toVonProjectId(session.projectID),
    };
  } catch (error) {
    if (isVonHttpError(error) && error.status === 404) return null;
    throw error;
  }
}

/**
 * Von tracks execution busy/idle (`time.busy`/`time.idle`/`outcome`) and
 * `time.viewed`, not user triage settlement (`settledAt`, `settledOverride`).
 * Return an honest empty page rather than fabricating triage records.
 */
export function getEmptyOlderSettledThreadsPage(
  _input: OrchestrationV2GetOlderSettledThreadsInput,
): OrchestrationV2OlderSettledThreadsPage {
  return {
    snapshotSequence: toNonNegativeInt(0),
    threads: [],
    counts: [],
  };
}

/**
 * Stream command output for an expanded `command_execution` item by bridging
 * `session.shell.*` and `session.tool.progress` events (plus an initial byte
 * read from `GET /api/shell/:id/output` when `itemId` is a `shell:` item).
 */
export function subscribeVonCommandOutput(options: {
  readonly http: Pick<VonHttpClient, "getShellOutput">;
  readonly eventBus: VonEventBus;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
}): Stream.Stream<OrchestrationV2CommandOutputFrame, Error> {
  return Stream.callback<OrchestrationV2CommandOutputFrame, Error>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const rawItemId = String(options.itemId);
        const isShellItem = rawItemId.startsWith("shell:");
        const shellId = isShellItem ? rawItemId.slice("shell:".length) : undefined;
        const toolId = rawItemId.includes(":tool:")
          ? rawItemId.slice(rawItemId.indexOf(":tool:") + ":tool:".length)
          : undefined;

        let disposed = false;
        const emit = (frame: OrchestrationV2CommandOutputFrame) => {
          if (disposed) return;
          Queue.offerUnsafe(queue, frame);
        };

        if (shellId !== undefined) {
          void options.http
            .getShellOutput(shellId, { cursor: 0 }, controller.signal)
            .then((output) => {
              if (disposed) return;
              const text = output.text ?? output.data ?? "";
              emit({
                kind: "replace",
                text,
                truncated: output.truncated === true,
                running: output.eof !== true,
              });
            })
            .catch(() => undefined);
        }

        const removeListener = options.eventBus.addListener((busItem) => {
          if (disposed || busItem.kind !== "event") return;
          const { event } = busItem;
          const data = event.data;
          if (data.sessionID !== options.threadId) return;

          if (event.type === "session.shell.ended" && shellId !== undefined) {
            const shell = data.shell as { readonly id?: string } | undefined;
            if (shell?.id !== shellId) return;
            const output = data.output as
              | { readonly text?: string; readonly data?: string; readonly truncated?: boolean }
              | undefined;
            emit({
              kind: "replace",
              text: output?.text ?? output?.data ?? "",
              truncated: output?.truncated === true,
              running: false,
            });
            Queue.endUnsafe(queue);
            return;
          }

          if (toolId !== undefined && data.id === toolId) {
            if (event.type === "session.tool.progress") {
              const metadata = data.metadata as { readonly output?: unknown } | undefined;
              if (typeof metadata?.output === "string") {
                emit({
                  kind: "replace",
                  text: metadata.output,
                  truncated: false,
                  running: true,
                });
              }
            } else if (
              event.type === "session.tool.success" ||
              event.type === "session.tool.failed"
            ) {
              const content = Array.isArray(data.content) ? data.content : [];
              const text = content
                .map((part) =>
                  typeof part === "object" &&
                  part !== null &&
                  "text" in part &&
                  typeof part.text === "string"
                    ? part.text
                    : "",
                )
                .filter((line) => line.length > 0)
                .join("\n");
              emit({
                kind: "replace",
                text,
                truncated: false,
                running: false,
              });
              Queue.endUnsafe(queue);
            }
          }
        });

        options.eventBus.start();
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
