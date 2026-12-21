import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import type { EnvironmentId, OrchestrationV2ShellStreamItem, ThreadId } from "@deckcode/contracts";
import { VonConnectionRegistration } from "../connection/catalog.ts";
import { createVonConnectionDriver } from "../connection/driver.ts";
import { createVonEventBus } from "./events.ts";
import { createVonHttpClient } from "./http.ts";
import {
  createVonProjectCache,
  fetchArchivedShellSnapshot,
  fetchShellSnapshot,
  resolveProjectIdByPath,
  resolveThreadTitles,
  subscribeVonShell,
} from "./shell.ts";
import type { VonProjectInfo, VonSessionInfo } from "./types.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const projectsFixture: ReadonlyArray<VonProjectInfo> = [
  {
    id: "prj_alpha",
    canonical: "D:\\repos\\alpha",
    name: "Alpha",
    time: { created: 1000, updated: 2000, active: 2000 },
    sandboxes: ["D:\\repos\\alpha-wt1"],
  },
];

const sessionsFixture: ReadonlyArray<VonSessionInfo> = [
  {
    id: "ses_live",
    projectID: "prj_alpha",
    title: "Live task",
    time: { created: 1000, updated: 2000 },
    location: { directory: "D:\\repos\\alpha" },
  },
  {
    id: "ses_arch",
    projectID: "prj_alpha",
    title: "Old task",
    time: { created: 500, updated: 600, archived: 700 },
    location: { directory: "D:\\repos\\alpha" },
  },
];

describe("von/shell", () => {
  it("hydrates projects, active/archived sessions, and resolves project IDs by worktree path", async () => {
    let projectFetchCount = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/project") {
        projectFetchCount += 1;
        return jsonResponse(projectsFixture);
      }
      if (url.pathname === "/api/session") {
        const archived = url.searchParams.get("archived");
        const rows =
          archived === "true"
            ? sessionsFixture.filter((s) => s.time.archived !== undefined)
            : sessionsFixture;
        return jsonResponse({ data: rows, cursor: {} });
      }
      if (url.pathname === "/api/session/active") {
        return jsonResponse({ data: { ses_live: { type: "running" } } });
      }
      if (url.pathname === "/api/session/ses_extra") {
        return jsonResponse({
          data: {
            id: "ses_extra",
            projectID: "prj_alpha",
            title: "Fetched title",
            time: { created: 10, updated: 20 },
            location: { directory: "D:\\repos\\alpha" },
          },
        });
      }
      return new Response("missing", { status: 404 });
    };

    const http = createVonHttpClient({ baseUrl: "http://127.0.0.1:4096", fetchImpl });
    const cache = createVonProjectCache();

    const loaded = await fetchShellSnapshot(http, { projectCache: cache });
    expect(loaded.snapshot.projects).toHaveLength(1);
    expect(loaded.snapshot.threads).toHaveLength(1);
    expect(loaded.snapshot.threads[0]?.status).toBe("running");
    expect(loaded.snapshot.archivedThreads).toHaveLength(1);

    // Sandbox/worktree path resolves from cache without another HTTP call.
    const resolved = await resolveProjectIdByPath(http, cache, "d:/repos/alpha-wt1/");
    expect(resolved).toBe("prj_alpha");
    expect(projectFetchCount).toBe(1);

    const archived = await fetchArchivedShellSnapshot(http);
    expect(archived.threads).toHaveLength(1);
    expect(archived.threads[0]?.id).toBe("ses_arch");

    const titles = await resolveThreadTitles(
      http,
      ["ses_live" as ThreadId, "ses_extra" as ThreadId, "ses_missing" as ThreadId],
      new Map([["ses_live", "Cached live"]]),
    );
    expect(titles).toEqual({
      ses_live: "Cached live",
      ses_extra: "Fetched title",
    });
  });

  it.effect("streams live session execution, rename, archive, and delete events", () =>
    Effect.gen(function* () {
      const http = createVonHttpClient({
        baseUrl: "http://127.0.0.1:4096",
        fetchImpl: async (input) => {
          const url = new URL(String(input));
          if (url.pathname === "/api/project") return jsonResponse(projectsFixture);
          if (url.pathname === "/api/session")
            return jsonResponse({ data: [sessionsFixture[0]], cursor: {} });
          if (url.pathname === "/api/session/active") return jsonResponse({ data: {} });
          return new Response("missing", { status: 404 });
        },
      });
      const eventBus = createVonEventBus({
        http: { openEventStream: () => new Promise<Response>(() => undefined) },
      });
      const synchronized = yield* Deferred.make<void>();

      const stream = subscribeVonShell({ http, eventBus }).pipe(
        Stream.tap((item) =>
          item.kind === "synchronized" ? Deferred.succeed(synchronized, undefined) : Effect.void,
        ),
        Stream.take(5),
      );
      const items = yield* Effect.gen(function* () {
        const fiber = yield* Stream.runCollect(stream).pipe(Effect.forkChild);
        yield* Deferred.await(synchronized);
        eventBus.dispatchEvent({
          id: "e1",
          type: "session.execution.started",
          created: 3000,
          data: { sessionID: "ses_live" },
        });
        eventBus.dispatchEvent({
          id: "e2",
          type: "session.renamed",
          created: 3100,
          data: { sessionID: "ses_live", title: "Renamed" },
        });
        eventBus.dispatchEvent({
          id: "e3",
          type: "session.deleted",
          created: 3200,
          data: { sessionID: "ses_live" },
        });
        return (yield* Fiber.join(fiber)) as ReadonlyArray<OrchestrationV2ShellStreamItem>;
      }).pipe(Effect.ensuring(Effect.sync(() => eventBus.stop())));

      expect(items[0]?.kind).toBe("snapshot");
      expect(items[1]?.kind).toBe("synchronized");
      expect(items[2]?.kind).toBe("thread.updated");
      if (items[2]?.kind === "thread.updated") {
        expect(items[2].thread.status).toBe("running");
      }
      if (items[3]?.kind === "thread.updated") {
        expect(items[3].thread.title).toBe("Renamed");
      }
      expect(items[4]?.kind).toBe("thread.removed");
    }),
  );

  it.effect("connects via createVonConnectionDriver and returns a ready RpcSession", () =>
    Effect.gen(function* () {
      const registration = new VonConnectionRegistration({
        environmentId: "env_von_test" as EnvironmentId,
        label: "Local Von",
        endpointUrl: "http://127.0.0.1:4096",
        credential: "tok123",
        version: "2.6.1",
        channel: "dev",
      });

      const driver = createVonConnectionDriver(registration, {
        fetchImpl: async (input) => {
          const url = new URL(String(input));
          if (url.pathname === "/api/info") {
            return jsonResponse({ version: "2.6.1", pid: 123, urls: [], paths: { tmp: "/tmp" } });
          }
          if (url.pathname === "/api/config") return jsonResponse([]);
          if (url.pathname === "/api/provider")
            return jsonResponse({ data: [{ id: "anthropic" }] });
          if (url.pathname === "/api/model") {
            return jsonResponse({
              data: [{ id: "claude-sonnet-4", providerID: "anthropic", name: "Sonnet 4" }],
            });
          }
          if (url.pathname === "/api/event") {
            return new Response("", {
              status: 200,
              headers: { "Content-Type": "text/event-stream" },
            });
          }
          return jsonResponse({});
        },
      });

      const session = yield* driver.connect();
      const config = yield* session.initialConfig;
      yield* session.probe;

      expect(config.environment.environmentId).toBe("env_von_test");
      expect(config.environment.serverVersion).toBe("2.6.1");
      expect(config.providers.length).toBe(1);
      expect(config.providers[0]?.models[0]?.slug).toBe("anthropic/claude-sonnet-4");
    }),
  );
});
