// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off extendsNativeError:off
// Manages local loopback HTTP proxy child processes (bound to 127.0.0.1) so
// Von's built-in OpenCode AI loop can route OAuth/login-only providers over HTTP
// using user-installed local proxy binaries or a shared multi-provider gateway.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import * as Effect from "effect/Effect";

export type LocalOAuthProxyProtocol = "openai-chat" | "anthropic-messages" | "google-gemini";

export interface LocalOAuthProxySpec {
  readonly driver: string;
  readonly defaultBinary: string;
  readonly binaryEnvKey: string;
  readonly portEnvKey: string;
  readonly apiKeyEnvKey: string;
  readonly protocol: LocalOAuthProxyProtocol;
  readonly basePath: string;
  readonly healthPath: string;
  readonly fallbackEnvHint?: string;
}

export interface LocalOAuthProxyEndpoint {
  readonly port: number;
  readonly apiKey: string;
  readonly protocol: LocalOAuthProxyProtocol;
  readonly baseUrl: string;
  readonly geminiBaseUrl: string;
}

export class LocalOAuthProxyError extends Error {
  readonly _tag = "LocalOAuthProxyError" as const;

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "LocalOAuthProxyError";
  }
}

// Shared proxy specs for OAuth-capable drivers (openaiCompatible uses direct HTTP).
export const LOCAL_OAUTH_PROXY_SPECS: Readonly<Record<string, LocalOAuthProxySpec>> = {
  antigravity: {
    driver: "antigravity",
    defaultBinary: "antigravity-oauth-proxy",
    binaryEnvKey: "ANTIGRAVITY_OAUTH_PROXY_BIN",
    portEnvKey: "ANTIGRAVITY_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "ANTIGRAVITY_OAUTH_PROXY_ADMIN_KEY",
    protocol: "google-gemini",
    basePath: "/v1beta",
    healthPath: "/v1/models",
    fallbackEnvHint: "GEMINI_API_KEY",
  },
  codex: {
    driver: "codex",
    defaultBinary: "codex-oauth-proxy",
    binaryEnvKey: "CODEX_OAUTH_PROXY_BIN",
    portEnvKey: "CODEX_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "CODEX_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "OPENAI_API_KEY",
  },
  claude: {
    driver: "claude",
    defaultBinary: "claude-oauth-proxy",
    binaryEnvKey: "CLAUDE_OAUTH_PROXY_BIN",
    portEnvKey: "CLAUDE_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "CLAUDE_OAUTH_PROXY_ADMIN_KEY",
    protocol: "anthropic-messages",
    basePath: "",
    healthPath: "/v1/models",
    fallbackEnvHint: "ANTHROPIC_API_KEY",
  },
  grok: {
    driver: "grok",
    defaultBinary: "grok-oauth-proxy",
    binaryEnvKey: "GROK_OAUTH_PROXY_BIN",
    portEnvKey: "GROK_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "GROK_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "XAI_API_KEY",
  },
  cursor: {
    driver: "cursor",
    defaultBinary: "cursor-oauth-proxy",
    binaryEnvKey: "CURSOR_OAUTH_PROXY_BIN",
    portEnvKey: "CURSOR_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "CURSOR_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "CURSOR_API_KEY",
  },
  fx: {
    driver: "fx",
    defaultBinary: "fx-oauth-proxy",
    binaryEnvKey: "FX_OAUTH_PROXY_BIN",
    portEnvKey: "FX_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "FX_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "FX_API_KEY",
  },
  opencode: {
    driver: "opencode",
    defaultBinary: "opencode-oauth-proxy",
    binaryEnvKey: "OPENCODE_OAUTH_PROXY_BIN",
    portEnvKey: "OPENCODE_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "OPENCODE_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "OPENCODE_API_KEY",
  },
  kiro: {
    driver: "kiro",
    defaultBinary: "kiro-oauth-proxy",
    binaryEnvKey: "KIRO_OAUTH_PROXY_BIN",
    portEnvKey: "KIRO_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "KIRO_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "KIRO_API_KEY",
  },
  pi: {
    driver: "pi",
    defaultBinary: "pi-oauth-proxy",
    binaryEnvKey: "PI_OAUTH_PROXY_BIN",
    portEnvKey: "PI_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "PI_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "PI_API_KEY",
  },
  muse: {
    driver: "muse",
    defaultBinary: "muse-oauth-proxy",
    binaryEnvKey: "MUSE_OAUTH_PROXY_BIN",
    portEnvKey: "MUSE_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "MUSE_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "MUSE_API_KEY",
  },
  acpRegistry: {
    driver: "acpRegistry",
    defaultBinary: "acp-oauth-proxy",
    binaryEnvKey: "ACP_OAUTH_PROXY_BIN",
    portEnvKey: "ACP_OAUTH_PROXY_PORT",
    apiKeyEnvKey: "ACP_OAUTH_PROXY_ADMIN_KEY",
    protocol: "openai-chat",
    basePath: "/v1",
    healthPath: "/v1/models",
    fallbackEnvHint: "OPENROUTER_API_KEY",
  },
};

const SHARED_BIN_ENV_KEY = "VON_OAUTH_PROXY_BIN";
const SHARED_PORT_ENV_KEY = "VON_OAUTH_PROXY_PORT";
const SHARED_API_KEY_ENV_KEY = "VON_OAUTH_PROXY_ADMIN_KEY";

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
const HEALTH_POLL_INTERVAL_MS = 200;

function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a loopback port.")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function probeLoopbackHttp(port: number, path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = NodeHttp.request(
      {
        protocol: "http:",
        hostname: "127.0.0.1",
        port,
        path,
        method: "GET",
        agent: false,
        timeout: 1_000,
      },
      (response) => {
        response.resume();
        resolve(true);
      },
    );
    request.once("error", () => resolve(false));
    request.once("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.end();
  });
}

function resolveProxyBinary(spec: LocalOAuthProxySpec, overridePath?: string): string {
  const candidate =
    overridePath?.trim() ||
    process.env[spec.binaryEnvKey]?.trim() ||
    process.env[SHARED_BIN_ENV_KEY]?.trim();
  return candidate && candidate.length > 0 ? candidate : spec.defaultBinary;
}

function resolveProxyPort(spec: LocalOAuthProxySpec): Promise<number> {
  const raw = process.env[spec.portEnvKey]?.trim() || process.env[SHARED_PORT_ENV_KEY]?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) {
      return Promise.resolve(parsed);
    }
  }
  return findFreeLoopbackPort();
}

function resolveProxyApiKey(spec: LocalOAuthProxySpec): string {
  return (
    process.env[spec.apiKeyEnvKey]?.trim() ||
    process.env[SHARED_API_KEY_ENV_KEY]?.trim() ||
    NodeCrypto.randomBytes(32).toString("hex")
  );
}

export interface ManagedLocalOAuthProxy {
  readonly spec: LocalOAuthProxySpec;
  readonly ensureRunning: (options?: {
    readonly binaryPath?: string;
    readonly startupTimeoutMs?: number;
  }) => Effect.Effect<LocalOAuthProxyEndpoint, LocalOAuthProxyError>;
  readonly stop: () => Effect.Effect<void>;
  readonly current: () => LocalOAuthProxyEndpoint | undefined;
}

export function makeManagedLocalOAuthProxy(spec: LocalOAuthProxySpec): ManagedLocalOAuthProxy {
  let child: NodeChildProcess.ChildProcess | undefined;
  let endpoint: LocalOAuthProxyEndpoint | undefined;
  let starting: Promise<LocalOAuthProxyEndpoint> | undefined;
  let exitHookRegistered = false;

  const killChildSync = () => {
    const proc = child;
    child = undefined;
    endpoint = undefined;
    if (!proc || proc.killed || proc.exitCode !== null) return;
    try {
      proc.kill("SIGTERM");
    } catch {
      // Ignore cleanup errors during shutdown.
    }
  };

  const registerExitHook = () => {
    if (exitHookRegistered) return;
    exitHookRegistered = true;
    process.once("exit", killChildSync);
  };

  const startInternal = async (options?: {
    readonly binaryPath?: string;
    readonly startupTimeoutMs?: number;
  }): Promise<LocalOAuthProxyEndpoint> => {
    const binary = resolveProxyBinary(spec, options?.binaryPath);
    const port = await resolveProxyPort(spec);
    const apiKey = resolveProxyApiKey(spec);
    const startupTimeoutMs = options?.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;

    let spawnError: Error | undefined;
    let exitedEarly = false;
    let exitInfo = "";
    let stderrSnippet = "";

    const proc = NodeChildProcess.spawn(binary, [], {
      env: {
        ...process.env,
        ADMIN_API_KEY: apiKey,
        HOST: "127.0.0.1",
        PORT: String(port),
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });

    child = proc;
    registerExitHook();

    proc.stderr?.on("data", (chunk: Buffer) => {
      if (stderrSnippet.length < 512) {
        stderrSnippet += chunk.toString("utf8");
      }
    });
    proc.once("error", (err) => {
      spawnError = err;
    });
    proc.once("exit", (code, signal) => {
      exitedEarly = true;
      exitInfo = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
      if (child === proc) {
        child = undefined;
        endpoint = undefined;
      }
    });

    const deadline = Date.now() + startupTimeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) {
        killChildSync();
        const code = (spawnError as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          const fallbackHint = spec.fallbackEnvHint ? `, or configure ${spec.fallbackEnvHint}` : "";
          throw new LocalOAuthProxyError(
            `Could not find "${binary}" on PATH for provider "${spec.driver}". Install ${spec.defaultBinary}, set ${spec.binaryEnvKey} (or shared ${SHARED_BIN_ENV_KEY}) to its executable path${fallbackHint}.`,
            { cause: spawnError },
          );
        }
        throw new LocalOAuthProxyError(
          `Failed to start ${binary} for provider "${spec.driver}" (${spawnError.message}).`,
          { cause: spawnError },
        );
      }
      if (exitedEarly) {
        const detail = stderrSnippet.trim().slice(0, 240);
        throw new LocalOAuthProxyError(
          `${binary} exited before becoming ready (${exitInfo})${detail ? `: ${detail}` : "."}`,
        );
      }
      const ready = await probeLoopbackHttp(port, spec.healthPath);
      if (ready) {
        const origin = `http://127.0.0.1:${port}`;
        const next: LocalOAuthProxyEndpoint = {
          port,
          apiKey,
          protocol: spec.protocol,
          baseUrl: `${origin}${spec.basePath}`,
          geminiBaseUrl: `${origin}/v1beta`,
        };
        endpoint = next;
        return next;
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_INTERVAL_MS));
    }

    killChildSync();
    throw new LocalOAuthProxyError(
      `${binary} did not respond on http://127.0.0.1:${port} within ${startupTimeoutMs / 1_000}s.`,
    );
  };

  return {
    spec,
    ensureRunning: (options) =>
      Effect.tryPromise({
        try: async () => {
          if (endpoint && child && !child.killed && child.exitCode === null) {
            return endpoint;
          }
          if (!starting) {
            starting = startInternal(options).finally(() => {
              starting = undefined;
            });
          }
          return await starting;
        },
        catch: (cause) =>
          cause instanceof LocalOAuthProxyError
            ? cause
            : new LocalOAuthProxyError(
                cause instanceof Error ? cause.message : `Failed to start ${spec.defaultBinary}.`,
                { cause },
              ),
      }),
    stop: () => Effect.sync(killChildSync),
    current: () => endpoint,
  };
}

export interface LocalOAuthProxyPool {
  readonly getSpec: (driver: string) => LocalOAuthProxySpec | undefined;
  readonly ensureRunning: (
    driver: string,
    options?: {
      readonly binaryPath?: string;
      readonly startupTimeoutMs?: number;
    },
  ) => Effect.Effect<LocalOAuthProxyEndpoint | undefined, LocalOAuthProxyError>;
  readonly stopAll: () => Effect.Effect<void>;
}

/**
 * Pool of managed local OAuth proxies keyed by resolved executable name so a
 * shared gateway binary (via `VON_OAUTH_PROXY_BIN`) is spawned only once.
 */
export function makeLocalOAuthProxyPool(
  specs: Readonly<Record<string, LocalOAuthProxySpec>> = LOCAL_OAUTH_PROXY_SPECS,
): LocalOAuthProxyPool {
  const proxies = new Map<string, ManagedLocalOAuthProxy>();

  return {
    getSpec: (driver) => specs[driver],
    ensureRunning: Effect.fn("LocalOAuthProxyPool.ensureRunning")(function* (driver, options) {
      const spec = specs[driver];
      if (!spec) return undefined;
      const binaryKey = resolveProxyBinary(spec, options?.binaryPath);
      let proxy = proxies.get(binaryKey);
      if (!proxy) {
        proxy = makeManagedLocalOAuthProxy(spec);
        proxies.set(binaryKey, proxy);
      }
      const endpoint = yield* proxy.ensureRunning(options);
      return {
        port: endpoint.port,
        apiKey: endpoint.apiKey,
        protocol: spec.protocol,
        baseUrl: `http://127.0.0.1:${endpoint.port}${spec.basePath}`,
        geminiBaseUrl: endpoint.geminiBaseUrl,
      };
    }),
    stopAll: () =>
      Effect.forEach(Array.from(proxies.values()), (proxy) => proxy.stop(), {
        discard: true,
      }),
  };
}
