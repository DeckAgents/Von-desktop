// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
// Managed process runtime helpers for Von's headless 9Router sidecar.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const APP_NAME = "9router";
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_RECENT_LOG_LINES = 200;

export interface NineRouterEntrypoint {
  readonly mode: "standalone" | "source" | "missing";
  readonly scriptPath: string | null;
  readonly cwd: string | null;
}

export function isRunningUnderElectron(): boolean {
  return Boolean(process.versions["electron"]);
}

export function resolveNineRouterVendorDir(explicit?: string): string | null {
  const resourcesPath =
    typeof (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath === "string"
      ? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
      : undefined;

  const candidates = [
    explicit,
    process.env["VON_NINEROUTER_DIR"],
    resourcesPath ? NodePath.join(resourcesPath, "9router") : undefined,
    NodePath.resolve(import.meta.dirname, "../../../../vendor/9router"),
    NodePath.resolve(import.meta.dirname, "../../../vendor/9router"),
    NodePath.resolve(process.cwd(), "vendor/9router"),
    NodePath.resolve(process.cwd(), "../../vendor/9router"),
  ].filter((c): c is string => typeof c === "string" && c.trim().length > 0);

  for (const candidate of candidates) {
    // Packaged extraResources directory contains standalone custom-server.js/server.js directly.
    if (
      NodeFS.existsSync(NodePath.join(candidate, "custom-server.js")) ||
      NodeFS.existsSync(NodePath.join(candidate, "server.js")) ||
      NodeFS.existsSync(NodePath.join(candidate, "package.json"))
    ) {
      return candidate;
    }
  }
  return null;
}

export function detectNineRouterEntrypoint(vendorDir: string | null): NineRouterEntrypoint {
  if (!vendorDir) return { mode: "missing", scriptPath: null, cwd: null };

  // Packaged desktop resource layout: <resourcesPath>/9router/{custom-server.js,server.js}
  const directServer = NodePath.join(vendorDir, "server.js");
  const directCustom = NodePath.join(vendorDir, "custom-server.js");
  if (NodeFS.existsSync(directServer) && NodeFS.existsSync(directCustom)) {
    return { mode: "standalone", scriptPath: directCustom, cwd: vendorDir };
  }
  if (NodeFS.existsSync(directServer)) {
    return { mode: "standalone", scriptPath: directServer, cwd: vendorDir };
  }

  // Dev repo layout: vendor/9router/.next/standalone/{custom-server.js,server.js}
  const standaloneDir = NodePath.join(vendorDir, ".next", "standalone");
  const standaloneCustom = NodePath.join(standaloneDir, "custom-server.js");
  if (NodeFS.existsSync(standaloneCustom)) {
    return { mode: "standalone", scriptPath: standaloneCustom, cwd: standaloneDir };
  }
  const standaloneServer = NodePath.join(standaloneDir, "server.js");
  if (NodeFS.existsSync(standaloneServer)) {
    return { mode: "standalone", scriptPath: standaloneServer, cwd: standaloneDir };
  }

  if (
    NodeFS.existsSync(directCustom) &&
    NodeFS.existsSync(NodePath.join(vendorDir, "package.json"))
  ) {
    return { mode: "source", scriptPath: directCustom, cwd: vendorDir };
  }
  return { mode: "missing", scriptPath: null, cwd: null };
}

export function forbiddenDefaultNineRouterDirs(): ReadonlyArray<string> {
  const home = NodeOS.homedir();
  const dirs = [NodePath.join(home, `.${APP_NAME}`)];
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Node runtime host process helper
  if (process.platform === "win32") {
    dirs.push(
      NodePath.join(process.env["APPDATA"] || NodePath.join(home, "AppData", "Roaming"), APP_NAME),
    );
    dirs.push(
      NodePath.join(
        process.env["LOCALAPPDATA"] || NodePath.join(home, "AppData", "Local"),
        APP_NAME,
      ),
    );
  }
  return dirs.map((d) => {
    const resolved = NodePath.resolve(d);
    // oxlint-disable-next-line deckcode/no-global-process-runtime -- Node runtime host process helper
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  });
}

export function assertSafeNineRouterDataDir(dataDir: string): string {
  const trimmed = dataDir.trim();
  if (!trimmed) {
    throw new Error("Refusing to start 9Router without an explicit DATA_DIR.");
  }
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Node runtime host process helper
  if (process.platform === "win32" && /^\//.test(trimmed)) {
    throw new Error(`Invalid Unix-style DATA_DIR '${trimmed}' on Windows.`);
  }
  const resolved = NodePath.resolve(trimmed);
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Node runtime host process helper
  const norm = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  for (const forbidden of forbiddenDefaultNineRouterDirs()) {
    if (norm === forbidden || norm.startsWith(forbidden + NodePath.sep)) {
      throw new Error(
        `Refusing to run 9Router with user-home directory '${resolved}'. State must live under Von's stateDir.`,
      );
    }
  }
  return resolved;
}

export function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Could not allocate loopback port for 9Router.")));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export function normalizeOriginFromBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/v1beta")) return trimmed.slice(0, -"/v1beta".length);
  if (trimmed.endsWith("/v1")) return trimmed.slice(0, -"/v1".length);
  return trimmed;
}

export function normalizeOpenAiBaseUrl(originOrBase: string): string {
  return `${normalizeOriginFromBaseUrl(originOrBase)}/v1`;
}

export function probeHealth(origin: string, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let url: URL;
    try {
      url = new URL("/api/health", origin);
    } catch {
      resolve(false);
      return;
    }
    const req = NodeHttp.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

const SAFE_ENV_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "ComSpec",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "LANG",
  "LC_ALL",
] as const;

export function buildSanitizedRouterEnv(input: {
  readonly port: number;
  readonly dataDir: string;
  readonly token: string;
  readonly useElectronAsNode: boolean;
  readonly baseEnv?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  const source = input.baseEnv ?? process.env;
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    const val = source[key];
    if (typeof val === "string" && val.length > 0) {
      env[key] = val;
    }
  }
  env["HOSTNAME"] = "127.0.0.1";
  env["PORT"] = String(input.port);
  env["DATA_DIR"] = input.dataDir;
  env["VON_ROUTER_HEADLESS"] = "1";
  env["VON_ROUTER_TOKEN"] = input.token;
  env["RTK_ENABLED"] = "false";
  env["NODE_ENV"] = "production";
  env["NEXT_TELEMETRY_DISABLED"] = "1";
  env["NO_COLOR"] = "1";
  if (input.useElectronAsNode) {
    env["ELECTRON_RUN_AS_NODE"] = "1";
  }
  return env;
}

export function generateLaunchToken(): string {
  return NodeCrypto.randomBytes(32).toString("hex");
}

export function redactRouterSecrets(
  text: string,
  extraSecrets: ReadonlyArray<string> = [],
): string {
  let out = text;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+=/:]{10,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, "sk-[REDACTED]");
  out = out.replace(/\b(gsk_[A-Za-z0-9_-]{12,})\b/g, "gsk_[REDACTED]");
  out = out.replace(/\b(xai-[A-Za-z0-9_-]{12,})\b/g, "xai-[REDACTED]");
  out = out.replace(
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|x-von-router-token)["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi,
    "$1[REDACTED]",
  );
  return out;
}

export function makeRouterLogWriter(dataDir: string): {
  readonly logPath: string;
  readonly append: (
    stream: "stdout" | "stderr",
    chunk: string,
    secrets: ReadonlyArray<string>,
  ) => void;
  readonly getRecentLines: () => ReadonlyArray<string>;
} {
  const logsDir = NodePath.join(dataDir, "logs");
  const logPath = NodePath.join(logsDir, "router.log");
  const recent: string[] = [];

  const rotateIfNeeded = () => {
    try {
      const stat = NodeFS.statSync(logPath);
      if (stat.size >= MAX_LOG_BYTES) {
        const backup = `${logPath}.1`;
        try {
          NodeFS.rmSync(backup, { force: true });
        } catch {
          /* ignore */
        }
        NodeFS.renameSync(logPath, backup);
      }
    } catch {
      /* file does not exist yet */
    }
  };

  return {
    logPath,
    append: (stream, chunk, secrets) => {
      const cleaned = redactRouterSecrets(chunk, secrets);
      const lines = cleaned.split(/\r?\n/).filter((l) => l.length > 0);
      if (lines.length === 0) return;
      const stamped = lines.map((line) => `[${new Date().toISOString()}] [${stream}] ${line}`);
      for (const line of stamped) {
        recent.push(line);
        if (recent.length > MAX_RECENT_LOG_LINES) recent.shift();
      }
      try {
        NodeFS.mkdirSync(logsDir, { recursive: true, mode: 0o700 });
        rotateIfNeeded();
        NodeFS.appendFileSync(logPath, `${stamped.join("\n")}\n`, "utf8");
      } catch {
        /* best effort logging */
      }
    },
    getRecentLines: () => [...recent],
  };
}

/**
 * Kills the child process AND any spawned child workers (Next.js standalone workers).
 * Never hangs if the child ignores SIGTERM.
 */
export async function killProcessTree(proc: NodeChildProcess.ChildProcess): Promise<void> {
  const pid = proc.pid;
  if (!pid || proc.exitCode !== null) return;

  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Node runtime host process helper
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = NodeChildProcess.spawn("taskkill", ["/F", "/T", "/PID", String(pid)], {
        windowsHide: true,
        stdio: "ignore",
      });
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        resolve();
      }, 4000);
      killer.once("error", () => {
        clearTimeout(timer);
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        resolve();
      });
      killer.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return;
  }

  // POSIX: try killing the entire detached process group first.
  const sendGroup = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        proc.kill(sig);
      } catch {
        /* ignore */
      }
    }
  };

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      sendGroup("SIGKILL");
      setTimeout(done, 500);
    }, 3500);
    proc.once("exit", done);
    sendGroup("SIGTERM");
  });
}
