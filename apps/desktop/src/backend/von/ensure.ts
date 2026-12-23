// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Promise-based service contender manager spawns `von serve --service` and signals registered processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

import {
  decide,
  DEFAULT_PROBE_TIMEOUT_MS,
  matchesVersion,
  probeOutcomeService,
  probeService,
  type VonProbeOutcome,
  type VonPtyMode,
  type VonServiceEndpoint,
  type VonVersionRequirement,
} from "./probe.ts";
import {
  DEFAULT_VON_CHANNEL,
  defaultServicePort,
  readServiceInfo,
  sameServiceInfo,
  type VonServiceInfo,
} from "./service-config.ts";

export const ERR_TIMED_OUT = "Timed out waiting for the background service to start";

/** After SIGTERM, a service has 10 s to tear down plus 1.5 s to flush logs. */
const SHUTDOWN_DEADLINE_MS = 10_000;
const SHUTDOWN_LOG_FLUSH_MS = 1_500;
const STOP_POLL_INTERVAL_MS = 50;
const STDERR_LIMIT = 8 * 1024;
const STDERR_DRAIN_MS = 100;
const CONSECUTIVE_TIMEOUT_EVICT_COUNT = 3;
const CONSECUTIVE_NON_VON_REJECT_COUNT = 3;
const WINDOWS_ILLEGAL_INSTRUCTION = 0xc000001d;
const UNSUPPORTED_CPU_HINT =
  ". If this happens on every start, this CPU may be too old for Von: https://github.com/DeckAgents/Von-CLI";

/** Set by AppImage runtimes for Desktop itself; never leak into spawned `von` processes. */
const APPIMAGE_ENV_UNSET: Readonly<Record<string, undefined>> = {
  APPIMAGE: undefined,
  APPDIR: undefined,
  ARGV0: undefined,
  OWD: undefined,
};

export interface EnsureTiming {
  readonly pollIntervalMs: number;
  readonly requestTimeoutMs: number;
  readonly spawnDelayMs: number;
  readonly maxSpawnDelayMs: number;
  readonly promiseTimeoutMs: number;
  readonly stopPollIntervalMs: number;
  readonly stopPollAttempts: number;
}

export const DEFAULT_ENSURE_TIMING: EnsureTiming = {
  pollIntervalMs: 25,
  requestTimeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
  spawnDelayMs: 5_000,
  maxSpawnDelayMs: 30_000,
  promiseTimeoutMs: 120_000,
  stopPollIntervalMs: STOP_POLL_INTERVAL_MS,
  stopPollAttempts: Math.ceil(
    (SHUTDOWN_DEADLINE_MS + SHUTDOWN_LOG_FLUSH_MS) / STOP_POLL_INTERVAL_MS,
  ),
};

export type VonEnsureReason = "missing" | "version-mismatch";

export interface VonDiscoveredService {
  readonly info: VonServiceInfo;
  readonly endpoint: VonServiceEndpoint;
  readonly pid: number;
  readonly version?: string;
  readonly channel: string;
  readonly adoptedExisting: boolean;
}

/** Error raised when a running service fails the health protocol compatibility check. */
export class VonServiceIncompatibleError extends Schema.TaggedError<VonServiceIncompatibleError>()(
  "VonServiceIncompatibleError",
  {
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface ContenderProcess {
  readonly pid?: number;
  readonly exitCode: () => number | null;
  readonly signalCode: () => NodeJS.Signals | null;
  readonly error: () => Error | undefined;
  readonly exited: () => boolean;
  readonly stderr: () => string;
  readonly release: () => void;
}

export interface ContenderPool {
  readonly failure: () => Error | undefined;
  readonly ownsPid: (pid: number) => boolean;
  readonly serviceAnswered: () => void;
  readonly evict: (pid: number) => void;
  readonly recruitNow: () => void;
  readonly reap: () => Error | undefined;
  readonly shouldRecruit: (registered: boolean) => boolean;
  readonly add: (contender: ContenderProcess) => void;
  readonly releaseAll: () => void;
}

export interface DiscoverVonServiceOptions {
  readonly file: string;
  readonly channel?: string;
  readonly version?: VonVersionRequirement;
  readonly timeoutMs?: number;
  /** Origins that must pass CORS preflight on `/api/info` before adopting the service. */
  readonly requiredCorsOrigins?: readonly string[];
  readonly readInfo?: (file: string) => Promise<VonServiceInfo | undefined>;
  readonly probe?: (info: VonServiceInfo, timeoutMs: number) => Promise<VonProbeOutcome>;
}

export interface EnsureVonServiceOptions {
  readonly file: string;
  readonly channel?: string;
  readonly version?: VonVersionRequirement;
  readonly platform?: NodeJS.Platform;
  /** CLI command prefix, e.g. `["von"]`. `["serve", "--service"]` is appended if missing. */
  readonly command: readonly string[];
  /** Extra environment variables passed to `von serve --service` (e.g. channel env). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** CORS origins passed to `von serve --service` via repeated `--cors <origin>` flags. */
  readonly corsOrigins?: readonly string[];
  /** Origins checked via CORS preflight before adopting an existing running service. */
  readonly requiredCorsOrigins?: readonly string[];
  /** Optional port override resolver used once when the default managed port is already in use. */
  readonly findFreePort?: () => Promise<number>;
  /** Optional port availability check used before spawning to avoid colliding with another daemon. */
  readonly isPortAvailable?: (port: number) => Promise<boolean>;
  readonly timing?: Partial<EnsureTiming>;
  readonly onStart?: (reason: VonEnsureReason, previousVersion?: string) => void;
  readonly readInfo?: (file: string) => Promise<VonServiceInfo | undefined>;
  readonly probe?: (info: VonServiceInfo, timeoutMs: number) => Promise<VonProbeOutcome>;
  readonly spawn?: (
    command: string,
    args: readonly string[],
    env: Readonly<Record<string, string | undefined>>,
  ) => ContenderProcess;
  readonly stopService?: (file: string, pty: VonPtyMode, timing: EnsureTiming) => Promise<void>;
  readonly isAlive?: (pid: number) => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export interface StopVonServiceOptions {
  readonly file: string;
  readonly pty?: VonPtyMode;
  readonly timing?: Partial<EnsureTiming>;
  readonly readInfo?: (file: string) => Promise<VonServiceInfo | undefined>;
  readonly signal?: (pid: number, name: NodeJS.Signals) => boolean;
  readonly isAlive?: (pid: number) => boolean;
  readonly removeFile?: (file: string) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
}

const inFlightEnsures = new Map<string, Promise<VonDiscoveredService>>();

export interface ManagedServiceCommandOptions {
  readonly corsOrigins?: readonly string[];
  readonly port?: number;
}

/**
 * Normalize a CLI command so `ensure` ALWAYS spawns `von serve --service`
 * and never starts a private/standalone server.
 */
export function buildManagedServiceCommand(
  command: readonly string[],
  options: ManagedServiceCommandOptions = {},
): readonly [string, ...string[]] {
  const [executable, ...rest] = command;
  if (executable === undefined || executable.length === 0) {
    throw new Error("Missing von service command");
  }
  const hasServe = rest.includes("serve");
  const hasService = rest.includes("--service");
  const args: string[] = [...rest];
  if (!hasServe) {
    args.push("serve");
  }
  if (!hasService) {
    args.push("--service");
  }
  if (options.port !== undefined) {
    const existingPortIdx = args.indexOf("--port");
    if (existingPortIdx !== -1 && existingPortIdx + 1 < args.length) {
      args[existingPortIdx + 1] = String(options.port);
    } else {
      args.push("--port", String(options.port));
    }
  }
  if (options.corsOrigins !== undefined) {
    for (const origin of options.corsOrigins) {
      const trimmed = origin.trim();
      if (trimmed.length === 0) continue;
      args.push("--cors", trimmed);
    }
  }
  return [executable, ...args];
}

/** Return true when a service startup error indicates the managed TCP port is occupied. */
export function isPortInUseError(message: string | undefined): boolean {
  if (message === undefined || message.length === 0) return false;
  return /EADDRINUSE|port\s+\d+.*already in use|Is port\s+\d+\s+in use/i.test(message);
}

function defaultIsPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

async function resolveExpectedServicePort(
  registrationFile: string,
  channel: string,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> {
  const xdgConfig = env.XDG_CONFIG_HOME ?? process.env.XDG_CONFIG_HOME;
  const configBase =
    xdgConfig && xdgConfig.length > 0 ? xdgConfig : NodePath.join(NodeOS.homedir(), ".config");
  const configFile = NodePath.join(configBase, "von", NodePath.basename(registrationFile));
  const raw = await NodeFSP.readFile(configFile, "utf8").catch(() => undefined);
  if (raw !== undefined) {
    try {
      const parsed = JSON.parse(raw) as { port?: unknown };
      if (
        typeof parsed.port === "number" &&
        Number.isInteger(parsed.port) &&
        parsed.port >= 1 &&
        parsed.port <= 65_535
      ) {
        return parsed.port;
      }
    } catch {
      // Ignore malformed config and fall back to default channel port.
    }
  }
  return defaultServicePort(channel, platform);
}

function defaultFindFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("Could not determine free loopback port")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * On Windows, hard-linking the running `von-native.exe` into `XDG_CACHE_HOME` fails with
 * `EXDEV` when `XDG_CACHE_HOME` lives on a different drive than the CLI binary. Override
 * `XDG_CACHE_HOME` for the spawned child only, preserving the user's global AI model cache.
 */
export function resolveSameDriveCacheHome(input: {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homeDirectory?: string;
  readonly platform?: NodeJS.Platform;
}): string | undefined {
  if (input.platform !== "win32") return undefined;
  const currentCache = input.env.XDG_CACHE_HOME ?? process.env.XDG_CACHE_HOME;
  if (!currentCache || currentCache.length === 0) return undefined;
  const binPath = input.command.find(
    (part) =>
      NodePath.win32.isAbsolute(part) &&
      (part.toLowerCase().endsWith(".exe") ||
        part.toLowerCase().endsWith(".cmd") ||
        part.toLowerCase().endsWith(".bat")),
  );
  if (!binPath) return undefined;
  const binRoot = NodePath.win32.parse(binPath).root.toLowerCase();
  const cacheRoot = NodePath.win32.parse(currentCache).root.toLowerCase();
  if (!binRoot || !cacheRoot || binRoot === cacheRoot) return undefined;
  const home = input.homeDirectory ?? NodeOS.homedir();
  const homeCache = NodePath.win32.join(home, ".cache");
  if (NodePath.win32.parse(homeCache).root.toLowerCase() === binRoot) return homeCache;
  const localAppData = input.env.LOCALAPPDATA ?? process.env.LOCALAPPDATA;
  if (localAppData && NodePath.win32.parse(localAppData).root.toLowerCase() === binRoot) {
    return NodePath.win32.join(localAppData, "von", "cache");
  }
  return NodePath.win32.join(binRoot, "von-cache");
}

/** Build the child environment for spawning `von serve --service`. */
export function buildManagedServiceEnv(
  extraEnv: Readonly<Record<string, string | undefined>> = {},
  baseEnv: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> {
  return {
    ...baseEnv,
    ...APPIMAGE_ENV_UNSET,
    ...extraEnv,
  };
}

function contenderFinished(contender: ContenderProcess): boolean {
  return contender.error() !== undefined || contender.exited();
}

function contenderFailure(contender: ContenderProcess): Error | undefined {
  const spawnError = contender.error();
  if (spawnError !== undefined) return spawnError;
  const exitCode = contender.exitCode();
  const stderr = contender.stderr();
  if (exitCode !== null && exitCode !== 0) {
    const hint = exitCode === WINDOWS_ILLEGAL_INSTRUCTION ? UNSUPPORTED_CPU_HINT : "";
    return startupError(`Server process exited with code ${exitCode}${hint}`, stderr);
  }
  const signalCode = contender.signalCode();
  if (signalCode !== null) {
    const hint = signalCode === "SIGILL" ? UNSUPPORTED_CPU_HINT : "";
    return startupError(`Server process terminated by ${signalCode}${hint}`, stderr);
  }
  return undefined;
}

function startupError(message: string, stderr: string): Error {
  return new Error(stderr ? `${message}\n${stderr}` : message);
}

/**
 * Tracks startup attempts for one `ensure` call, mirroring `service-contender.ts`
 * and `sidecar/service.rs`.
 */
export function createContenderPool(
  timing: EnsureTiming,
  now: () => number = () => Date.now(),
): ContenderPool {
  const contenders = new Set<ContenderProcess>();
  let failure: Error | undefined;
  let spawnDelay = timing.spawnDelayMs;
  let lastSpawn: number | undefined;

  return {
    failure: () => failure,
    ownsPid: (pid) => {
      for (const item of contenders) {
        if (item.pid === pid) return true;
      }
      return false;
    },
    serviceAnswered: () => {
      spawnDelay = timing.spawnDelayMs;
    },
    evict: (pid) => {
      for (const item of contenders) {
        if (item.pid === pid || contenderFinished(item)) {
          item.release();
          contenders.delete(item);
        }
      }
      failure = undefined;
      lastSpawn = undefined;
    },
    recruitNow: () => {
      lastSpawn = now() - spawnDelay;
    },
    reap: () => {
      const finished = [...contenders].filter(contenderFinished);
      if (failure === undefined) {
        failure = finished.map(contenderFailure).find((err) => err !== undefined);
      }
      if (finished.some((item) => item.exitCode() === 0)) {
        spawnDelay = Math.min(spawnDelay * 2, timing.maxSpawnDelayMs);
      }
      for (const item of finished) {
        item.release();
        contenders.delete(item);
      }
      return contenders.size === 0 ? failure : undefined;
    },
    shouldRecruit: (registered) => {
      const current = now();
      if (lastSpawn === undefined) {
        if (registered) {
          lastSpawn = current;
          return false;
        }
        return failure === undefined && contenders.size < 2;
      }
      return failure === undefined && contenders.size < 2 && current - lastSpawn >= spawnDelay;
    },
    add: (contender) => {
      contenders.add(contender);
      lastSpawn = now();
    },
    releaseAll: () => {
      for (const item of contenders) {
        item.release();
      }
      contenders.clear();
    },
  };
}

function defaultSpawnContender(
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ContenderProcess {
  const child = NodeChildProcess.spawn(command, [...args], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...env },
  });
  let error: Error | undefined;
  let exited = false;
  let stderr = Buffer.alloc(0);

  const onStderr = (chunk: Buffer) => {
    const tail = chunk.subarray(-STDERR_LIMIT);
    stderr =
      tail.length === STDERR_LIMIT
        ? Buffer.from(tail)
        : Buffer.concat([stderr.subarray(-(STDERR_LIMIT - tail.length)), tail]);
  };
  child.stderr?.on("data", onStderr);
  if (
    child.stderr !== null &&
    "unref" in child.stderr &&
    typeof child.stderr.unref === "function"
  ) {
    child.stderr.unref();
  }
  child.once("error", (cause) => {
    error = new Error("Failed to start server", { cause });
  });
  child.once("exit", () => {
    const timer = setTimeout(() => {
      exited = true;
    }, STDERR_DRAIN_MS);
    if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
      timer.unref();
    }
  });
  child.once("close", () => {
    exited = true;
  });
  child.unref();

  return {
    ...(child.pid !== undefined ? { pid: child.pid } : {}),
    exitCode: () => child.exitCode,
    signalCode: () => child.signalCode,
    error: () => error,
    exited: () => exited,
    stderr: () => stderr.toString("utf8").trim(),
    release: () => {
      child.stderr?.off("data", onStderr);
      child.stderr?.resume();
      stderr = Buffer.alloc(0);
    },
  };
}

function defaultSignal(pid: number, name: NodeJS.Signals): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultRemoveFile(file: string): Promise<void> {
  return NodeFSP.rm(file, { force: true });
}

async function waitUntilStopped(
  pid: number,
  timing: EnsureTiming,
  isAlive: (pid: number) => boolean,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  for (let attempt = 0; attempt <= timing.stopPollAttempts; attempt += 1) {
    if (!isAlive(pid)) return true;
    if (attempt < timing.stopPollAttempts) {
      await sleep(timing.stopPollIntervalMs);
    }
  }
  return false;
}

/** Stop the registered local Von service cleanly, escalating to SIGKILL if needed. */
export async function stopVonService(options: StopVonServiceOptions): Promise<void> {
  const timing: EnsureTiming = { ...DEFAULT_ENSURE_TIMING, ...options.timing };
  const readInfo = options.readInfo ?? readServiceInfo;
  const signal = options.signal ?? defaultSignal;
  const isAlive = options.isAlive ?? defaultIsAlive;
  const removeFile = options.removeFile ?? defaultRemoveFile;
  const sleep = options.sleep ?? defaultSleep;

  const info = await readInfo(options.file);
  if (info === undefined) return;
  const current = await readInfo(options.file);
  if (current === undefined || !sameServiceInfo(current, info)) return;

  const signaled = signal(info.pid, "SIGTERM");
  const exitedGracefully = signaled && (await waitUntilStopped(info.pid, timing, isAlive, sleep));
  if (!exitedGracefully && isAlive(info.pid)) {
    signal(info.pid, "SIGKILL");
    if (!(await waitUntilStopped(info.pid, timing, isAlive, sleep))) {
      throw new Error(`Server process ${info.pid} is still running`);
    }
  }

  const latest = await readInfo(options.file);
  if (latest !== undefined && sameServiceInfo(latest, info)) {
    await removeFile(options.file).catch(() => undefined);
  }
}

/** Read-only discovery of a healthy, compatible local Von service. Never spawns. */
export async function discoverVonService(
  options: DiscoverVonServiceOptions,
): Promise<VonDiscoveredService | undefined> {
  const channel = options.channel ?? DEFAULT_VON_CHANNEL;
  const readInfo = options.readInfo ?? readServiceInfo;
  const probe =
    options.probe ??
    ((info: VonServiceInfo, timeoutMs: number) =>
      probeService(info, {
        timeoutMs,
        ...(options.requiredCorsOrigins !== undefined
          ? { corsOrigins: options.requiredCorsOrigins }
          : {}),
      }));

  const info = await readInfo(options.file);
  if (info === undefined) return undefined;

  const outcome = await probe(info, options.timeoutMs ?? DEFAULT_ENSURE_TIMING.requestTimeoutMs);
  if (outcome._tag !== "compatible") return undefined;
  if (outcome.service.corsAllowed === false) return undefined;
  if (!matchesVersion(outcome.service.version, options.version)) return undefined;

  return {
    info: outcome.service.info,
    endpoint: outcome.service.endpoint,
    pid: outcome.service.info.pid,
    ...(outcome.service.version !== undefined ? { version: outcome.service.version } : {}),
    channel,
    adoptedExisting: true,
  };
}

/**
 * Adopt a healthy registered `von` service, or spawn `von serve --service` with the
 * channel environment and wait until it registers. Concurrent calls for the same
 * registration file share one in-flight ensure operation.
 */
export function ensureVonService(options: EnsureVonServiceOptions): Promise<VonDiscoveredService> {
  const key = options.file;
  const existing = inFlightEnsures.get(key);
  if (existing !== undefined) return existing;

  const promise = runEnsureVonService(options).finally(() => {
    if (inFlightEnsures.get(key) === promise) {
      inFlightEnsures.delete(key);
    }
  });
  inFlightEnsures.set(key, promise);
  return promise;
}

async function runEnsureVonService(
  options: EnsureVonServiceOptions,
): Promise<VonDiscoveredService> {
  const channel = options.channel ?? DEFAULT_VON_CHANNEL;
  const timing: EnsureTiming = { ...DEFAULT_ENSURE_TIMING, ...options.timing };
  const readInfo = options.readInfo ?? readServiceInfo;
  const probe =
    options.probe ??
    ((info: VonServiceInfo, timeoutMs: number) =>
      probeService(info, {
        timeoutMs,
        ...(options.requiredCorsOrigins !== undefined
          ? { corsOrigins: options.requiredCorsOrigins }
          : {}),
      }));
  const spawn = options.spawn ?? defaultSpawnContender;
  const findFreePort = options.findFreePort ?? defaultFindFreePort;
  const checkPortAvailable =
    options.isPortAvailable ?? (options.spawn === undefined ? defaultIsPortAvailable : undefined);
  const stopService =
    options.stopService ??
    ((file: string, pty: VonPtyMode, stopTiming: EnsureTiming) =>
      stopVonService({ file, pty, timing: stopTiming, readInfo, isAlive, sleep }));
  const isAlive = options.isAlive ?? defaultIsAlive;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());

  const commandOptions =
    options.corsOrigins !== undefined ? { corsOrigins: options.corsOrigins } : undefined;
  let activeCommand = buildManagedServiceCommand(options.command, commandOptions);
  let executable = activeCommand[0];
  let args = activeCommand.slice(1);
  // On Windows, `cmd.exe /c C:\...\von.cmd` resolves `cmd.exe` as a bare command;
  // use the actual script path in `options.command` when checking the drive root.
  const effectivePlatform: NodeJS.Platform = options.platform ?? "linux";
  const sameDriveCacheHome = resolveSameDriveCacheHome({
    command: options.command,
    env: options.env ?? {},
    platform: effectivePlatform,
  });
  const childEnv = buildManagedServiceEnv(
    sameDriveCacheHome !== undefined
      ? { ...options.env, XDG_CACHE_HOME: sameDriveCacheHome }
      : options.env,
  );
  const deadline = now() + timing.promiseTimeoutMs;
  const pool = createContenderPool(timing, now);

  let timeouts: { readonly info: VonServiceInfo; readonly count: number } | undefined;
  let nonVonRejects: { readonly info: VonServiceInfo; readonly count: number } | undefined;
  let announced = false;
  let corsReplacedPid: number | undefined;
  let fallbackPortUsed = false;

  const ensureAvailablePortBeforeSpawn = async (): Promise<void> => {
    if (fallbackPortUsed || checkPortAvailable === undefined) return;
    const expectedPort = await resolveExpectedServicePort(
      options.file,
      channel,
      effectivePlatform,
      childEnv,
    );
    const available = await checkPortAvailable(expectedPort);
    if (available) return;
    const freePort = await findFreePort().catch(() => undefined);
    if (freePort === undefined) return;
    fallbackPortUsed = true;
    activeCommand = buildManagedServiceCommand(options.command, {
      ...(options.corsOrigins !== undefined ? { corsOrigins: options.corsOrigins } : {}),
      port: freePort,
    });
    executable = activeCommand[0];
    args = activeCommand.slice(1);
  };

  const announce = (reason: VonEnsureReason, previousVersion?: string) => {
    if (announced) return;
    announced = true;
    options.onStart?.(reason, previousVersion);
  };

  try {
    while (true) {
      if (now() >= deadline) {
        throw pool.failure() ?? new Error(ERR_TIMED_OUT);
      }

      const info = await readInfo(options.file);
      const outcome: VonProbeOutcome | undefined =
        info !== undefined ? await probe(info, timing.requestTimeoutMs) : undefined;

      if (outcome?._tag === "timeout" && info !== undefined) {
        const count =
          timeouts !== undefined && sameServiceInfo(timeouts.info, info) ? timeouts.count + 1 : 1;
        timeouts = { info, count };
        if (count >= CONSECUTIVE_TIMEOUT_EVICT_COUNT) {
          announce("missing");
          await stopService(options.file, "clear", timing).catch(() => undefined);
          pool.evict(info.pid);
          pool.recruitNow();
          timeouts = undefined;
        }
      } else {
        timeouts = undefined;
      }

      let dangling = false;
      if (
        (outcome?._tag === "non-von-error" || outcome?._tag === "unauthorized") &&
        info !== undefined
      ) {
        const count =
          nonVonRejects !== undefined && sameServiceInfo(nonVonRejects.info, info)
            ? nonVonRejects.count + 1
            : 1;
        nonVonRejects = { info, count };
        if (count >= CONSECUTIVE_NON_VON_REJECT_COUNT) {
          dangling = true;
        }
      } else {
        nonVonRejects = undefined;
      }

      const service = outcome !== undefined ? probeOutcomeService(outcome) : undefined;
      if (service !== undefined) {
        pool.serviceAnswered();
        const decision = decide(service, options.version);
        if (decision._tag === "fail") {
          throw decision.incompatibleProtocol
            ? new VonServiceIncompatibleError({ detail: decision.error.message })
            : decision.error;
        }
        if (decision._tag === "reuse") {
          return {
            info: service.info,
            endpoint: service.endpoint,
            pid: service.info.pid,
            ...(service.version !== undefined ? { version: service.version } : {}),
            channel,
            adoptedExisting: !pool.ownsPid(service.info.pid),
          };
        }
        if (decision._tag === "replace") {
          const isCorsReplace =
            service.corsAllowed === false && matchesVersion(service.version, options.version);
          if (isCorsReplace && corsReplacedPid !== undefined) {
            if (corsReplacedPid === service.info.pid) {
              // Old service is still shutting down; wait for replacement to take over.
              await sleep(timing.pollIntervalMs);
              continue;
            }
            throw new Error(
              "Von CLI service started without allowing the desktop app origin via CORS.",
            );
          }
          announce("version-mismatch", service.version);
          await stopService(options.file, decision.pty, timing).catch(() => undefined);
          pool.evict(service.info.pid);
          if (isCorsReplace) {
            corsReplacedPid = service.info.pid;
            pool.recruitNow();
            await ensureAvailablePortBeforeSpawn();
            pool.add(spawn(executable, args, childEnv));
          }
        }
      } else {
        const failed = pool.reap();
        const failureMessage = (failed ?? pool.failure())?.message;
        if (!fallbackPortUsed && isPortInUseError(failureMessage)) {
          const freePort = await findFreePort().catch(() => undefined);
          if (freePort !== undefined) {
            fallbackPortUsed = true;
            activeCommand = buildManagedServiceCommand(options.command, {
              ...(options.corsOrigins !== undefined ? { corsOrigins: options.corsOrigins } : {}),
              port: freePort,
            });
            executable = activeCommand[0];
            args = activeCommand.slice(1);
            pool.releaseAll();
            pool.evict(-1);
            pool.recruitNow();
            pool.add(spawn(executable, args, childEnv));
            await sleep(timing.pollIntervalMs);
            continue;
          }
        }
        if (failed !== undefined) throw failed;
        const liveRegistration = !dangling && info !== undefined && isAlive(info.pid);
        if (pool.shouldRecruit(liveRegistration)) {
          announce("missing");
          await ensureAvailablePortBeforeSpawn();
          pool.add(spawn(executable, args, childEnv));
        }
      }

      await sleep(timing.pollIntervalMs);
    }
  } finally {
    pool.releaseAll();
  }
}
