// Host service hooks injected by Von server into @von/opencode-loop.
// Keeps the loop package decoupled from server internals while enabling
// 9Router-backed web/media tools, MCP config, and Von platform tools.

import type { LoopCapabilitiesSettings } from "@von/contracts";

export interface PlatformWorktreeStatus {
  readonly branch?: string | null | undefined;
  readonly worktreePath?: string | null | undefined;
  readonly details?: string | undefined;
}

export interface PlatformScheduledTaskSummary {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly schedule?: string | undefined;
  readonly prompt?: string | undefined;
}

export interface PlatformThreadSearchHit {
  readonly threadId: string;
  readonly title: string;
  readonly snippet?: string | undefined;
}

export interface HostServices {
  /** Persistent root directory for loop sessions & snapshots (never user home for 9Router). */
  readonly stateDir?: string | undefined;
  /** User-configured loop capability settings (MCP servers, subagent limits, formatters, compaction). */
  readonly getLoopCapabilities?: (() => Promise<LoopCapabilitiesSettings | undefined>) | undefined;
  /** Web search routed through 9Router (/v1/search). Throws a friendly error if no search provider is connected. */
  readonly webSearch?:
    | ((input: {
        readonly query: string;
        readonly maxResults?: number | undefined;
        readonly signal?: AbortSignal | undefined;
      }) => Promise<string>)
    | undefined;
  /** Web fetch routed through 9Router (/v1/web/fetch) with safe local fallback when unavailable. */
  readonly webFetch?:
    | ((input: {
        readonly url: string;
        readonly format?: "markdown" | "text" | "html" | undefined;
        readonly signal?: AbortSignal | undefined;
      }) => Promise<string>)
    | undefined;
  /** Image generation routed through 9Router (/v1/images/generations). Returns saved file paths/summary. */
  readonly generateImage?:
    | ((input: {
        readonly prompt: string;
        readonly model?: string | undefined;
        readonly size?: string | undefined;
        readonly cwd: string;
        readonly outputPath?: string | undefined;
        readonly signal?: AbortSignal | undefined;
      }) => Promise<string>)
    | undefined;
  /** Video generation routed through 9Router (/v1/videos/generations). Returns saved file paths/summary. */
  readonly generateVideo?:
    | ((input: {
        readonly prompt: string;
        readonly model?: string | undefined;
        readonly cwd: string;
        readonly outputPath?: string | undefined;
        readonly signal?: AbortSignal | undefined;
      }) => Promise<string>)
    | undefined;
  /** Dynamic model listing routed through 9Router (/v1/models). */
  readonly listModels?:
    | ((input?: {
        readonly kind?: string | undefined;
        readonly refresh?: boolean | undefined;
      }) => Promise<ReadonlyArray<string>>)
    | undefined;
  /** Von worktree status / ref listing bridge (mapped from WorktreeMcpService). */
  readonly worktreeStatus?:
    | ((input: {
        readonly threadId: string;
        readonly cwd: string;
      }) => Promise<PlatformWorktreeStatus>)
    | undefined;
  readonly worktreeListRefs?:
    | ((input: {
        readonly cwd: string;
        readonly limit?: number | undefined;
      }) => Promise<ReadonlyArray<string>>)
    | undefined;
  /** Von scheduled task / automation bridge (mapped from ScheduledTaskService). */
  readonly listAutomations?:
    | (() => Promise<ReadonlyArray<PlatformScheduledTaskSummary>>)
    | undefined;
  readonly runAutomationNow?: ((id: string) => Promise<string>) | undefined;
  readonly setAutomationEnabled?: ((id: string, enabled: boolean) => Promise<string>) | undefined;
  /** Von thread search bridge (when indexed search is available). */
  readonly searchThreads?:
    | ((query: string, limit?: number) => Promise<ReadonlyArray<PlatformThreadSearchHit>>)
    | undefined;
}
