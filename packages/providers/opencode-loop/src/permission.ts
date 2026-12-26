// @effect-diagnostics extendsNativeError:off
// Pattern-aware permission lattice mirroring D:\Opencode\packages\core\src\permission.ts

export type PermissionDecision = "allow" | "ask" | "deny";

export class PermissionDeclinedError extends Error {
  readonly _tag = "Permission.DeclinedError" as const;
  constructor(message = "The user declined this tool call") {
    super(message);
    this.name = "PermissionDeclinedError";
  }
}

export class PermissionCancelledError extends Error {
  readonly _tag = "Permission.CancelledError" as const;
  constructor(message = "Permission request cancelled") {
    super(message);
    this.name = "PermissionCancelledError";
  }
}

export type InteractionError = PermissionDeclinedError | PermissionCancelledError;

export interface PermissionRule {
  /** Tool action name (e.g. "bash", "edit", "write", "read", "mcp_*") or "*". */
  readonly tool: string;
  /** Optional glob pattern for command/path/resource matching (defaults to "*"). */
  readonly pattern?: string | undefined;
  readonly decision: PermissionDecision;
}

const RANK: Record<PermissionDecision, number> = {
  allow: 0,
  ask: 1,
  deny: 2,
};

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- case-insensitive glob matching on Windows
  return new RegExp(`^${escaped}$`, process.platform === "win32" ? "is" : "s");
}

function matchesPattern(value: string, pattern: string | undefined): boolean {
  if (!pattern || pattern === "*") return true;
  return wildcardToRegExp(pattern).test(value);
}

function patternSpecificity(pattern: string | undefined): number {
  if (!pattern || pattern === "*") return 0;
  return pattern.replace(/[*?]/g, "").length;
}

/**
 * Pattern-aware deny > ask > allow lattice evaluation with tool + resource specificity.
 * Any matching `deny` always wins; otherwise more specific pattern rules override broader `ask`/`allow` defaults.
 * Session-approved keys support either `toolName` or `toolName:pattern`.
 */
export function evaluatePermission(
  toolName: string,
  rules: ReadonlyArray<PermissionRule>,
  sessionApprovedTools: ReadonlySet<string>,
  resource = "*",
): PermissionDecision {
  let bestSpecificity = -1;
  let effective: PermissionDecision | undefined;
  for (const rule of rules) {
    if (!matchesPattern(toolName, rule.tool)) continue;
    if (!matchesPattern(resource, rule.pattern)) continue;
    if (rule.decision === "deny") return "deny";
    const specificity = patternSpecificity(rule.tool) * 1000 + patternSpecificity(rule.pattern);
    if (
      specificity > bestSpecificity ||
      (specificity === bestSpecificity &&
        (effective === undefined || RANK[rule.decision] > RANK[effective]))
    ) {
      bestSpecificity = specificity;
      effective = rule.decision;
    }
  }
  if (effective === "allow") return "allow";
  if (
    sessionApprovedTools.has(toolName) ||
    sessionApprovedTools.has(`${toolName}:${resource}`) ||
    sessionApprovedTools.has("*")
  ) {
    return "allow";
  }
  return effective ?? "ask";
}

export function extractPermissionResource(
  toolName: string,
  input: Record<string, unknown>,
): string {
  if (toolName === "bash" || toolName === "shell") {
    return typeof input["command"] === "string" ? input["command"].trim() : "*";
  }
  for (const key of ["file_path", "path", "url", "skill", "agent", "server"]) {
    const val = input[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  }
  return "*";
}

/** Maps Von runtime modes onto OpenCode-equivalent permission rule sets. */
export function rulesForRuntimeMode(runtimeMode: string): ReadonlyArray<PermissionRule> {
  if (runtimeMode === "full-access" || runtimeMode === "yolo") {
    return [{ tool: "*", decision: "allow" }];
  }
  if (runtimeMode === "auto-accept-edits") {
    return [
      { tool: "read", decision: "allow" },
      { tool: "glob", decision: "allow" },
      { tool: "grep", decision: "allow" },
      { tool: "write", decision: "allow" },
      { tool: "edit", decision: "allow" },
      { tool: "patch", decision: "allow" },
      { tool: "todowrite", decision: "allow" },
      { tool: "todoread", decision: "allow" },
      { tool: "skill", decision: "allow" },
      { tool: "question", decision: "allow" },
      { tool: "models", decision: "allow" },
      { tool: "webfetch", decision: "ask" },
      { tool: "websearch", decision: "allow" },
      { tool: "bash", decision: "ask" },
      { tool: "subagent", decision: "allow" },
      { tool: "mcp_*", decision: "ask" },
    ];
  }
  if (runtimeMode === "read-only" || runtimeMode === "plan") {
    return [
      { tool: "read", decision: "allow" },
      { tool: "glob", decision: "allow" },
      { tool: "grep", decision: "allow" },
      { tool: "todowrite", decision: "allow" },
      { tool: "todoread", decision: "allow" },
      { tool: "skill", decision: "allow" },
      { tool: "question", decision: "allow" },
      { tool: "models", decision: "allow" },
      { tool: "websearch", decision: "allow" },
      { tool: "webfetch", decision: "allow" },
      { tool: "list_mcp_resources", decision: "allow" },
      { tool: "read_mcp_resource", decision: "allow" },
      { tool: "list_mcp_events", decision: "allow" },
      { tool: "thread_search", decision: "allow" },
      { tool: "write", decision: "deny" },
      { tool: "edit", decision: "deny" },
      { tool: "patch", decision: "deny" },
      { tool: "bash", decision: "deny" },
      { tool: "image_generate", decision: "deny" },
      { tool: "video_generate", decision: "deny" },
      { tool: "mcp_*", decision: "deny" },
    ];
  }
  // Default supervised / "approval-required" / "auto": safe reads auto-allow, mutating/external ask.
  return [
    { tool: "read", decision: "allow" },
    { tool: "glob", decision: "allow" },
    { tool: "grep", decision: "allow" },
    { tool: "todowrite", decision: "allow" },
    { tool: "todoread", decision: "allow" },
    { tool: "skill", decision: "allow" },
    { tool: "question", decision: "allow" },
    { tool: "models", decision: "allow" },
    { tool: "list_mcp_resources", decision: "allow" },
    { tool: "read_mcp_resource", decision: "allow" },
    { tool: "list_mcp_events", decision: "allow" },
    { tool: "thread_search", decision: "allow" },
    { tool: "websearch", decision: "allow" },
    { tool: "webfetch", decision: "ask" },
    { tool: "write", decision: "ask" },
    { tool: "edit", decision: "ask" },
    { tool: "patch", decision: "ask" },
    { tool: "bash", decision: "ask" },
    { tool: "subagent", decision: "allow" },
    { tool: "image_generate", decision: "ask" },
    { tool: "video_generate", decision: "ask" },
    { tool: "mcp_*", decision: "ask" },
  ];
}

export function mergePermissionRules(
  base: ReadonlyArray<PermissionRule>,
  overrides: ReadonlyArray<PermissionRule> | undefined,
): ReadonlyArray<PermissionRule> {
  if (!overrides || overrides.length === 0) return base;
  return [...base, ...overrides];
}
