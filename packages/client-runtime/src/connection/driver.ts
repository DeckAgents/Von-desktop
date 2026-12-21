import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import {
  vonConnectionAuthHeader,
  vonConnectionRegistrationFromTarget,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
  type VonConnectionRegistration,
} from "./catalog.ts";
import type {
  ConnectionAttemptError,
  ConnectionAttemptStage,
  PreparedConnection,
  VonConnectionTarget,
} from "./model.ts";
import { ConnectionTransientError } from "./model.ts";
import { isHostCredentialRefusal } from "./errors.ts";
import * as ConnectionResolver from "./resolver.ts";
import {
  connectionRouteId,
  connectionRoutes,
  routeEntry,
  routeHttpBaseUrl,
  routeKeepsItsHost,
  sendsTokenInClear,
  usableRoutes,
} from "./routes.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { acquireSharedVonRpcSession, createVonRpcSessionFromRegistration } from "../von/session.ts";
import type { VonRpcClientHooks } from "../von/client.ts";

export type ConnectionDriverProgress =
  | {
      readonly stage: "preparing";
    }
  | {
      readonly stage: Exclude<ConnectionAttemptStage, "preparing">;
      readonly prepared: PreparedConnection;
    };

export interface RouteConnection {
  readonly prepared: PreparedConnection;
  readonly session: RpcSession.RpcSession;
}

export interface EnvironmentConnectionLease extends RouteConnection {
  /** Saved routes whose host refused this device's credential before another route connected. */
  readonly refusedRouteIds: ReadonlyArray<string>;
}

export type RouteCheck = "answered" | "silent" | "unchecked";
/**
 * "unprepared" means the route answered its check but could not be prepared;
 * "refused" means its host refused this device's credential.
 */
export type RoutePreflight = "ready" | "refused" | "unprepared" | "silent" | "unchecked";

const ROUTE_CHECK_TIMEOUT_MS = 2_500;
// Preferred direct routes share one head start, so a relay connection does not
// wait the full probe timeout for a LAN the device has already left. A route
// that misses it connects over relay, then upgrades with a second reconnect.
const ROUTE_CHECK_HEAD_START_MS = 500;

export class ConnectionDriver extends Context.Service<
  ConnectionDriver,
  {
    readonly connect: (
      entry: ConnectionCatalogEntry,
      reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
    ) => Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope>;
    readonly preflight: (
      entry: ConnectionCatalogEntry,
      route: ConnectionRoute,
    ) => Effect.Effect<RoutePreflight>;
    /** Asks the host behind a live session to answer a fresh request on the session's own origin. */
    readonly checkHost: (prepared: PreparedConnection) => Effect.Effect<RouteCheck>;
  }
>()("@deckcode/client-runtime/connection/driver/ConnectionDriver") {}

export const connectOverRoutes = Effect.fn("ConnectionDriver.connectOverRoutes")(function* <R>(
  entry: ConnectionCatalogEntry,
  checkRoute: (route: ConnectionRoute) => Effect.Effect<RouteCheck>,
  connectRoute: (
    route: ConnectionRoute,
  ) => Effect.Effect<RouteConnection, ConnectionAttemptError, R | Scope.Scope>,
) {
  const routes = usableRoutes(entry);
  const checks =
    routes.length === 1
      ? []
      : yield* Effect.forEach(routes, (route) => Effect.forkChild(checkRoute(route)));
  const headStart = yield* Effect.forkChild(Effect.sleep(ROUTE_CHECK_HEAD_START_MS));
  const attemptScope = yield* Scope.Scope;
  let transient: ConnectionAttemptError | undefined;
  let blocked: ConnectionAttemptError | undefined;
  const refusedRouteIds: Array<string> = [];
  // Each route gets its own scope so a half-open session closes before the next try.
  const attempt = Effect.fnUntraced(function* (route: ConnectionRoute) {
    const routeScope = yield* Scope.fork(attemptScope);
    const result = yield* connectRoute(route).pipe(
      Scope.provide(routeScope),
      Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(routeScope, exit))),
      Effect.result,
    );
    if (result._tag === "Failure") {
      if (result.failure._tag === "ConnectionTransientError") transient ??= result.failure;
      else blocked ??= result.failure;
      if (isHostCredentialRefusal(result.failure))
        refusedRouteIds.push(connectionRouteId(route.target));
    }
    return result;
  });
  const silent: Array<{ readonly route: ConnectionRoute; readonly index: number }> = [];
  for (const [index, route] of routes.entries()) {
    const check =
      checks.length === 0
        ? "unchecked"
        : yield* Effect.raceFirst(
            Fiber.join(checks[index]!),
            Fiber.join(headStart).pipe(Effect.as<RouteCheck>("silent")),
          );
    if (check === "silent") {
      silent.push({ route, index });
      continue;
    }
    const result = yield* attempt(route);
    if (result._tag === "Success") return { ...result.success, refusedRouteIds };
    // An incompatible server is the same server on every route.
    if (result.failure.reason === "unsupported") return yield* result.failure;
  }
  const late = yield* Effect.forEach(silent, ({ index }) => Fiber.join(checks[index]!), {
    concurrency: "unbounded",
  });
  const answeredLate = silent.filter((_, position) => late[position] !== "silent");
  const stillSilent = silent.filter((_, position) => late[position] === "silent");
  for (const { route } of [...answeredLate, ...stillSilent]) {
    // A route still silent after its whole check can hold the attempt open far
    // longer than the check did. Once another route failed in a way that
    // retries, the retry reaches it sooner than waiting here would.
    const neverAnswered = stillSilent.some((entry) => entry.route === route);
    if (transient !== undefined && neverAnswered) break;
    const result = yield* attempt(route);
    if (result._tag === "Success") return { ...result.success, refusedRouteIds };
    if (result.failure.reason === "unsupported") return yield* result.failure;
    // A route that never answered cannot explain why a host that answered refused.
    if (neverAnswered && blocked !== undefined) transient = undefined;
  }
  return yield* (
    transient ??
    blocked ??
    new ConnectionTransientError({
      reason: "endpoint-unavailable",
      ...translatableDetail(
        msg("{host} did not answer on any saved route.", { host: entry.target.label }),
      ),
    })
  );
});

export const preflightRoute = (
  check: Effect.Effect<RouteCheck>,
  prepare: Effect.Effect<unknown, ConnectionAttemptError>,
): Effect.Effect<RoutePreflight> =>
  check.pipe(
    Effect.filterOrElse(
      (check): check is Exclude<RouteCheck, "answered"> => check !== "answered",
      () =>
        prepare.pipe(
          Effect.as<RoutePreflight>("ready"),
          Effect.catch((error) =>
            Effect.succeed<RoutePreflight>(
              isHostCredentialRefusal(error) ? "refused" : "unprepared",
            ),
          ),
        ),
    ),
  );

/** Build the `PreparedConnection` descriptor for a local managed Von CLI daemon target. */
export function prepareVonConnection(target: VonConnectionTarget): PreparedConnection {
  const httpBaseUrl = target.endpointUrl.replace(/\/+$/, "");
  return {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl,
    socketUrl: `${httpBaseUrl}/api/event`,
    httpAuthorization: target.credential
      ? {
          _tag: "Basic",
          username: "von",
          password: target.credential,
        }
      : null,
    target,
  };
}

/** @public */
export const make = Effect.gen(function* () {
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const sessions = yield* RpcSession.RpcSessionFactory;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  const httpClient = yield* HttpClient.HttpClient;

  const checkVonHost = (target: VonConnectionTarget) => {
    const authHeader = vonConnectionAuthHeader(target);
    const url = `${target.endpointUrl.replace(/\/+$/, "")}/api/info`;
    const baseRequest = HttpClientRequest.get(url);
    const request = authHeader
      ? HttpClientRequest.setHeader(baseRequest, "authorization", authHeader)
      : baseRequest;
    return httpClient.execute(request).pipe(
      Effect.map((response): RouteCheck =>
        response.status >= 200 && response.status < 300 ? "answered" : "silent",
      ),
      Effect.timeoutOrElse({
        duration: ROUTE_CHECK_TIMEOUT_MS,
        orElse: () => Effect.succeed<RouteCheck>("silent"),
      }),
      Effect.orElseSucceed((): RouteCheck => "silent"),
      Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      Effect.withSpan("ConnectionDriver.checkVonHost", {
        attributes: { "connection.target.kind": target._tag },
      }),
    );
  };

  // The descriptor is public, so this sends no credential to whatever
  // answers at a saved LAN address on a different network.
  const checkDescriptor = (httpBaseUrl: string, environmentId: string, keepsItsHost: boolean) =>
    fetchRemoteEnvironmentDescriptor({
      httpBaseUrl,
      timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
    }).pipe(
      Effect.option,
      // The connect this check leads to skips its own read. Every answer, even a
      // failure, replaces what an older check remembered.
      Effect.tap((descriptor) =>
        remote.rememberCheckedDescriptor(httpBaseUrl, descriptor, keepsItsHost),
      ),
      Effect.map((descriptor): RouteCheck =>
        Option.exists(descriptor, (value) => value.environmentId === environmentId)
          ? "answered"
          : "silent",
      ),
      // A cached descriptor would answer for a host that cannot be reached.
      Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

  const checkRoute = (entry: ConnectionCatalogEntry, route: ConnectionRoute) => {
    if (route.target._tag === "VonConnectionTarget") {
      return checkVonHost(route.target);
    }
    const httpBaseUrl = routeHttpBaseUrl(route);
    if (httpBaseUrl === null) return Effect.succeed<RouteCheck>("unchecked");
    return checkDescriptor(httpBaseUrl, entry.target.environmentId, routeKeepsItsHost(route)).pipe(
      Effect.withSpan("ConnectionDriver.checkRoute", {
        attributes: { "connection.target.kind": route.target._tag },
      }),
    );
  };

  const checkHost = (prepared: PreparedConnection) => {
    if (prepared.target._tag === "VonConnectionTarget") {
      return checkVonHost(prepared.target);
    }
    return checkDescriptor(
      prepared.httpBaseUrl,
      prepared.environmentId,
      prepared.httpBaseUrl.startsWith("https:"),
    ).pipe(
      Effect.withSpan("ConnectionDriver.checkHost", {
        attributes: { "connection.target.kind": prepared.target._tag },
      }),
    );
  };

  const connect = Effect.fn("ConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    const target = entry.target;
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
      "connection.route.count": connectionRoutes(entry).length,
    });
    yield* reportProgress({ stage: "preparing" });
    if (target._tag === "VonConnectionTarget") {
      const registration = vonConnectionRegistrationFromTarget(target);
      const prepared = prepareVonConnection(target);
      yield* reportProgress({ stage: "opening", prepared });
      const session = yield* connectVonRegistration(registration, undefined);
      yield* reportProgress({ stage: "synchronizing", prepared });
      return { prepared, session, refusedRouteIds: [] } satisfies EnvironmentConnectionLease;
    }
    return yield* connectOverRoutes(
      entry,
      (route) => checkRoute(entry, route),
      Effect.fnUntraced(function* (route) {
        yield* reportProgress({ stage: "preparing" });
        const prepared = yield* resolver.prepare(routeEntry(entry, route));
        yield* reportProgress({ stage: "opening", prepared });
        const session = yield* sessions.connect(prepared);
        yield* reportProgress({ stage: "synchronizing", prepared });
        yield* session.ready;
        // The server closes a socket when its session expires, unless the same key renewed it.
        if (prepared.httpAuthorization?._tag === "Dpop") {
          yield* remote
            .renewDpopBeforeExpiry({
              expectedEnvironmentId: prepared.environmentId,
              expiresAtEpochMs: prepared.httpAuthorization.expiresAtEpochMs,
              ...(prepared.httpAuthorization.directConnection
                ? { directConnection: prepared.httpAuthorization.directConnection }
                : {}),
            })
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not renew the connection's credential.", { error }),
              ),
              Effect.forkScoped,
            );
        }
        return { prepared, session } satisfies RouteConnection;
      }),
    );
  });

  const preflight = (entry: ConnectionCatalogEntry, route: ConnectionRoute) =>
    route.target._tag === "VonConnectionTarget"
      ? checkVonHost(route.target).pipe(
          Effect.map((check): RoutePreflight => (check === "answered" ? "ready" : "silent")),
          Effect.withSpan("ConnectionDriver.preflight"),
        )
      : preflightRoute(
          sendsTokenInClear(connectionRoutes(entry), route)
            ? Effect.succeed("silent" as const)
            : checkRoute(entry, route),
          resolver.prepare(routeEntry(entry, route)),
        ).pipe(Effect.withSpan("ConnectionDriver.preflight"));

  return ConnectionDriver.of({ connect, preflight, checkHost });
});

export const layer = Layer.effect(ConnectionDriver, make);

export interface VonConnectionDriverOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly hooks?: VonRpcClientHooks | undefined;
}

/**
 * Connect directly to a local `von serve --service` registration without
 * altering existing primary/relay/bearer/ssh connection driver branches.
 */
export const connectVonRegistration = Effect.fn("ConnectionDriver.connectVonRegistration")(
  function* (
    registration: VonConnectionRegistration,
    reportProgress?: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
    options?: VonConnectionDriverOptions,
  ): Effect.fn.Return<RpcSession.RpcSession, ConnectionAttemptError, Scope.Scope> {
    if (reportProgress !== undefined) {
      yield* reportProgress({ stage: "preparing" });
    }
    const session = yield* options?.fetchImpl !== undefined || options?.hooks !== undefined
      ? createVonRpcSessionFromRegistration(registration, {
          fetchImpl: options.fetchImpl,
          hooks: options.hooks,
        })
      : acquireSharedVonRpcSession(registration);
    yield* session.ready;
    return session;
  },
);

/**
 * Build a minimal `ConnectionDriver` branch backed by a `VonConnectionRegistration`.
 */
export function createVonConnectionDriver(
  registration: VonConnectionRegistration,
  options?: VonConnectionDriverOptions,
) {
  return {
    connect: (reportProgress?: (progress: ConnectionDriverProgress) => Effect.Effect<void>) =>
      connectVonRegistration(registration, reportProgress, options),
  };
}
