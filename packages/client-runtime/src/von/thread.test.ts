import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import type { OrchestrationV2ThreadStreamItem, ThreadId } from "@deckcode/contracts";
import { isVonUnsupportedError } from "./errors.ts";
import { createVonEventBus } from "./events.ts";
import { createVonHttpClient } from "./http.ts";
import { createVonProjectCache } from "./shell.ts";
import { createVonRpcClient } from "./client.ts";
import {
  fetchFullThreadDiff,
  fetchNativeChildWork,
  fetchThreadFamily,
  getEmptyOlderSettledThreadsPage,
  searchVonThread,
  searchVonThreads,
  subscribeVonThread,
} from "./thread.ts";
import type { VonSessionInfo } from "./types.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sessionFixture: VonSessionInfo = {
  id: "ses_read_01",
  projectID: "prj_01",
  title: "Initial title",
  time: { created: 1_700_000_000_000, updated: 1_700_000_005_000 },
  location: { directory: "/repo" },
};

describe("von/thread", () => {
  it.effect("streams snapshot, synchronized, live events, and re-snapshots on SSE gap", () =>
    Effect.gen(function* () {
      let messageReads = 0;
      const authHeaders: Array<string | null> = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const headers = new Headers(init?.headers);
        authHeaders.push(headers.get("Authorization"));
        const url = new URL(String(input));

        if (url.pathname === "/api/session/ses_read_01") {
          return jsonResponse({ data: sessionFixture });
        }
        if (url.pathname === "/api/session/ses_read_01/message") {
          messageReads += 1;
          return jsonResponse({
            data: [
              {
                id: "msg_01",
                type: "user",
                text: "Hello Von",
                time: { created: 1_700_000_001_000 },
              },
            ],
            cursor: {},
          });
        }
        if (url.pathname === "/api/session/ses_read_01/inbox") return jsonResponse({ data: [] });
        if (url.pathname === "/api/session/ses_read_01/permission")
          return jsonResponse({ data: [] });
        if (url.pathname === "/api/session/ses_read_01/form") return jsonResponse({ data: [] });
        if (url.pathname === "/api/session/active") return jsonResponse({ data: {} });
        if (url.pathname === "/api/experimental/job") return jsonResponse({ data: [] });
        return new Response("not found", { status: 404 });
      };

      const http = createVonHttpClient({
        baseUrl: "http://127.0.0.1:4096",
        credential: "secret-pass",
        fetchImpl,
      });
      const eventBus = createVonEventBus({
        http: {
          // Keep SSE idle in this unit test so events are injected deterministically.
          openEventStream: () => new Promise<Response>(() => undefined),
        },
      });
      const synchronized = yield* Deferred.make<void>();

      const stream = subscribeVonThread({
        http,
        eventBus,
        threadId: "ses_read_01" as ThreadId,
      }).pipe(
        Stream.tap((item) =>
          item.kind === "synchronized" ? Deferred.succeed(synchronized, undefined) : Effect.void,
        ),
        Stream.take(5),
      );

      const items = yield* Effect.gen(function* () {
        const fiber = yield* Stream.runCollect(stream).pipe(Effect.forkChild);
        yield* Deferred.await(synchronized);
        eventBus.dispatchEvent({
          id: "evt_1",
          type: "session.renamed",
          durable: { aggregateID: "ses_read_01", seq: 1, version: 1 },
          data: { sessionID: "ses_read_01", title: "Renamed live" },
        });
        // Jump 1 -> 4 to trigger gap resync.
        eventBus.dispatchEvent({
          id: "evt_4",
          type: "session.renamed",
          durable: { aggregateID: "ses_read_01", seq: 4, version: 1 },
          data: { sessionID: "ses_read_01", title: "After gap" },
        });
        const collected = yield* Fiber.join(fiber);
        return collected as ReadonlyArray<OrchestrationV2ThreadStreamItem>;
      }).pipe(Effect.ensuring(Effect.sync(() => eventBus.stop())));

      expect(items[0]?.kind).toBe("snapshot");
      expect(items[1]?.kind).toBe("synchronized");
      expect(items[2]?.kind).toBe("event");
      expect(items.some((item, idx) => idx > 1 && item.kind === "snapshot")).toBe(true);
      expect(messageReads).toBeGreaterThanOrEqual(2);
      expect(authHeaders.every((h) => h === `Basic ${btoa("von:secret-pass")}`)).toBe(true);
    }),
  );

  it("handles family, native child work, full-thread diff, and search 503 title fallback", async () => {
    const requestedDiffUrls: Array<string> = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/experimental/session/ses_read_01/family") {
        return jsonResponse({
          data: [
            sessionFixture,
            { ...sessionFixture, id: "ses_child_01", parentID: "ses_read_01", title: "Child" },
          ],
        });
      }
      if (url.pathname === "/api/session/active") {
        return jsonResponse({ data: { ses_child_01: { type: "running" } } });
      }
      if (url.pathname === "/api/experimental/job") {
        return jsonResponse({
          data: [
            {
              id: "job_1",
              sessionID: "ses_read_01",
              kind: "subagent",
              status: "running",
              childSessionID: "ses_child_01",
              agent: "explore",
              description: "Explore repo",
              time: { started: 1_700_000_002_000 },
            },
          ],
        });
      }
      if (url.pathname === "/api/session/ses_child_01/message") {
        return jsonResponse({
          data: [
            {
              id: "msg_c1",
              type: "user",
              text: "Explore repo",
              time: { created: 1_700_000_002_000 },
            },
          ],
          cursor: {},
        });
      }
      if (url.pathname === "/api/session/ses_read_01/message") {
        return jsonResponse({
          data: [
            { id: "msg_u1", type: "user", text: "First", time: { created: 1_700_000_001_000 } },
            { id: "msg_u2", type: "user", text: "Second", time: { created: 1_700_000_002_000 } },
          ],
          cursor: {},
        });
      }
      if (url.pathname === "/api/session/ses_read_01/diff") {
        requestedDiffUrls.push(url.search);
        return jsonResponse({
          data: [
            {
              file: "a.ts",
              patch: "diff --git a/a.ts b/a.ts",
              additions: 1,
              deletions: 0,
              status: "modified",
            },
          ],
        });
      }
      if (url.pathname === "/api/experimental/session/search") {
        return jsonResponse({ error: "FTS index not built" }, 503);
      }
      if (url.pathname === "/api/session") {
        return jsonResponse({ data: [sessionFixture], cursor: {} });
      }
      return new Response("not found", { status: 404 });
    };

    const http = createVonHttpClient({ baseUrl: "http://127.0.0.1:4096", fetchImpl });

    const family = await fetchThreadFamily(http, "ses_read_01" as ThreadId);
    expect(family.threads).toHaveLength(2);
    expect(family.threads[1]?.status).toBe("running");

    const children = await fetchNativeChildWork(http, "ses_read_01" as ThreadId);
    expect(children.children).toHaveLength(1);
    expect(children.children[0]?.steps).toHaveLength(1);

    const diff = await fetchFullThreadDiff(http, {
      threadId: "ses_read_01" as ThreadId,
      toTurnCount: 2 as never,
    });
    expect(requestedDiffUrls[0]).toBe("?from=msg_u1&to=msg_u2");
    expect(diff.diff).toContain("diff --git");

    const search = await searchVonThreads(http, { query: "Initial" });
    expect(search.matches).toHaveLength(1);
    expect(search.matches[0]?.snippet).toBe("Initial title");

    const inThread = await searchVonThread(http, {
      threadId: "ses_read_01" as ThreadId,
      query: "Initial",
    });
    expect(inThread.totalMatches).toBe(0);
    expect(inThread.match).toBeNull();

    const olderSettled = getEmptyOlderSettledThreadsPage({
      before: { settledAt: "2026-01-01T00:00:00.000Z" },
      limit: 10,
    });
    expect(olderSettled.threads).toEqual([]);
    expect(olderSettled.counts).toEqual([]);
  });

  it.effect("returns VonUnsupportedError for write tags and prompt suggestions", () =>
    Effect.gen(function* () {
      const http = createVonHttpClient({
        baseUrl: "http://127.0.0.1:4096",
        fetchImpl: async () => jsonResponse({}),
      });
      const eventBus = createVonEventBus({
        http: { openEventStream: () => new Promise<Response>(() => undefined) },
      });
      const client = createVonRpcClient({
        http,
        eventBus,
        projectCache: createVonProjectCache(),
        getServerConfig: () => Promise.reject(new Error("unused")),
        subscribeServerConfig: () => Stream.empty,
      });

      yield* Effect.gen(function* () {
        const dispatchExit = yield* Effect.exit(
          client["orchestration.dispatchCommand"]({} as never),
        );
        expect(dispatchExit._tag).toBe("Failure");
        if (dispatchExit._tag === "Failure") {
          const err = dispatchExit.cause.reasons[0] as {
            readonly error?: { readonly reason?: { readonly cause?: unknown } };
          };
          expect(isVonUnsupportedError(err.error?.reason?.cause)).toBe(true);
        }

        const suggestExit = yield* Effect.exit(
          Stream.runCollect(client["orchestration.subscribePromptSuggestion"]({} as never)),
        );
        expect(suggestExit._tag).toBe("Failure");
      }).pipe(Effect.ensuring(Effect.sync(() => eventBus.stop())));
    }),
  );
});
