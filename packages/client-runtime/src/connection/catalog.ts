import { DesktopSshEnvironmentTargetSchema, EnvironmentId } from "@deckcode/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  SshConnectionTarget,
  VonConnectionTarget,
  type ConnectionTarget,
} from "./model.ts";

const ConnectionProfileBase = {
  connectionId: Schema.String,
  environmentId: EnvironmentId,
  label: Schema.String,
};

export class BearerConnectionProfile extends Schema.TaggedClass<BearerConnectionProfile>()(
  "BearerConnectionProfile",
  {
    ...ConnectionProfileBase,
    httpBaseUrl: Schema.String,
    wsBaseUrl: Schema.String,
    learned: Schema.optionalKey(Schema.Literal(true)),
    authorization: Schema.optionalKey(Schema.Literal("deck-connect")),
    /**
     * "tailscale" on a learned route the server found on its Tailscale
     * interface. A bare 100.64.0.0/10 address could belong to any VPN.
     */
    network: Schema.optionalKey(Schema.Literal("tailscale")),
  },
) {}

export class SshConnectionProfile extends Schema.TaggedClass<SshConnectionProfile>()(
  "SshConnectionProfile",
  {
    ...ConnectionProfileBase,
    target: DesktopSshEnvironmentTargetSchema,
  },
) {}

export const ConnectionProfile = Schema.Union([BearerConnectionProfile, SshConnectionProfile]);
export type ConnectionProfile = typeof ConnectionProfile.Type;

export interface ConnectionRoute {
  readonly target: ConnectionTarget;
  readonly profile: Option.Option<ConnectionProfile>;
}

export interface ConnectionCatalogEntry {
  readonly target: ConnectionTarget;
  readonly profile: Option.Option<ConnectionProfile>;
  readonly alternateRoutes?: ReadonlyArray<ConnectionRoute>;
  readonly enabled: boolean;
  readonly unsupportedReason?: string;
  readonly serverUpdateRequired?: boolean;
}

export class BearerConnectionCredential extends Schema.TaggedClass<BearerConnectionCredential>()(
  "BearerConnectionCredential",
  {
    token: Schema.String,
  },
) {}

/** A token bound to this device's DPoP key, which the host renews while the device uses it. */
export class DpopConnectionCredential extends Schema.TaggedClass<DpopConnectionCredential>()(
  "DpopConnectionCredential",
  {
    accessToken: Schema.String,
    expiresAtEpochMs: Schema.Number,
  },
) {}

export const ConnectionCredential = Schema.Union([
  BearerConnectionCredential,
  DpopConnectionCredential,
]);
export type ConnectionCredential = typeof ConnectionCredential.Type;

export class PrimaryConnectionRegistration extends Schema.TaggedClass<PrimaryConnectionRegistration>()(
  "PrimaryConnectionRegistration",
  {
    target: PrimaryConnectionTarget,
  },
) {}

export class RelayConnectionRegistration extends Schema.TaggedClass<RelayConnectionRegistration>()(
  "RelayConnectionRegistration",
  {
    target: RelayConnectionTarget,
  },
) {}

export class BearerConnectionRegistration extends Schema.TaggedClass<BearerConnectionRegistration>()(
  "BearerConnectionRegistration",
  {
    target: BearerConnectionTarget,
    profile: BearerConnectionProfile,
    credential: ConnectionCredential,
  },
) {}

export class SshConnectionRegistration extends Schema.TaggedClass<SshConnectionRegistration>()(
  "SshConnectionRegistration",
  {
    target: SshConnectionTarget,
    profile: SshConnectionProfile,
    /** The token from pairing over SSH, which later connects reuse. */
    credential: BearerConnectionCredential,
  },
) {}

/**
 * Local managed `von serve --service` registration discovered from the channel's
 * `service.json` file. Kept outside the persisted `ConnectionRegistration` union
 * because the daemon owns its endpoint, credential, and lifecycle.
 */
export class VonConnectionRegistration extends Schema.TaggedClass<VonConnectionRegistration>()(
  "VonConnectionRegistration",
  {
    environmentId: EnvironmentId,
    label: Schema.String,
    endpointUrl: Schema.String,
    /** Private password from `service.json` used with HTTP Basic auth (username `"von"`). */
    credential: Schema.optionalKey(Schema.String),
    version: Schema.optionalKey(Schema.String),
    channel: Schema.String,
    pid: Schema.optionalKey(Schema.Number),
  },
) {}

export function isVonConnectionRegistration(value: unknown): value is VonConnectionRegistration {
  return (
    typeof value === "object" &&
    value !== null &&
    "_tag" in value &&
    value._tag === "VonConnectionRegistration"
  );
}

/** Build the HTTP `Authorization` header for a `VonConnectionRegistration`, if authenticated. */
export function vonConnectionAuthHeader(
  registration: Pick<VonConnectionRegistration, "credential">,
): string | undefined {
  if (!registration.credential) return undefined;
  const encoded = btoa(`von:${registration.credential}`);
  // oxlint-disable-next-line deckcode/no-untranslated-copy -- HTTP Basic auth scheme header
  return `Basic ${encoded}`;
}

/** Build the runtime `VonConnectionTarget` corresponding to a `VonConnectionRegistration`. */
export function vonConnectionTargetFromRegistration(
  registration: VonConnectionRegistration,
): VonConnectionTarget {
  return new VonConnectionTarget({
    environmentId: registration.environmentId,
    label: registration.label,
    endpointUrl: registration.endpointUrl,
    ...(registration.credential !== undefined ? { credential: registration.credential } : {}),
    ...(registration.version !== undefined ? { version: registration.version } : {}),
    channel: registration.channel,
    ...(registration.pid !== undefined ? { pid: registration.pid } : {}),
  });
}

/** Build a `VonConnectionRegistration` from a runtime `VonConnectionTarget`. */
export function vonConnectionRegistrationFromTarget(
  target: VonConnectionTarget,
): VonConnectionRegistration {
  return new VonConnectionRegistration({
    environmentId: target.environmentId,
    label: target.label,
    endpointUrl: target.endpointUrl,
    ...(target.credential !== undefined ? { credential: target.credential } : {}),
    ...(target.version !== undefined ? { version: target.version } : {}),
    channel: target.channel,
    ...(target.pid !== undefined ? { pid: target.pid } : {}),
  });
}

export const ConnectionRegistration = Schema.Union([
  RelayConnectionRegistration,
  BearerConnectionRegistration,
  SshConnectionRegistration,
]);
export type ConnectionRegistration = typeof ConnectionRegistration.Type;

/**
 * Primary uses same-origin cookies, secondary local backends use bearer auth,
 * and a managed local Von CLI daemon registers as `VonConnectionRegistration`.
 */
export const PlatformConnectionRegistration = Schema.Union([
  PrimaryConnectionRegistration,
  BearerConnectionRegistration,
  VonConnectionRegistration,
]);
export type PlatformConnectionRegistration = typeof PlatformConnectionRegistration.Type;

export function connectionRegistrationCatalogEntry(
  registration: ConnectionRegistration | PlatformConnectionRegistration,
): ConnectionCatalogEntry {
  switch (registration._tag) {
    case "PrimaryConnectionRegistration":
    case "RelayConnectionRegistration":
      return {
        target: registration.target,
        profile: Option.none(),
        enabled: true,
      };
    case "BearerConnectionRegistration":
    case "SshConnectionRegistration":
      return {
        target: registration.target,
        profile: Option.some(registration.profile),
        enabled: true,
      };
    case "VonConnectionRegistration":
      return {
        target: vonConnectionTargetFromRegistration(registration),
        profile: Option.none(),
        enabled: true,
      };
  }
}
