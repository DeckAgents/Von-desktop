import {
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  VonServiceRegistrationDtoSchema,
} from "@deckcode/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it, vi } from "@effect/vitest";

import * as RemoteEnvironmentAuthorization from "../../src/authorization/service.ts";
import {
  connectionCatalogDisplayUrl,
  connectionRegistrationCatalogEntry,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabel,
  connectionRouteLabelText,
  routeHttpBaseUrl,
  vonConnectionRegistrationFromTarget,
  VonConnectionTarget,
} from "../../src/connection/index.ts";
import * as ConnectionCredentialStore from "../../src/connection/credentialStore.ts";
import * as ConnectionDriver from "../../src/connection/driver.ts";
import * as ConnectionProfileStore from "../../src/connection/profileStore.ts";
import * as ConnectionResolver from "../../src/connection/resolver.ts";
import * as ClientCapabilities from "../../src/platform/capabilities.ts";
import * as RpcSession from "../../src/rpc/session.ts";
import {
  acquireSharedVonRpcSession,
  classifyVonHostError,
  isLegacyDesktopThread,
  isVonEnvironmentId,
  missingVonBridgeState,
  toVonConnectionRegistration,
  VON_MIGRATE_DESKTOP_COMMAND,
} from "../../src/von/index.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);
const decodeRegistrationDto = Schema.decodeUnknownSync(VonServiceRegistrationDtoSchema);

describe("ClientSettings strips removed runChatsOnVonCli toggle", () => {
  it("ignores legacy runChatsOnVonCli values without failing decode", () => {
    expect("runChatsOnVonCli" in DEFAULT_CLIENT_SETTINGS).toBe(false);
    const decodedFalse = decodeClientSettings({ wordWrap: false, runChatsOnVonCli: false });
    const decodedTrue = decodeClientSettings({
      mathRenderingEnabled: false,
      runChatsOnVonCli: true,
    });
    expect(decodedFalse.wordWrap).toBe(false);
    expect("runChatsOnVonCli" in decodedFalse).toBe(false);
    expect(decodedTrue.mathRenderingEnabled).toBe(false);
    expect("runChatsOnVonCli" in decodedTrue).toBe(false);
  });
});

describe("legacy desktop thread read-only predicate", () => {
  it("recognizes von: environment ids", () => {
    expect(isVonEnvironmentId("von:dev")).toBe(true);
    expect(isVonEnvironmentId("von:latest")).toBe(true);
    expect(isVonEnvironmentId("primary")).toBe(false);
    expect(isVonEnvironmentId("ssh:prod")).toBe(false);
  });

  it("returns false for local draft threads", () => {
    expect(
      isLegacyDesktopThread({
        isServerThread: false,
        environmentId: "primary",
      }),
    ).toBe(false);
  });

  it("returns false for Von CLI threads", () => {
    expect(
      isLegacyDesktopThread({
        isServerThread: true,
        environmentId: "von:dev",
      }),
    ).toBe(false);
  });

  it("returns true for non-Von server threads", () => {
    expect(
      isLegacyDesktopThread({
        isServerThread: true,
        environmentId: "primary",
      }),
    ).toBe(true);
    expect(VON_MIGRATE_DESKTOP_COMMAND).toBe("von migrate desktop");
  });
});

describe("Von host compatibility error mapping", () => {
  it("maps incompatible protocol/version errors with channel and version details", () => {
    const state = classifyVonHostError({
      _tag: "VonServiceClientIncompatibleError",
      channel: "dev",
      detail: "Background service 1.2.3 uses an incompatible health protocol.",
    });

    expect(state.status).toBe("incompatible");
    if (state.status !== "incompatible") return;
    expect(state.channel).toBe("dev");
    expect(state.requiredChannel).toBe("dev");
    expect(state.currentVersion).toBe("1.2.3");
    expect(state.serverUpdateRequired).toBe(true);
  });

  it("maps version mismatch message errors to incompatible state", () => {
    const state = classifyVonHostError(new Error("Von version mismatch: running v2.0.0-beta.1"), {
      requiredChannel: "beta",
    });

    expect(state.status).toBe("incompatible");
    if (state.status !== "incompatible") return;
    expect(state.requiredChannel).toBe("beta");
    expect(state.currentVersion).toBe("2.0.0-beta.1");
    expect(state.serverUpdateRequired).toBe(true);
  });

  it("maps missing binary and missing bridge errors to missing state", () => {
    const missingBinary = classifyVonHostError(
      { _tag: "VonServiceClientBinaryNotFoundError", detail: "von binary not found in PATH" },
      { requiredChannel: "latest" },
    );
    expect(missingBinary.status).toBe("missing");
    if (missingBinary.status === "missing") {
      expect(missingBinary.requiredChannel).toBe("latest");
    }

    const missingBridge = missingVonBridgeState();
    expect(missingBridge.status).toBe("missing");
    expect(missingBridge.detail).toContain("ensureVonServiceRegistration");
  });

  it("maps unexpected errors to generic error state without throwing", () => {
    const state = classifyVonHostError(new Error("ECONNRESET"));
    expect(state).toEqual({
      status: "error",
      message: "Could not connect to the Von CLI service.",
      detail: "ECONNRESET",
    });
  });
});

describe("VonServiceRegistrationDto conversion", () => {
  it("decodes IPC DTO and converts to VonConnectionRegistration", () => {
    const dto = decodeRegistrationDto({
      _tag: "VonConnectionRegistration",
      environmentId: decodeEnvironmentId("von:dev"),
      label: "Von CLI (dev)",
      endpointUrl: "http://127.0.0.1:4096",
      credential: "secret-token",
      version: "2.6.1",
      channel: "dev",
      pid: 4242,
    });
    const registration = toVonConnectionRegistration(dto);
    expect(registration._tag).toBe("VonConnectionRegistration");
    expect(registration.environmentId).toBe("von:dev");
    expect(registration.endpointUrl).toBe("http://127.0.0.1:4096");
    expect(registration.credential).toBe("secret-token");
    expect(registration.version).toBe("2.6.1");
    expect(registration.channel).toBe("dev");
    expect(registration.pid).toBe(4242);
  });
});

describe("VonConnectionTarget catalog, presentation, and driver routing", () => {
  const sampleRegistration = () =>
    toVonConnectionRegistration(
      decodeRegistrationDto({
        _tag: "VonConnectionRegistration",
        environmentId: decodeEnvironmentId("von:dev"),
        label: "Von CLI (dev)",
        endpointUrl: "http://127.0.0.1:4096/",
        credential: "secret-token",
        version: "2.6.1",
        channel: "dev",
        pid: 4242,
      }),
    );

  it("maps VonConnectionRegistration to a VonConnectionTarget catalog entry and round-trips", () => {
    const registration = sampleRegistration();
    const entry = connectionRegistrationCatalogEntry(registration);

    expect(entry.enabled).toBe(true);
    expect(Option.isNone(entry.profile)).toBe(true);
    expect(entry.target._tag).toBe("VonConnectionTarget");
    expect(entry.target).toBeInstanceOf(VonConnectionTarget);

    if (entry.target._tag !== "VonConnectionTarget") return;
    expect(entry.target.environmentId).toBe("von:dev");
    expect(entry.target.label).toBe("Von CLI (dev)");
    expect(entry.target.endpointUrl).toBe("http://127.0.0.1:4096/");
    expect(entry.target.credential).toBe("secret-token");
    expect(entry.target.version).toBe("2.6.1");
    expect(entry.target.channel).toBe("dev");
    expect(entry.target.pid).toBe(4242);

    const roundTripped = vonConnectionRegistrationFromTarget(entry.target);
    expect(roundTripped).toEqual(registration);
  });

  it("maps route id, kind, labels, and display url cleanly", () => {
    const entry = connectionRegistrationCatalogEntry(sampleRegistration());
    const route = { target: entry.target, profile: entry.profile };

    expect(connectionRouteId(entry.target)).toBe("von:dev");
    expect(routeHttpBaseUrl(route)).toBe("http://127.0.0.1:4096/");
    expect(connectionRouteKind(route)).toBe("loopback");
    expect(connectionRouteLabel(route)).toBe("Von CLI");
    expect(connectionRouteLabelText(route)).toBe("Von CLI");
    expect(connectionCatalogDisplayUrl(entry)).toBe("http://127.0.0.1:4096/");
  });

  it("prepares Basic auth without DPoP for VonConnectionTarget", () => {
    const entry = connectionRegistrationCatalogEntry(sampleRegistration());
    if (entry.target._tag !== "VonConnectionTarget")
      throw new Error("expected VonConnectionTarget");

    const prepared = ConnectionDriver.prepareVonConnection(entry.target);
    expect(prepared.environmentId).toBe("von:dev");
    expect(prepared.httpBaseUrl).toBe("http://127.0.0.1:4096");
    expect(prepared.socketUrl).toBe("http://127.0.0.1:4096/api/event");
    expect(prepared.httpAuthorization).toEqual({
      _tag: "Basic",
      username: "von",
      password: "secret-token",
    });
  });

  it.effect(
    "routes ConnectionDriver.connect through Von instead of ConnectionResolver or RpcSessionFactory",
    () =>
      Effect.gen(function* () {
        const entry = connectionRegistrationCatalogEntry(sampleRegistration());
        const resolverPrepare = vi.fn(() => Effect.die(new Error("resolver should not be called")));
        const sessionConnect = vi.fn(() =>
          Effect.die(new Error("RpcSessionFactory should not be called")),
        );
        const fetchMock = vi.fn(async (input: string | URL | Request) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.endsWith("/api/info")) {
            return new Response(
              JSON.stringify({
                version: "2.6.1",
                hostname: "localhost",
                paths: { tmp: "/tmp" },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/api/event")) {
            return new Response("", {
              status: 200,
              headers: { "content-type": "text/event-stream" },
            });
          }
          return new Response("[]", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });

        const originalFetch = globalThis.fetch;
        globalThis.fetch = fetchMock as typeof fetch;
        const stages: Array<string> = [];
        const program = Effect.scoped(
          Effect.gen(function* () {
            const driver = yield* ConnectionDriver.ConnectionDriver;
            const lease = yield* driver.connect(entry, (progress) =>
              Effect.sync(() => {
                stages.push(progress.stage);
              }),
            );
            const check = yield* driver.checkHost(lease.prepared);
            const preflight = yield* driver.preflight(entry, {
              target: entry.target,
              profile: entry.profile,
            });
            return { lease, check, preflight };
          }),
        );

        const testLayer = ConnectionDriver.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(
                ConnectionResolver.ConnectionResolver,
                ConnectionResolver.ConnectionResolver.of({
                  prepare: resolverPrepare,
                  prepareForUpdate: resolverPrepare,
                }),
              ),
              Layer.succeed(
                RpcSession.RpcSessionFactory,
                RpcSession.RpcSessionFactory.of({
                  connect: sessionConnect,
                }),
              ),
              Layer.succeed(
                RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
                {} as RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization["Service"],
              ),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.tryPromise(() => fetchMock(request.url)).pipe(
                    Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
                  ),
                ),
              ),
            ),
          ),
        );

        const { lease, check, preflight } = yield* program.pipe(
          Effect.provide(testLayer),
          Effect.ensuring(
            Effect.sync(() => {
              globalThis.fetch = originalFetch;
            }),
          ),
        );
        expect(resolverPrepare).not.toHaveBeenCalled();
        expect(sessionConnect).not.toHaveBeenCalled();
        expect(stages).toEqual(["preparing", "opening", "synchronizing"]);
        expect(lease.prepared.target._tag).toBe("VonConnectionTarget");
        expect(lease.prepared.httpAuthorization).toEqual({
          _tag: "Basic",
          username: "von",
          password: "secret-token",
        });
        expect(lease.refusedRouteIds).toEqual([]);
        expect(check).toBe("answered");
        expect(preflight).toBe("ready");
      }),
  );

  it.effect(
    "refuses VonConnectionTarget in ConnectionResolver instead of falling back to primary",
    () =>
      Effect.gen(function* () {
        const entry = connectionRegistrationCatalogEntry(sampleRegistration());
        const program = Effect.gen(function* () {
          const resolver = yield* ConnectionResolver.ConnectionResolver;
          return yield* resolver.prepare(entry).pipe(Effect.flip);
        });

        const context = Context.empty().pipe(
          Context.add(
            ClientCapabilities.PrimaryEnvironmentAuth,
            {} as ClientCapabilities.PrimaryEnvironmentAuth["Service"],
          ),
          Context.add(ClientCapabilities.ClientPresentation, {
            metadata: undefined,
          } as unknown as ClientCapabilities.ClientPresentation["Service"]),
          Context.add(
            RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
            {} as RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization["Service"],
          ),
          Context.add(
            ConnectionCredentialStore.ConnectionCredentialStore,
            {} as ConnectionCredentialStore.ConnectionCredentialStore["Service"],
          ),
          Context.add(
            ConnectionProfileStore.ConnectionProfileStore,
            {} as ConnectionProfileStore.ConnectionProfileStore["Service"],
          ),
          Context.add(
            ClientCapabilities.SshEnvironmentGateway,
            {} as ClientCapabilities.SshEnvironmentGateway["Service"],
          ),
          Context.add(HttpClient.HttpClient, {} as HttpClient.HttpClient["Service"]),
        );

        const error = yield* program.pipe(
          Effect.provide(ConnectionResolver.layer),
          Effect.provide(Layer.succeedContext(context)),
        );
        expect(error._tag).toBe("ConnectionBlockedError");
        expect(error.reason).toBe("configuration");
      }),
  );

  it.effect(
    "shares one SSE session across concurrent scopes and closes only on final release",
    () =>
      Effect.gen(function* () {
        const registration = sampleRegistration();
        let eventStreamOpens = 0;
        const fetchMock = vi.fn(async (input: string | URL | Request) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.endsWith("/api/event")) {
            eventStreamOpens += 1;
            return new Response("", {
              status: 200,
              headers: { "content-type": "text/event-stream" },
            });
          }
          if (url.endsWith("/api/info")) {
            return new Response(
              JSON.stringify({ version: "2.6.1", hostname: "localhost", paths: { tmp: "/tmp" } }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("[]", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });

        const scopeA = yield* Scope.make();
        const scopeB = yield* Scope.make();
        yield* Effect.gen(function* () {
          const [sessionA, sessionB] = yield* Effect.all(
            [
              acquireSharedVonRpcSession(registration, {
                fetchImpl: fetchMock as typeof fetch,
                key: "shared-test-key",
              }).pipe(Scope.provide(scopeA)),
              acquireSharedVonRpcSession(registration, {
                fetchImpl: fetchMock as typeof fetch,
                key: "shared-test-key",
              }).pipe(Scope.provide(scopeB)),
            ],
            { concurrency: "unbounded" },
          );

          expect(sessionA).toBe(sessionB);
          expect(eventStreamOpens).toBe(1);

          // Closing the first scope keeps the shared handle alive.
          yield* Scope.close(scopeA, Exit.void);
          yield* sessionB.probe;

          // Closing the last scope disposes cleanly.
          yield* Scope.close(scopeB, Exit.void);
        }).pipe(
          Effect.ensuring(
            Effect.all([Scope.close(scopeA, Exit.void), Scope.close(scopeB, Exit.void)], {
              concurrency: "unbounded",
              discard: true,
            }),
          ),
        );
      }),
  );
});
