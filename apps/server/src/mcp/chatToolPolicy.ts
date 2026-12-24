import type { NotebookKind } from "@von/contracts";
import type { McpToolExposureMode } from "@von/provider-core/server/mcpSession";
import { HTML_RENDER_TOOL_NAME } from "@von/shared/htmlRender";
import { SEND_TO_USER_TOOL_NAME } from "@von/shared/toolOutput";

import type { McpCapability } from "./McpInvocationContext.ts";

/** Capability tag carried on MCP credentials issued for `"chat"` (notebook) projects. */
export const CHAT_MODE_MCP_CAPABILITY = "chat-mode" as const;

const TOOL_SEARCH_NAME = "tool_search";
const TOOL_CALL_NAME = "tool_call";

/**
 * MCP tools permitted when a turn runs inside a `"chat"` project.
 *
 * Includes document creation, memory, attachments, thread search, and non-coding visual/message
 * helpers. Excludes terminal, shell, git, filesystem mutation, PR/issue, worktree, device,
 * browser-automation, workflow, and coding-orchestration tools.
 */
export const CHAT_ALLOWED_MCP_TOOLS: ReadonlySet<string> = new Set([
  "create_document",
  "deck_memory_search",
  "deck_memory_upsert",
  "deck_memory_delete",
  "deck_attachment_prepare_upload",
  "deck_attachment_discard",
  "deck_thread_send_attachments",
  "deck_thread_search",
  SEND_TO_USER_TOOL_NAME,
  "deck_submit_output",
  "html_preview",
  HTML_RENDER_TOOL_NAME,
]);

/** Direct tools advertised in `deferred` exposure mode for `"chat"` threads. */
export const CHAT_DIRECT_MCP_TOOLS: ReadonlySet<string> = new Set([
  "create_document",
  "deck_memory_search",
  "deck_memory_upsert",
  "deck_memory_delete",
  "deck_thread_search",
  SEND_TO_USER_TOOL_NAME,
  TOOL_SEARCH_NAME,
]);

/** Direct tools advertised in `deferred-proxy` exposure mode for `"chat"` threads. */
export const CHAT_PROXY_DIRECT_MCP_TOOLS: ReadonlySet<string> = new Set([
  ...CHAT_DIRECT_MCP_TOOLS,
  TOOL_CALL_NAME,
]);

/** Built-in Claude tools permitted in `"chat"` mode: web search/fetch, reading attachments, and shell (for Python research/scraping). */
export const CLAUDE_CHAT_BUILT_IN_TOOLS: ReadonlyArray<string> = [
  "WebSearch",
  "WebFetch",
  "Read",
  "Bash",
];

/** Built-in Claude coding tools explicitly blocked in `"chat"` mode. */
export const CLAUDE_CHAT_DISALLOWED_TOOLS: ReadonlyArray<string> = [
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Glob",
  "Grep",
  "Agent",
  "TodoWrite",
  "Skill",
];

/** Pre-approved Deck MCP tool names for Claude in `"chat"` mode. */
export const CLAUDE_CHAT_MCP_ALLOWED_TOOLS: ReadonlyArray<string> = Array.from(
  CHAT_ALLOWED_MCP_TOOLS,
  (tool) => `mcp__deck-code__${tool}`,
);

export function isChatMcpSession(
  mcpSession: { readonly capabilities?: ReadonlySet<string> } | undefined,
): boolean {
  return mcpSession?.capabilities?.has(CHAT_MODE_MCP_CAPABILITY) === true;
}

export function isMcpToolAllowedForProjectKind(
  toolName: string,
  projectKind: NotebookKind | null | undefined,
  options?: { readonly exposureMode?: McpToolExposureMode | undefined },
): boolean {
  if (projectKind !== "chat") return true;
  if (toolName === TOOL_SEARCH_NAME) {
    return options?.exposureMode === "deferred" || options?.exposureMode === "deferred-proxy";
  }
  if (toolName === TOOL_CALL_NAME) {
    return options?.exposureMode === "deferred-proxy";
  }
  return CHAT_ALLOWED_MCP_TOOLS.has(toolName);
}

export function filterMcpToolsForProjectKind<T extends { readonly name: string }>(
  tools: ReadonlyArray<T>,
  projectKind: NotebookKind | null | undefined,
  options?: { readonly exposureMode?: McpToolExposureMode | undefined },
): ReadonlyArray<T> {
  if (projectKind !== "chat") return tools;
  return tools.filter((tool) => isMcpToolAllowedForProjectKind(tool.name, "chat", options));
}

export function mcpCapabilitiesForProjectKind(input: {
  readonly projectKind: NotebookKind | null | undefined;
  readonly browserToolsAvailable: boolean;
  readonly deviceToolsAvailable: boolean;
  readonly supportsBackgroundWait: boolean;
}): Set<McpCapability> {
  if (input.projectKind === "chat") {
    return new Set<McpCapability>([CHAT_MODE_MCP_CAPABILITY]);
  }
  const capabilities = new Set<McpCapability>([
    "orchestration",
    "worktree",
    "pull-requests",
    "issues",
  ]);
  if (input.browserToolsAvailable) capabilities.add("preview");
  if (input.deviceToolsAvailable) capabilities.add("device");
  if (input.supportsBackgroundWait) capabilities.add("background-wait");
  return capabilities;
}
