import { type BackgroundScope, type EnvironmentId, WS_METHODS } from "@von/contracts";
import type { EnvironmentRpcSubscriptionObservation } from "./client.ts";

export * from "./client.ts";
export * from "./http.ts";
export type { WsRpcProtocolClient } from "./protocol.ts";
export { type RpcSession } from "./session.ts";

export function backgroundActivityScopeKey(
  environmentId: EnvironmentId,
  scope: BackgroundScope,
): string {
  switch (scope.type) {
    case "server-config":
    case "diagnostics":
      return JSON.stringify([environmentId, scope.type]);
    case "provider-status":
      return JSON.stringify([environmentId, scope.type, scope.instanceId ?? null]);
    case "vcs-status":
    case "git-refs":
      return JSON.stringify([environmentId, scope.type, scope.cwd]);
    case "thread":
      return JSON.stringify([environmentId, scope.type, scope.threadId]);
  }
}

export function backgroundScopeForSubscription(
  observation: EnvironmentRpcSubscriptionObservation,
): BackgroundScope | null {
  if (observation.method === WS_METHODS.subscribeResourceTelemetry) {
    return { type: "diagnostics" };
  }
  if (observation.method !== WS_METHODS.subscribeVcsStatus) {
    return null;
  }
  const input = observation.input as { readonly cwd?: unknown; readonly includeRemote?: unknown };
  if (input.includeRemote === false) return null;
  return typeof input.cwd === "string" ? { type: "vcs-status", cwd: input.cwd } : null;
}
