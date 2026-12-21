import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type {
  CommandId,
  EnvironmentId,
  OrchestrationV2ThreadStreamItem,
  RuntimeRequestId,
  ThreadId,
} from "@deckcode/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { VonConnectionRegistration } from "../../src/connection/catalog.ts";
import {
  buildThreadProjectionSnapshot,
  createInitialThreadStreamState,
  createVonRpcSessionFromRegistration,
  decodeVonEvent,
  translateVonEventToDomainEvents,
  type VonInboxItem,
  type VonPermissionRequest,
  type VonSessionInfo,
  type VonSessionMessage,
} from "../../src/von/index.ts";
import {
  assertPermissionRoundTrip,
  assertTranscriptParity,
  createParityClient,
  normalizeOrigin,
  resolveRegistrationFile,
  serviceFilename,
  spawnEphemeralVonService,
  vonAuthHeader,
  type ParitySessionInfo,
  type SseEvent,
} from "./harness.ts";

interface ReplayFixture {
  readonly schemaVersion: number;
  readonly recordedFrom: string;
  readonly serverInfo: {
    readonly version: string;
    readonly pid: number;
    readonly urls: readonly string[];
    readonly paths: { readonly tmp: string };
    readonly capabilities?: { readonly persistentPty?: boolean };
  };
  readonly activeBefore: { readonly data: Record<string, { readonly type: string }> };
  readonly activeAfter: { readonly data: Record<string, { readonly type: string }> };
  readonly session: ParitySessionInfo;
  readonly family: { readonly data: readonly ParitySessionInfo[] };
  readonly messages: {
    readonly data: readonly Record<string, unknown>[];
    readonly cursor: Record<string, unknown>;
  };
  readonly inbox: { readonly data: readonly Record<string, unknown>[] };
  readonly permissionsPending: { readonly data: readonly Record<string, unknown>[] };
  readonly permissionsAfterReply: { readonly data: readonly Record<string, unknown>[] };
  readonly promptIds: {
    readonly queuedInboxID: string;
    readonly liveInboxID: string;
  };
  readonly events: readonly SseEvent[];
  readonly crossClient: {
    readonly clients: readonly string[];
    readonly eventCountMatch: boolean;
    readonly eventIds: readonly string[];
    readonly eventTypes: readonly string[];
    readonly messagesMatch: boolean;
    readonly permissionsMatch: boolean;
    readonly familyMatch: boolean;
  };
}

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const fixturePath = NodePath.join(here, "fixtures", "session-replay.json");
const fixture = JSON.parse(NodeFS.readFileSync(fixturePath, "utf8")) as ReplayFixture;

describe("von parity harness helpers (WS-3 contract)", () => {
  it("builds Basic auth headers using username von", () => {
    expect(vonAuthHeader(undefined)).toBeUndefined();
    expect(vonAuthHeader("")).toBeUndefined();
    expect(vonAuthHeader("secret")).toBe(`Basic ${Buffer.from("von:secret").toString("base64")}`);
  });

  it("normalizes loopback origins consistently with WS-3 probe", () => {
    expect(normalizeOrigin("http://0.0.0.0:4096")).toBe("http://127.0.0.1:4096");
    expect(normalizeOrigin("http://localhost:4096/api")).toBe("http://127.0.0.1:4096");
    expect(normalizeOrigin("http://[::]:4096")).toBe("http://[::1]:4096");
    expect(normalizeOrigin("ftp://127.0.0.1:21")).toBeUndefined();
  });

  it("resolves channel registration filenames under XDG_STATE_HOME or VON_TEST_HOME", () => {
    expect(serviceFilename("dev")).toBe("service.json");
    expect(serviceFilename("latest")).toBe("service.json");
    expect(serviceFilename("local")).toBe("service-local.json");
    expect(
      resolveRegistrationFile({
        testHome: "/tmp/von-home",
        channel: "local",
        xdgStateHome: "/tmp/von-state",
      }),
    ).toBe(NodePath.join("/tmp/von-state", "von", "service-local.json"));
    expect(
      resolveRegistrationFile({
        testHome: "/tmp/von-home",
        channel: "dev",
      }),
    ).toBe(NodePath.join("/tmp/von-home", ".local", "state", "von", "service.json"));
  });
});

describe("von recorded session replay fixture", () => {
  it("matches the WS-3 /api/info and /api/session/active contract shapes", () => {
    expect(fixture.schemaVersion).toBe(1);
    expect(typeof fixture.serverInfo.version).toBe("string");
    expect(Number.isInteger(fixture.serverInfo.pid)).toBe(true);
    expect(fixture.serverInfo.urls.length).toBeGreaterThan(0);
    expect(typeof fixture.serverInfo.paths.tmp).toBe("string");
    expect(fixture.activeBefore).toEqual({ data: {} });
    expect(fixture.activeAfter).toEqual({ data: {} });
  });

  it("contains ordered SSE lifecycle events from a real Von server", () => {
    expect(fixture.events[0]?.type).toBe("server.connected");

    const types = fixture.events.map((event) => event.type);
    const requiredInOrder = [
      "server.connected",
      "session.created",
      "session.shell.started",
      "session.shell.ended",
      "session.inbox.enqueued",
      "session.execution.started",
      "session.inbox.delivered",
      "permission.asked",
      "permission.replied",
    ];
    for (const required of requiredInOrder) {
      expect(types).toContain(required);
    }
    expect(types.indexOf("session.shell.started")).toBeLessThan(
      types.indexOf("session.shell.ended"),
    );
    expect(types.indexOf("session.shell.ended")).toBeLessThan(
      types.indexOf("session.execution.started"),
    );
    expect(types.indexOf("permission.asked")).toBeLessThan(types.indexOf("permission.replied"));

    const hasExecutionTerminal = types.some(
      (type) =>
        type === "session.execution.succeeded" ||
        type === "session.execution.failed" ||
        type === "session.execution.interrupted",
    );
    expect(hasExecutionTerminal).toBe(true);
  });

  it("captures transcript messages, inbox items, family lineage, and permission round-trip", () => {
    const messageTypes = fixture.messages.data.map((message) => message.type);
    expect(messageTypes).toContain("shell");
    expect(messageTypes).toContain("user");

    expect(fixture.inbox.data.some((item) => item.id === fixture.promptIds.queuedInboxID)).toBe(
      true,
    );

    const familyIds = fixture.family.data.map((member) => member.id);
    expect(familyIds).toContain(fixture.session.id);
    expect(fixture.family.data.some((member) => member.parentID === fixture.session.id)).toBe(true);
    expect(fixture.family.data.some((member) => member.fork !== undefined)).toBe(true);

    expect(fixture.permissionsPending.data).toHaveLength(1);
    expect(fixture.permissionsPending.data[0]?.id).toBe("per_parity_0001");
    expect(fixture.permissionsAfterReply.data).toEqual([]);

    expect(fixture.crossClient.clients).toEqual(["tui", "desktop"]);
    expect(fixture.crossClient.eventCountMatch).toBe(true);
    expect(fixture.crossClient.messagesMatch).toBe(true);
    expect(fixture.crossClient.permissionsMatch).toBe(true);
    expect(fixture.crossClient.familyMatch).toBe(true);
  });

  it("decodes recorded SSE frames and projects the snapshot + live events through WS-4", () => {
    const decoded = fixture.events.map((event) =>
      decodeVonEvent(JSON.stringify({ type: event.type, data: event.data }), event.id),
    );
    expect(decoded.every((item) => item !== null)).toBe(true);

    const session = fixture.session as unknown as VonSessionInfo;
    const snapshot = buildThreadProjectionSnapshot({
      session,
      messages: fixture.messages.data as unknown as ReadonlyArray<VonSessionMessage>,
      inbox: fixture.inbox.data as unknown as ReadonlyArray<VonInboxItem>,
      permissions: fixture.permissionsPending
        .data as unknown as ReadonlyArray<VonPermissionRequest>,
      isRunning: false,
    });
    expect(snapshot.thread.id).toBe(fixture.session.id);
    expect(snapshot.turnItems.length).toBeGreaterThan(0);

    const itemTypes = snapshot.turnItems.map((item) => item.type);
    expect(itemTypes).toContain("command_execution");
    expect(itemTypes).toContain("user_message");
    expect(itemTypes).toContain("approval_request");

    let state = createInitialThreadStreamState(snapshot, session, false, 0);
    let lastSequence = state.nextSequence;
    let emitted = 0;
    for (const event of decoded) {
      if (!event) continue;
      const batch = translateVonEventToDomainEvents(event, state);
      state = batch.state;
      for (const item of batch.items) {
        expect(item.sequence).toBeGreaterThanOrEqual(lastSequence);
        lastSequence = item.sequence;
        emitted += 1;
      }
    }
    expect(emitted).toBeGreaterThan(0);
    expect(lastSequence).toBeGreaterThan(0);
  });
});

describe.skipIf(process.env.VON_PARITY_E2E !== "1")("von live cross-client parity E2E", () => {
  it.live(
    "streams matching session, shell, prompt, and permission approval across TUI and Desktop clients",
    () =>
      Effect.gen(function* () {
        const service = yield* Effect.tryPromise(() => spawnEphemeralVonService());
        yield* Effect.addFinalizer(() => Effect.promise(() => service.dispose()));
        const tui = createParityClient("tui", service);
        const desktop = createParityClient("desktop", service);
        const tuiEvents = yield* Effect.tryPromise(() => tui.openEventStream());
        const desktopEvents = yield* Effect.tryPromise(() => desktop.openEventStream());
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => Promise.all([tuiEvents.close(), desktopEvents.close()])),
        );

        const info = yield* Effect.tryPromise(() => tui.info());
        expect(info.status).toBe(200);

        const created = yield* Effect.tryPromise(() =>
          tui.createSession({
            title: "Live Parity Session",
            permissions: [{ action: "deploy", resource: "*", effect: "ask" }],
          }),
        );
        expect(created.status).toBe(200);
        const sessionID = created.body.data.id;

        yield* Effect.all(
          [
            Effect.tryPromise(() =>
              tuiEvents.waitFor(
                (e) => e.type === "session.created" && e.data.sessionID === sessionID,
                "tui session.created",
              ),
            ),
            Effect.tryPromise(() =>
              desktopEvents.waitFor(
                (e) => e.type === "session.created" && e.data.sessionID === sessionID,
                "desktop session.created",
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );

        const shell = yield* Effect.tryPromise(() => tui.shell(sessionID, "echo parity-shell-ok"));
        expect(shell.status).toBe(204);
        yield* Effect.all(
          [
            Effect.tryPromise(() =>
              tuiEvents.waitFor(
                (e) => e.type === "session.shell.ended" && e.data.sessionID === sessionID,
                "tui session.shell.ended",
              ),
            ),
            Effect.tryPromise(() =>
              desktopEvents.waitFor(
                (e) => e.type === "session.shell.ended" && e.data.sessionID === sessionID,
                "desktop session.shell.ended",
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );

        const prompt = yield* Effect.tryPromise(() =>
          tui.prompt(sessionID, { text: "live cross-client prompt", resume: false }),
        );
        expect(prompt.status).toBe(200);

        yield* Effect.tryPromise(() => assertTranscriptParity(tui, desktop, sessionID));
        yield* Effect.tryPromise(() =>
          assertPermissionRoundTrip({
            tui,
            desktop,
            tuiEvents,
            desktopEvents,
            sessionID,
            requestID: "per_live_parity_0001",
            action: "deploy",
            resources: ["prod/app"],
            decision: "once",
          }),
        );

        const family = yield* Effect.tryPromise(() => desktop.family(sessionID));
        expect(family.status).toBe(200);
        expect(family.body.data.map((item) => item.id)).toContain(sessionID);

        const active = yield* Effect.tryPromise(() => desktop.activeSessions());
        expect(active.status).toBe(200);
        expect(typeof active.body.data).toBe("object");

        // Attach the real WS-4/WS-5 desktop adapter inside the test's Effect Scope.
        const registration = new VonConnectionRegistration({
          environmentId: "env_von_parity" as EnvironmentId,
          label: "Von Parity E2E",
          endpointUrl: service.url,
          ...(service.password !== undefined ? { credential: service.password } : {}),
          channel: "local",
          ...(service.info.pid > 0 ? { pid: service.info.pid } : {}),
        });
        const rpcSession = yield* createVonRpcSessionFromRegistration(registration);

        yield* rpcSession.ready;
        const initialConfig = yield* rpcSession.initialConfig;
        expect(initialConfig.environment.environmentId).toBe("env_von_parity");
        expect(initialConfig.environment.orchestrationProtocolVersion).toBe(2);
        expect(initialConfig.providers.length).toBeGreaterThan(0);

        // Wait until the adapter's shared /api/event SSE stream has connected
        // (receiving server.connected increments inboundFrames).
        if (rpcSession.eventBus.getInboundFrames() === 0) {
          yield* rpcSession.eventBus
            .subscribe((item) => item.kind === "event")
            .pipe(Stream.take(1), Stream.runDrain);
        }
        expect(rpcSession.eventBus.getInboundFrames()).toBeGreaterThan(0);

        const streamItems: Array<OrchestrationV2ThreadStreamItem> = [];
        const streamWaiters: Array<{
          readonly predicate: (item: OrchestrationV2ThreadStreamItem) => boolean;
          readonly deferred: Deferred.Deferred<OrchestrationV2ThreadStreamItem, Error>;
        }> = [];
        let streamError: Error | undefined;

        const recordStreamItem = (item: OrchestrationV2ThreadStreamItem) =>
          Effect.gen(function* () {
            streamItems.push(item);
            for (let i = streamWaiters.length - 1; i >= 0; i -= 1) {
              const waiter = streamWaiters[i];
              if (waiter && waiter.predicate(item)) {
                streamWaiters.splice(i, 1);
                yield* Deferred.succeed(waiter.deferred, item);
              }
            }
          });

        const waitForStreamItem = (
          predicate: (item: OrchestrationV2ThreadStreamItem) => boolean,
        ): Effect.Effect<OrchestrationV2ThreadStreamItem, Error> =>
          Effect.gen(function* () {
            const existing = streamItems.find(predicate);
            if (existing !== undefined) return existing;
            if (streamError !== undefined) return yield* Effect.fail(streamError);
            const deferred = yield* Deferred.make<OrchestrationV2ThreadStreamItem, Error>();
            streamWaiters.push({ predicate, deferred });
            return yield* Deferred.await(deferred);
          });

        yield* Effect.forkScoped(
          rpcSession.client["orchestration.subscribeThread"]({
            threadId: sessionID as ThreadId,
          }).pipe(
            Stream.runForEach(recordStreamItem),
            Effect.catch((error) =>
              Effect.gen(function* () {
                const err = error instanceof Error ? error : new Error(String(error));
                streamError = err;
                for (const waiter of streamWaiters.splice(0)) {
                  yield* Deferred.fail(waiter.deferred, err);
                }
              }),
            ),
          ),
        );

        const snapshotItem = yield* waitForStreamItem((item) => item.kind === "snapshot");
        expect(snapshotItem.kind).toBe("snapshot");
        if (snapshotItem.kind === "snapshot") {
          expect(snapshotItem.projection.thread.id).toBe(sessionID);
          const snapshotItemTypes = snapshotItem.projection.turnItems.map((item) => item.type);
          expect(snapshotItemTypes).toContain("command_execution");
          expect(snapshotItemTypes).toContain("user_message");
        }
        yield* waitForStreamItem((item) => item.kind === "synchronized");

        // Trigger a live shell command from TUI and verify WS-4 translates it live.
        const liveShell = yield* Effect.tryPromise(() =>
          tui.shell(sessionID, "echo ws4-live-shell-ok"),
        );
        expect(liveShell.status).toBe(204);
        const liveShellItem = yield* waitForStreamItem(
          (item) =>
            item.kind === "event" &&
            item.event.type === "turn-item.updated" &&
            item.event.payload.type === "command_execution" &&
            item.event.payload.status === "completed" &&
            item.event.payload.input.includes("ws4-live-shell-ok"),
        );
        expect(liveShellItem.kind).toBe("event");

        // Trigger a live prompt from TUI and verify WS-4 emits a user_message event.
        const livePrompt = yield* Effect.tryPromise(() =>
          tui.prompt(sessionID, { text: "ws4 live prompt", resume: false }),
        );
        expect(livePrompt.status).toBe(200);
        const livePromptItem = yield* waitForStreamItem(
          (item) =>
            item.kind === "event" &&
            item.event.type === "turn-item.updated" &&
            item.event.payload.type === "user_message" &&
            item.event.payload.text === "ws4 live prompt",
        );
        expect(livePromptItem.kind).toBe("event");

        // Trigger a pending permission request via TUI, confirm WS-4 sees it,
        // and approve it through WS-5 orchestration.dispatchCommand.
        const ws5RequestID = "per_live_ws5_0001";
        const ask = yield* Effect.tryPromise(() =>
          tui.createPermission(sessionID, {
            id: ws5RequestID,
            action: "deploy",
            resources: ["prod/ws5"],
          }),
        );
        expect(ask.status).toBe(200);
        expect(ask.body.data.effect).toBe("ask");

        yield* Effect.all(
          [
            Effect.tryPromise(() =>
              tuiEvents.waitFor(
                (e) => e.type === "permission.asked" && e.data.id === ws5RequestID,
                "tui permission.asked (ws5)",
              ),
            ),
            waitForStreamItem(
              (item) =>
                item.kind === "event" &&
                item.event.type === "runtime-request.updated" &&
                item.event.payload.id === ws5RequestID &&
                item.event.payload.status === "pending",
            ),
          ],
          { concurrency: "unbounded" },
        );

        const pendingViaAdapter = yield* Effect.tryPromise(() =>
          rpcSession.http.getSessionPermissions(sessionID),
        );
        expect(pendingViaAdapter.some((perm) => perm.id === ws5RequestID)).toBe(true);

        const dispatchResult = yield* rpcSession.client["orchestration.dispatchCommand"]({
          type: "runtime-request.respond",
          commandId: "cmd_live_parity_approve_01" as CommandId,
          threadId: sessionID as ThreadId,
          requestId: ws5RequestID as RuntimeRequestId,
          decision: "accept",
        });
        expect(dispatchResult.sequence).toBeGreaterThan(0);

        yield* Effect.all(
          [
            Effect.tryPromise(() =>
              tuiEvents.waitFor(
                (e) =>
                  e.type === "permission.replied" &&
                  e.data.requestID === ws5RequestID &&
                  e.data.reply === "once",
                "tui permission.replied (ws5)",
              ),
            ),
            waitForStreamItem(
              (item) =>
                item.kind === "event" &&
                item.event.type === "runtime-request.updated" &&
                item.event.payload.id === ws5RequestID &&
                item.event.payload.status === "resolved" &&
                item.event.payload.decision === "accept",
            ),
          ],
          { concurrency: "unbounded" },
        );

        const remainingTui = yield* Effect.tryPromise(() => tui.listPermissions(sessionID));
        expect(remainingTui.status).toBe(200);
        expect(remainingTui.body.data).toEqual([]);
        const remainingAdapter = yield* Effect.tryPromise(() =>
          rpcSession.http.getSessionPermissions(sessionID),
        );
        expect(remainingAdapter).toEqual([]);
      }),
  );
});
