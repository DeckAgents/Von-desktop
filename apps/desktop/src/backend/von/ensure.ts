// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Promise-based service contender manager spawns `von serve --service` and signals registered processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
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
  readonly readInfo?: (file: string) => Promise<VonServiceInfo | undefined>;
  readonly probe?: (info: VonServiceInfo, timeoutMs: number) => Promise<VonProbeOutcome>;
}

export interface EnsureVonServiceOptions {
  readonly file: string;
  readonly channel?: string;
  readonly version?: VonVersionRequirement;
  /** CLI command prefix, e.g. `["von"]`. `["serve", "--service"]` is appended if missing. */
  readonly command: readonly string[];
  /** Extra environment variables passed to `von serve --service` (e.g. channel env). */
  readonly env?: Readonly<Record<string, string | undefined>>;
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

/**
 * Normalize a CLI command so `ensure` ALWAYS spawns `von serve --service`
 * and never starts a private/standalone server.
 */
export function buildManagedServiceCommand(
  command: readonly string[],
): readonly [string, ...string[]] {
  const [executable, ...rest] = command;
  if (executable === undefined || executable.length === 0) {
    throw new Error("Missing von service command");
  }
  const hasServe = rest.includes("serve");
  const hasService = rest.includes("--service");
  if (hasServe && hasService) {
    return [executable, ...rest];
  }
  if (hasServe && !hasService) {
    return [executable, ...rest, "--service"];
  }
  return [executable, ...rest, "serve", "--service"];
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
    ((info: VonServiceInfo, timeoutMs: number) => probeService(info, { timeoutMs }));

  const info = await readInfo(options.file);
  if (info === undefined) return undefined;

  const outcome = await probe(info, options.timeoutMs ?? DEFAULT_ENSURE_TIMING.requestTimeoutMs);
  if (outcome._tag !== "compatible") return undefined;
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
    ((info: VonServiceInfo, timeoutMs: number) => probeService(info, { timeoutMs }));
  const spawn = options.spawn ?? defaultSpawnContender;
  const stopService =
    options.stopService ??
    ((file: string, pty: VonPtyMode, stopTiming: EnsureTiming) =>
      stopVonService({ file, pty, timing: stopTiming, readInfo, isAlive, sleep }));
  const isAlive = options.isAlive ?? defaultIsAlive;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());

  const [executable, ...args] = buildManagedServiceCommand(options.command);
  const childEnv = buildManagedServiceEnv(options.env);
  const deadline = now() + timing.promiseTimeoutMs;
  const pool = createContenderPool(timing, now);

  let timeouts: { readonly info: VonServiceInfo; readonly count: number } | undefined;
  let nonVonRejects: { readonly info: VonServiceInfo; readonly count: number } | undefined;
  let announced = false;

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
          announce("version-mismatch", service.version);
          await stopService(options.file, decision.pty, timing).catch(() => undefined);
          pool.evict(service.info.pid);
        }
      } else {
        const failed = pool.reap();
        if (failed !== undefined) throw failed;
        const liveRegistration = !dangling && info !== undefined && isAlive(info.pid);
        if (pool.shouldRecruit(liveRegistration)) {
          announce("missing");
          pool.add(spawn(executable, args, childEnv));
        }
      }

      await sleep(timing.pollIntervalMs);
    }
  } finally {
    pool.releaseAll();
  }
}
