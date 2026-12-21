// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Resolves and stages the local `von` CLI executable across platforms with a bounded `--version` timeout.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Canonical error returned when no Von CLI executable can be resolved. */
export const ERR_CLI_NOT_FOUND =
  "Von CLI executable not found. Install Von or run von serve --service.";

const DEFAULT_VERSION_TIMEOUT_MS = 30_000;
const STAGE_FINGERPRINT_HEX_LENGTH = 12; // 6 bytes

export interface ResolvedVonCli {
  readonly version?: string;
  readonly command: readonly string[];
  /** Set only when a bundled binary was staged into `<stageRoot>/<stage>/`. */
  readonly stagedBinary?: string;
  /** True when resolved from a bundled binary or `VON_DESKTOP_CLI_DEV`. */
  readonly bundled: boolean;
}

export interface ResolveVonCliOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly homeDirectory?: string;
  readonly currentExecutable?: string;
  readonly packaged?: boolean;
  readonly isolated?: boolean;
  readonly channel?: string;
  /** Directory where staged bundled CLIs live (e.g. `<data>/cli`). */
  readonly stageRoot?: string;
  /** Optional override for reading `von --version` in tests. */
  readonly readVersion?: (binaryPath: string) => Promise<string | undefined>;
  /** Optional override for checking whether a path is a regular file in tests. */
  readonly isFile?: (candidatePath: string) => boolean;
  /** Optional override for listing a directory in tests. */
  readonly readDir?: (dirPath: string) => readonly string[];
  /** Optional override for file mtime (ms) in tests. */
  readonly fileMtimeMs?: (filePath: string) => number;
}

export function cliBinaryName(platform: NodeJS.Platform = "linux"): string {
  return platform === "win32" ? "von.exe" : "von";
}

export function bundledExecutableName(
  platform: NodeJS.Platform = "linux",
  options: { readonly packaged?: boolean; readonly isolated?: boolean } = {},
): string {
  if (!options.packaged && options.isolated) {
    return platform === "win32" ? "von-cli-dev.exe" : "von-cli-dev";
  }
  return platform === "win32" ? "von-cli.exe" : "von-cli";
}

/** Parse version text returned by `von --version` (mirrors `sidecar/cli.rs:parse_cli_version`). */
export function parseCliVersion(output: string): string | undefined {
  const trimmed = output.trim();
  const idx = trimmed.lastIndexOf(" v");
  const version = idx === -1 ? trimmed : trimmed.slice(idx + 2);
  return version.length > 0 ? version : undefined;
}

export function normalizeArch(arch: string): string {
  if (arch === "x86_64") return "x64";
  if (arch === "aarch64") return "arm64";
  return arch;
}

/** Compute the stage directory name `<version>-<arch>-<fingerprint>`. */
export function stageDirName(version: string, arch: string, fingerprint: string): string {
  const base = `${version}-${normalizeArch(arch)}`.replace(/[^a-zA-Z0-9._-]/g, "-");
  return `${base}-${fingerprint}`;
}

function pathFor(platform: NodeJS.Platform) {
  return platform === "win32" ? NodePath.win32 : NodePath.posix;
}

/**
 * Official Von Desktop Electron `userData` folders in channel priority order,
 * mirroring `dirs::official()` in `packages/desktop/apps/desktop/src/workspace/system/dirs.rs`.
 */
export function officialUserDataDirs(
  options: {
    readonly channel?: string;
    readonly platform?: NodeJS.Platform;
    readonly homeDirectory?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): readonly string[] {
  const platform = options.platform ?? "linux";
  const path = pathFor(platform);
  const home = options.homeDirectory ?? NodeOS.homedir();
  const env = options.env ?? {};
  const channel = options.channel ?? "dev";

  const names: readonly string[] =
    channel === "stable"
      ? ["ai.von.desktop"]
      : channel === "beta"
        ? ["ai.von.desktop.beta"]
        : ["ai.von.desktop.dev", "ai.von.desktop"];

  let configBase: string;
  if (platform === "darwin") {
    configBase = path.join(home, "Library", "Application Support");
  } else if (platform === "win32") {
    configBase =
      env.APPDATA && env.APPDATA.length > 0 ? env.APPDATA : path.join(home, "AppData", "Roaming");
  } else {
    configBase =
      env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.length > 0
        ? env.XDG_CONFIG_HOME
        : path.join(home, ".config");
  }

  return names.map((name) => path.join(configBase, name));
}

/** Standard user and system install candidates for `von`, matching `sidecar/cli.rs`. */
export function standardInstallCandidates(
  homeDirectory: string,
  platform: NodeJS.Platform,
): readonly string[] {
  const path = pathFor(platform);
  const binName = cliBinaryName(platform);
  const candidates = [
    path.join(homeDirectory, ".von", "bin", binName),
    path.join(homeDirectory, ".bun", "bin", binName),
    path.join(homeDirectory, ".local", "bin", binName),
  ];
  if (platform === "darwin") {
    candidates.push("/opt/homebrew/bin/von", "/usr/local/bin/von");
  } else if (platform === "linux") {
    candidates.push("/usr/local/bin/von", "/usr/bin/von");
  }
  return candidates;
}

/** Official Von Desktop bundled CLI candidates, matching `sidecar/cli.rs:find_official_app_cli`. */
export function officialAppCliCandidates(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly homeDirectory?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): readonly string[] {
  const platform = options.platform ?? "linux";
  const path = pathFor(platform);
  const home = options.homeDirectory ?? NodeOS.homedir();
  const env = options.env ?? {};
  const candidates: string[] = [];

  if (platform === "darwin") {
    for (const app of ["Von.app", "Von Beta.app", "Von Dev.app"]) {
      candidates.push(path.join("/Applications", app, "Contents", "Resources", "von-cli"));
      candidates.push(path.join(home, "Applications", app, "Contents", "Resources", "von-cli"));
    }
  } else if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA;
    if (localAppData && localAppData.length > 0) {
      for (const app of ["Von", "Von Beta", "Von Dev"]) {
        candidates.push(path.join(localAppData, "Programs", app, "resources", "von-cli.exe"));
      }
    }
  } else {
    for (const dir of ["/opt/Von", "/opt/Von Beta", "/opt/Von Dev"]) {
      candidates.push(path.join(dir, "resources", "von-cli"));
    }
  }
  return candidates;
}

function defaultIsFile(candidatePath: string): boolean {
  try {
    return NodeFS.statSync(candidatePath).isFile();
  } catch {
    return false;
  }
}

function defaultReadDir(dirPath: string): readonly string[] {
  try {
    return NodeFS.readdirSync(dirPath);
  } catch {
    return [];
  }
}

function defaultFileMtimeMs(filePath: string): number {
  try {
    return NodeFS.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function canonicalizeSafe(filePath: string): string | undefined {
  try {
    return NodeFS.realpathSync(filePath);
  } catch {
    return undefined;
  }
}

function isDesktopSelfOrPackagedGui(
  candidate: string,
  currentExeCanonical: string | undefined,
  platform: NodeJS.Platform,
  isFile: (p: string) => boolean,
): boolean {
  const real = canonicalizeSafe(candidate);
  if (currentExeCanonical !== undefined && real !== undefined && real === currentExeCanonical) {
    return true;
  }
  if (platform === "linux") {
    for (const p of real !== undefined ? [candidate, real] : [candidate]) {
      const slug = NodePath.basename(p);
      if (slug !== "von" && slug !== "von-dev" && slug !== "von-dev-local") continue;
      const binDir = NodePath.dirname(p);
      if (NodePath.basename(binDir) !== "bin") continue;
      const prefix = NodePath.dirname(binDir);
      const share = NodePath.join(prefix, "share", slug);
      if (
        isFile(NodePath.join(share, "apparmor-profile")) ||
        isFile(NodePath.join(share, "von-cli"))
      ) {
        return true;
      }
    }
  }
  return false;
}

function commandForPath(filePath: string, platform: NodeJS.Platform): readonly string[] {
  if (platform === "win32") {
    const lower = filePath.toLowerCase();
    if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
      return ["cmd.exe", "/c", filePath];
    }
  }
  return [filePath];
}

/** Search a PATH string for `von` (preferring `.exe` over `.cmd`/`.bat` on Windows). */
export function searchPathForVon(
  pathVar: string,
  options: {
    readonly platform?: NodeJS.Platform;
    readonly currentExecutable?: string;
    readonly isFile?: (p: string) => boolean;
  } = {},
): readonly string[] | undefined {
  const platform = options.platform ?? "linux";
  const path = pathFor(platform);
  const isFile = options.isFile ?? defaultIsFile;
  const separator = platform === "win32" ? ";" : ":";
  const binName = cliBinaryName(platform);
  const currentExeCanonical = options.currentExecutable
    ? canonicalizeSafe(options.currentExecutable)
    : undefined;

  let fallbackCmd: string | undefined;
  for (const dir of pathVar.split(separator)) {
    if (dir.length === 0) continue;
    const exe = path.join(dir, binName);
    if (isFile(exe) && !isDesktopSelfOrPackagedGui(exe, currentExeCanonical, platform, isFile)) {
      return commandForPath(exe, platform);
    }
    if (platform === "win32" && fallbackCmd === undefined) {
      for (const ext of ["von.cmd", "von.bat"]) {
        const candidate = path.join(dir, ext);
        if (isFile(candidate)) {
          fallbackCmd = candidate;
          break;
        }
      }
    }
  }
  return fallbackCmd !== undefined ? commandForPath(fallbackCmd, platform) : undefined;
}

/** Find the newest staged CLI under official Von Desktop userData directories. */
export function findOfficialStagedCli(
  officialDirs: readonly string[],
  options: {
    readonly platform?: NodeJS.Platform;
    readonly isFile?: (p: string) => boolean;
    readonly readDir?: (dir: string) => readonly string[];
    readonly fileMtimeMs?: (file: string) => number;
  } = {},
): string | undefined {
  const platform = options.platform ?? "linux";
  const path = pathFor(platform);
  const isFile = options.isFile ?? defaultIsFile;
  const readDir = options.readDir ?? defaultReadDir;
  const fileMtimeMs = options.fileMtimeMs ?? defaultFileMtimeMs;
  const exeName = bundledExecutableName(platform, { packaged: true });

  let best: { readonly mtimeMs: number; readonly path: string } | undefined;
  for (const dir of officialDirs) {
    const cliRoot = path.join(dir, "cli");
    for (const entry of readDir(cliRoot)) {
      const candidate = path.join(cliRoot, entry, exeName);
      if (!isFile(candidate)) continue;
      const mtimeMs = fileMtimeMs(candidate);
      if (best === undefined || mtimeMs > best.mtimeMs) {
        best = { mtimeMs, path: candidate };
      }
    }
  }
  return best?.path;
}

/** Find a bundled `von-cli` shipped alongside the current executable. */
export function findBundledCli(
  options: {
    readonly currentExecutable?: string;
    readonly platform?: NodeJS.Platform;
    readonly packaged?: boolean;
    readonly isolated?: boolean;
    readonly channel?: string;
    readonly isFile?: (p: string) => boolean;
  } = {},
): string | undefined {
  if (!options.currentExecutable) return undefined;
  const platform = options.platform ?? "linux";
  const path = pathFor(platform);
  const isFile = options.isFile ?? defaultIsFile;
  const exeDir = path.dirname(options.currentExecutable);
  const name = bundledExecutableName(platform, options);

  const candidates: string[] = [];
  if (platform === "darwin") {
    candidates.push(path.join(path.dirname(exeDir), "Resources", name));
  }
  candidates.push(path.join(exeDir, name));
  if (platform === "linux") {
    const prefix = path.dirname(exeDir);
    const stem = path.basename(options.currentExecutable, path.extname(options.currentExecutable));
    if (stem.length > 0) {
      candidates.push(path.join(prefix, "share", stem, name));
    }
    candidates.push(
      path.join(prefix, "share", options.channel === "stable" ? "von" : "von-dev", name),
      path.join(prefix, "share", "von-rune", name),
    );
  }
  return candidates.find((p) => isFile(p));
}

function readBundledVersionFile(bundledPath: string): string | undefined {
  const versionFile = NodePath.join(NodePath.dirname(bundledPath), "von-cli.version");
  try {
    const trimmed = NodeFS.readFileSync(versionFile, "utf8").trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

function findSystemOrOfficialCli(options: ResolveVonCliOptions): readonly string[] | undefined {
  const platform = options.platform ?? "linux";
  const home = options.homeDirectory ?? NodeOS.homedir();
  const env = options.env ?? {};
  const isFile = options.isFile ?? defaultIsFile;
  const currentExeCanonical = options.currentExecutable
    ? canonicalizeSafe(options.currentExecutable)
    : undefined;

  // 1. PATH (preferring resolved login-shell PATH when provided).
  const pathVar = env.PATH ?? env.Path;
  if (pathVar !== undefined && pathVar.length > 0) {
    const fromPath = searchPathForVon(pathVar, {
      platform,
      ...(options.currentExecutable !== undefined
        ? { currentExecutable: options.currentExecutable }
        : {}),
      isFile,
    });
    if (fromPath !== undefined) return fromPath;
  }

  // 2. Standard user/system install locations.
  const fromStandard = standardInstallCandidates(home, platform).find(
    (candidate) =>
      isFile(candidate) &&
      !isDesktopSelfOrPackagedGui(candidate, currentExeCanonical, platform, isFile),
  );
  if (fromStandard !== undefined) return commandForPath(fromStandard, platform);

  // 3. Official Von Desktop staged CLI.
  const officialDirs = officialUserDataDirs({
    ...(options.channel !== undefined ? { channel: options.channel } : {}),
    platform,
    homeDirectory: home,
    env,
  });
  const staged = findOfficialStagedCli(officialDirs, {
    platform,
    isFile,
    ...(options.readDir !== undefined ? { readDir: options.readDir } : {}),
    ...(options.fileMtimeMs !== undefined ? { fileMtimeMs: options.fileMtimeMs } : {}),
  });
  if (staged !== undefined) return commandForPath(staged, platform);

  // 4. Official Von Desktop bundled app resources.
  const officialApp = officialAppCliCandidates({ platform, homeDirectory: home, env }).find((p) =>
    isFile(p),
  );
  return officialApp !== undefined ? commandForPath(officialApp, platform) : undefined;
}

/**
 * Atomically stage a bundled CLI into `<stageRoot>/<version>-<arch>-<fingerprint>/von-cli[.exe]`,
 * ensuring rebuilds with identical versions never reuse a stale binary.
 */
export function stageCliBinary(
  source: string,
  version: string,
  stageRoot: string,
  options: { readonly platform?: NodeJS.Platform; readonly arch?: string } = {},
): string {
  const platform = options.platform ?? "linux";
  const arch = options.arch ?? "x64";
  const exeName = bundledExecutableName(platform, { packaged: true });
  const data = NodeFS.readFileSync(source);
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(data)
    .digest("hex")
    .slice(0, STAGE_FINGERPRINT_HEX_LENGTH);
  const directory = NodePath.join(stageRoot, stageDirName(version, arch, fingerprint));
  const destination = NodePath.join(directory, exeName);
  if (defaultIsFile(destination)) return destination;

  NodeFS.mkdirSync(directory, { recursive: true });
  const tempPath = NodePath.join(
    stageRoot,
    `.stage-tmp-${NodeCrypto.randomBytes(6).toString("hex")}`,
  );
  try {
    NodeFS.writeFileSync(tempPath, data, platform === "win32" ? undefined : { mode: 0o755 });
    try {
      NodeFS.renameSync(tempPath, destination);
    } catch (error) {
      if (!defaultIsFile(destination)) throw error;
    }
  } finally {
    try {
      NodeFS.rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup of temp staging file.
    }
  }
  return destination;
}

function defaultRunVersion(binaryPath: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(binaryPath, ["--version"], {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
      resolve(undefined);
    }, DEFAULT_VERSION_TIMEOUT_MS);
    if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
      timer.unref();
    }
    child.stdout?.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve(undefined);
        return;
      }
      resolve(parseCliVersion(Buffer.concat(chunks).toString("utf8")));
    });
  });
}

function devCliCommand(devDir: string): readonly string[] {
  return [
    "bun",
    "run",
    "--cwd",
    devDir,
    "--define=VON_VERSION=process.env.VON_VERSION",
    "src/index.ts",
  ];
}

/** Fast non-spawning CLI lookup mirroring `sidecar/cli.rs:resolve_fast`. */
export function resolveVonCliFast(
  options: ResolveVonCliOptions = {},
): readonly string[] | undefined {
  const env = options.env ?? {};
  if (!options.packaged && env.VON_DESKTOP_CLI_DEV && env.VON_DESKTOP_CLI_DEV.length > 0) {
    return devCliCommand(env.VON_DESKTOP_CLI_DEV);
  }
  const bundled = findBundledCli(options);
  if (bundled !== undefined) return [bundled];
  return findSystemOrOfficialCli(options);
}

/**
 * Resolve (and when packaged/isolated, stage) the `von` CLI executable.
 * Never returns a private desktop backend entry.
 */
export async function resolveVonCli(options: ResolveVonCliOptions = {}): Promise<ResolvedVonCli> {
  const env = options.env ?? {};
  // 1. Development override when unpackaged.
  if (!options.packaged && env.VON_DESKTOP_CLI_DEV && env.VON_DESKTOP_CLI_DEV.length > 0) {
    const version = env.VON_VERSION && env.VON_VERSION.length > 0 ? env.VON_VERSION : "local";
    return {
      version,
      command: devCliCommand(env.VON_DESKTOP_CLI_DEV),
      bundled: true,
    };
  }

  // 2. Bundled `von-cli` shipped alongside this app.
  const bundled = findBundledCli(options);
  if (bundled !== undefined) {
    const readVersion = options.readVersion ?? defaultRunVersion;
    const version = readBundledVersionFile(bundled) ?? (await readVersion(bundled));
    if (version === undefined) {
      throw new Error("Von CLI did not provide a version");
    }
    if ((options.packaged || options.isolated) && options.stageRoot !== undefined) {
      const staged = stageCliBinary(bundled, version, options.stageRoot, {
        ...(options.platform !== undefined ? { platform: options.platform } : {}),
        ...(options.arch !== undefined ? { arch: options.arch } : {}),
      });
      return {
        version,
        command: [staged],
        stagedBinary: staged,
        bundled: true,
      };
    }
    return {
      version,
      command: [bundled],
      bundled: true,
    };
  }

  // 3. System-installed `von` or official Von Desktop's CLI.
  const systemCmd = findSystemOrOfficialCli(options);
  if (systemCmd !== undefined) {
    return {
      command: systemCmd,
      bundled: false,
    };
  }

  throw new Error(ERR_CLI_NOT_FOUND);
}

/** Create a memoized CLI resolver that deduplicates concurrent calls and retries failures. */
export function createCachedVonCliResolver(baseOptions: () => ResolveVonCliOptions) {
  let cached: ResolvedVonCli | undefined;
  let inFlight: Promise<ResolvedVonCli> | undefined;

  return {
    getCached: () => cached,
    resolve: async (): Promise<ResolvedVonCli> => {
      if (cached !== undefined) return cached;
      if (inFlight !== undefined) return inFlight;
      const promise = resolveVonCli(baseOptions())
        .then((result) => {
          cached = result;
          return result;
        })
        .finally(() => {
          inFlight = undefined;
        });
      inFlight = promise;
      return promise;
    },
    reset: () => {
      cached = undefined;
      inFlight = undefined;
    },
  };
}
