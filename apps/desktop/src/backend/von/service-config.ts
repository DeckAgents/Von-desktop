// @effect-diagnostics nodeBuiltinImport:off -- Reads the channel's `service.json` registration file at the local Von service boundary.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Schema for the local `von serve --service` registration file (`service.json`),
 * matching `Service.Info` in `packages/client/src/effect/service.ts`.
 */
export const VonServiceInfoSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  url: Schema.String,
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  password: Schema.optionalKey(Schema.String),
});
export type VonServiceInfo = typeof VonServiceInfoSchema.Type;

const decodeVonServiceInfoJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(VonServiceInfoSchema),
);

/**
 * Channels that share the default `service.json` filename and port (`0xC0DE` on Unix,
 * `0x70DE` on Windows), matching `ServiceConfig` in `D:\Von CLI`.
 */
const SHARED_CHANNELS = new Set(["latest", "dev", "beta", "next"]);

export const DEFAULT_VON_CHANNEL = "dev";

/**
 * Custom Electron renderer origins that must be allowed by `von serve --service`
 * via `--cors` so cross-origin `fetch()`, SSE, and WebSocket requests from the
 * desktop app are not blocked with `TypeError: Failed to fetch`.
 */
export const DESKTOP_VON_CORS_ORIGINS: readonly string[] = ["deckcode://app", "deckcode-dev://app"];

/**
 * Resolve the registration filename for a channel, matching `ServiceConfig.filename`
 * in `packages/cli/src/services/service-config.ts`.
 */
export function serviceFilename(channel: string = DEFAULT_VON_CHANNEL): string {
  if (SHARED_CHANNELS.has(channel)) return "service.json";
  return `service-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`;
}

/**
 * Resolve the default service port for a channel and platform, matching
 * `ServiceConfig.defaultPort` in `packages/cli/src/services/service-config.ts`.
 */
export function defaultServicePort(
  channel: string = DEFAULT_VON_CHANNEL,
  platform: NodeJS.Platform = "linux",
): number {
  const port = channelPort(channel);
  // On Windows, 0xC000-0xFFFF overlaps ephemeral/Hyper-V/WinNAT/WSL reservations;
  // map >= 0x8000 into the 0x7000 block while keeping the low 12 bits (0xC0DE -> 0x70DE).
  if (platform === "win32" && port >= 0x8000) return 0x7000 | (port & 0xfff);
  return port;
}

function channelPort(channel: string): number {
  if (SHARED_CHANNELS.has(channel)) return 0xc0de;
  if (channel === "local") return 0xc0df;
  // Mirror Bun.hash/fast-hash fallback only for non-standard custom channels.
  return 10_000 + (fnv1a32(channel) % 50_000);
}

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Resolve `<XDG_STATE_HOME || <home>/.local/state>`. An empty `XDG_STATE_HOME`
 * is treated as unset, matching the XDG specification and `packages/client/src/service-probe.ts`.
 */
export function resolveStateDir(
  env: Readonly<Record<string, string | undefined>> = {},
  homeDirectory: string = NodeOS.homedir(),
): string {
  const xdg = env.XDG_STATE_HOME;
  if (xdg !== undefined && xdg.length > 0) return xdg;
  return NodePath.join(homeDirectory, ".local", "state");
}

/** Resolve the full path to the channel's `service.json` registration file. */
export function resolveRegistrationFile(
  channel: string = DEFAULT_VON_CHANNEL,
  env: Readonly<Record<string, string | undefined>> = {},
  homeDirectory: string = NodeOS.homedir(),
): string {
  return NodePath.join(resolveStateDir(env, homeDirectory), "von", serviceFilename(channel));
}

/** Parse raw `service.json` text into a validated `VonServiceInfo`, or `undefined`. */
export function parseServiceInfo(raw: string): VonServiceInfo | undefined {
  const decoded = decodeVonServiceInfoJson(raw);
  return Option.isSome(decoded) ? decoded.value : undefined;
}

/** Read and parse a `service.json` file; returns `undefined` if missing or invalid. */
export async function readServiceInfo(file: string): Promise<VonServiceInfo | undefined> {
  const text = await NodeFSP.readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  return parseServiceInfo(text);
}

/**
 * Check whether a service version belongs to a given channel, matching
 * `ServiceConfig.versionBelongsToChannel` in `packages/cli/src/services/service-config.ts`.
 */
export function versionBelongsToChannel(
  version: string | undefined,
  channel: string = DEFAULT_VON_CHANNEL,
  installedVersion?: string,
): boolean {
  if (version === undefined) return false;
  if (installedVersion !== undefined && version === installedVersion) return true;
  const prefix = `0.0.0-${channel}-`;
  if (!version.startsWith(prefix)) return false;
  return /^\d+(?:\.\d+)?$/.test(version.slice(prefix.length));
}

/** Whether two registrations describe the same service instance (excluding credential). */
export function sameServiceInfo(left: VonServiceInfo, right: VonServiceInfo): boolean {
  return (
    left.id === right.id &&
    left.version === right.version &&
    left.url === right.url &&
    left.pid === right.pid
  );
}

/** Whether two registrations match completely, including credential. */
export function sameServiceRegistration(left: VonServiceInfo, right: VonServiceInfo): boolean {
  return sameServiceInfo(left, right) && left.password === right.password;
}
