import { Permission } from "@deckcode/harness-core/permission";
import { Agent } from "@deckcode/harness-core/agent";
import type {
  ProviderApprovalDecision,
  ProviderInteractionMode,
  ProviderRequestKind,
  RuntimeMode,
} from "@deckcode/contracts";

/**
 * OpenCode's permission evaluator is ordered last-match-wins, so the wildcard fallback rule must
 * come first and narrower overrides after it. Edit/write/patch tools all assert under `"edit"`.
 */
export function runtimeModeToPermissionRuleset(mode: RuntimeMode): Permission.Ruleset {
  switch (mode) {
    case "full-access":
    case "auto":
      return [{ action: "*", resource: "*", effect: "allow" }];
    case "auto-accept-edits":
      return [
        { action: "*", resource: "*", effect: "ask" },
        { action: "read", resource: "*", effect: "allow" },
        { action: "glob", resource: "*", effect: "allow" },
        { action: "grep", resource: "*", effect: "allow" },
        { action: "edit", resource: "*", effect: "allow" },
        { action: "write", resource: "*", effect: "allow" },
        { action: "patch", resource: "*", effect: "allow" },
        { action: "todowrite", resource: "*", effect: "allow" },
        { action: "question", resource: "*", effect: "allow" },
      ];
    case "approval-required":
      return [
        { action: "*", resource: "*", effect: "ask" },
        { action: "read", resource: "*", effect: "allow" },
        { action: "glob", resource: "*", effect: "allow" },
        { action: "grep", resource: "*", effect: "allow" },
        { action: "question", resource: "*", effect: "allow" },
      ];
  }
}

export function interactionModeToAgentId(mode: ProviderInteractionMode): Agent.ID {
  return mode === "plan" ? Agent.ID.make("plan") : Agent.defaultID;
}

export function approvalDecisionToPermissionReply(
  decision: ProviderApprovalDecision | undefined,
): Permission.Reply {
  switch (decision) {
    case "accept":
      return "once";
    case "acceptForSession":
    case "acceptAlways":
      return "always";
    case "decline":
    case "cancel":
    default:
      return "reject";
  }
}

export function permissionActionToRequestKind(action: string): ProviderRequestKind {
  const normalized = action.toLowerCase();
  if (normalized === "shell" || normalized === "bash") return "command";
  if (normalized === "read" || normalized === "glob" || normalized === "grep") return "file-read";
  if (normalized === "edit" || normalized === "write" || normalized === "patch") {
    return "file-change";
  }
  return "permission";
}
