import type { AcpRegistryDriverEnv } from "@deckcode/provider-acp-registry/server";
import type { AntigravityDriverEnv } from "./Drivers/AntigravityDriver.ts";
import type { ClaudeDriver, ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import type { CodexDriver, CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import type { CursorDriver, CursorDriverEnv } from "@deckcode/provider-cursor/server";
import type { FxDriverEnv } from "@deckcode/provider-fx/server";
import type { GrokDriver, GrokDriverEnv } from "@deckcode/provider-grok/server";
import type { OpenAICompatibleDriverEnv } from "@deckcode/provider-openai-compatible/server";
import type { OpenCodeDriver, OpenCodeDriverEnv } from "@deckcode/provider-opencode/server";
import type { MuseDriver, MuseDriverEnv } from "@deckcode/provider-muse/server";
import type { PiDriver, PiDriverEnv } from "@deckcode/provider-pi/server";
import type {
  AnyProviderDriver,
  ProviderUsageReaderEnv,
} from "@deckcode/provider-core/server/driver";
import type { KiroDriverEnv } from "@deckcode/provider-kiro/server";

import type * as ServerConfig from "../config.ts";
import type { AntigravityDriver } from "./Drivers/AntigravityDriver.ts";

export type BuiltInDriversEnv =
  | AcpRegistryDriverEnv
  | AntigravityDriverEnv
  | ClaudeDriverEnv
  | CodexDriverEnv
  | CursorDriverEnv
  | FxDriverEnv
  | GrokDriverEnv
  | KiroDriverEnv
  | OpenCodeDriverEnv
  | ServerConfig.ServerConfig
  | OpenAICompatibleDriverEnv
  | PiDriverEnv
  | MuseDriverEnv;

export const BUILT_IN_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> = [];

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
> = [];
