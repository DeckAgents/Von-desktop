import type { VonServiceRegistrationDto } from "@deckcode/contracts";
import { mFallback, msg } from "gt-i18n";

import { VonConnectionRegistration } from "../connection/catalog.ts";

export const VON_MIGRATE_DESKTOP_COMMAND = "von migrate desktop";
export const VON_ENVIRONMENT_PREFIX = "von:";

/** Returns true when `environmentId` refers to a managed Von CLI service connection. */
export function isVonEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(VON_ENVIRONMENT_PREFIX);
}

/**
 * Returns true when an opened server thread belongs to the legacy desktop
 * `statev2.sqlite` store rather than a managed Von CLI connection.
 * Legacy threads are opened read-only and show the migration banner.
 */
export function isLegacyDesktopThread(input: {
  readonly isServerThread: boolean;
  readonly environmentId: string;
}): boolean {
  return input.isServerThread && !isVonEnvironmentId(input.environmentId);
}

/** Convert an IPC `VonServiceRegistrationDto` into a `VonConnectionRegistration`. */
export function toVonConnectionRegistration(
  dto: VonServiceRegistrationDto,
): VonConnectionRegistration {
  return new VonConnectionRegistration({
    environmentId: dto.environmentId,
    label: dto.label,
    endpointUrl: dto.endpointUrl,
    ...(dto.credential !== undefined ? { credential: dto.credential } : {}),
    ...(dto.version !== undefined ? { version: dto.version } : {}),
    channel: dto.channel,
    ...(dto.pid !== undefined ? { pid: dto.pid } : {}),
  });
}

export type VonHostCompatibilityState =
  | { readonly status: "idle" }
  | { readonly status: "connecting" }
  | { readonly status: "ready"; readonly registration: VonConnectionRegistration }
  | {
      readonly status: "missing";
      readonly message: string;
      readonly detail: string;
      readonly requiredChannel?: string;
    }
  | {
      readonly status: "incompatible";
      readonly message: string;
      readonly detail: string;
      readonly channel: string;
      readonly currentVersion?: string;
      readonly requiredChannel?: string;
      readonly serverUpdateRequired: true;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly detail: string;
    };

export type VonHostFailureState = Extract<
  VonHostCompatibilityState,
  { readonly status: "missing" | "incompatible" | "error" }
>;

function extractErrorField(error: unknown, key: string): string | undefined {
  if (typeof error !== "object" || error === null || !(key in error)) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  const detail = extractErrorField(error, "detail");
  if (detail !== undefined) return detail;
  const message = extractErrorField(error, "message");
  if (message !== undefined) return message;
  return typeof error === "string" && error.length > 0
    ? error
    : mFallback(msg("Could not connect to the Von CLI service."));
}

function extractVersionFromDetail(detail: string): string | undefined {
  const match = /\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(detail);
  return match?.[1];
}

/**
 * Map an error from `ensureVonServiceRegistration()` or session startup into a
 * structured compatibility state for the UI. Never falls back silently.
 */
export function classifyVonHostError(
  error: unknown,
  options?: { readonly requiredChannel?: string },
): VonHostFailureState {
  const tag = extractErrorField(error, "_tag") ?? extractErrorField(error, "name") ?? "";
  const detail = extractErrorMessage(error);
  const channel = extractErrorField(error, "channel") ?? options?.requiredChannel;
  const requiredChannel = options?.requiredChannel ?? channel;
  const lower = detail.toLowerCase();

  if (
    tag === "VonServiceClientIncompatibleError" ||
    tag === "VonServiceIncompatibleError" ||
    tag === "VonUnsupportedError" ||
    lower.includes("incompatible health protocol") ||
    lower.includes("version mismatch") ||
    lower.includes("incompatible")
  ) {
    const currentVersion = extractErrorField(error, "version") ?? extractVersionFromDetail(detail);
    return {
      status: "incompatible",
      message: channel
        ? mFallback(
            msg(
              'The running Von CLI service on channel "{channel}" is incompatible with this desktop app.',
              { channel },
            ),
          )
        : mFallback(msg("The running Von CLI service is incompatible with this desktop app.")),
      detail,
      channel: channel ?? "unknown",
      ...(currentVersion !== undefined ? { currentVersion } : {}),
      ...(requiredChannel !== undefined ? { requiredChannel } : {}),
      serverUpdateRequired: true,
    };
  }

  if (
    tag === "VonServiceClientBinaryNotFoundError" ||
    lower.includes("not found") ||
    lower.includes("enoent") ||
    lower.includes("unavailable") ||
    lower.includes("bridge is missing")
  ) {
    return {
      status: "missing",
      message: mFallback(msg("The Von CLI service is not available on this machine.")),
      detail,
      ...(requiredChannel !== undefined ? { requiredChannel } : {}),
    };
  }

  return {
    status: "error",
    message: mFallback(msg("Could not connect to the Von CLI service.")),
    detail,
  };
}

/** State for when the Electron preload bridge does not expose Von service IPC methods. */
export function missingVonBridgeState(): VonHostFailureState {
  return classifyVonHostError(
    new Error(
      "Desktop bridge is missing ensureVonServiceRegistration. Update the Von desktop app to run chats on the Von CLI.",
    ),
  );
}
