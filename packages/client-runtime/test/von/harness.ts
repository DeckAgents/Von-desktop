import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * Shape of the local `von serve --service` registration file (`service.json`),
 * matching `VonServiceInfo` from WS-3 (`apps/desktop/src/backend/von/service-config.ts`).
 */
export interface VonServiceInfo {
  readonly id?: string;
  readonly version?: string;
  readonly url: string;
  readonly pid: number;
  readonly password?: string;
}

export interface VonServiceEndpoint {
  readonly url: string;
  readonly password?: string;
  readonly authHeader?: string;
}

export interface EphemeralVonService extends VonServiceEndpoint {
  readonly info: VonServiceInfo;
  readonly testHome: string;
  readonly registrationFile: string;
  readonly dispose: () => Promise<void>;
}

export interface SseEvent {
  readonly id: string;
  readonly created?: number;
  readonly type: string;
  readonly location?: unknown;
  readonly durable?: unknown;
  readonly data: Record<string, unknown>;
}

export interface EventStreamHandle {
  readonly events: SseEvent[];
  readonly waitFor: (
    predicate: (event: SseEvent) => boolean,
    label: string,
    timeoutMs?: number,
  ) => Promise<SseEvent>;
  readonly close: () => Promise<void>;
}

export interface ParitySessionInfo {
  readonly id: string;
  readonly title?: string;
  readonly parentID?: string;
  readonly archived?: number | boolean;
  readonly [key: string]: unknown;
}

export interface ParityHttpResult<T = unknown> {
  readonly status: number;
  readonly body: T;
}

export interface ParityClient {
  readonly name: string;
  readonly endpoint: VonServiceEndpoint;
  readonly request: <T = unknown>(
    pathname: string,
    init?: {
      readonly method?: string;
      readonly body?: unknown;
      readonly headers?: Record<string, string>;
    },
  ) => Promise<ParityHttpResult<T>>;
  readonly openEventStream: () => Promise<EventStreamHandle>;
  readonly info: () => Promise<ParityHttpResult<Record<string, unknown>>>;
  readonly activeSessions: () => Promise<
    ParityHttpResult<{ readonly data: Record<string, { readonly type: string }> }>
  >;
  readonly createSession: (
    body?: Record<string, unknown>,
  ) => Promise<ParityHttpResult<{ readonly data: ParitySessionInfo }>>;
  readonly getSession: (
    sessionID: string,
  ) => Promise<ParityHttpResult<{ readonly data: ParitySessionInfo }>>;
  readonly listMessages: (
    sessionID: string,
    order?: "asc" | "desc",
  ) => Promise<
    ParityHttpResult<{
      readonly data: readonly Record<string, unknown>[];
      readonly cursor: Record<string, unknown>;
    }>
  >;
  readonly listInbox: (
    sessionID: string,
  ) => Promise<ParityHttpResult<{ readonly data: readonly Record<string, unknown>[] }>>;
  readonly family: (
    sessionID: string,
  ) => Promise<ParityHttpResult<{ readonly data: readonly ParitySessionInfo[] }>>;
  readonly prompt: (
    sessionID: string,
    body: Record<string, unknown>,
  ) => Promise<ParityHttpResult<{ readonly data: Record<string, unknown> }>>;
  readonly shell: (sessionID: string, command: string) => Promise<ParityHttpResult<undefined>>;
  readonly forkSession: (
    sessionID: string,
    before?: string,
  ) => Promise<ParityHttpResult<{ readonly data: ParitySessionInfo }>>;
  readonly updateSession: (
    sessionID: string,
    body: Record<string, unknown>,
  ) => Promise<ParityHttpResult<undefined>>;
  readonly createPermission: (
    sessionID: string,
    body: Record<string, unknown>,
  ) => Promise<
    ParityHttpResult<{ readonly data: { readonly id: string; readonly effect: string } }>
  >;
  readonly listPermissions: (
    sessionID: string,
  ) => Promise<ParityHttpResult<{ readonly data: readonly Record<string, unknown>[] }>>;
  readonly replyPermission: (
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
    message?: string,
  ) => Promise<ParityHttpResult<undefined>>;
}

const SHARED_CHANNELS = new Set(["latest", "dev", "beta", "next"]);

/**
 * Build the HTTP Basic auth header used by `von serve` (username `"von"`),
 * matching WS-3 `vonAuthHeader` in `apps/desktop/src/backend/von/probe.ts`.
 */
export function vonAuthHeader(password: string | undefined): string | undefined {
  if (password === undefined || password.length === 0) return undefined;
  return `Basic ${Buffer.from(`von:${password}`, "utf8").toString("base64")}`;
}

/**
 * Normalize a local Von service URL to `<scheme>://<host>[:<port>]`,
 * matching WS-3 `normalizeOrigin` in `apps/desktop/src/backend/von/probe.ts`.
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

export function serviceFilename(channel = "dev"): string {
  if (SHARED_CHANNELS.has(channel)) return "service.json";
  return `service-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`;
}

export function resolveRegistrationFile(options: {
  readonly testHome: string;
  readonly channel?: string;
  readonly xdgStateHome?: string;
}): string {
  const stateDir =
    options.xdgStateHome !== undefined && options.xdgStateHome.length > 0
      ? options.xdgStateHome
      : NodePath.join(options.testHome, ".local", "state");
  return NodePath.join(stateDir, "von", serviceFilename(options.channel ?? "dev"));
}

export async function readServiceRegistration(file: string): Promise<VonServiceInfo | undefined> {
  const raw = await NodeFSP.readFile(file, "utf8").catch(() => undefined);
  if (raw === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  if (!("url" in parsed) || typeof parsed.url !== "string") return undefined;
  if (
    !("pid" in parsed) ||
    typeof parsed.pid !== "number" ||
    !Number.isInteger(parsed.pid) ||
    parsed.pid <= 0
  ) {
    return undefined;
  }
  return parsed as VonServiceInfo;
}

/** Connect to an already-running Von service without spawning a process. */
export function endpointFromRegistration(info: VonServiceInfo): VonServiceEndpoint {
  const url = normalizeOrigin(info.url);
  if (url === undefined) {
    throw new Error(`Invalid Von service URL: ${info.url}`);
  }
  const authHeader = vonAuthHeader(info.password);
  return {
    url,
    ...(info.password !== undefined ? { password: info.password } : {}),
    ...(authHeader !== undefined ? { authHeader } : {}),
  };
}

/**
 * Spawn an isolated ephemeral `von serve --service` using `VON_TEST_HOME`
 * and wait until `service.json` is written and `GET /api/info` answers 200.
 */
export async function spawnEphemeralVonService(
  options: {
    readonly command?: readonly string[];
    readonly channel?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<EphemeralVonService> {
  if (process.env.VON_PARITY_URL) {
    const url = normalizeOrigin(process.env.VON_PARITY_URL);
    if (!url) throw new Error(`Invalid VON_PARITY_URL: ${process.env.VON_PARITY_URL}`);
    const password = process.env.VON_PARITY_PASSWORD;
    const authHeader = vonAuthHeader(password);
    return {
      url,
      ...(password !== undefined ? { password } : {}),
      ...(authHeader !== undefined ? { authHeader } : {}),
      info: { url, pid: 0, ...(password !== undefined ? { password } : {}) },
      testHome: "",
      registrationFile: "",
      dispose: async () => undefined,
    };
  }

  const channel = options.channel ?? "local";
  const timeoutMs = options.timeoutMs ?? 45_000;
  const testHome = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "von-parity-home-")),
  );
  const stateDir = NodePath.join(testHome, "state");
  const configDir = NodePath.join(testHome, "config");
  const registrationFile = resolveRegistrationFile({
    testHome,
    channel,
    xdgStateHome: stateDir,
  });

  await NodeFSP.mkdir(configDir, { recursive: true });
  await NodeFSP.mkdir(stateDir, { recursive: true });

  const command = options.command ?? [
    process.env.VON_PARITY_BIN || "von",
    "serve",
    "--service",
    "--hostname",
    "127.0.0.1",
    "--port",
    "0",
  ];
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing command executable for ephemeral von serve");

  const child = NodeChildProcess.spawn(executable, args, {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      HOME: testHome,
      USERPROFILE: testHome,
      VON_TEST_HOME: testHome,
      VON_CONFIG_CONTENT: "{}",
      VON_CONFIG_DIR: configDir,
      VON_DB: NodePath.join(testHome, "von.db"),
      VON_DISABLE_FILEWATCHER: "true",
      VON_DISABLE_MODELS_FETCH: "true",
      XDG_CACHE_HOME: NodePath.join(testHome, "cache"),
      XDG_CONFIG_HOME: NodePath.join(testHome, "xdg-config"),
      XDG_DATA_HOME: NodePath.join(testHome, "data"),
      XDG_STATE_HOME: stateDir,
    },
  });

  let stderr = "";
  let serverPid: number | undefined;
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-8192);
  });

  const dispose = async () => {
    if (Effect.runSync(HostProcess.isWindows)) {
      if (serverPid !== undefined && serverPid > 0) {
        killProcessTree(serverPid);
      }
      if (child.pid !== undefined && child.pid !== serverPid) {
        killProcessTree(child.pid);
      }
      await waitForExit(child, 5_000);
    } else if (child.exitCode === null && child.pid !== undefined) {
      try {
        process.kill(child.pid, "SIGTERM");
      } catch {
        // Already exited.
      }
      const exited = await waitForExit(child, 5_000);
      if (!exited && child.pid !== undefined) {
        try {
          process.kill(child.pid, "SIGKILL");
        } catch {
          // Already exited.
        }
        await waitForExit(child, 2_000);
      }
    }
    await NodeFSP.rm(testHome, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    }).catch(() => undefined);
  };

  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`von serve exited with code ${child.exitCode}: ${stderr.trim()}`);
      }
      const info = await readServiceRegistration(registrationFile);
      if (info !== undefined) {
        serverPid = info.pid;
        const endpoint = endpointFromRegistration(info);
        const probe = await fetch(new URL("/api/info", endpoint.url), {
          headers: endpoint.authHeader ? { Authorization: endpoint.authHeader } : undefined,
        }).catch(() => undefined);
        if (probe?.ok) {
          return {
            ...endpoint,
            info,
            testHome,
            registrationFile,
            dispose,
          };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out waiting for von serve at ${registrationFile}: ${stderr.trim()}`);
  } catch (error) {
    await dispose();
    throw error;
  }
}

function killProcessTree(pid: number): void {
  try {
    NodeChildProcess.spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } catch {
    // Already exited or taskkill unavailable.
  }
}

function waitForExit(child: NodeChildProcess.ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/** Create a lightweight HTTP+SSE client speaking the exact Von wire contract. */
export function createParityClient(name: string, endpoint: VonServiceEndpoint): ParityClient {
  const request = async <T = unknown>(
    pathname: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly headers?: Record<string, string>;
    } = {},
  ): Promise<ParityHttpResult<T>> => {
    const headers: Record<string, string> = {
      ...(endpoint.authHeader ? { Authorization: endpoint.authHeader } : {}),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...init.headers,
    };
    const response = await fetch(new URL(pathname, endpoint.url), {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const body = response.status === 204 ? undefined : await response.json();
    return { status: response.status, body: body as T };
  };

  const openEventStream = async (): Promise<EventStreamHandle> => {
    const controller = new AbortController();
    const response = await fetch(new URL("/api/event", endpoint.url), {
      headers: {
        ...(endpoint.authHeader ? { Authorization: endpoint.authHeader } : {}),
        Accept: "text/event-stream",
      },
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`${name} failed to open /api/event: HTTP ${response.status}`);
    }
    const events: SseEvent[] = [];
    const waiters: Array<{
      readonly predicate: (event: SseEvent) => boolean;
      readonly resolve: (event: SseEvent) => void;
    }> = [];
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    const pumping = (async () => {
      let buffer = "";
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const dataLine = frame
              .split("\n")
              .find((line) => line.startsWith("data:"))
              ?.slice("data:".length)
              .trim();
            if (!dataLine) continue;
            const parsed = JSON.parse(dataLine) as SseEvent;
            events.push(parsed);
            for (let i = waiters.length - 1; i >= 0; i -= 1) {
              const waiter = waiters[i];
              if (waiter && waiter.predicate(parsed)) {
                waiters.splice(i, 1);
                waiter.resolve(parsed);
              }
            }
          }
        }
      } catch {
        // Stream aborted on close().
      }
    })();

    const handle: EventStreamHandle = {
      events,
      waitFor(predicate, label, timeoutMs = 15_000) {
        const existing = events.find(predicate);
        if (existing) return Promise.resolve(existing);
        return new Promise<SseEvent>((resolve, reject) => {
          const entry = {
            predicate,
            resolve: (event: SseEvent) => {
              clearTimeout(timer);
              resolve(event);
            },
          };
          const timer = setTimeout(() => {
            const idx = waiters.indexOf(entry);
            if (idx >= 0) waiters.splice(idx, 1);
            reject(
              new Error(
                `Timed out waiting for ${label}; saw: ${events.map((e) => e.type).join(", ")}`,
              ),
            );
          }, timeoutMs);
          waiters.push(entry);
        });
      },
      async close() {
        controller.abort();
        await reader.cancel().catch(() => undefined);
        await pumping;
      },
    };

    await handle.waitFor((event) => event.type === "server.connected", `${name} server.connected`);
    return handle;
  };

  return {
    name,
    endpoint,
    request,
    openEventStream,
    info: () => request("/api/info"),
    activeSessions: () => request("/api/session/active"),
    createSession: (body = {}) => request("/api/session", { method: "POST", body }),
    getSession: (sessionID) => request(`/api/session/${sessionID}`),
    listMessages: (sessionID, order = "asc") =>
      request(`/api/session/${sessionID}/message?order=${order}`),
    listInbox: (sessionID) => request(`/api/session/${sessionID}/inbox`),
    family: (sessionID) => request(`/api/experimental/session/${sessionID}/family`),
    prompt: (sessionID, body) =>
      request(`/api/session/${sessionID}/prompt`, { method: "POST", body }),
    shell: (sessionID, command) =>
      request(`/api/session/${sessionID}/shell`, { method: "POST", body: { command } }),
    forkSession: (sessionID, before) =>
      request(`/api/session/${sessionID}/fork`, {
        method: "POST",
        body: before ? { before } : {},
      }),
    updateSession: (sessionID, body) =>
      request(`/api/session/${sessionID}`, { method: "PATCH", body }),
    createPermission: (sessionID, body) =>
      request(`/api/session/${sessionID}/permission`, { method: "POST", body }),
    listPermissions: (sessionID) => request(`/api/session/${sessionID}/permission`),
    replyPermission: (sessionID, requestID, decision, message) =>
      request(`/api/session/${sessionID}/permission/${requestID}/reply`, {
        method: "POST",
        body: message ? { decision, message } : { decision },
      }),
  };
}

/** Verify both TUI and Desktop clients observe identical transcript snapshots. */
export async function assertTranscriptParity(
  tui: ParityClient,
  desktop: ParityClient,
  sessionID: string,
): Promise<{
  readonly tuiMessages: readonly Record<string, unknown>[];
  readonly desktopMessages: readonly Record<string, unknown>[];
}> {
  const [left, right] = await Promise.all([
    tui.listMessages(sessionID, "asc"),
    desktop.listMessages(sessionID, "asc"),
  ]);
  if (left.status !== 200 || right.status !== 200) {
    throw new Error(`Transcript fetch failed: tui=${left.status}, desktop=${right.status}`);
  }
  const leftJson = JSON.stringify(left.body);
  const rightJson = JSON.stringify(right.body);
  if (leftJson !== rightJson) {
    throw new Error(`Transcript mismatch between ${tui.name} and ${desktop.name}`);
  }
  return {
    tuiMessages: left.body.data,
    desktopMessages: right.body.data,
  };
}

/**
 * Exercise cross-client permission approval: TUI creates a pending request,
 * Desktop observes and replies, and TUI observes the resolution event and empty queue.
 */
export async function assertPermissionRoundTrip(options: {
  readonly tui: ParityClient;
  readonly desktop: ParityClient;
  readonly tuiEvents: EventStreamHandle;
  readonly desktopEvents: EventStreamHandle;
  readonly sessionID: string;
  readonly requestID: string;
  readonly action: string;
  readonly resources: readonly string[];
  readonly decision?: "once" | "always" | "reject";
}): Promise<void> {
  const decision = options.decision ?? "once";
  const ask = await options.tui.createPermission(options.sessionID, {
    id: options.requestID,
    action: options.action,
    resources: options.resources,
  });
  if (ask.status !== 200 || ask.body.data.effect !== "ask") {
    throw new Error(
      `Expected permission ask (200), got status=${ask.status} body=${JSON.stringify(ask.body)}`,
    );
  }

  await Promise.all([
    options.tuiEvents.waitFor(
      (event) => event.type === "permission.asked" && event.data.id === options.requestID,
      "tui permission.asked",
    ),
    options.desktopEvents.waitFor(
      (event) => event.type === "permission.asked" && event.data.id === options.requestID,
      "desktop permission.asked",
    ),
  ]);

  const reply = await options.desktop.replyPermission(
    options.sessionID,
    options.requestID,
    decision,
  );
  if (reply.status !== 204) {
    throw new Error(`Expected permission reply 204, got ${reply.status}`);
  }

  await Promise.all([
    options.tuiEvents.waitFor(
      (event) =>
        event.type === "permission.replied" &&
        event.data.requestID === options.requestID &&
        event.data.reply === decision,
      "tui permission.replied",
    ),
    options.desktopEvents.waitFor(
      (event) =>
        event.type === "permission.replied" &&
        event.data.requestID === options.requestID &&
        event.data.reply === decision,
      "desktop permission.replied",
    ),
  ]);

  const remaining = await options.tui.listPermissions(options.sessionID);
  if (remaining.status !== 200 || remaining.body.data.length !== 0) {
    throw new Error(
      `Expected pending permission queue empty, got ${JSON.stringify(remaining.body)}`,
    );
  }
}
