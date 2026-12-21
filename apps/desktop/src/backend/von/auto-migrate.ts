// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Promise-based one-shot migration helper runs `von migrate desktop` and writes the sentinel file.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const VON_AUTO_MIGRATE_SENTINEL_FILENAME = "von-desktop-migrated.json";
export const DEFAULT_AUTO_MIGRATE_TIMEOUT_MS = 60_000;

export interface VonAutoMigrateSentinel {
  readonly schemaVersion: 1;
  readonly appVersion: string;
  readonly completedAt: string;
  readonly status: "migrated" | "no-legacy-db";
  readonly sources: ReadonlyArray<string>;
}

export type VonAutoMigrateResult =
  | { readonly status: "already-completed"; readonly sentinelPath: string }
  | { readonly status: "skipped-no-legacy-db"; readonly sentinelPath: string }
  | {
      readonly status: "migrated";
      readonly sentinelPath: string;
      readonly sources: ReadonlyArray<string>;
    }
  | { readonly status: "deferred-binary-missing"; readonly detail: string }
  | {
      readonly status: "failed";
      readonly source: string;
      readonly exitCode: number | null;
      readonly detail: string;
    };

export interface RunCommandResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunVonAutoMigrationOptions {
  readonly userDataPath: string;
  readonly homeDirectory: string;
  readonly appVersion: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly resolveCommand: () => Promise<ReadonlyArray<string>>;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  readonly exists?: (filePath: string) => boolean;
  readonly readSentinel?: (sentinelPath: string) => Promise<boolean>;
  readonly writeSentinel?: (sentinelPath: string, payload: VonAutoMigrateSentinel) => Promise<void>;
  readonly runCommand?: (
    command: ReadonlyArray<string>,
    env: Readonly<Record<string, string | undefined>>,
    timeoutMs: number,
  ) => Promise<RunCommandResult>;
  readonly logger?: {
    readonly info: (message: string, details?: Record<string, unknown>) => void;
    readonly warn: (message: string, details?: Record<string, unknown>) => void;
  };
}

/**
 * Legacy Desktop SQLite database paths matching `D:\Von CLI\packages\cli\src\von\migrate-desktop.ts`,
 * plus the active Electron `userDataPath` so custom data directories are always covered.
 */
export function resolveLegacyDesktopDatabaseCandidates(input: {
  readonly userDataPath: string;
  readonly homeDirectory: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): ReadonlyArray<string> {
  const explicitHome = input.env.DECKCODE_HOME?.trim();
  const baseDir = explicitHome
    ? NodePath.resolve(explicitHome)
    : NodePath.join(input.homeDirectory, ".deckcode");
  const raw = [
    NodePath.join(input.userDataPath, "statev2.sqlite"),
    NodePath.join(baseDir, "userdata", "statev2.sqlite"),
    NodePath.join(baseDir, "dev", "statev2.sqlite"),
  ];
  const seen = new Set<string>();
  const unique: Array<string> = [];
  for (const candidate of raw) {
    const resolved = NodePath.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    unique.push(resolved);
  }
  return unique;
}

export function resolveAutoMigrateSentinelPath(userDataPath: string): string {
  return NodePath.join(userDataPath, VON_AUTO_MIGRATE_SENTINEL_FILENAME);
}

function buildMigrationEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = { ...env };
  delete next.APPIMAGE;
  delete next.APPDIR;
  delete next.ARGV0;
  delete next.OWD;
  return next;
}

async function defaultWriteSentinel(
  sentinelPath: string,
  payload: VonAutoMigrateSentinel,
): Promise<void> {
  const dir = NodePath.dirname(sentinelPath);
  await NodeFS.promises.mkdir(dir, { recursive: true });
  const tempPath = `${sentinelPath}.${process.pid}.${Date.now()}.tmp`;
  await NodeFS.promises.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  await NodeFS.promises.rename(tempPath, sentinelPath);
}

function defaultRunCommand(
  command: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs: number,
): Promise<RunCommandResult> {
  const executable = command[0];
  if (executable === undefined) {
    return Promise.resolve({
      exitCode: null,
      stdout: "",
      stderr: "Empty von command",
    });
  }
  const args = command.slice(1);
  return new Promise<RunCommandResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: RunCommandResult) => {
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
      finish({
        exitCode: null,
        stdout,
        stderr: error.message,
      });
    });
    child.on("close", (code) => {
      finish({
        exitCode: code,
        stdout,
        stderr,
      });
    });
  });
}

/**
 * Runs `von migrate desktop --from <db>` once on launch, guarded by a sentinel in `userDataPath`.
 * Defers without writing the sentinel when the binary is missing or migration fails (idempotent retry).
 */
export async function runVonAutoMigrationOnce(
  options: RunVonAutoMigrationOptions,
): Promise<VonAutoMigrateResult> {
  const sentinelPath = resolveAutoMigrateSentinelPath(options.userDataPath);
  const exists = options.exists ?? NodeFS.existsSync;
  const readSentinel =
    options.readSentinel ?? ((filePath: string) => Promise.resolve(exists(filePath)));
  const writeSentinel = options.writeSentinel ?? defaultWriteSentinel;
  const runCommand = options.runCommand ?? defaultRunCommand;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUTO_MIGRATE_TIMEOUT_MS;

  if (await readSentinel(sentinelPath)) {
    return { status: "already-completed", sentinelPath };
  }

  const sources = resolveLegacyDesktopDatabaseCandidates({
    userDataPath: options.userDataPath,
    homeDirectory: options.homeDirectory,
    env: options.env,
  }).filter((candidate) => exists(candidate));

  if (sources.length === 0) {
    await writeSentinel(sentinelPath, {
      schemaVersion: 1,
      appVersion: options.appVersion,
      completedAt: now().toISOString(),
      status: "no-legacy-db",
      sources: [],
    });
    options.logger?.info("von auto-migration skipped (no legacy database found)", {
      sentinelPath,
    });
    return { status: "skipped-no-legacy-db", sentinelPath };
  }

  let baseCommand: ReadonlyArray<string>;
  try {
    baseCommand = await options.resolveCommand();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    options.logger?.warn("von auto-migration deferred (von binary unavailable)", { detail });
    return { status: "deferred-binary-missing", detail };
  }

  const childEnv = buildMigrationEnv(options.env);
  for (const source of sources) {
    const command = [...baseCommand, "migrate", "desktop", "--from", source];
    const result = await runCommand(command, childEnv, timeoutMs);
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim() || "Migration command failed";
      options.logger?.warn("von auto-migration failed; will retry on next launch", {
        source,
        exitCode: result.exitCode,
        detail,
      });
      return {
        status: "failed",
        source,
        exitCode: result.exitCode,
        detail,
      };
    }
    options.logger?.info("von auto-migration imported legacy database", {
      source,
      output: result.stdout.trim(),
    });
  }

  await writeSentinel(sentinelPath, {
    schemaVersion: 1,
    appVersion: options.appVersion,
    completedAt: now().toISOString(),
    status: "migrated",
    sources,
  });
  return { status: "migrated", sentinelPath, sources };
}
