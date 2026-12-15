import {
  AcpRegistryDriver,
  type AcpRegistryDriverEnv,
} from "@deckcode/provider-acp-registry/server";
import { AntigravityDriver, type AntigravityDriverEnv } from "./Drivers/AntigravityDriver.ts";
import { ClaudeDriver, type ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import { CodexDriver, type CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import { CursorDriver, type CursorDriverEnv } from "@deckcode/provider-cursor/server";
import { FxDriver, type FxDriverEnv } from "@deckcode/provider-fx/server";
import { GrokDriver, type GrokDriverEnv } from "@deckcode/provider-grok/server";
import { ALL_HARNESS_DRIVERS, type HarnessDriverEnv } from "@deckcode/provider-harness/server";
import { OpenCodeDriver, type OpenCodeDriverEnv } from "@deckcode/provider-opencode/server";
import type { OpenCodeSettings } from "@deckcode/provider-opencode/settings";
import { mergeProviderInstanceEnvironment } from "@deckcode/provider-core/server/instanceEnvironment";
import { MuseDriver, type MuseDriverEnv } from "@deckcode/provider-muse/server";
import { PiDriver, type PiDriverEnv } from "@deckcode/provider-pi/server";
import type {
  AnyProviderDriver,
  ProviderDriver,
  ProviderUsageReaderEnv,
} from "@deckcode/provider-core/server/driver";
import { KiroDriver, type KiroDriverEnv } from "@deckcode/provider-kiro/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as ServerConfig from "../config.ts";
import { detectOpenCodeBinaryPath } from "./OpenCodeInstallation.ts";
import { withHarnessAdapter } from "./withHarnessAdapter.ts";

// Hoisted out of the driver object literal so Effect.fn stays top-level.
const createManagedOpenCodeDriver: ProviderDriver<
  OpenCodeSettings,
  OpenCodeDriverEnv | ServerConfig.ServerConfig,
  ProviderUsageReaderEnv<typeof OpenCodeDriver>
>["create"] = Effect.fn("ManagedOpenCodeDriver.create")(function* (input) {
  if (input.config.serverUrl.trim().length > 0) {
    return yield* OpenCodeDriver.create(input);
  }
  const processEnv = yield* mergeProviderInstanceEnvironment(input.environment);
  const detected = yield* detectOpenCodeBinaryPath({
    binaryPath: input.config.binaryPath,
    environment: processEnv,
  }).pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isNone(detected)) {
    return yield* OpenCodeDriver.create(input);
  }
  return yield* OpenCodeDriver.create({
    ...input,
    config: {
      ...input.config,
      binaryPath: detected.value.executablePath,
    },
  });
});

const ManagedOpenCodeDriver: ProviderDriver<
  OpenCodeSettings,
  OpenCodeDriverEnv | ServerConfig.ServerConfig,
  ProviderUsageReaderEnv<typeof OpenCodeDriver>
> = {
  ...OpenCodeDriver,
  create: createManagedOpenCodeDriver,
};

export type BuiltInDriversEnv =
  | AcpRegistryDriverEnv
  | AntigravityDriverEnv
  | ClaudeDriverEnv
  | CodexDriverEnv
  | CursorDriverEnv
  | FxDriverEnv
  | GrokDriverEnv
  | HarnessDriverEnv
  | KiroDriverEnv
  | OpenCodeDriverEnv
  | ServerConfig.ServerConfig
  | PiDriverEnv
  | MuseDriverEnv;

const RAW_BUILT_IN_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> = [
  ...ALL_HARNESS_DRIVERS,
  CodexDriver,
  ClaudeDriver,
  CursorDriver,
  GrokDriver,
  FxDriver,
  ManagedOpenCodeDriver,
  AntigravityDriver,
  KiroDriver,
  PiDriver,
  MuseDriver,
  AcpRegistryDriver,
];

export const BUILT_IN_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> =
  RAW_BUILT_IN_DRIVERS.map((driver) => withHarnessAdapter(driver));

export type BuiltInUsageReadersEnv =
  | ProviderUsageReaderEnv<typeof ClaudeDriver>
  | ProviderUsageReaderEnv<typeof CodexDriver>
  | ProviderUsageReaderEnv<typeof GrokDriver>
  | ProviderUsageReaderEnv<typeof OpenCodeDriver>
  | ProviderUsageReaderEnv<typeof AntigravityDriver>
  | ProviderUsageReaderEnv<typeof CursorDriver>
  | ProviderUsageReaderEnv<typeof PiDriver>
  | ProviderUsageReaderEnv<typeof MuseDriver>;

/** Order matters: aggregation keeps the first duplicate record. */
export const BUILT_IN_USAGE_DRIVERS: ReadonlyArray<
  AnyProviderDriver<BuiltInDriversEnv, BuiltInUsageReadersEnv>
> = [
  ClaudeDriver,
  CodexDriver,
  GrokDriver,
  PiDriver,
  ManagedOpenCodeDriver,
  MuseDriver,
  AntigravityDriver,
  CursorDriver,
];
