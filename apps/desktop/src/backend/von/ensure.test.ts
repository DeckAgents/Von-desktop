import { describe, expect, it } from "vite-plus/test";

import {
  buildManagedServiceCommand,
  buildManagedServiceEnv,
  createContenderPool,
  discoverVonService,
  ensureVonService,
  ERR_TIMED_OUT,
  isPortInUseError,
  resolveSameDriveCacheHome,
  stopVonService,
  VonServiceIncompatibleError,
  type ContenderProcess,
  type EnsureTiming,
} from "./ensure.ts";
import { ERR_INCOMPATIBLE_PROTOCOL, ERR_START_FAILED, type VonProbeOutcome } from "./probe.ts";
import type { VonServiceInfo } from "./service-config.ts";

const FAST_TIMING: EnsureTiming = {
  pollIntervalMs: 0,
  requestTimeoutMs: 50,
  spawnDelayMs: 100,
  maxSpawnDelayMs: 400,
  promiseTimeoutMs: 5_000,
  stopPollIntervalMs: 0,
  stopPollAttempts: 3,
};

function makeFakeContender(
  options: {
    pid?: number;
    exitCode?: number | null;
    signalCode?: NodeJS.Signals | null;
    error?: Error;
    exited?: boolean;
    stderr?: string;
  } = {},
): ContenderProcess & { released: boolean } {
  const state = {
    released: false,
    ...(options.pid !== undefined ? { pid: options.pid } : {}),
    exitCode: () => options.exitCode ?? null,
    signalCode: () => options.signalCode ?? null,
    error: () => options.error,
    exited: () => options.exited ?? false,
    stderr: () => options.stderr ?? "",
    release: () => {
      state.released = true;
    },
  };
  return state;
}

describe("von/ensure command and env helpers", () => {
  it("always appends serve --service so it never spawns a private standalone server", () => {
    expect(buildManagedServiceCommand(["von"])).toEqual(["von", "serve", "--service"]);
    expect(buildManagedServiceCommand(["/usr/bin/von", "serve"])).toEqual([
      "/usr/bin/von",
      "serve",
      "--service",
    ]);
    expect(buildManagedServiceCommand(["von", "serve", "--service"])).toEqual([
      "von",
      "serve",
      "--service",
    ]);
    expect(() => buildManagedServiceCommand([])).toThrow("Missing von service command");
  });

  it("strips AppImage variables while preserving channel env", () => {
    const env = buildManagedServiceEnv(
      { VON_CHANNEL: "beta", XDG_STATE_HOME: "/custom/state" },
      { APPIMAGE: "/x", APPDIR: "/y", ARGV0: "/z", OWD: "/w", PATH: "/bin" },
    );
    expect(env.APPIMAGE).toBeUndefined();
    expect(env.APPDIR).toBeUndefined();
    expect(env.ARGV0).toBeUndefined();
    expect(env.OWD).toBeUndefined();
    expect(env.VON_CHANNEL).toBe("beta");
    expect(env.XDG_STATE_HOME).toBe("/custom/state");
    expect(env.PATH).toBe("/bin");
  });
});

describe("von/ensure contender pool", () => {
  it("keeps first startup failure until no contender remains and stops recruiting", () => {
    let time = 1_000;
    const pool = createContenderPool(FAST_TIMING, () => time);
    let failedExited = false;
    let survivorExited = false;
    const failed = {
      ...makeFakeContender({ pid: 1, exitCode: 1, stderr: "boom" }),
      exited: () => failedExited,
    };
    const survivor = {
      ...makeFakeContender({ pid: 2 }),
      exited: () => survivorExited,
    };
    pool.add(survivor);
    pool.add(failed);
    failedExited = true;

    expect(pool.reap()).toBeUndefined();
    expect(pool.failure()?.message).toContain("boom");
    time += 10_000;
    expect(pool.shouldRecruit(false)).toBe(false);

    survivorExited = true;
    expect(pool.reap()?.message).toContain("boom");
  });

  it("evicts replaced owner, clears failure, and restarts spawn clock", () => {
    const pool = createContenderPool({ ...FAST_TIMING, spawnDelayMs: 60_000 }, () => 1_000);
    const owner = makeFakeContender({ pid: 10 });
    const failed = makeFakeContender({ pid: 11, exitCode: 1, exited: true, stderr: "old" });
    pool.add(owner);
    pool.add(failed);
    expect(pool.reap()).toBeUndefined();
    expect(pool.failure()).toBeDefined();

    pool.evict(10);
    expect(pool.failure()).toBeUndefined();
    expect(pool.shouldRecruit(false)).toBe(true);
  });

  it("backs off clean exits up to maxSpawnDelay and resets when service answers", () => {
    let time = 1_000;
    const pool = createContenderPool(
      { ...FAST_TIMING, spawnDelayMs: 200, maxSpawnDelayMs: 300 },
      () => time,
    );
    pool.add(makeFakeContender({ pid: 1, exitCode: 0, exited: true }));
    expect(pool.reap()).toBeUndefined();

    time = 1_299;
    expect(pool.shouldRecruit(false)).toBe(false);
    time = 1_300;
    expect(pool.shouldRecruit(false)).toBe(true);

    pool.serviceAnswered();
    pool.add(makeFakeContender({ pid: 2, exitCode: 0, exited: true }));
    expect(pool.reap()).toBeUndefined();
    time = 1_599;
    expect(pool.shouldRecruit(false)).toBe(false);
    time = 1_600;
    expect(pool.shouldRecruit(false)).toBe(true);
  });

  it("gives an unanswered live registration one spawn delay before competing", () => {
    let time = 1_000;
    const pool = createContenderPool({ ...FAST_TIMING, spawnDelayMs: 500 }, () => time);
    expect(pool.shouldRecruit(true)).toBe(false);
    time = 1_499;
    expect(pool.shouldRecruit(true)).toBe(false);
    time = 1_500;
    expect(pool.shouldRecruit(true)).toBe(true);
  });
});

describe("von/ensure discoverVonService() and ensureVonService()", () => {
  const readyInfo: VonServiceInfo = {
    id: "svc-1",
    version: "2.6.1",
    url: "http://127.0.0.1:4096",
    pid: 100,
    password: "pw",
  };

  const compatibleOutcome = (info: VonServiceInfo): VonProbeOutcome => ({
    _tag: "compatible",
    service: {
      info,
      endpoint: {
        url: info.url,
        ...(info.password !== undefined ? { password: info.password } : {}),
      },
      ...(info.version !== undefined ? { version: info.version } : {}),
      state: "ready",
      compatible: true,
    },
  });

  it("adopts a healthy compatible service without spawning", async () => {
    let spawns = 0;
    const discovered = await ensureVonService({
      file: "/tmp/adopt/service.json",
      channel: "dev",
      version: "2.6.1",
      command: ["von"],
      timing: FAST_TIMING,
      readInfo: async () => readyInfo,
      probe: async (info) => compatibleOutcome(info),
      spawn: () => {
        spawns += 1;
        return makeFakeContender({ pid: 200 });
      },
      sleep: async () => undefined,
    });
    expect(spawns).toBe(0);
    expect(discovered.adoptedExisting).toBe(true);
    expect(discovered.pid).toBe(100);
    expect(discovered.version).toBe("2.6.1");
    expect(discovered.channel).toBe("dev");
  });

  it("discoverVonService returns undefined when service is incompatible or wrong version", async () => {
    expect(
      await discoverVonService({
        file: "/tmp/disc/service.json",
        version: "3.0.0",
        readInfo: async () => readyInfo,
        probe: async (info) => compatibleOutcome(info),
      }),
    ).toBeUndefined();

    expect(
      await discoverVonService({
        file: "/tmp/disc/service.json",
        readInfo: async () => readyInfo,
        probe: async (info) => ({
          _tag: "incompatible",
          service: {
            info,
            endpoint: { url: info.url },
            ...(info.version !== undefined ? { version: info.version } : {}),
            state: "ready",
            compatible: false,
          },
        }),
      }),
    ).toBeUndefined();
  });

  it("spawns von serve --service when missing and returns once registered", async () => {
    let currentInfo: VonServiceInfo | undefined;
    const spawnedCalls: Array<{
      cmd: string;
      args: readonly string[];
      env: Readonly<Record<string, string | undefined>>;
    }> = [];
    const reasons: string[] = [];

    const result = await ensureVonService({
      file: "/tmp/spawn/service.json",
      channel: "beta",
      command: ["/usr/local/bin/von"],
      env: { VON_CHANNEL: "beta" },
      timing: FAST_TIMING,
      onStart: (reason) => reasons.push(reason),
      readInfo: async () => currentInfo,
      probe: async (info) => compatibleOutcome(info),
      spawn: (cmd, args, env) => {
        spawnedCalls.push({ cmd, args, env });
        currentInfo = { ...readyInfo, pid: 555, version: "2.6.1" };
        return makeFakeContender({ pid: 555 });
      },
      isAlive: () => false,
      sleep: async () => undefined,
    });

    expect(spawnedCalls).toHaveLength(1);
    expect(spawnedCalls[0]?.cmd).toBe("/usr/local/bin/von");
    expect(spawnedCalls[0]?.args).toEqual(["serve", "--service"]);
    expect(spawnedCalls[0]?.env.VON_CHANNEL).toBe("beta");
    expect(reasons).toEqual(["missing"]);
    expect(result.adoptedExisting).toBe(false);
    expect(result.pid).toBe(555);
    expect(result.channel).toBe("beta");
  });

  it("replaces a version-mismatched service with pty handoff when ready", async () => {
    let currentInfo: VonServiceInfo | undefined = { ...readyInfo, version: "1.0.0", pid: 10 };
    const stops: Array<{ pty: string }> = [];
    const reasons: Array<{ reason: string; prev?: string }> = [];

    const result = await ensureVonService({
      file: "/tmp/replace/service.json",
      version: "2.6.1",
      command: ["von"],
      timing: FAST_TIMING,
      onStart: (reason, previousVersion) =>
        reasons.push({
          reason,
          ...(previousVersion !== undefined ? { prev: previousVersion } : {}),
        }),
      readInfo: async () => currentInfo,
      probe: async (info) => compatibleOutcome(info),
      stopService: async (_file, pty) => {
        stops.push({ pty });
        currentInfo = undefined;
      },
      spawn: () => {
        currentInfo = { ...readyInfo, version: "2.6.1", pid: 20 };
        return makeFakeContender({ pid: 20 });
      },
      isAlive: () => false,
      sleep: async () => undefined,
    });

    expect(stops).toEqual([{ pty: "handoff" }]);
    expect(reasons).toEqual([{ reason: "version-mismatch", prev: "1.0.0" }]);
    expect(result.pid).toBe(20);
    expect(result.version).toBe("2.6.1");
  });

  it("throws VonServiceIncompatibleError on 404 health protocol mismatch", async () => {
    await expect(
      ensureVonService({
        file: "/tmp/incompat/service.json",
        version: "2.6.1",
        command: ["von"],
        timing: FAST_TIMING,
        readInfo: async () => readyInfo,
        probe: async (info) => ({
          _tag: "incompatible",
          service: {
            info,
            endpoint: { url: info.url },
            ...(info.version !== undefined ? { version: info.version } : {}),
            state: "ready",
            compatible: false,
          },
        }),
        sleep: async () => undefined,
      }),
    ).rejects.toBeInstanceOf(VonServiceIncompatibleError);
    await expect(
      ensureVonService({
        file: "/tmp/incompat2/service.json",
        command: ["von"],
        timing: FAST_TIMING,
        readInfo: async () => readyInfo,
        probe: async (info) => ({
          _tag: "incompatible",
          service: {
            info,
            endpoint: { url: info.url },
            ...(info.version !== undefined ? { version: info.version } : {}),
            state: "ready",
            compatible: false,
          },
        }),
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(ERR_INCOMPATIBLE_PROTOCOL);
  });

  it("waits while service is starting and fails when service reports failed", async () => {
    let probes = 0;
    const result = await ensureVonService({
      file: "/tmp/waiting/service.json",
      command: ["von"],
      timing: FAST_TIMING,
      readInfo: async () => readyInfo,
      probe: async (info) => {
        probes += 1;
        if (probes < 3) {
          return {
            _tag: "waiting",
            service: {
              info,
              endpoint: { url: info.url },
              ...(info.version !== undefined ? { version: info.version } : {}),
              state: "waiting",
              compatible: true,
            },
          };
        }
        return compatibleOutcome(info);
      },
      sleep: async () => undefined,
    });
    expect(probes).toBe(3);
    expect(result.pid).toBe(100);

    await expect(
      ensureVonService({
        file: "/tmp/failed/service.json",
        command: ["von"],
        timing: FAST_TIMING,
        readInfo: async () => readyInfo,
        probe: async (info) => ({
          _tag: "failed",
          service: {
            info,
            endpoint: { url: info.url },
            ...(info.version !== undefined ? { version: info.version } : {}),
            state: "failed",
            compatible: true,
          },
        }),
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(ERR_START_FAILED);
  });

  it("evicts unresponsive service after 3 consecutive timeouts and recruits replacement", async () => {
    let currentInfo: VonServiceInfo | undefined = { ...readyInfo, pid: 10 };
    let stops = 0;
    const result = await ensureVonService({
      file: "/tmp/timeout/service.json",
      command: ["von"],
      timing: FAST_TIMING,
      readInfo: async () => currentInfo,
      probe: async (info) => (info.pid === 10 ? { _tag: "timeout" } : compatibleOutcome(info)),
      stopService: async () => {
        stops += 1;
        currentInfo = undefined;
      },
      spawn: () => {
        currentInfo = { ...readyInfo, pid: 30 };
        return makeFakeContender({ pid: 30 });
      },
      isAlive: (pid) => pid === 10,
      sleep: async () => undefined,
    });
    expect(stops).toBe(1);
    expect(result.pid).toBe(30);
    expect(result.adoptedExisting).toBe(false);
  });

  it("coalesces concurrent ensureVonService calls for the same registration file", async () => {
    let probeCount = 0;
    let releaseProbe!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseProbe = resolve;
    });
    const file = "/tmp/coalesce/service.json";
    const opts = {
      file,
      command: ["von"],
      timing: FAST_TIMING,
      readInfo: async () => readyInfo,
      probe: async (info: VonServiceInfo) => {
        probeCount += 1;
        await gate;
        return compatibleOutcome(info);
      },
      sleep: async () => undefined,
    };

    const p1 = ensureVonService(opts);
    const p2 = ensureVonService(opts);
    expect(p1).toBe(p2);
    releaseProbe();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(r2);
    expect(probeCount).toBe(1);
  });

  it("times out cleanly when deadline expires", async () => {
    let time = 0;
    await expect(
      ensureVonService({
        file: "/tmp/deadline/service.json",
        command: ["von"],
        timing: { ...FAST_TIMING, promiseTimeoutMs: 10 },
        now: () => {
          const cur = time;
          time += 20;
          return cur;
        },
        readInfo: async () => undefined,
        probe: async () => ({ _tag: "unreachable" }),
        spawn: () => makeFakeContender({ pid: 99 }),
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(ERR_TIMED_OUT);
  });

  it("stopVonService signals SIGTERM, escalates to SIGKILL, and removes stale registration", async () => {
    const signals: string[] = [];
    let removed = false;
    let alive = true;
    await stopVonService({
      file: "/tmp/stop/service.json",
      timing: FAST_TIMING,
      readInfo: async () => readyInfo,
      signal: (_pid, name) => {
        signals.push(name);
        if (name === "SIGKILL") alive = false;
        return true;
      },
      isAlive: () => alive,
      removeFile: async () => {
        removed = true;
      },
      sleep: async () => undefined,
    });
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(removed).toBe(true);
  });

  it("appends --cors origins and --port overrides to managed service command", () => {
    expect(
      buildManagedServiceCommand(["von"], {
        corsOrigins: ["deckcode://app", "deckcode-dev://app"],
        port: 28900,
      }),
    ).toEqual([
      "von",
      "serve",
      "--service",
      "--port",
      "28900",
      "--cors",
      "deckcode://app",
      "--cors",
      "deckcode-dev://app",
    ]);
    expect(
      buildManagedServiceCommand(["von", "serve", "--service", "--port", "28894"], {
        port: 29000,
      }),
    ).toEqual(["von", "serve", "--service", "--port", "29000"]);
  });

  it("detects managed service port-in-use errors and retries once on a free port", async () => {
    expect(
      isPortInUseError(
        "Managed service port 28894 on 127.0.0.1 is already in use by another process.",
      ),
    ).toBe(true);
    expect(isPortInUseError("Error: EADDRINUSE: address already in use")).toBe(true);
    expect(isPortInUseError("connection reset")).toBe(false);

    const spawnedArgs: Array<readonly string[]> = [];
    let registered: VonServiceInfo | undefined;
    const result = await ensureVonService({
      file: "/tmp/port-fallback/service.json",
      command: ["von"],
      corsOrigins: ["deckcode://app"],
      timing: FAST_TIMING,
      findFreePort: async () => 29123,
      readInfo: async () => registered,
      probe: async (info) => compatibleOutcome(info),
      spawn: (_cmd, args) => {
        spawnedArgs.push(args);
        if (spawnedArgs.length === 1) {
          return makeFakeContender({
            pid: 101,
            exitCode: 1,
            exited: true,
            stderr: "Managed service port 28894 on 127.0.0.1 is already in use",
          });
        }
        registered = { ...readyInfo, pid: 102, url: "http://127.0.0.1:29123" };
        return makeFakeContender({ pid: 102 });
      },
      sleep: async () => undefined,
    });

    expect(result.endpoint.url).toBe("http://127.0.0.1:29123");
    expect(spawnedArgs).toEqual([
      ["serve", "--service", "--cors", "deckcode://app"],
      ["serve", "--service", "--port", "29123", "--cors", "deckcode://app"],
    ]);
  });

  it("replaces a running service that lacks required CORS origin and skips it in discover", async () => {
    const noCorsOutcome: VonProbeOutcome = {
      _tag: "compatible",
      service: {
        info: readyInfo,
        endpoint: { url: readyInfo.url },
        ...(readyInfo.version !== undefined ? { version: readyInfo.version } : {}),
        state: "ready",
        compatible: true,
        corsAllowed: false,
      },
    };
    const discovered = await discoverVonService({
      file: "/tmp/cors-check/service.json",
      readInfo: async () => readyInfo,
      probe: async () => noCorsOutcome,
    });
    expect(discovered).toBeUndefined();

    let stopped = false;
    let current: VonServiceInfo = readyInfo;
    const spawnedArgs: Array<readonly string[]> = [];
    const result = await ensureVonService({
      file: "/tmp/cors-check/service.json",
      command: ["von"],
      corsOrigins: ["deckcode://app"],
      requiredCorsOrigins: ["deckcode://app"],
      timing: FAST_TIMING,
      readInfo: async () => current,
      probe: async (info): Promise<VonProbeOutcome> =>
        info.pid === readyInfo.pid
          ? noCorsOutcome
          : {
              _tag: "compatible",
              service: {
                info,
                endpoint: { url: info.url },
                ...(info.version !== undefined ? { version: info.version } : {}),
                state: "ready",
                compatible: true,
                corsAllowed: true,
              },
            },
      stopService: async () => {
        stopped = true;
      },
      spawn: (_cmd, args) => {
        spawnedArgs.push(args);
        current = { ...readyInfo, pid: 777 };
        return makeFakeContender({ pid: 777 });
      },
      sleep: async () => undefined,
    });

    expect(stopped).toBe(true);
    expect(spawnedArgs).toEqual([["serve", "--service", "--cors", "deckcode://app"]]);
    expect(result.pid).toBe(777);
  });

  it("picks a free port before spawning when the expected service port is occupied", async () => {
    const spawnedArgs: Array<readonly string[]> = [];
    let registered: VonServiceInfo | undefined;
    const result = await ensureVonService({
      file: "/tmp/precheck-port/service.json",
      channel: "beta",
      command: ["von"],
      corsOrigins: ["deckcode://app"],
      timing: FAST_TIMING,
      isPortAvailable: async () => false,
      findFreePort: async () => 29456,
      readInfo: async () => registered,
      probe: async (info) => compatibleOutcome(info),
      spawn: (_cmd, args) => {
        spawnedArgs.push(args);
        registered = { ...readyInfo, pid: 555, url: "http://127.0.0.1:29456" };
        return makeFakeContender({ pid: 555 });
      },
      sleep: async () => undefined,
    });

    expect(result.endpoint.url).toBe("http://127.0.0.1:29456");
    expect(spawnedArgs).toEqual([
      ["serve", "--service", "--port", "29456", "--cors", "deckcode://app"],
    ]);
  });

  it("overrides XDG_CACHE_HOME onto the CLI binary drive on Windows to avoid EXDEV warnings", () => {
    expect(
      resolveSameDriveCacheHome({
        command: ["cmd.exe", "/c", "C:\\Users\\User\\AppData\\Roaming\\npm\\von.cmd"],
        env: { XDG_CACHE_HOME: "D:\\AI_Models\\xdg_cache" },
        homeDirectory: "C:\\Users\\User",
        platform: "win32",
      }),
    ).toBe("C:\\Users\\User\\.cache");
    expect(
      resolveSameDriveCacheHome({
        command: ["cmd.exe", "/c", "C:\\Users\\User\\AppData\\Roaming\\npm\\von.cmd"],
        env: { XDG_CACHE_HOME: "C:\\Users\\User\\.cache" },
        homeDirectory: "C:\\Users\\User",
        platform: "win32",
      }),
    ).toBeUndefined();
    expect(
      resolveSameDriveCacheHome({
        command: ["/usr/local/bin/von"],
        env: { XDG_CACHE_HOME: "/tmp/cache" },
        platform: "linux",
      }),
    ).toBeUndefined();
  });
});
