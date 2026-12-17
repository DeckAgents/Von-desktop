// @effect-diagnostics nodeBuiltinImport:off - Effect has no incremental digest.
import {
  ProviderDriverKind,
  type ProviderInstallState,
  type ServerProviderCompatibilityAdvisory,
} from "@deckcode/contracts";
import { expandHomePath } from "@deckcode/provider-core/server/pathExpansion";
import { probeOpenCodeBinary, type ProbedOpenCode } from "@deckcode/provider-opencode/server";
import * as OpenCodeRuntime from "@deckcode/provider-opencode/server/OpenCodeRuntime";
import { cliArchiveTarCommand, parseChecksums } from "@deckcode/shared/cliRelease";
import * as HostProcess from "@deckcode/shared/HostProcess";
import { compareSemverVersions } from "@deckcode/shared/semver";
import { resolveCommandPath, resolveSpawnCommand } from "@deckcode/shared/shell";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeCrypto from "node:crypto";

import * as ServerConfig from "../config.ts";
import { selectManagedRelease } from "./managedRelease.ts";
import * as ModelManifest from "./ModelManifest.ts";

const DRIVER = ProviderDriverKind.make("opencode");
const STAGING_STALE_AFTER_MS = 24 * 60 * 60_000;
const UPDATE_CHECK_INTERVAL_MS = 60 * 60_000;
const UPDATE_CHECK_TIMEOUT = "20 seconds";
const UPSTREAM_LATEST_URL = "https://api.github.com/repos/anomalyco/opencode/releases/latest";
const UPSTREAM_RELEASES_URL = "https://github.com/anomalyco/opencode/releases/download";
const UPSTREAM_MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const RECORD_MAX_BYTES = 8192;

export const BUNDLED_OPENCODE_DIR_ENV = "DECKCODE_BUNDLED_OPENCODE_DIR";
export const BUNDLED_SPEECH_DIR_ENV = "DECKCODE_BUNDLED_SPEECH_DIR";

export const OPENCODE_DETECTION_ORDER = ["configured", "path", "bundled", "managed"] as const;
export type OpenCodeExecutableSource = (typeof OPENCODE_DETECTION_ORDER)[number];

const Version = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u));
const Sha256Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/iu));
const ActiveRelease = Schema.Struct({ version: Version });
const InstalledRelease = Schema.Struct({
  version: Version,
  target: Schema.String,
  sha256: Sha256Digest,
  entrypoint: Schema.String,
});
const GithubLatestRelease = Schema.Struct({
  tag_name: Schema.String,
});

const decodeVersion = Schema.decodeUnknownEffect(Version);
const decodeGithubLatest = Schema.decodeUnknownEffect(GithubLatestRelease);
const decodeActiveRelease = Schema.decodeEffect(Schema.fromJsonString(ActiveRelease));
const decodeInstalledRelease = Schema.decodeEffect(Schema.fromJsonString(InstalledRelease));
const encodeRecord = Schema.encodeEffect(Schema.fromJsonString(InstalledRelease));
const encodeActive = Schema.encodeEffect(Schema.fromJsonString(ActiveRelease));

export interface OpenCodeReleaseAsset {
  readonly version: string;
  readonly target: string;
  readonly assetName: string;
  readonly url: string;
  readonly sha256: string;
  readonly archiveBytes: number | null;
}

const OPENCODE_PLATFORM_TARGETS: Readonly<
  Record<string, { readonly target: string; readonly archiveExt: "tar.gz" | "zip" }>
> = {
  "darwin-arm64": { target: "darwin-arm64", archiveExt: "zip" },
  "darwin-x64": { target: "darwin-x64", archiveExt: "zip" },
  "linux-arm64": { target: "linux-arm64", archiveExt: "tar.gz" },
  "linux-x64": { target: "linux-x64", archiveExt: "tar.gz" },
  "win32-arm64": { target: "windows-arm64", archiveExt: "zip" },
  "win32-x64": { target: "windows-x64", archiveExt: "zip" },
};

export function openCodeTargetForPlatform(
  platform: NodeJS.Platform,
  arch: string,
): { readonly target: string; readonly archiveExt: "tar.gz" | "zip" } | null {
  return OPENCODE_PLATFORM_TARGETS[`${platform}-${arch}`] ?? null;
}

export function openCodeArchiveFileName(target: string, archiveExt: "tar.gz" | "zip"): string {
  return `opencode-${target}.${archiveExt}`;
}

export function openCodeExecutableName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "opencode.exe" : "opencode";
}

export function isValidSha256Hex(value: string | null | undefined): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/iu.test(value.trim());
}

export function verifyBytesSha256(bytes: Uint8Array, expectedSha256: string): boolean {
  if (!isValidSha256Hex(expectedSha256)) return false;
  const actual = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  return actual.toLowerCase() === expectedSha256.trim().toLowerCase();
}

export function parseOpenCodeSha256Sidecar(content: string): string | null {
  const firstToken = content.trim().split(/\s+/u)[0] ?? "";
  return isValidSha256Hex(firstToken) ? firstToken.toLowerCase() : null;
}

/**
 * Returns true when `binaryPath` is an explicit override rather than empty or the default command
 * name `opencode` / `opencode.exe`.
 */
export function isExplicitOpenCodeBinaryPath(binaryPath: string | undefined): boolean {
  const trimmed = binaryPath?.trim() ?? "";
  if (trimmed.length === 0) return false;
  return !/^opencode(?:\.exe)?$/iu.test(trimmed);
}

/**
 * Resolves the packaged OpenCode resource directory. Prefers an explicit override, then
 * `DECKCODE_BUNDLED_OPENCODE_DIR`, then the sibling `opencode` directory beside
 * `DECKCODE_BUNDLED_SPEECH_DIR` (set by packaged desktop builds).
 */
export function resolveBundledOpenCodeDirectory(
  env: Readonly<Record<string, string | undefined>>,
  explicitDirectory?: string | null,
): string | null {
  const explicit = explicitDirectory?.trim();
  if (explicit && explicit.length > 0) return explicit;
  const direct = env[BUNDLED_OPENCODE_DIR_ENV]?.trim();
  if (direct && direct.length > 0) return direct;
  const speechDir = env[BUNDLED_SPEECH_DIR_ENV]?.trim();
  if (speechDir && speechDir.length > 0) {
    const normalized = speechDir.replace(/[\\/]+$/u, "");
    const lastSep = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
    if (lastSep > 0) {
      const sep = normalized[lastSep] ?? "/";
      return `${normalized.slice(0, lastSep)}${sep}opencode`;
    }
  }
  return null;
}

/** Pure precedence selector: configured -> PATH -> bundled -> managed. */
export function selectDetectedOpenCode<T>(
  candidates: Readonly<Partial<Record<OpenCodeExecutableSource, T | null | undefined>>>,
): { readonly source: OpenCodeExecutableSource; readonly value: T } | null {
  for (const source of OPENCODE_DETECTION_ORDER) {
    const candidate = candidates[source];
    if (candidate !== null && candidate !== undefined) {
      return { source, value: candidate };
    }
  }
  return null;
}

export function buildOpenCodeUpstreamReleaseAsset(input: {
  readonly version: string;
  readonly target: string;
  readonly archiveExt: "tar.gz" | "zip";
  readonly checksumsText: string;
  readonly releasesBaseUrl?: string;
}): OpenCodeReleaseAsset | null {
  const assetName = openCodeArchiveFileName(input.target, input.archiveExt);
  const checksums = parseChecksums(input.checksumsText);
  const sha256 = checksums.get(assetName) ?? checksums.get(`./${assetName}`);
  if (!isValidSha256Hex(sha256)) return null;
  const baseUrl = (input.releasesBaseUrl ?? UPSTREAM_RELEASES_URL).replace(/\/+$/u, "");
  return {
    version: input.version,
    target: input.target,
    assetName,
    url: `${baseUrl}/v${input.version}/${assetName}`,
    sha256: sha256!.toLowerCase(),
    archiveBytes: null,
  };
}

export class OpenCodeInstallationError extends Schema.TaggedError<OpenCodeInstallationError>()(
  "OpenCodeInstallationError",
  {
    operation: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message() {
    return this.detail;
  }
}

const isInstallationError = Schema.is(OpenCodeInstallationError);
const installationError = (operation: string, detail: string, cause?: unknown) =>
  new OpenCodeInstallationError({
    operation,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });
const wrapFailure = (operation: string, detail: string) => (cause: unknown) =>
  isInstallationError(cause) ? cause : installationError(operation, detail, cause);

export interface OpenCodeExecutable {
  readonly executablePath: string;
  readonly source: OpenCodeExecutableSource;
  readonly version: string;
  readonly generation: ProbedOpenCode["generation"];
  readonly managedVersionDirectory: string | null;
}

export interface OpenCodeInstallationService {
  readonly managedDirectory: string;
  /**
   * Resolves OpenCode strictly in detection order:
   * configured binaryPath -> PATH -> bundled resource -> installed location.
   */
  readonly resolve: (
    binaryPath?: string,
    environment?: NodeJS.ProcessEnv,
  ) => Effect.Effect<OpenCodeExecutable, OpenCodeInstallationError>;
  /**
   * Non-throwing variant of `resolve` so callers can fall through to the provider chain.
   */
  readonly tryResolve: (
    binaryPath?: string,
    environment?: NodeJS.ProcessEnv,
  ) => Effect.Effect<Option.Option<OpenCodeExecutable>>;
  readonly acquire: (
    binaryPath?: string,
    environment?: NodeJS.ProcessEnv,
  ) => Effect.Effect<OpenCodeExecutable, OpenCodeInstallationError, Scope.Scope>;
  /**
   * Ensures OpenCode is available (reusing any working install or bundled binary, or downloading
   * once into the managed directory). Never throws a dead end: returns None on failure so callers
   * fall through to the provider chain.
   */
  readonly ensureAvailable: (
    binaryPath?: string,
    environment?: NodeJS.ProcessEnv,
  ) => Effect.Effect<Option.Option<OpenCodeExecutable>>;
  readonly compatibility: (
    version: string,
  ) => Effect.Effect<ServerProviderCompatibilityAdvisory | undefined>;
  readonly start: Effect.Effect<ProviderInstallState, OpenCodeInstallationError>;
  readonly cancel: (
    operationId: string,
  ) => Effect.Effect<ProviderInstallState, OpenCodeInstallationError>;
  readonly state: Effect.Effect<ProviderInstallState>;
  readonly changes: Stream.Stream<ProviderInstallState>;
  readonly checkForUpdate: Effect.Effect<void>;
  readonly remove: (
    protectedBinaryPaths?: ReadonlyArray<string>,
  ) => Effect.Effect<void, OpenCodeInstallationError>;
}

export class OpenCodeInstallation extends Context.Service<
  OpenCodeInstallation,
  OpenCodeInstallationService
>()("deck/provider/OpenCodeInstallation") {
  static readonly layer = Layer.effect(
    OpenCodeInstallation,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const bundledFromConfig = yield* Config.String(BUNDLED_OPENCODE_DIR_ENV).pipe(
        Config.withDefault(""),
        Effect.orDie,
      );
      return yield* makeOpenCodeInstallation({
        baseDir: config.baseDir,
        ...(bundledFromConfig.trim().length > 0
          ? { bundledDirectory: bundledFromConfig.trim() }
          : {}),
      });
    }),
  );
}

export interface OpenCodeInstallationOptions {
  readonly baseDir: string;
  readonly bundledDirectory?: string | null;
  readonly releaseAsset?: OpenCodeReleaseAsset | null;
  readonly releasesBaseUrl?: string;
  readonly latestReleaseUrl?: string;
  readonly probeBinary?: (
    binaryPath: string,
    environment: NodeJS.ProcessEnv | undefined,
  ) => Effect.Effect<ProbedOpenCode, OpenCodeRuntime.OpenCodeRuntimeError>;
  /**
   * When true, skips background auto-provisioning on startup (useful for targeted unit tests).
   */
  readonly skipStartupProvision?: boolean;
}

const isRunning = (state: ProviderInstallState) =>
  state.phase === "downloading" || state.phase === "extracting" || state.phase === "verifying";

const installStateSourceFor = (source: OpenCodeExecutableSource): "managed" | "local" =>
  source === "managed" ? "managed" : "local";

export const makeOpenCodeInstallation = Effect.fn("makeOpenCodeInstallation")(function* (
  options: OpenCodeInstallationOptions,
) {
  const manifestService = yield* ModelManifest.ModelManifest;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const openCodeRuntime = yield* OpenCodeRuntime.OpenCodeRuntime;
  const serviceScope = yield* Effect.scope;
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;
  const homeDirectory = yield* HostProcess.HomeDirectory;

  const targetInfo = openCodeTargetForPlatform(platform, arch);
  const pinnedAsset = options.releaseAsset ?? null;
  const managedDirectory = path.join(options.baseDir, "tools", "opencode");
  const activePath = path.join(managedDirectory, "active.json");
  const executableName = openCodeExecutableName(platform);
  const gate = yield* Semaphore.make(1);
  const updateCheckGate = yield* Semaphore.make(1);
  const leases = new Map<string, number>();

  let running: { readonly operationId: string; readonly fiber: Fiber.Fiber<void> } | undefined;
  let upstream: OpenCodeReleaseAsset | null = null;
  let upstreamCheckedAt: number | null = null;

  const probeBinary = (binaryPath: string, probeEnv: NodeJS.ProcessEnv | undefined) =>
    options.probeBinary
      ? options.probeBinary(binaryPath, probeEnv)
      : probeOpenCodeBinary(binaryPath, probeEnv).pipe(
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
        );

  const compatibility = Effect.fn("OpenCodeInstallation.compatibility")(function* (
    version: string,
  ) {
    return ModelManifest.providerCompatibility(yield* manifestService.current, DRIVER, version);
  });

  const isSupported = (version: string) =>
    compatibility(version).pipe(
      Effect.map(
        (advisory) =>
          advisory === undefined ||
          (advisory.status !== "broken" && advisory.status !== "unsupported"),
      ),
    );

  const managedVersion = (current: ProviderInstallState) =>
    current.source === "managed" ? current.installedVersion : null;

  const offer = (installedVersion: string | null) => {
    const release = selectManagedRelease(installedVersion, pinnedAsset, upstream);
    return {
      version: release?.version ?? installedVersion,
      totalBytes: release?.archiveBytes ?? null,
    };
  };

  const state = yield* SubscriptionRef.make<ProviderInstallState>({
    driver: DRIVER,
    operationId: null,
    phase: "idle",
    downloadedBytes: 0,
    ...offer(null),
    installedVersion: null,
    executablePath: null,
    source: null,
    canRemove: false,
    message: null,
  });

  const readRecord = Effect.fn("OpenCodeInstallation.readRecord")(function* <A>(
    file: string,
    decode: (raw: string) => Effect.Effect<A, Schema.SchemaError>,
  ) {
    const info = yield* fs.stat(file);
    if (info.type !== "File" || Number(info.size) > RECORD_MAX_BYTES) {
      return yield* installationError(
        "resolve",
        "The managed OpenCode installation record is invalid. Reinstall OpenCode.",
      );
    }
    return yield* decode(yield* fs.readFileString(file));
  });

  const isExecutableFile = Effect.fn("OpenCodeInstallation.isExecutableFile")(function* (
    filePath: string,
  ) {
    const info = yield* fs.stat(filePath).pipe(Effect.option);
    return (
      Option.isSome(info) &&
      info.value.type === "File" &&
      Number(info.value.size) > 0 &&
      (platform === "win32" || (info.value.mode & 0o111) !== 0)
    );
  });

  const isInsideManagedDirectory = Effect.fn("OpenCodeInstallation.isInsideManagedDirectory")(
    function* (candidatePath: string) {
      const realCandidate = yield* fs.realPath(candidatePath).pipe(Effect.option);
      const realManaged = yield* fs.realPath(managedDirectory).pipe(Effect.option);
      const target = Option.getOrElse(realCandidate, () => path.resolve(candidatePath));
      const root = Option.getOrElse(realManaged, () => path.resolve(managedDirectory));
      return target === root || target.startsWith(`${root}${path.sep}`);
    },
  );

  const probeCandidate = Effect.fn("OpenCodeInstallation.probeCandidate")(function* (
    candidatePath: string,
    source: OpenCodeExecutableSource,
    managedVersionDirectory: string | null,
    probeEnv: NodeJS.ProcessEnv | undefined,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    const probed = yield* probeBinary(candidatePath, probeEnv).pipe(Effect.option);
    if (Option.isNone(probed)) return null;
    if (!(yield* isSupported(probed.value.version))) return null;
    return {
      executablePath: candidatePath,
      source,
      version: probed.value.version,
      generation: probed.value.generation,
      managedVersionDirectory,
    };
  });

  /** 1) Configured explicit binaryPath override. */
  const resolveConfigured = Effect.fn("OpenCodeInstallation.resolveConfigured")(function* (
    binaryPath: string | undefined,
    probeEnv: NodeJS.ProcessEnv,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    if (!isExplicitOpenCodeBinaryPath(binaryPath)) return null;
    const expanded = expandHomePath(binaryPath!.trim(), homeDirectory);
    const resolved =
      expanded.includes("/") || expanded.includes("\\")
        ? expanded
        : yield* resolveCommandPath(expanded, { env: probeEnv }).pipe(
            Effect.provideService(HostProcess.Platform, platform),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          );
    if (resolved === null) return null;
    return yield* probeCandidate(resolved, "configured", null, probeEnv);
  });

  /** 2) Existing OpenCode install on PATH (never replaced). */
  const resolveOnPath = Effect.fn("OpenCodeInstallation.resolveOnPath")(function* (
    probeEnv: NodeJS.ProcessEnv,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    const found = yield* resolveCommandPath("opencode", { env: probeEnv }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (found === null) return null;
    if (yield* isInsideManagedDirectory(found)) return null;
    return yield* probeCandidate(found, "path", null, probeEnv);
  });

  /** 3) Bundled binary in packaged resources (verified before execution when a .sha256 sidecar is present). */
  const resolveBundled = Effect.fn("OpenCodeInstallation.resolveBundled")(function* (
    probeEnv: NodeJS.ProcessEnv,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    const bundledDir = resolveBundledOpenCodeDirectory(probeEnv, options.bundledDirectory);
    if (bundledDir === null) return null;
    const candidatePaths = [
      path.join(bundledDir, executableName),
      path.join(bundledDir, "bin", executableName),
    ];
    for (const candidatePath of candidatePaths) {
      if (!(yield* isExecutableFile(candidatePath))) continue;
      // If a .sha256 sidecar exists alongside the bundled binary, verify it before execution.
      const shaSidecarPath = `${candidatePath}.sha256`;
      if (yield* fs.exists(shaSidecarPath).pipe(Effect.orElseSucceed(() => false))) {
        const sidecarText = yield* fs
          .readFileString(shaSidecarPath)
          .pipe(Effect.orElseSucceed(() => ""));
        const expectedSha = parseOpenCodeSha256Sidecar(sidecarText);
        if (expectedSha === null) {
          // Malformed checksum sidecar: never execute an unverified binary.
          continue;
        }
        const bytes = yield* fs.readFile(candidatePath).pipe(Effect.option);
        if (Option.isNone(bytes) || !verifyBytesSha256(bytes.value, expectedSha)) {
          continue;
        }
      }
      const detected = yield* probeCandidate(candidatePath, "bundled", null, probeEnv);
      if (detected !== null) return detected;
    }
    return null;
  });

  /** Locate executable inside an extracted/installed release directory. */
  const findExecutableInReleaseDir = Effect.fn("OpenCodeInstallation.findExecutableInReleaseDir")(
    function* (directory: string, expectedEntrypoint?: string) {
      const candidates = [
        ...(expectedEntrypoint ? [path.join(directory, expectedEntrypoint)] : []),
        path.join(directory, executableName),
        path.join(directory, "bin", executableName),
      ];
      for (const candidate of candidates) {
        if (yield* isExecutableFile(candidate)) return candidate;
      }
      return null;
    },
  );

  /** 4) Managed install in Von's tools/opencode directory. */
  const resolveManaged = Effect.fn("OpenCodeInstallation.resolveManaged")(function* (
    probeEnv: NodeJS.ProcessEnv,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    if (!(yield* fs.exists(activePath).pipe(Effect.orElseSucceed(() => false)))) return null;
    const active = yield* readRecord(activePath, decodeActiveRelease).pipe(Effect.option);
    if (Option.isNone(active)) return null;
    const directory = path.join(managedDirectory, active.value.version);
    const record = yield* readRecord(
      path.join(directory, ".install-complete.json"),
      decodeInstalledRelease,
    ).pipe(Effect.option);
    if (Option.isNone(record) || record.value.version !== active.value.version) return null;
    const executablePath = yield* findExecutableInReleaseDir(directory, record.value.entrypoint);
    if (executablePath === null) return null;
    return yield* probeCandidate(executablePath, "managed", directory, probeEnv);
  });

  /** Strict detection order: configured -> PATH -> bundled -> managed. */
  const detectInOrder = Effect.fn("OpenCodeInstallation.detectInOrder")(function* (
    binaryPath?: string,
    processEnv?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<OpenCodeExecutable | null> {
    const probeEnv = processEnv ?? environment;
    const configured = yield* resolveConfigured(binaryPath, probeEnv);
    if (configured !== null) return configured;

    const onPath = yield* resolveOnPath(probeEnv);
    if (onPath !== null) return onPath;

    const bundled = yield* resolveBundled(probeEnv);
    if (bundled !== null) return bundled;

    return yield* resolveManaged(probeEnv);
  });

  const resolve = Effect.fn("OpenCodeInstallation.resolve")(function* (
    binaryPath?: string,
    processEnv?: NodeJS.ProcessEnv,
  ) {
    const detected = yield* detectInOrder(binaryPath, processEnv);
    if (detected !== null) return detected;
    return yield* installationError(
      "resolve",
      "OpenCode is not installed. Von will install it automatically or use your configured provider.",
    );
  });

  const tryResolve = Effect.fn("OpenCodeInstallation.tryResolve")(function* (
    binaryPath?: string,
    processEnv?: NodeJS.ProcessEnv,
  ) {
    const detected = yield* detectInOrder(binaryPath, processEnv).pipe(
      Effect.orElseSucceed(() => null),
    );
    return Option.fromNullishOr(detected);
  });

  const acquire = Effect.fn("OpenCodeInstallation.acquire")(function* (
    binaryPath?: string,
    processEnv?: NodeJS.ProcessEnv,
  ) {
    return yield* Effect.acquireRelease(
      gate.withPermit(
        resolve(binaryPath, processEnv).pipe(
          Effect.tap((executable) =>
            Effect.sync(() => {
              const key = executable.managedVersionDirectory ?? executable.executablePath;
              leases.set(key, (leases.get(key) ?? 0) + 1);
            }),
          ),
        ),
      ),
      (executable) =>
        Effect.sync(() => {
          const key = executable.managedVersionDirectory ?? executable.executablePath;
          const remaining = (leases.get(key) ?? 1) - 1;
          if (remaining > 0) leases.set(key, remaining);
          else leases.delete(key);
        }),
    );
  });

  const runCommand = Effect.fn("OpenCodeInstallation.runCommand")(function* (
    command: string,
    args: ReadonlyArray<string>,
  ) {
    const resolved = yield* resolveSpawnCommand(command, args).pipe(
      Effect.provideService(HostProcess.Platform, platform),
    );
    const child = yield* spawner.spawn(
      ChildProcess.make(resolved.command, resolved.args, { shell: resolved.shell }),
    );
    const [output, , exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.runDrain),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (exitCode !== 0) {
      return yield* installationError(
        "extract",
        "Could not unpack the downloaded OpenCode archive.",
      );
    }
    return output;
  }, Effect.scoped);

  const lookupUpstream = Effect.gen(function* () {
    if (!targetInfo) return null;
    const latestUrl = options.latestReleaseUrl ?? UPSTREAM_LATEST_URL;
    const latestResponse = yield* http
      .execute(
        HttpClientRequest.get(latestUrl).pipe(
          HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
          HttpClientRequest.setHeader("user-agent", "deck-code"),
        ),
      )
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const latest = yield* latestResponse.json.pipe(Effect.flatMap(decodeGithubLatest));
    const version = latest.tag_name.replace(/^v/u, "");
    yield* decodeVersion(version);
    if (!(yield* isSupported(version))) return null;

    const baseUrl = (options.releasesBaseUrl ?? UPSTREAM_RELEASES_URL).replace(/\/+$/u, "");
    const checksumsText = yield* http
      .execute(HttpClientRequest.get(`${baseUrl}/v${version}/SHA256SUMS`))
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
      );
    return buildOpenCodeUpstreamReleaseAsset({
      version,
      target: targetInfo.target,
      archiveExt: targetInfo.archiveExt,
      checksumsText,
      releasesBaseUrl: baseUrl,
    });
  });

  const checkForUpdate = updateCheckGate
    .withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (upstreamCheckedAt === null || now - upstreamCheckedAt >= UPDATE_CHECK_INTERVAL_MS) {
          upstreamCheckedAt = now;
          upstream = yield* lookupUpstream.pipe(
            Effect.timeout(UPDATE_CHECK_TIMEOUT),
            Effect.orElseSucceed(() => upstream),
          );
        }
        yield* SubscriptionRef.update(state, (current) =>
          isRunning(current) ? current : { ...current, ...offer(managedVersion(current)) },
        );
      }),
    )
    .pipe(Effect.ignore);

  const reuseExistingOrBundled = Effect.fn("OpenCodeInstallation.reuseExistingOrBundled")(
    function* (binaryPath?: string, processEnv?: NodeJS.ProcessEnv) {
      const probeEnv = processEnv ?? environment;
      const configured = yield* resolveConfigured(binaryPath, probeEnv);
      const existing =
        configured ?? (yield* resolveOnPath(probeEnv)) ?? (yield* resolveBundled(probeEnv));
      if (existing === null) return null;
      yield* SubscriptionRef.update(
        state,
        (current) =>
          ({
            ...current,
            phase: "succeeded",
            source: installStateSourceFor(existing.source),
            operationId: null,
            installedVersion: existing.version,
            executablePath: existing.executablePath,
            downloadedBytes: 0,
            totalBytes: null,
            message: null,
          }) satisfies ProviderInstallState,
      );
      return existing;
    },
  );

  const pruneInactiveReleases = Effect.gen(function* () {
    const active = yield* readRecord(activePath, decodeActiveRelease);
    for (const entry of yield* fs.readDirectory(managedDirectory)) {
      if (
        entry === active.version ||
        Option.isNone(yield* decodeVersion(entry).pipe(Effect.option))
      ) {
        continue;
      }
      const directory = path.join(managedDirectory, entry);
      if (leases.has(directory)) continue;
      yield* fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore);
    }
  }).pipe(
    gate.withPermitsIfAvailable(1),
    Effect.ignore,
    Effect.withSpan("OpenCodeInstallation.pruneInactiveReleases"),
  );

  const installRelease = Effect.fn("OpenCodeInstallation.installRelease")(
    function* (release: OpenCodeReleaseAsset) {
      // Never execute or extract an unverified binary: require a valid SHA-256 digest upfront.
      if (!isValidSha256Hex(release.sha256)) {
        return yield* installationError(
          "verify",
          "The OpenCode release is missing a valid SHA-256 checksum. Nothing was installed.",
        );
      }
      const expectedSha256 = release.sha256.trim().toLowerCase();
      yield* decodeVersion(release.version);
      yield* fs.makeDirectory(managedDirectory, { recursive: true });
      yield* SubscriptionRef.update(state, (current) => ({ ...current, canRemove: true }));

      const destination = path.join(managedDirectory, release.version);
      const activate = Effect.fn("OpenCodeInstallation.activate")(
        function* (executable: OpenCodeExecutable) {
          const temporary = yield* fs.makeTempDirectoryScoped({
            directory: managedDirectory,
            prefix: ".active-",
          });
          const pointer = path.join(temporary, "active.json");
          yield* fs.writeFileString(pointer, yield* encodeActive({ version: release.version }), {
            mode: 0o600,
            flag: "wx",
          });
          yield* fs.rename(pointer, activePath);
          yield* pruneInactiveReleases;
          yield* SubscriptionRef.update(
            state,
            (current) =>
              ({
                ...current,
                ...offer(release.version),
                phase: "succeeded",
                source: "managed",
                installedVersion: release.version,
                executablePath: executable.executablePath,
                message: null,
              }) satisfies ProviderInstallState,
          );
        },
        Effect.scoped,
        Effect.uninterruptible,
      );

      if (yield* fs.exists(destination)) {
        const existingRecord = yield* readRecord(
          path.join(destination, ".install-complete.json"),
          decodeInstalledRelease,
        ).pipe(Effect.option);
        if (
          Option.isSome(existingRecord) &&
          existingRecord.value.sha256.toLowerCase() === expectedSha256 &&
          existingRecord.value.target === release.target
        ) {
          const existingBin = yield* findExecutableInReleaseDir(
            destination,
            existingRecord.value.entrypoint,
          );
          if (existingBin !== null) {
            const probed = yield* probeCandidate(existingBin, "managed", destination, environment);
            if (probed !== null) {
              yield* activate(probed);
              return;
            }
          }
        }
        return yield* installationError(
          "verify",
          "The existing managed OpenCode release differs from the verified checksum. Remove it and reinstall.",
        );
      }

      const staging = yield* fs.makeTempDirectoryScoped({
        directory: managedDirectory,
        prefix: ".install-",
      });
      const archiveExt = release.assetName.endsWith(".zip") ? ".zip" : ".tar.gz";
      const archivePath = path.join(staging, `download${archiveExt}`);
      const runtimeDir = path.join(staging, "runtime");
      yield* fs.makeDirectory(runtimeDir);

      const hash = NodeCrypto.createHash("sha256");
      const maxArchiveBytes = release.archiveBytes ?? UPSTREAM_MAX_ARCHIVE_BYTES;
      let downloadedBytes = 0;
      let lastProgressAt = yield* Clock.currentTimeMillis;

      const response = yield* http
        .execute(HttpClientRequest.get(release.url))
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));

      yield* response.stream.pipe(
        Stream.tap((chunk) =>
          Effect.gen(function* () {
            downloadedBytes += chunk.byteLength;
            if (downloadedBytes > maxArchiveBytes) {
              return yield* installationError(
                "download",
                "The OpenCode download exceeded the expected release size.",
              );
            }
            hash.update(chunk);
            const now = yield* Clock.currentTimeMillis;
            if (now - lastProgressAt >= 250 || downloadedBytes === release.archiveBytes) {
              lastProgressAt = now;
              yield* SubscriptionRef.update(state, (current) => ({ ...current, downloadedBytes }));
            }
          }),
        ),
        Stream.run(fs.sink(archivePath, { flag: "wx", mode: 0o600 })),
        Effect.timeout("15 minutes"),
        Effect.catchTags({
          TimeoutError: (cause) =>
            installationError(
              "download",
              "The OpenCode download timed out. Retry installation.",
              cause,
            ),
        }),
      );

      const actualSha256 = hash.digest("hex").toLowerCase();
      if (
        (release.archiveBytes !== null && downloadedBytes !== release.archiveBytes) ||
        actualSha256 !== expectedSha256
      ) {
        return yield* installationError(
          "verify",
          "The OpenCode download failed its SHA-256 verification. Nothing was installed.",
        );
      }

      yield* SubscriptionRef.update(
        state,
        (current) =>
          ({
            ...current,
            phase: "extracting",
            message: "Extracting OpenCode.",
          }) satisfies ProviderInstallState,
      );

      const tarCommand = cliArchiveTarCommand(platform, environment);
      const listFlags = archiveExt === ".zip" ? ["-tf", archivePath] : ["-tzf", archivePath];
      const verboseFlags = archiveExt === ".zip" ? ["-tvf", archivePath] : ["-tvzf", archivePath];
      const extractFlags =
        archiveExt === ".zip"
          ? ["-xf", archivePath, "-C", runtimeDir]
          : ["-xzf", archivePath, "-C", runtimeDir];

      const entries = (yield* runCommand(tarCommand, listFlags)).trim().split(/\r?\n/u);
      const types = (yield* runCommand(tarCommand, verboseFlags)).trim().split(/\r?\n/u);
      if (
        entries.length === 0 ||
        entries.length > 10000 ||
        entries.length !== types.length ||
        types.some((line) => !["-", "d"].includes(line[0] ?? "")) ||
        entries.some((entry) => {
          const normalized = entry.replace(/\/$/u, "");
          const parts = normalized.split("/");
          return (
            !entry ||
            entry.includes("\\") ||
            entry.startsWith("/") ||
            parts.some((part) => part === ".." || part === "." || part === "" || part.includes(":"))
          );
        })
      ) {
        return yield* installationError(
          "extract",
          "The OpenCode archive contains unsafe entries. Nothing was installed.",
        );
      }

      yield* runCommand(tarCommand, extractFlags);

      yield* SubscriptionRef.update(
        state,
        (current) =>
          ({
            ...current,
            phase: "verifying",
            message: "Checking OpenCode.",
          }) satisfies ProviderInstallState,
      );

      const stagedExecutablePath = yield* findExecutableInReleaseDir(runtimeDir);
      if (stagedExecutablePath === null) {
        return yield* installationError(
          "verify",
          "The downloaded OpenCode archive did not contain an executable binary.",
        );
      }
      if (platform !== "win32") {
        yield* fs.chmod(stagedExecutablePath, 0o755).pipe(Effect.ignore);
      }

      const probed = yield* probeBinary(stagedExecutablePath, environment).pipe(
        Effect.mapError((cause) =>
          installationError("verify", "The downloaded OpenCode binary failed verification.", cause),
        ),
      );

      const entrypoint = path.relative(runtimeDir, stagedExecutablePath).replaceAll("\\", "/");
      yield* fs.writeFileString(
        path.join(runtimeDir, ".install-complete.json"),
        yield* encodeRecord({
          version: release.version,
          target: release.target,
          sha256: expectedSha256,
          entrypoint,
        }),
        { flag: "wx", mode: 0o600 },
      );

      const renameRuntime = fs.rename(runtimeDir, destination);
      yield* platform === "win32"
        ? renameRuntime.pipe(Effect.retry({ times: 10, schedule: Schedule.spaced("100 millis") }))
        : renameRuntime;

      const finalExecutablePath = path.join(destination, entrypoint);
      yield* activate({
        executablePath: finalExecutablePath,
        source: "managed",
        version: probed.version,
        generation: probed.generation,
        managedVersionDirectory: destination,
      });
    },
    Effect.scoped,
    Effect.catchTags({
      HttpClientError: (cause) => {
        const httpStatus =
          cause.reason._tag === "StatusCodeError" ? cause.reason.response.status : undefined;
        return new OpenCodeInstallationError({
          operation: "download",
          detail:
            httpStatus === undefined
              ? "The OpenCode download was interrupted. Check your internet connection."
              : `The OpenCode download server returned HTTP ${httpStatus}.`,
          cause,
        });
      },
    }),
    Effect.mapError(
      wrapFailure(
        "install",
        "Could not install OpenCode. Von will fall back to your configured provider.",
      ),
    ),
  );

  const start = gate
    .withPermit(
      Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (isRunning(current)) return current;
        // Existing PATH or bundled install is never replaced and skips the network.
        if ((yield* reuseExistingOrBundled()) !== null) {
          return yield* SubscriptionRef.get(state);
        }

        if (pinnedAsset === null && upstream === null) {
          upstream = yield* lookupUpstream.pipe(
            Effect.timeout(UPDATE_CHECK_TIMEOUT),
            Effect.orElseSucceed(() => null),
          );
        }

        const installedVersion = managedVersion(current);
        const release = selectManagedRelease(installedVersion, pinnedAsset, upstream);
        if (!release) {
          if (installedVersion !== null) {
            const existingManaged = yield* resolveManaged(environment);
            if (existingManaged !== null) {
              const ready: ProviderInstallState = {
                ...current,
                phase: "succeeded",
                source: "managed",
                installedVersion: existingManaged.version,
                executablePath: existingManaged.executablePath,
                message: null,
              };
              yield* SubscriptionRef.set(state, ready);
              return ready;
            }
          }
          return yield* installationError(
            "start",
            `OpenCode does not publish a verified runtime for ${platform}-${arch} or could not be reached.`,
          );
        }

        const operationId = yield* random.uuidV4();
        const next: ProviderInstallState = {
          ...current,
          operationId,
          phase: "downloading",
          downloadedBytes: 0,
          version: release.version,
          totalBytes: release.archiveBytes,
          message: "Downloading OpenCode.",
        };
        yield* SubscriptionRef.set(state, next);

        const work = installRelease(release).pipe(
          Effect.onExit((exit) =>
            Exit.isFailure(exit)
              ? SubscriptionRef.update(state, (value) => {
                  if (value.operationId !== operationId || value.phase === "succeeded") {
                    return value;
                  }
                  const error = Cause.findErrorOption(exit.cause);
                  const cancelled = Cause.hasInterruptsOnly(exit.cause);
                  return {
                    ...value,
                    phase: cancelled ? "cancelled" : "failed",
                    message: cancelled
                      ? "Installation cancelled. The previous runtime is unchanged."
                      : Option.isSome(error)
                        ? error.value.detail
                        : "Could not finish the OpenCode installation.",
                  } satisfies ProviderInstallState;
                })
              : Effect.void,
          ),
          Effect.ignoreCause,
          Effect.ensuring(
            Effect.sync(() => {
              if (running?.operationId === operationId) running = undefined;
            }),
          ),
        );
        const fiber = yield* Effect.forkIn(Effect.interruptible(work), serviceScope);
        running = { operationId, fiber };
        return next;
      }).pipe(Effect.uninterruptible),
    )
    .pipe(Effect.mapError(wrapFailure("start", "Could not start the OpenCode installation.")));

  const ensureAvailable = Effect.fn("OpenCodeInstallation.ensureAvailable")(function* (
    binaryPath?: string,
    processEnv?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<Option.Option<OpenCodeExecutable>> {
    const existing = yield* detectInOrder(binaryPath, processEnv).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (existing !== null) {
      if (existing.source !== "managed") {
        yield* reuseExistingOrBundled(binaryPath, processEnv).pipe(Effect.ignore);
      }
      return Option.some(existing);
    }

    // Attempt managed install once; never throw a dead end on failure.
    const started = yield* start.pipe(Effect.option);
    if (Option.isNone(started)) {
      yield* SubscriptionRef.update(state, (current): ProviderInstallState =>
        current.phase === "succeeded"
          ? current
          : {
              ...current,
              phase: "failed",
              message: "OpenCode could not be provisioned automatically.",
            },
      );
      return Option.none();
    }

    if (started.value.phase === "succeeded") {
      return yield* tryResolve(binaryPath, processEnv);
    }

    const opId = started.value.operationId;
    if (opId !== null) {
      yield* SubscriptionRef.changes(state).pipe(
        Stream.filter(
          (next) =>
            next.operationId !== opId ||
            next.phase === "succeeded" ||
            next.phase === "failed" ||
            next.phase === "cancelled",
        ),
        Stream.runHead,
        Effect.ignore,
      );
    }

    return yield* tryResolve(binaryPath, processEnv);
  });

  const cancel = Effect.fn("OpenCodeInstallation.cancel")(function* (operationId: string) {
    return yield* gate.withPermit(
      Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (current.operationId !== operationId) {
          return yield* installationError(
            "cancel",
            "This installation is no longer current. Refresh its status before cancelling.",
          );
        }
        if (running?.operationId === operationId && isRunning(current)) {
          yield* Fiber.interrupt(running.fiber);
        }
        return yield* SubscriptionRef.get(state);
      }),
    );
  });

  const remove = Effect.fn("OpenCodeInstallation.remove")(
    function* (protectedBinaryPaths: ReadonlyArray<string> = []) {
      yield* gate.withPermit(
        Effect.gen(function* () {
          if (isRunning(yield* SubscriptionRef.get(state)) || leases.size > 0) {
            return yield* installationError(
              "remove",
              "Stop active OpenCode sessions before removing its managed runtime.",
            );
          }
          const realManaged = yield* fs.realPath(managedDirectory).pipe(Effect.option);
          if (Option.isSome(realManaged)) {
            for (const binary of protectedBinaryPaths) {
              const resolved = yield* fs.realPath(binary).pipe(Effect.option);
              const candidate = Option.getOrElse(resolved, () => path.resolve(binary));
              if (candidate.startsWith(`${realManaged.value}${path.sep}`)) {
                return yield* installationError(
                  "remove",
                  "A provider instance uses a custom path inside managed OpenCode. Clear that path before removing it.",
                );
              }
            }
          }
          yield* fs.remove(managedDirectory, { recursive: true, force: true });
          yield* SubscriptionRef.update(
            state,
            (current) =>
              ({
                ...current,
                ...offer(null),
                operationId: null,
                phase: "idle",
                downloadedBytes: 0,
                installedVersion: null,
                executablePath: null,
                source: null,
                canRemove: false,
                message: null,
              }) satisfies ProviderInstallState,
          );
          yield* reuseExistingOrBundled();
        }).pipe(Effect.uninterruptible),
      );
    },
    Effect.mapError(
      wrapFailure(
        "remove",
        "Could not remove the managed OpenCode runtime. Check for open processes and try again.",
      ),
    ),
  );

  // Startup initialization: clean stale staging dirs, adopt existing PATH/bundled/managed install,
  // or kick off install-time provisioning once in the background (not on the first message).
  yield* Effect.gen(function* () {
    let canRemove = false;
    if (yield* fs.exists(managedDirectory)) {
      const entries = yield* fs
        .readDirectory(managedDirectory)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const now = yield* Clock.currentTimeMillis;
      for (const entry of entries) {
        if (!entry.startsWith(".install-") && !entry.startsWith(".active-")) continue;
        const target = path.join(managedDirectory, entry);
        const info = yield* fs.stat(target).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        const modifiedAt = Option.match(info.value.mtime, {
          onNone: () => now,
          onSome: (date) => date.getTime(),
        });
        if (now - modifiedAt < STAGING_STALE_AFTER_MS) continue;
        yield* fs.remove(target, { recursive: true, force: true }).pipe(Effect.ignore);
      }
      const remaining = yield* fs.readDirectory(managedDirectory).pipe(Effect.option);
      canRemove = Option.isNone(remaining) || remaining.value.length > 0;
    }
    yield* SubscriptionRef.update(state, (current) => ({ ...current, canRemove }));

    if ((yield* reuseExistingOrBundled()) !== null) return;

    const managed = yield* resolveManaged(environment);
    if (managed !== null) {
      yield* SubscriptionRef.update(
        state,
        (current) =>
          ({
            ...current,
            ...offer(managed.version),
            phase: "succeeded",
            installedVersion: managed.version,
            executablePath: managed.executablePath,
            source: "managed",
            message: null,
          }) satisfies ProviderInstallState,
      );
      if (pinnedAsset && compareSemverVersions(managed.version, pinnedAsset.version) < 0) {
        yield* start.pipe(Effect.ignore);
      }
      return;
    }

    if (!options.skipStartupProvision) {
      // Download once at install/startup time, never blocking server boot and never throwing a dead end.
      yield* start.pipe(Effect.ignore, Effect.forkIn(serviceScope));
    }
  }).pipe(Effect.ignore);

  if (!isRunning(yield* SubscriptionRef.get(state))) {
    yield* pruneInactiveReleases;
  }

  return OpenCodeInstallation.of({
    managedDirectory,
    resolve,
    tryResolve,
    acquire,
    ensureAvailable,
    compatibility,
    start,
    cancel,
    state: SubscriptionRef.get(state),
    changes: SubscriptionRef.changes(state),
    checkForUpdate,
    remove,
  });
});

/**
 * Lightweight detection helper for driver construction: resolves an OpenCode executable in strict
 * precedence order (configured binaryPath -> PATH -> bundled resource -> managed install) without
 * replacing an existing install or throwing a dead end when none is present.
 */
export const detectOpenCodeBinaryPath = Effect.fn("OpenCodeInstallation.detectOpenCodeBinaryPath")(
  function* (input: {
    readonly binaryPath?: string;
    readonly environment?: NodeJS.ProcessEnv;
    readonly bundledDirectory?: string | null;
  }) {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const hostEnv = yield* HostProcess.Environment;
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const openCodeRuntime = yield* OpenCodeRuntime.OpenCodeRuntime;
    const probeEnv = input.environment ?? hostEnv;
    const managedDirectory = path.join(config.baseDir, "tools", "opencode");
    const activePath = path.join(managedDirectory, "active.json");
    const executableName = openCodeExecutableName(platform);

    const probe = (
      candidatePath: string,
      source: OpenCodeExecutableSource,
      managedVersionDirectory: string | null,
    ) =>
      probeOpenCodeBinary(candidatePath, probeEnv).pipe(
        Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
        Effect.map((probed): OpenCodeExecutable => ({
          executablePath: candidatePath,
          source,
          version: probed.version,
          generation: probed.generation,
          managedVersionDirectory,
        })),
        Effect.orElseSucceed(() => null),
      );

    // 1. Configured explicit binaryPath
    if (isExplicitOpenCodeBinaryPath(input.binaryPath)) {
      const expanded = expandHomePath(input.binaryPath!.trim(), homeDirectory);
      const resolved =
        expanded.includes("/") || expanded.includes("\\")
          ? expanded
          : yield* resolveCommandPath(expanded, { env: probeEnv }).pipe(
              Effect.provideService(HostProcess.Platform, platform),
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
            );
      if (resolved !== null) {
        const detected = yield* probe(resolved, "configured", null);
        if (detected !== null) return Option.some(detected);
      }
    }

    // 2. PATH (skipping managed dir so managed never masquerades as PATH)
    const onPath = yield* resolveCommandPath("opencode", { env: probeEnv }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (onPath !== null) {
      const realManaged = yield* fs.realPath(managedDirectory).pipe(Effect.option);
      const realFound = yield* fs.realPath(onPath).pipe(Effect.option);
      const root = Option.getOrElse(realManaged, () => path.resolve(managedDirectory));
      const target = Option.getOrElse(realFound, () => path.resolve(onPath));
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        const detected = yield* probe(onPath, "path", null);
        if (detected !== null) return Option.some(detected);
      }
    }

    // 3. Bundled resource (verify .sha256 sidecar when present before execution)
    const bundledFromConfig = yield* Config.String(BUNDLED_OPENCODE_DIR_ENV).pipe(
      Config.withDefault(""),
      Effect.orDie,
    );
    const bundledDir = resolveBundledOpenCodeDirectory(
      probeEnv,
      input.bundledDirectory ?? (bundledFromConfig.trim() || null),
    );
    if (bundledDir !== null) {
      for (const candidate of [
        path.join(bundledDir, executableName),
        path.join(bundledDir, "bin", executableName),
      ]) {
        const info = yield* fs.stat(candidate).pipe(Effect.option);
        if (
          Option.isNone(info) ||
          info.value.type !== "File" ||
          Number(info.value.size) === 0 ||
          (platform !== "win32" && (info.value.mode & 0o111) === 0)
        ) {
          continue;
        }
        const shaPath = `${candidate}.sha256`;
        if (yield* fs.exists(shaPath).pipe(Effect.orElseSucceed(() => false))) {
          const sidecar = yield* fs.readFileString(shaPath).pipe(Effect.orElseSucceed(() => ""));
          const expected = parseOpenCodeSha256Sidecar(sidecar);
          if (expected === null) continue;
          const bytes = yield* fs.readFile(candidate).pipe(Effect.option);
          if (Option.isNone(bytes) || !verifyBytesSha256(bytes.value, expected)) continue;
        }
        const detected = yield* probe(candidate, "bundled", null);
        if (detected !== null) return Option.some(detected);
      }
    }

    // 4. Managed install location
    if (yield* fs.exists(activePath).pipe(Effect.orElseSucceed(() => false))) {
      const activeRaw = yield* fs.readFileString(activePath).pipe(Effect.option);
      const active = Option.isSome(activeRaw)
        ? yield* decodeActiveRelease(activeRaw.value).pipe(Effect.option)
        : Option.none();
      if (Option.isSome(active)) {
        const versionDir = path.join(managedDirectory, active.value.version);
        const recordRaw = yield* fs
          .readFileString(path.join(versionDir, ".install-complete.json"))
          .pipe(Effect.option);
        const record = Option.isSome(recordRaw)
          ? yield* decodeInstalledRelease(recordRaw.value).pipe(Effect.option)
          : Option.none();
        if (Option.isSome(record) && record.value.version === active.value.version) {
          const candidate = path.join(versionDir, record.value.entrypoint);
          const detected = yield* probe(candidate, "managed", versionDir);
          if (detected !== null) return Option.some(detected);
        }
      }
    }

    return Option.none();
  },
);
