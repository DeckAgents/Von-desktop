// @effect-diagnostics globalTimers:off -- Promise-based `/api/info` probe bounds requests with AbortController + setTimeout.
import type { VonServiceInfo } from "./service-config.ts";
import { versionBelongsToChannel } from "./service-config.ts";

export const ERR_INCOMPATIBLE_PROTOCOL =
  "Background service uses an incompatible health protocol. Update this client or explicitly restart the service.";
export const ERR_START_FAILED = "Background service failed to start";

export const DEFAULT_PROBE_TIMEOUT_MS = 2_000;

/** Resolved endpoint details for a local Von background service. */
export interface VonServiceEndpoint {
  readonly url: string;
  readonly password?: string;
  readonly authHeader?: string;
}

export type VonServiceState = "ready" | "waiting" | "failed";

export interface VonServiceCapabilities {
  readonly persistentPty?: boolean;
}

/** Parsed `/api/info` identity paired with its registration entry. */
export interface LocalVonService {
  readonly info: VonServiceInfo;
  readonly endpoint: VonServiceEndpoint;
  readonly version?: string;
  readonly state: VonServiceState;
  readonly compatible: boolean;
  readonly capabilities?: VonServiceCapabilities;
  /** True when probed with `corsOrigins` and every origin was allowed; undefined when unchecked. */
  readonly corsAllowed?: boolean;
}

export type VonPtyMode = "clear" | "handoff";

export type VonVersionRequirement = string | ((version: string) => boolean) | undefined;

export type VonProbeOutcome =
  | { readonly _tag: "compatible"; readonly service: LocalVonService }
  | { readonly _tag: "waiting"; readonly service: LocalVonService }
  | { readonly _tag: "failed"; readonly service: LocalVonService }
  | { readonly _tag: "incompatible"; readonly service: LocalVonService }
  | { readonly _tag: "unauthorized" }
  | { readonly _tag: "non-von-error"; readonly status: number }
  | { readonly _tag: "timeout" }
  | { readonly _tag: "unreachable" };

export type VonDecision =
  | { readonly _tag: "reuse" }
  | { readonly _tag: "wait" }
  | { readonly _tag: "replace"; readonly pty: VonPtyMode }
  | { readonly _tag: "fail"; readonly error: Error; readonly incompatibleProtocol: boolean };

export interface ProbeServiceOptions {
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  /** Optional origins that must be allowed via CORS preflight on `/api/info`. */
  readonly corsOrigins?: readonly string[];
}

/**
 * Normalize a local service URL to `<scheme>://<host>[:<port>]`, matching
 * `sidecar/probe.rs` (`0.0.0.0`/`localhost` -> `127.0.0.1`, `[::]`/`::` -> `[::1]`).
 */
export function normalizeOrigin(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (parsed.hostname === "0.0.0.0" || parsed.hostname === "localhost") {
    parsed.hostname = "127.0.0.1";
  } else if (parsed.hostname === "[::]" || parsed.hostname === "::") {
    parsed.hostname = "[::1]";
  }
  if (parsed.hostname.length === 0) return undefined;
  return parsed.port
    ? `${parsed.protocol}//${parsed.hostname}:${parsed.port}`
    : `${parsed.protocol}//${parsed.hostname}`;
}

/**
 * Build the HTTP Basic auth header used by `von serve` (username `"von"`),
 * matching `packages/client/src/service-probe.ts` and `packages/server/src/routes.ts`.
 */
export function vonAuthHeader(password: string | undefined): string | undefined {
  if (password === undefined || password.length === 0) return undefined;
  const encoded = Buffer.from(`von:${password}`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}

/** Check whether a probed service version meets an optional requirement. */
export function matchesVersion(
  version: string | undefined,
  required: VonVersionRequirement,
): boolean {
  if (required === undefined) return true;
  if (version === undefined) return false;
  if (typeof required === "function") return required(version);
  return version === required;
}

/** Helper to construct a channel-based version predicate using `versionBelongsToChannel`. */
export function channelVersionMatcher(
  channel: string,
  installedVersion?: string,
): (version: string) => boolean {
  return (version: string) => versionBelongsToChannel(version, channel, installedVersion);
}

/** Extract the `LocalVonService` from a probe outcome that received a Von response. */
export function probeOutcomeService(outcome: VonProbeOutcome): LocalVonService | undefined {
  switch (outcome._tag) {
    case "compatible":
    case "waiting":
    case "failed":
    case "incompatible":
      return outcome.service;
    case "unauthorized":
    case "non-von-error":
    case "timeout":
    case "unreachable":
      return undefined;
  }
}

/**
 * Decide what `ensure` should do with a responding registered service, matching
 * `decide()` in `packages/client/src/service-probe.ts` and `sidecar/probe.rs`.
 */
export function decide(
  service: LocalVonService,
  required: VonVersionRequirement = undefined,
): VonDecision {
  if (!matchesVersion(service.version, required)) {
    return {
      _tag: "replace",
      pty: service.state === "ready" ? "handoff" : "clear",
    };
  }
  if (!service.compatible) {
    return {
      _tag: "fail",
      error: new Error(ERR_INCOMPATIBLE_PROTOCOL),
      incompatibleProtocol: true,
    };
  }
  if (service.state === "ready") {
    if (service.corsAllowed === false) {
      return { _tag: "replace", pty: "handoff" };
    }
    return { _tag: "reuse" };
  }
  if (service.state === "failed") {
    return {
      _tag: "fail",
      error: new Error(ERR_START_FAILED),
      incompatibleProtocol: false,
    };
  }
  return { _tag: "wait" };
}

/**
 * Probe `GET /api/info` on a registered Von service using its Basic auth credential
 * and classify the response into a typed `VonProbeOutcome`.
 */
export async function probeService(
  info: VonServiceInfo,
  options: ProbeServiceOptions = {},
): Promise<VonProbeOutcome> {
  const origin = normalizeOrigin(info.url);
  if (origin === undefined) return { _tag: "unreachable" };

  const authHeader = vonAuthHeader(info.password);
  const endpoint: VonServiceEndpoint = {
    url: origin,
    ...(info.password !== undefined ? { password: info.password } : {}),
    ...(authHeader !== undefined ? { authHeader } : {}),
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }

  let response: Response;
  try {
    response = await fetchImpl(new URL("/api/info", origin), {
      method: "GET",
      ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
      redirect: "manual",
      signal: controller.signal,
    });
  } catch {
    return controller.signal.aborted ? { _tag: "timeout" } : { _tag: "unreachable" };
  } finally {
    clearTimeout(timer);
  }

  const status = response.status;
  // A missing health endpoint identifies protocol incompatibility, not an older
  // version. Only an unmet version requirement lets ensure replace this owner.
  if (status === 404) {
    return {
      _tag: "incompatible",
      service: {
        info,
        endpoint,
        ...(info.version !== undefined ? { version: info.version } : {}),
        state: "ready",
        compatible: false,
      },
    };
  }
  if (status === 401 && authHeader !== undefined) {
    return { _tag: "unauthorized" };
  }

  const invalidBody = (): VonProbeOutcome =>
    status === 500 || status === 401 ? { _tag: "non-von-error", status } : { _tag: "unreachable" };

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return invalidBody();
  }

  const serverInfo = decodeServerInfoBody(body);
  if (serverInfo === undefined) return invalidBody();
  if (serverInfo.pid !== info.pid) return { _tag: "unreachable" };
  if (info.version !== undefined && serverInfo.version !== info.version) {
    return { _tag: "unreachable" };
  }

  const state: VonServiceState =
    status >= 200 && status <= 299 ? "ready" : status === 500 ? "failed" : "waiting";
  let corsAllowed: boolean | undefined;
  if (state === "ready" && options.corsOrigins !== undefined && options.corsOrigins.length > 0) {
    corsAllowed = await checkCorsOriginsAllowed(origin, options.corsOrigins, fetchImpl, timeoutMs);
  }
  const service: LocalVonService = {
    info,
    endpoint,
    version: serverInfo.version,
    state,
    compatible: true,
    ...(serverInfo.capabilities !== undefined ? { capabilities: serverInfo.capabilities } : {}),
    ...(corsAllowed !== undefined ? { corsAllowed } : {}),
  };

  if (state === "ready") return { _tag: "compatible", service };
  if (state === "failed") return { _tag: "failed", service };
  return { _tag: "waiting", service };
}

async function checkCorsOriginsAllowed(
  origin: string,
  requiredOrigins: readonly string[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<boolean> {
  const url = new URL("/api/info", origin);
  for (const requiredOrigin of requiredOrigins) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
      timer.unref();
    }
    try {
      const response = await fetchImpl(url, {
        method: "OPTIONS",
        headers: {
          Origin: requiredOrigin,
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "authorization,accept",
        },
        redirect: "manual",
        signal: controller.signal,
      });
      const allowed = response.headers.get("access-control-allow-origin");
      if (allowed !== requiredOrigin && allowed !== "*") {
        return false;
      }
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return true;
}

function decodeServerInfoBody(input: unknown):
  | {
      readonly version: string;
      readonly pid: number;
      readonly capabilities?: VonServiceCapabilities;
    }
  | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  if (!("version" in input) || typeof input.version !== "string") return undefined;
  if (
    !("pid" in input) ||
    typeof input.pid !== "number" ||
    !Number.isInteger(input.pid) ||
    input.pid < 0
  ) {
    return undefined;
  }
  let capabilities: VonServiceCapabilities | undefined;
  if (
    "capabilities" in input &&
    typeof input.capabilities === "object" &&
    input.capabilities !== null
  ) {
    const rawCaps = input.capabilities;
    const persistentPty =
      "persistentPty" in rawCaps && typeof rawCaps.persistentPty === "boolean"
        ? rawCaps.persistentPty
        : undefined;
    capabilities = persistentPty !== undefined ? { persistentPty } : {};
  }
  return {
    version: input.version,
    pid: input.pid,
    ...(capabilities !== undefined ? { capabilities } : {}),
  };
}
