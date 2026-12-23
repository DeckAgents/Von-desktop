import { VonConnectionRegistration } from "@deckcode/client-runtime/connection";
import { EnvironmentId } from "@deckcode/contracts";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { createCachedVonCliResolver, type ResolvedVonCli } from "./binary.ts";
import {
  discoverVonService,
  ensureVonService,
  VonServiceIncompatibleError,
  type VonDiscoveredService,
} from "./ensure.ts";
import { installVonCli, type VonCliInstallResult } from "./install.ts";
import { DESKTOP_VON_CORS_ORIGINS, resolveRegistrationFile } from "./service-config.ts";

export class VonServiceClientBinaryNotFoundError extends Schema.TaggedError<VonServiceClientBinaryNotFoundError>()(
  "VonServiceClientBinaryNotFoundError",
  {
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class VonServiceClientIncompatibleError extends Schema.TaggedError<VonServiceClientIncompatibleError>()(
  "VonServiceClientIncompatibleError",
  {
    detail: Schema.String,
    channel: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class VonServiceClientEnsureError extends Schema.TaggedError<VonServiceClientEnsureError>()(
  "VonServiceClientEnsureError",
  {
    detail: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export const VonServiceClientError = Schema.Union([
  VonServiceClientBinaryNotFoundError,
  VonServiceClientIncompatibleError,
  VonServiceClientEnsureError,
]);
export type VonServiceClientError = typeof VonServiceClientError.Type;

export class VonServiceClient extends Context.Service<
  VonServiceClient,
  {
    readonly channel: string;
    readonly registrationFile: string;
    /** Resolve the `von` CLI binary (memoized across concurrent callers; retries failures). */
    readonly resolveBinary: Effect.Effect<ResolvedVonCli, VonServiceClientBinaryNotFoundError>;
    /** Automatically download/install or update the Von CLI from official sources. */
    readonly installCli: (options?: {
      readonly targetVersion?: string;
    }) => Effect.Effect<VonCliInstallResult>;
    /** Resolve the `von` CLI binary, automatically downloading it if not yet installed. */
    readonly ensureBinary: Effect.Effect<ResolvedVonCli, VonServiceClientBinaryNotFoundError>;
    /** Read-only discovery of a healthy compatible service; returns `None` when absent or stopped. */
    readonly discover: Effect.Effect<Option.Option<VonConnectionRegistration>>;
    /** Adopt a healthy service or spawn `von serve --service` for this channel. */
    readonly ensure: Effect.Effect<VonConnectionRegistration, VonServiceClientError>;
  }
>()("@deckcode/desktop/backend/von/VonServiceClient") {}

const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);
const isVonServiceIncompatibleError = Schema.is(VonServiceIncompatibleError);

function resolveVonChannel(
  environment: DesktopEnvironment.DesktopEnvironment["Service"],
  env: Readonly<Record<string, string | undefined>>,
): string {
  const configured = env.VON_CHANNEL?.trim();
  if (configured) return configured;
  if (environment.isDevelopment) return "dev";
  if (environment.branding.stageLabel === "Nightly") return "next";
  if (environment.branding.stageLabel === "Beta") return "beta";
  return "latest";
}

function toConnectionRegistration(discovered: VonDiscoveredService): VonConnectionRegistration {
  return new VonConnectionRegistration({
    environmentId: decodeEnvironmentId(`von:${discovered.channel}`),
    label: `Von CLI (${discovered.channel})`,
    endpointUrl: discovered.endpoint.url,
    ...(discovered.endpoint.password !== undefined
      ? { credential: discovered.endpoint.password }
      : {}),
    ...(discovered.version !== undefined ? { version: discovered.version } : {}),
    channel: discovered.channel,
    pid: discovered.pid,
  });
}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const env = yield* HostProcess.Environment;
  const channel = resolveVonChannel(environment, env);
  const registrationFile = resolveRegistrationFile(channel, env, environment.homeDirectory);

  const cliResolver = createCachedVonCliResolver(() => ({
    env,
    platform: environment.platform,
    arch: environment.processArch,
    homeDirectory: environment.homeDirectory,
    packaged: environment.isPackaged,
    channel,
    stageRoot: environment.path.join(environment.baseDir, "von-cli"),
  }));

  const resolveBinary = Effect.tryPromise({
    try: () => cliResolver.resolve(),
    catch: (error) =>
      new VonServiceClientBinaryNotFoundError({
        detail: error instanceof Error ? error.message : String(error),
      }),
  }).pipe(Effect.withSpan("desktop.vonServiceClient.resolveBinary"));

  const installCli = (options?: { readonly targetVersion?: string }) =>
    Effect.promise(() =>
      installVonCli({
        channel,
        env,
        platform: environment.platform,
        currentVersion: environment.appVersion,
        ...(options?.targetVersion !== undefined ? { targetVersion: options.targetVersion } : {}),
      }),
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.status === "installed") {
            cliResolver.reset();
          }
        }),
      ),
      Effect.withSpan("desktop.vonServiceClient.installCli"),
    );

  const ensureBinary = resolveBinary.pipe(
    Effect.catchTags({
      VonServiceClientBinaryNotFoundError: (initialError) =>
        installCli().pipe(
          Effect.flatMap((result) => {
            if (result.status === "installed") {
              return resolveBinary;
            }
            return Effect.fail(
              new VonServiceClientBinaryNotFoundError({
                detail:
                  result.status === "disabled"
                    ? `${initialError.detail} (${result.reason})`
                    : `${initialError.detail} Automatic install failed: ${result.detail}`,
              }),
            );
          }),
        ),
    }),
    Effect.withSpan("desktop.vonServiceClient.ensureBinary"),
  );

  const activeCorsOrigin = environment.isDevelopment ? "deckcode-dev://app" : "deckcode://app";
  const corsOrigins: readonly string[] = Option.isSome(environment.devServerUrl)
    ? [...DESKTOP_VON_CORS_ORIGINS, environment.devServerUrl.value.origin]
    : DESKTOP_VON_CORS_ORIGINS;
  const requiredCorsOrigins: readonly string[] = [activeCorsOrigin];

  const discover = Effect.tryPromise({
    try: () =>
      discoverVonService({
        file: registrationFile,
        channel,
        requiredCorsOrigins,
      }),
    catch: () => undefined,
  }).pipe(
    Effect.map((found) =>
      found === undefined ? Option.none() : Option.some(toConnectionRegistration(found)),
    ),
    Effect.orElseSucceed(() => Option.none<VonConnectionRegistration>()),
    Effect.withSpan("desktop.vonServiceClient.discover"),
  );

  const ensure = Effect.gen(function* () {
    const cli = yield* ensureBinary;
    const childEnv: Record<string, string | undefined> = {
      ...(env.XDG_STATE_HOME ? { XDG_STATE_HOME: env.XDG_STATE_HOME } : {}),
      ...(env.XDG_CACHE_HOME ? { XDG_CACHE_HOME: env.XDG_CACHE_HOME } : {}),
      ...(env.LOCALAPPDATA ? { LOCALAPPDATA: env.LOCALAPPDATA } : {}),
      ...(env.VON_CHANNEL ? { VON_CHANNEL: env.VON_CHANNEL } : {}),
    };
    const discovered = yield* Effect.tryPromise({
      try: () =>
        ensureVonService({
          file: registrationFile,
          channel,
          platform: environment.platform,
          command: cli.command,
          corsOrigins,
          requiredCorsOrigins,
          ...(cli.bundled && cli.version !== undefined ? { version: cli.version } : {}),
          env: childEnv,
        }),
      catch: (error) =>
        isVonServiceIncompatibleError(error)
          ? new VonServiceClientIncompatibleError({
              detail: error.message,
              channel,
            })
          : new VonServiceClientEnsureError({
              detail: error instanceof Error ? error.message : String(error),
              cause: error,
            }),
    });
    return toConnectionRegistration(discovered);
  }).pipe(Effect.withSpan("desktop.vonServiceClient.ensure"));

  return VonServiceClient.of({
    channel,
    registrationFile,
    resolveBinary,
    installCli,
    ensureBinary,
    discover,
    ensure,
  });
});

export const layer = Layer.effect(VonServiceClient, make);
