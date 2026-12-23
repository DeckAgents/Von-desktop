// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Downloads/installs the official Von CLI binary via von.ai installer or npm/bun global package.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Official installer script URL (mirrors `D:\Von CLI\packages\cli\src\services\updater.ts`). */
export const VON_INSTALL_SCRIPT_URL = "https://von.ai/v2/install";
/** Official update API base URL (mirrors `D:\Von CLI\packages\cli\src\services\updater.ts`). */
export const VON_UPDATE_API_BASE_URL = "https://von.ai/update/api";
/** Default npm package name for the Von CLI. */
export const VON_CLI_PACKAGE_NAME = "@vonai/cli";
export const DEFAULT_CLI_INSTALL_TIMEOUT_MS = 5 * 60 * 1_000;
export const DEFAULT_UPDATE_METADATA_TIMEOUT_MS = 10_000;

export type VonCliInstallMethod = "curl" | "bun" | "npm";

export type VonCliInstallResult =
  | {
      readonly status: "installed";
      readonly method: VonCliInstallMethod;
      readonly packageName: string;
      readonly version?: string;
    }
  | {
      readonly status: "disabled";
      readonly reason: string;
    }
  | {
      readonly status: "failed";
      readonly detail: string;
      readonly attempts: ReadonlyArray<{
        readonly method: VonCliInstallMethod;
        readonly detail: string;
      }>;
    };

export interface InstallCommandResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface InstallVonCliOptions {
  readonly channel: string;
  readonly currentVersion?: string;
  readonly targetVersion?: string;
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
  readonly metadataTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly hasCommand?: (command: string) => boolean;
  readonly runCommand?: (
    command: ReadonlyArray<string>,
    env: Readonly<Record<string, string | undefined>>,
    timeoutMs: number,
  ) => Promise<InstallCommandResult>;
  readonly writeTempInstaller?: (scriptContent: string) => Promise<string>;
  readonly removeTempFile?: (filePath: string) => Promise<void>;
  readonly logger?: {
    readonly info: (message: string, details?: Record<string, unknown>) => void;
    readonly warn: (message: string, details?: Record<string, unknown>) => void;
  };
}

interface UpdateReleaseMetadata {
  readonly packageName: string;
  readonly version?: string;
}

const inFlightInstalls = new Map<string, Promise<VonCliInstallResult>>();

function buildInstallEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = { ...env };
  delete next.APPIMAGE;
  delete next.APPDIR;
  delete next.ARGV0;
  delete next.OWD;
  return next;
}

function defaultHasCommand(command: string, platform: NodeJS.Platform): boolean {
  const pathValue = process.env.PATH ?? process.env.Path ?? "";
  if (!pathValue) return false;
  const separator = platform === "win32" ? ";" : ":";
  const extensions = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of pathValue.split(separator)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    for (const ext of extensions) {
      const candidate = NodePath.join(trimmed, `${command}${ext}`);
      try {
        if (NodeFS.statSync(candidate).isFile()) return true;
      } catch {
        // Ignore unreadable PATH entries.
      }
    }
  }
  return false;
}

function defaultRunCommand(
  command: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs: number,
): Promise<InstallCommandResult> {
  const executable = command[0];
  if (executable === undefined) {
    return Promise.resolve({
      exitCode: null,
      stdout: "",
      stderr: "Empty install command",
    });
  }
  const args = command.slice(1);
  return new Promise<InstallCommandResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: InstallCommandResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = NodeChildProcess.spawn(executable, args, {
      env: env as NodeJS.ProcessEnv,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({
        exitCode: null,
        stdout,
        stderr:
          stderr.length > 0
            ? `${stderr}\nTimed out after ${timeoutMs}ms`
            : `Timed out after ${timeoutMs}ms`,
      });
    }, timeoutMs);

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      finish({ exitCode: null, stdout, stderr: error.message });
    });
    child.on("close", (code) => {
      finish({ exitCode: code, stdout, stderr });
    });
  });
}

async function defaultWriteTempInstaller(scriptContent: string): Promise<string> {
  const dir = await NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "von-cli-install-"));
  const installerPath = NodePath.join(dir, "install.sh");
  await NodeFS.promises.writeFile(installerPath, scriptContent, { encoding: "utf8", mode: 0o700 });
  return installerPath;
}

async function defaultRemoveTempFile(filePath: string): Promise<void> {
  const dir = NodePath.dirname(filePath);
  if (NodePath.basename(dir).startsWith("von-cli-install-")) {
    await NodeFS.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    return;
  }
  await NodeFS.promises.rm(filePath, { force: true }).catch(() => undefined);
}

/** Official npm registry metadata fallback when `von.ai/update/api` is unreachable. */
export const VON_NPM_REGISTRY_LATEST_URL = "https://registry.npmjs.org/@vonai/cli/latest";

async function resolveNpmLatestVersion(
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    const response = await fetchImpl(VON_NPM_REGISTRY_LATEST_URL, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    const payload = (await response.json()) as { version?: unknown };
    return typeof payload.version === "string" && payload.version.trim().length > 0
      ? payload.version.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Look up the latest official release metadata for `channel` from `von.ai`.
 * Falls back cleanly to the official npm registry (`@vonai/cli/latest`) when
 * the update API is unreachable or incomplete.
 */
async function resolveReleaseMetadata(options: {
  readonly channel: string;
  readonly currentVersion?: string;
  readonly targetVersion?: string;
  readonly metadataTimeoutMs: number;
  readonly fetchImpl: typeof fetch;
}): Promise<UpdateReleaseMetadata> {
  if (options.targetVersion && options.targetVersion.trim().length > 0) {
    return {
      packageName: VON_CLI_PACKAGE_NAME,
      version: options.targetVersion.trim(),
    };
  }
  const url = `${VON_UPDATE_API_BASE_URL}/${encodeURIComponent(options.channel)}/von/npm?current=${encodeURIComponent(options.currentVersion ?? "0.0.0")}`;
  try {
    const response = await options.fetchImpl(url, {
      signal: AbortSignal.timeout(options.metadataTimeoutMs),
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        version?: unknown;
        metadata?: { package?: unknown };
      };
      const packageName =
        typeof payload.metadata?.package === "string" && payload.metadata.package.length > 0
          ? payload.metadata.package
          : VON_CLI_PACKAGE_NAME;
      const version =
        typeof payload.version === "string" && payload.version.length > 0
          ? payload.version
          : undefined;
      if (version !== undefined) {
        return { packageName, version };
      }
    }
  } catch {
    // Fall through to official npm registry metadata.
  }
  const npmVersion = await resolveNpmLatestVersion(options.fetchImpl, options.metadataTimeoutMs);
  return npmVersion !== undefined
    ? { packageName: VON_CLI_PACKAGE_NAME, version: npmVersion }
    : { packageName: VON_CLI_PACKAGE_NAME };
}

function buildPackageTarget(metadata: UpdateReleaseMetadata): string {
  return metadata.version ? `${metadata.packageName}@${metadata.version}` : metadata.packageName;
}

async function performInstallVonCli(options: InstallVonCliOptions): Promise<VonCliInstallResult> {
  const env = options.env ?? process.env;
  if (env.VON_CLI_INSTALL_DISABLE === "1") {
    return {
      status: "disabled",
      reason: "Automatic Von CLI installation is disabled via VON_CLI_INSTALL_DISABLE=1.",
    };
  }

  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Fallback when invoked outside Effect without an explicit platform.
  const platform = options.platform ?? process.platform;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const hasCommand = options.hasCommand ?? ((cmd: string) => defaultHasCommand(cmd, platform));
  const runCommand = options.runCommand ?? defaultRunCommand;
  const writeTempInstaller = options.writeTempInstaller ?? defaultWriteTempInstaller;
  const removeTempFile = options.removeTempFile ?? defaultRemoveTempFile;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CLI_INSTALL_TIMEOUT_MS;
  const metadataTimeoutMs = options.metadataTimeoutMs ?? DEFAULT_UPDATE_METADATA_TIMEOUT_MS;
  const childEnv = buildInstallEnv(env);

  const metadata = await resolveReleaseMetadata({
    channel: options.channel,
    ...(options.currentVersion !== undefined ? { currentVersion: options.currentVersion } : {}),
    ...(options.targetVersion !== undefined ? { targetVersion: options.targetVersion } : {}),
    metadataTimeoutMs,
    fetchImpl,
  });
  const target = buildPackageTarget(metadata);
  const attempts: Array<{ readonly method: VonCliInstallMethod; readonly detail: string }> = [];

  options.logger?.info("installing Von CLI automatically", {
    channel: options.channel,
    target,
    platform,
  });

  // 1. Official installer script (POSIX platforms; on Windows use bun/npm directly).
  if (platform !== "win32" && hasCommand("bash")) {
    let installerPath: string | undefined;
    try {
      const response = await fetchImpl(VON_INSTALL_SCRIPT_URL, {
        signal: AbortSignal.timeout(Math.min(timeoutMs, 60_000)),
      });
      if (!response.ok) {
        attempts.push({
          method: "curl",
          detail: `Installer download returned HTTP ${response.status}`,
        });
      } else {
        const script = await response.text();
        installerPath = await writeTempInstaller(script);
        const args = [
          "bash",
          installerPath,
          ...(metadata.version ? ["--version", metadata.version] : []),
          "--no-modify-path",
        ];
        const result = await runCommand(args, childEnv, timeoutMs);
        if (result.exitCode === 0) {
          options.logger?.info("Von CLI installed via official installer", {
            version: metadata.version,
          });
          return {
            status: "installed",
            method: "curl",
            packageName: metadata.packageName,
            ...(metadata.version !== undefined ? { version: metadata.version } : {}),
          };
        }
        attempts.push({
          method: "curl",
          detail:
            result.stderr.trim() || result.stdout.trim() || `Exited with code ${result.exitCode}`,
        });
      }
    } catch (error) {
      attempts.push({
        method: "curl",
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (installerPath !== undefined) {
        await removeTempFile(installerPath);
      }
    }
  }

  // 2. Global package manager install (`bun` then `npm`).
  const packageManagers: ReadonlyArray<{
    readonly method: "bun" | "npm";
    readonly command: ReadonlyArray<string>;
  }> = [
    {
      method: "bun",
      command: ["bun", "install", "--global", "--trust", target],
    },
    {
      method: "npm",
      command:
        platform === "win32"
          ? ["cmd.exe", "/c", "npm.cmd", "install", "--global", target]
          : ["npm", "install", "--global", target],
    },
  ];

  for (const pm of packageManagers) {
    if (!hasCommand(pm.method)) continue;
    const result = await runCommand(pm.command, childEnv, timeoutMs);
    if (result.exitCode === 0) {
      options.logger?.info(`Von CLI installed via ${pm.method}`, {
        target,
      });
      return {
        status: "installed",
        method: pm.method,
        packageName: metadata.packageName,
        ...(metadata.version !== undefined ? { version: metadata.version } : {}),
      };
    }
    attempts.push({
      method: pm.method,
      detail: result.stderr.trim() || result.stdout.trim() || `Exited with code ${result.exitCode}`,
    });
  }

  const detail =
    attempts.length > 0
      ? attempts.map((entry) => `${entry.method}: ${entry.detail}`).join("; ")
      : "No supported Von CLI installer method available (need bash, bun, or npm).";
  options.logger?.warn("automatic Von CLI installation failed", {
    detail,
    channel: options.channel,
  });
  return {
    status: "failed",
    detail,
    attempts,
  };
}

/**
 * Automatically downloads and installs (or updates) the Von CLI from the
 * official `von.ai` installer or `@von/cli` npm package. Concurrent calls for
 * the same channel/version are coalesced so two installs never race.
 */
export function installVonCli(options: InstallVonCliOptions): Promise<VonCliInstallResult> {
  const key = `${options.channel}|${options.targetVersion ?? "latest"}`;
  const existing = inFlightInstalls.get(key);
  if (existing !== undefined) return existing;
  const promise = performInstallVonCli(options).finally(() => {
    inFlightInstalls.delete(key);
  });
  inFlightInstalls.set(key, promise);
  return promise;
}
