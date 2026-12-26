// Backward-compatible wrapper over LocalOAuthProxy for Antigravity.

import {
  LOCAL_OAUTH_PROXY_SPECS,
  LocalOAuthProxyError,
  makeManagedLocalOAuthProxy,
  type LocalOAuthProxyEndpoint,
  type ManagedLocalOAuthProxy,
} from "./LocalOAuthProxy.ts";

export type AntigravityOAuthProxyEndpoint = LocalOAuthProxyEndpoint;
export { LocalOAuthProxyError as AntigravityOAuthProxyError };
export type ManagedAntigravityOAuthProxy = ManagedLocalOAuthProxy;

export function makeManagedAntigravityOAuthProxy(): ManagedAntigravityOAuthProxy {
  const spec = LOCAL_OAUTH_PROXY_SPECS["antigravity"];
  if (!spec) {
    throw new Error("Missing antigravity entry in LOCAL_OAUTH_PROXY_SPECS.");
  }
  return makeManagedLocalOAuthProxy(spec);
}
