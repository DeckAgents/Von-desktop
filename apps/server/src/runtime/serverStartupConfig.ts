import * as NetService from "@deckcode/shared/Net";
import { isWildcardHost, normalizeHostname } from "@deckcode/shared/hostClassification";
import {
  OtlpHeadersFromString,
  OtlpProtocol,
  type SignalExport,
} from "@deckcode/shared/observability";
import * as OtelEnvironment from "@deckcode/shared/otelEnvironment";
import { parsePersistedServerObservabilitySettings } from "@deckcode/shared/serverSettings";
import { DesktopBackendBootstrap } from "@deckcode/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { readBootstrapEnvelope } from "../bootstrap.ts";
import { resolveServiceLauncherMode } from "../cloud/serviceLauncherClient.ts";
import * as ServerConfig from "../config.ts";
import { expandHomePath, resolveBaseDir } from "./os-jank.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "./serverRuntimeState.ts";
import { isServerOwnershipHeld } from "./serverOwnership.ts";
import type { AutomaticPortSelectionError } from "../http/automaticPort.ts";

export class ServerAlreadyRunningError extends Schema.TaggedError<ServerAlreadyRunningError>()(
  "ServerAlreadyRunningError",
  {
    message: Schema.String,
  },
) {}

export const traceFileConfig = Config.String("DECKCODE_TRACE_FILE").pipe(
  Config.option,
  Config.map(Option.getOrUndefined),
);
export const traceMaxFilesConfig = Config.Int("DECKCODE_TRACE_MAX_FILES").pipe(
  Config.withDefault(10),
);

const EnvServerConfig = Config.all({
  logLevel: Config.LogLevel("DECKCODE_LOG_LEVEL").pipe(Config.withDefault("Info")),
  traceMinLevel: Config.LogLevel("DECKCODE_TRACE_MIN_LEVEL").pipe(Config.withDefault("Info")),
  traceTimingEnabled: Config.Boolean("DECKCODE_TRACE_TIMING_ENABLED").pipe(
    Config.withDefault(true),
  ),
  traceFile: traceFileConfig,
  traceMaxBytes: Config.Int("DECKCODE_TRACE_MAX_BYTES").pipe(Config.withDefault(10 * 1024 * 1024)),
  traceMaxFiles: traceMaxFilesConfig,
  traceBatchWindowMs: Config.Int("DECKCODE_TRACE_BATCH_WINDOW_MS").pipe(Config.withDefault(1_000)),
  otlpTracesUrl: Config.String("DECKCODE_OTLP_TRACES_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpMetricsUrl: Config.String("DECKCODE_OTLP_METRICS_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpLogsUrl: Config.String("DECKCODE_OTLP_LOGS_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpExportIntervalMs: Config.Int("DECKCODE_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "DECKCODE_OTLP_HEADERS").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpProtocol: Config.schema(OtlpProtocol, "DECKCODE_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  mode: Config.schema(ServerConfig.RuntimeMode, "DECKCODE_MODE").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  port: Config.Port("DECKCODE_PORT").pipe(Config.option, Config.map(Option.getOrUndefined)),
  host: Config.String("DECKCODE_HOST").pipe(Config.option, Config.map(Option.getOrUndefined)),
  deckHome: Config.String("DECKCODE_HOME").pipe(Config.option, Config.map(Option.getOrUndefined)),
  devUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option, Config.map(Option.getOrUndefined)),
  devAllowedOrigins: Config.String("DECKCODE_DEV_ALLOWED_ORIGINS").pipe(
    Config.withDefault(""),
    Config.map((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  ),
  noBrowser: Config.Boolean("DECKCODE_NO_BROWSER").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  bootstrapFd: Config.Int("DECKCODE_BOOTSTRAP_FD").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  autoBootstrapProjectFromCwd: Config.Boolean("DECKCODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  logWebSocketEvents: Config.Boolean("DECKCODE_LOG_WS_EVENTS").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  tailscaleServeEnabled: Config.Boolean("DECKCODE_TAILSCALE_SERVE").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  tailscaleServePort: Config.Port("DECKCODE_TAILSCALE_SERVE_PORT").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  lan: Config.Boolean("DECKCODE_LAN").pipe(Config.option, Config.map(Option.getOrUndefined)),
});

const DevAuthTokenConfig = Config.Redacted("DECKCODE_DEV_AUTH_TOKEN").pipe(
  Config.map((token) => Redacted.make(Redacted.value(token).trim())),
  Config.mapEffect((token) =>
    Redacted.value(token).length === 0 || Redacted.value(token).length >= 32
      ? Effect.succeed(token)
      : Effect.fail(
          new Config.ConfigError(
            new Schema.SchemaError(
              new SchemaIssue.InvalidValue({
                message: "DECKCODE_DEV_AUTH_TOKEN must contain at least 32 characters.",
              }),
            ),
          ),
        ),
  ),
  Config.option,
  Config.map(Option.filter((token) => Redacted.value(token).length > 0)),
  Config.map(Option.getOrUndefined),
);

export interface ServerStartupFlags {
  readonly mode?: Option.Option<ServerConfig.RuntimeMode>;
  readonly port?: Option.Option<number>;
  readonly host?: Option.Option<string>;
  readonly baseDir?: Option.Option<string>;
  readonly cwd?: Option.Option<string>;
  readonly devUrl?: Option.Option<URL>;
  readonly noBrowser?: Option.Option<boolean>;
  readonly bootstrapFd?: Option.Option<number>;
  readonly autoBootstrapProjectFromCwd?: Option.Option<boolean>;
  readonly logWebSocketEvents?: Option.Option<boolean>;
  readonly tailscaleServeEnabled?: Option.Option<boolean>;
  readonly tailscaleServePort?: Option.Option<number>;
  readonly lan?: Option.Option<boolean>;
}

const isRuntimeMode = (value: string): value is ServerConfig.RuntimeMode =>
  (ServerConfig.RuntimeMode.literals as ReadonlyArray<string>).includes(value);

const parsePortArg = (raw: string): Option.Option<number> => {
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535
    ? Option.some(parsed)
    : Option.none();
};

const parseIntArg = (raw: string): Option.Option<number> => {
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) ? Option.some(parsed) : Option.none();
};

const parseUrlArg = (raw: string): Option.Option<URL> => {
  try {
    return Option.some(new URL(raw));
  } catch {
    return Option.none();
  }
};

/**
 * Lightweight argument parser for internal launchers (Electron desktop backend, WSL backend, dev-runner).
 */
export function parseServerStartupArgs(argv: ReadonlyArray<string>): ServerStartupFlags {
  let mode: Option.Option<ServerConfig.RuntimeMode> = Option.none();
  let port: Option.Option<number> = Option.none();
  let host: Option.Option<string> = Option.none();
  let baseDir: Option.Option<string> = Option.none();
  let devUrl: Option.Option<URL> = Option.none();
  let noBrowser: Option.Option<boolean> = Option.none();
  let bootstrapFd: Option.Option<number> = Option.none();
  let autoBootstrapProjectFromCwd: Option.Option<boolean> = Option.none();
  let logWebSocketEvents: Option.Option<boolean> = Option.none();
  let tailscaleServeEnabled: Option.Option<boolean> = Option.none();
  let tailscaleServePort: Option.Option<number> = Option.none();
  let lan: Option.Option<boolean> = Option.none();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    const eqIndex = token.indexOf("=");
    const name = eqIndex === -1 ? token : token.slice(0, eqIndex);
    const readValue = (): string | undefined => {
      if (eqIndex !== -1) return token.slice(eqIndex + 1);
      const next = argv[index + 1];
      if (next !== undefined) {
        index += 1;
        return next;
      }
      return undefined;
    };

    switch (name) {
      case "--mode": {
        const value = readValue();
        if (value !== undefined && isRuntimeMode(value)) mode = Option.some(value);
        break;
      }
      case "--port": {
        const value = readValue();
        if (value !== undefined) port = parsePortArg(value);
        break;
      }
      case "--host": {
        const value = readValue();
        if (value !== undefined) host = Option.some(value);
        break;
      }
      case "--base-dir": {
        const value = readValue();
        if (value !== undefined) baseDir = Option.some(value);
        break;
      }
      case "--dev-url": {
        const value = readValue();
        if (value !== undefined) devUrl = parseUrlArg(value);
        break;
      }
      case "--bootstrap-fd": {
        const value = readValue();
        if (value !== undefined) bootstrapFd = parseIntArg(value);
        break;
      }
      case "--no-browser":
        noBrowser = Option.some(true);
        break;
      case "--no-no-browser":
        noBrowser = Option.some(false);
        break;
      case "--auto-bootstrap-project-from-cwd":
        autoBootstrapProjectFromCwd = Option.some(true);
        break;
      case "--no-auto-bootstrap-project-from-cwd":
        autoBootstrapProjectFromCwd = Option.some(false);
        break;
      case "--log-websocket-events":
      case "--log-ws-events":
        logWebSocketEvents = Option.some(true);
        break;
      case "--tailscale-serve":
        tailscaleServeEnabled = Option.some(true);
        break;
      case "--tailscale-serve-port": {
        const value = readValue();
        if (value !== undefined) tailscaleServePort = parsePortArg(value);
        break;
      }
      case "--lan":
        lan = Option.some(true);
        break;
      case "--no-lan":
        lan = Option.some(false);
        break;
      default:
        break;
    }
  }

  return {
    mode,
    port,
    host,
    baseDir,
    cwd: Option.none(),
    devUrl,
    noBrowser,
    bootstrapFd,
    autoBootstrapProjectFromCwd,
    logWebSocketEvents,
    tailscaleServeEnabled,
    tailscaleServePort,
    lan,
  };
}

const resolveOptionPrecedence = <Value>(
  ...values: ReadonlyArray<Option.Option<Value>>
): Option.Option<Value> => Option.firstSomeOf(values);

const loadPersistedObservabilitySettings = Effect.fn(function* (settingsPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(settingsPath).pipe(Effect.orElseSucceed(() => false));
  if (!exists) {
    return { otlpTracesUrl: undefined, otlpMetricsUrl: undefined, otlpLogsUrl: undefined };
  }

  const raw = yield* fs.readFileString(settingsPath).pipe(Effect.orElseSucceed(() => ""));
  return parsePersistedServerObservabilitySettings(raw);
});

export const resolveServerConfig = Effect.fn("config.resolveServerConfig")(function* (
  flags: ServerStartupFlags,
  options?: {
    readonly startupPresentation?: ServerConfig.StartupPresentation;
    readonly forceAutoBootstrapProjectFromCwd?: boolean;
    readonly rejectRunningServer?: boolean;
    readonly prepareDirectories?: boolean;
    readonly selectAutomaticPort?: (
      preferred: number,
      host: string | undefined,
    ) => Effect.Effect<number, NetService.NetError | AutomaticPortSelectionError>;
  },
) {
  const { findAvailablePort } = yield* NetService.NetService;
  const selectAutomaticPort = options?.selectAutomaticPort ?? findAvailablePort;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const env = yield* EnvServerConfig;
  const normalizedFlags = {
    mode: flags.mode ?? Option.none(),
    port: flags.port ?? Option.none(),
    host: flags.host ?? Option.none(),
    baseDir: flags.baseDir ?? Option.none(),
    cwd: flags.cwd ?? Option.none(),
    devUrl: flags.devUrl ?? Option.none(),
    noBrowser: flags.noBrowser ?? Option.none(),
    bootstrapFd: flags.bootstrapFd ?? Option.none(),
    autoBootstrapProjectFromCwd: flags.autoBootstrapProjectFromCwd ?? Option.none(),
    logWebSocketEvents: flags.logWebSocketEvents ?? Option.none(),
    tailscaleServeEnabled: flags.tailscaleServeEnabled ?? Option.none(),
    tailscaleServePort: flags.tailscaleServePort ?? Option.none(),
    lan: flags.lan ?? Option.none(),
  };
  const bootstrapFd = Option.getOrUndefined(normalizedFlags.bootstrapFd) ?? env.bootstrapFd;
  const bootstrapEnvelope =
    bootstrapFd !== undefined
      ? yield* readBootstrapEnvelope(DesktopBackendBootstrap, bootstrapFd)
      : Option.none();
  const bootstrap = Option.getOrUndefined(bootstrapEnvelope);

  const mode: ServerConfig.RuntimeMode = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.mode,
      Option.fromUndefinedOr(env.mode),
      Option.fromUndefinedOr(bootstrap?.mode),
    ),
    () => "web",
  );

  const devUrl = Option.getOrElse(
    resolveOptionPrecedence(normalizedFlags.devUrl, Option.fromUndefinedOr(env.devUrl)),
    () => undefined,
  );
  const devAuthToken =
    mode === "web" && devUrl !== undefined ? yield* DevAuthTokenConfig : undefined;
  const explicitBaseDir = resolveOptionPrecedence(
    normalizedFlags.baseDir,
    Option.fromUndefinedOr(env.deckHome),
  ).pipe(Option.filter((value) => value.trim().length > 0));
  const baseDir = yield* resolveBaseDir(
    Option.getOrUndefined(
      resolveOptionPrecedence(explicitBaseDir, Option.fromUndefinedOr(bootstrap?.deckHome)),
    ),
  );
  const rawCwd = Option.getOrElse(normalizedFlags.cwd, () => process.cwd());
  const cwd = path.resolve(yield* expandHomePath(rawCwd.trim()));
  const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, devUrl, {
    baseDirIsExplicit: Option.isSome(explicitBaseDir),
  });
  if (options?.rejectRunningServer && mode === "web") {
    const runtime = yield* readPersistedServerRuntimeState(derivedPaths.serverRuntimeStatePath);
    if (
      Option.isSome(runtime) &&
      runtime.value.pid > 0 &&
      runtime.value.pid !== process.pid &&
      isProcessAlive(runtime.value.pid) &&
      (runtime.value.ownerId === undefined ||
        isServerOwnershipHeld(derivedPaths.serverRuntimeStatePath))
    ) {
      return yield* new ServerAlreadyRunningError({
        message: `A Von server is already running for ${baseDir} (pid ${runtime.value.pid}, ${runtime.value.origin}). Stop it first or set DECKCODE_HOME to a different directory.`,
      });
    }
  }
  const serverTracePath = env.traceFile ?? derivedPaths.serverTracePath;
  if (options?.prepareDirectories !== false) {
    yield* fs.makeDirectory(cwd, { recursive: true });
    yield* ServerConfig.ensureServerDirectories(derivedPaths);
    yield* fs.makeDirectory(path.dirname(serverTracePath), { recursive: true });
  }
  const persistedObservabilitySettings = yield* loadPersistedObservabilitySettings(
    derivedPaths.settingsPath,
  );
  const startupPresentation = options?.startupPresentation ?? "browser";
  const isHeadlessStartup = startupPresentation === "headless";
  const noBrowser = Option.getOrElse(
    resolveOptionPrecedence(
      isHeadlessStartup ? Option.some(true) : Option.none(),
      normalizedFlags.noBrowser,
      Option.fromUndefinedOr(env.noBrowser),
      Option.fromUndefinedOr(bootstrap?.noBrowser),
    ),
    () => mode === "desktop",
  );
  const desktopBootstrapToken = bootstrap?.desktopBootstrapToken;
  const desktopBootstrapSecret = bootstrap?.desktopBootstrapSecret;
  const desktopReadinessSecret = bootstrap?.desktopReadinessSecret;
  const shellEnvironmentPrepared = bootstrap?.shellEnvironmentPrepared;
  const desktopTelemetryFd = bootstrap?.desktopTelemetryFd;
  const desktopTelemetryControlFd = bootstrap?.desktopTelemetryControlFd;
  const desktopAppUpdate = bootstrap?.desktopAppUpdate;
  const desktopBrowserFd = bootstrap?.desktopBrowserFd;
  const desktopBrowserControlFd = bootstrap?.desktopBrowserControlFd;
  const resourceMonitorPath = bootstrap?.resourceMonitorPath;
  const autoBootstrapProjectFromCwd = Option.getOrElse(
    resolveOptionPrecedence(
      Option.fromUndefinedOr(options?.forceAutoBootstrapProjectFromCwd),
      isHeadlessStartup ? Option.some(false) : Option.none(),
      normalizedFlags.autoBootstrapProjectFromCwd,
      Option.fromUndefinedOr(env.autoBootstrapProjectFromCwd),
    ),
    () => mode === "web",
  );
  const logWebSocketEvents = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.logWebSocketEvents,
      Option.fromUndefinedOr(env.logWebSocketEvents),
    ),
    () => Boolean(devUrl),
  );
  const tailscaleServeEnabled = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.tailscaleServeEnabled,
      Option.fromUndefinedOr(env.tailscaleServeEnabled),
      Option.fromUndefinedOr(bootstrap?.tailscaleServeEnabled),
    ),
    () => false,
  );
  const tailscaleServePort = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.tailscaleServePort,
      Option.fromUndefinedOr(env.tailscaleServePort),
      Option.fromUndefinedOr(bootstrap?.tailscaleServePort),
    ),
    () => 443,
  );
  const staticDir = devUrl ? undefined : yield* ServerConfig.resolveStaticDir();
  const explicitHost = resolveOptionPrecedence(
    normalizedFlags.host,
    Option.fromUndefinedOr(env.host),
    Option.fromUndefinedOr(bootstrap?.host),
  ).pipe(Option.map((host) => (isWildcardHost(host) ? normalizeHostname(host) : host)));
  const lan = resolveOptionPrecedence(normalizedFlags.lan, Option.fromUndefinedOr(env.lan));
  const privateNetworkOnly =
    Option.isNone(explicitHost) &&
    mode === "web" &&
    (Option.isSome(lan)
      ? lan.value
      : yield* resolveServiceLauncherMode().pipe(
          Effect.map((launcher) => launcher.managed),
          Effect.orElseSucceed(() => false),
        ));
  const host = Option.getOrElse(explicitHost, () =>
    privateNetworkOnly ? "0.0.0.0" : mode === "desktop" ? "127.0.0.1" : undefined,
  );
  const port = yield* Option.match(
    resolveOptionPrecedence(
      normalizedFlags.port,
      Option.fromUndefinedOr(env.port),
      Option.fromUndefinedOr(bootstrap?.port),
    ),
    {
      onSome: (value) => Effect.succeed(value),
      onNone: () => {
        if (mode === "desktop") {
          return Effect.succeed(ServerConfig.DEFAULT_PORT);
        }
        return selectAutomaticPort(ServerConfig.DEFAULT_PORT, host);
      },
    },
  );
  const logLevel = env.logLevel;

  const otel = yield* OtelEnvironment.load;

  const signalExport: SignalExport = {
    protocol: env.otlpProtocol,
    headers: env.otlpHeaders,
    exportIntervalMs: env.otlpExportIntervalMs,
  };
  const traces = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "traces",
    { url: env.otlpTracesUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpTracesUrl,
      settingsUrl: persistedObservabilitySettings.otlpTracesUrl,
    },
  );
  const metrics = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "metrics",
    { url: env.otlpMetricsUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpMetricsUrl,
      settingsUrl: persistedObservabilitySettings.otlpMetricsUrl,
    },
  );
  const logs = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "logs",
    { url: env.otlpLogsUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpLogsUrl,
      settingsUrl: persistedObservabilitySettings.otlpLogsUrl,
    },
  );

  const config: ServerConfig.ServerConfig["Service"] = {
    logLevel,
    traceMinLevel: env.traceMinLevel,
    traceTimingEnabled: env.traceTimingEnabled,
    traceBatchWindowMs: env.traceBatchWindowMs,
    traceMaxBytes: env.traceMaxBytes,
    traceMaxFiles: env.traceMaxFiles,
    otlpTracesUrl: traces?.url,
    otlpMetricsUrl: metrics?.url,
    otlpLogsUrl: logs?.url,
    otlpTracesExport: traces?.export ?? signalExport,
    otlpMetricsExport: metrics?.export ?? signalExport,
    otlpLogsExport: logs?.export ?? signalExport,
    ...(traces !== undefined ? { otlpTracesSource: traces.source } : {}),
    ...(traces?.variable !== undefined ? { otlpTracesVariable: traces.variable } : {}),
    ...(metrics !== undefined ? { otlpMetricsSource: metrics.source } : {}),
    ...(metrics?.variable !== undefined ? { otlpMetricsVariable: metrics.variable } : {}),
    ...(logs !== undefined ? { otlpLogsSource: logs.source } : {}),
    ...(logs?.variable !== undefined ? { otlpLogsVariable: logs.variable } : {}),
    otelEnvironment: otel,
    mode,
    port,
    cwd,
    baseDir,
    ...derivedPaths,
    serverTracePath,
    host,
    ...(privateNetworkOnly ? { privateNetworkOnly } : {}),
    staticDir,
    devUrl,
    ...(devAuthToken === undefined ? {} : { devAuthToken }),
    devAllowedOrigins: env.devAllowedOrigins,
    noBrowser,
    startupPresentation,
    desktopBootstrapToken,
    ...(desktopBootstrapSecret === undefined ? {} : { desktopBootstrapSecret }),
    ...(desktopReadinessSecret === undefined ? {} : { desktopReadinessSecret }),
    ...(shellEnvironmentPrepared === undefined ? {} : { shellEnvironmentPrepared }),
    desktopTelemetryFd,
    desktopTelemetryControlFd,
    ...(desktopAppUpdate === undefined ? {} : { desktopAppUpdate }),
    desktopBrowserFd,
    desktopBrowserControlFd,
    resourceMonitorPath,
    autoBootstrapProjectFromCwd,
    logWebSocketEvents,
    tailscaleServeEnabled,
    tailscaleServePort,
  };

  return config;
});
