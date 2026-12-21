import type { ProviderApprovalDecision } from "@deckcode/contracts";

import type { VonHttpClient } from "./http.ts";

/**
 * Exact wire enum for `Permission.Reply` in
 * `D:\Von CLI\packages\schema\src\permission.ts` and
 * `POST /api/session/:sessionID/permission/:requestID/reply` in
 * `D:\Von CLI\packages\protocol\src\groups\permission.ts`.
 */
export type VonPermissionReplyDecision = "once" | "always" | "reject";

export interface ReplyVonPermissionInput {
  readonly sessionID: string;
  readonly requestID: string;
  readonly decision: ProviderApprovalDecision | VonPermissionReplyDecision;
  readonly message?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Map `ProviderApprovalDecision` onto Von's `Permission.Reply` enum. `acceptForSession`
 * maps to `once` because `always` persists a saved rule across sessions.
 */
export function mapApprovalDecisionToVonReply(
  decision: ProviderApprovalDecision | VonPermissionReplyDecision,
): VonPermissionReplyDecision {
  switch (decision) {
    case "once":
    case "accept":
    case "acceptForSession":
      return "once";
    case "always":
    case "acceptAlways":
      return "always";
    case "reject":
    case "decline":
    case "cancel":
      return "reject";
  }
}

/**
 * Reply to a pending Von permission request, forwarding `sessionID` and
 * `requestID` unchanged.
 */
export async function replyVonPermission(
  http: Pick<VonHttpClient, "replyPermission">,
  input: ReplyVonPermissionInput,
): Promise<void> {
  const decision = mapApprovalDecisionToVonReply(input.decision);
  const message =
    typeof input.message === "string" && input.message.length > 0 ? input.message : undefined;
  await http.replyPermission(
    input.sessionID,
    input.requestID,
    {
      decision,
      ...(message !== undefined ? { message } : {}),
    },
    input.signal,
  );
}
