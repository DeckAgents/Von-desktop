// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
// Server-side OAuth flow driver for Von's headless 9Router backend.
// Mirrors 9Router's OAuthModal.js state machine so every auth mode (authorization code
// + loopback callback, PKCE, fixed-port proxy, dynamic-port proxy, device-code polling,
// manual code/URL/token paste, and Xiaomi ECDH) runs without leaking 9Router's bearer token.

import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";

import {
  DEVICE_CODE_OAUTH_PROVIDERS,
  FIXED_PORT_OAUTH_PROVIDERS,
  PROXY_OAUTH_PROVIDERS,
} from "./NineRouterCatalog.ts";

export type OAuthSessionStatus = "waiting" | "done" | "error" | "cancelled";

export type OAuthFlowKind =
  | "authorization_code"
  | "device_code"
  | "proxy_oauth"
  | "fixed_port_proxy";

export interface OAuthSessionSnapshot {
  readonly sessionId: string;
  readonly provider: string;
  readonly flow: OAuthFlowKind;
  readonly status: OAuthSessionStatus;
  readonly authUrl: string | null;
  readonly userCode: string | null;
  readonly verificationUrl: string | null;
  readonly redirectUri: string | null;
  readonly expiresAt: number;
  readonly error: string | null;
  readonly connection: Record<string, unknown> | null;
  readonly supportsManualComplete: boolean;
}

export interface StartOAuthInput {
  readonly provider: string;
  readonly oauthMeta?: Record<string, string> | undefined;
  readonly idcConfig?:
    | { readonly startUrl?: string | undefined; readonly region?: string | undefined }
    | undefined;
  readonly reconnectConnectionId?: string | undefined;
}

export interface CompleteOAuthInput {
  readonly sessionId?: string | undefined;
  readonly input: string;
  readonly mode?: "callback" | "manual-code" | "paste-token" | undefined;
}

interface InternalOAuthSession {
  readonly sessionId: string;
  readonly provider: string;
  readonly flow: OAuthFlowKind;
  status: OAuthSessionStatus;
  authUrl: string | null;
  userCode: string | null;
  verificationUrl: string | null;
  redirectUri: string | null;
  state: string | null;
  codeVerifier: string | null;
  systemId: string | null;
  nonce: string | null;
  reconnectConnectionId: string | null;
  oauthMeta: Record<string, string> | null;
  expiresAt: number;
  error: string | null;
  connection: Record<string, unknown> | null;
  proxyStarted: boolean;
  proxyStopped: boolean;
  pollCancelled: boolean;
  exchanging: boolean;
  consecutivePollErrors: number;
  callbackServer: NodeHttp.Server | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
}

const STATE_OPTIONAL_OAUTH_PROVIDERS = new Set(["cline", "clinepass"]);
const MAX_CONSECUTIVE_POLL_ERRORS = 3;

export type RouterApiFn = (
  path: string,
  init?: { readonly method?: string; readonly body?: unknown },
) => Promise<Record<string, unknown>>;

const DEFAULT_SESSION_TTL_MS = 10 * 60 * 1000;
const NO_PKCE_DEVICE_PROVIDERS = new Set([
  "github",
  "kiro",
  "kimi",
  "kimi-coding",
  "kilocode",
  "codebuddy-cn",
  "codebuddy-intl",
  "qoder",
  "qoder-cn",
  "grok-cli",
  "muse",
  "glm",
  "nous",
  "opencode-go",
  "opencode-zen",
  "opendesign-go",
]);

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function callbackResultHtml(ok: boolean, message: string): string {
  const title = ok ? "Connected to Von" : "Sign-in Failed";
  const color = ok ? "#16a34a" : "#dc2626";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;padding:3rem;max-width:520px;margin:0 auto;text-align:center;">
  <h1 style="color:${color};font-size:1.5rem;margin-bottom:0.75rem;">${title}</h1>
  <p style="color:#555;line-height:1.5;">${escapeHtml(message)}</p>
  <p style="color:#888;font-size:0.875rem;margin-top:1.5rem;">You can close this browser tab and return to Von.</p>
</body>
</html>`;
}

function toSnapshot(session: InternalOAuthSession): OAuthSessionSnapshot {
  return {
    sessionId: session.sessionId,
    provider: session.provider,
    flow: session.flow,
    status: session.status,
    authUrl: session.authUrl,
    userCode: session.userCode,
    verificationUrl: session.verificationUrl,
    redirectUri: session.redirectUri,
    expiresAt: session.expiresAt,
    error: session.error,
    connection: session.connection,
    supportsManualComplete: session.flow !== "device_code",
  };
}

export class NineRouterOAuthManager {
  private readonly routerApi: RouterApiFn;
  private readonly onConnected?: ((connectionId: string | undefined) => void) | undefined;
  private readonly sessionsByProvider = new Map<string, InternalOAuthSession>();
  private readonly sessionsById = new Map<string, InternalOAuthSession>();

  constructor(
    routerApi: RouterApiFn,
    options?: { readonly onConnected?: ((connectionId: string | undefined) => void) | undefined },
  ) {
    this.routerApi = routerApi;
    this.onConnected = options?.onConnected;
  }

  private notifyConnected(session: InternalOAuthSession): void {
    const id =
      typeof session.connection?.["id"] === "string" ? session.connection["id"] : undefined;
    try {
      this.onConnected?.(id);
    } catch {
      /* best-effort cache/model refresh */
    }
  }

  private async cleanupSession(session: InternalOAuthSession): Promise<void> {
    session.pollCancelled = true;
    if (session.pollTimer) {
      clearTimeout(session.pollTimer);
      session.pollTimer = null;
    }
    if (session.callbackServer) {
      const server = session.callbackServer;
      session.callbackServer = null;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
        setTimeout(resolve, 500);
      });
    }
    if (session.proxyStarted && !session.proxyStopped) {
      session.proxyStopped = true;
      await this.routerApi(`/api/oauth/${encodeURIComponent(session.provider)}/stop-proxy`).catch(
        () => {},
      );
    }
  }

  private async replaceSession(session: InternalOAuthSession): Promise<void> {
    const prev = this.sessionsByProvider.get(session.provider);
    if (prev) {
      await this.cleanupSession(prev);
      this.sessionsById.delete(prev.sessionId);
    }
    this.sessionsByProvider.set(session.provider, session);
    this.sessionsById.set(session.sessionId, session);
  }

  private getSession(provider: string, sessionId?: string): InternalOAuthSession | undefined {
    if (sessionId) {
      const byId = this.sessionsById.get(sessionId);
      if (byId && byId.provider === provider) return byId;
    }
    return this.sessionsByProvider.get(provider);
  }

  getStatus(provider: string, sessionId?: string): OAuthSessionSnapshot | null {
    const session = this.getSession(provider, sessionId);
    if (!session) return null;
    if (session.status === "waiting" && Date.now() > session.expiresAt) {
      session.status = "error";
      session.error = "Authorization timed out. Please try signing in again.";
      void this.cleanupSession(session);
    }
    return toSnapshot(session);
  }

  async cancel(provider: string, sessionId?: string): Promise<boolean> {
    const session = this.getSession(provider, sessionId);
    if (!session) return false;
    if (session.status === "waiting") {
      session.status = "cancelled";
      session.error = "Sign-in cancelled.";
    }
    await this.cleanupSession(session);
    return true;
  }

  async cancelAll(): Promise<void> {
    const all = [...this.sessionsById.values()];
    this.sessionsByProvider.clear();
    this.sessionsById.clear();
    await Promise.all(all.map((s) => this.cleanupSession(s)));
  }

  async start(input: StartOAuthInput): Promise<OAuthSessionSnapshot> {
    const provider = input.provider.trim();
    const sessionId = `oauth_${NodeCrypto.randomUUID()}`;

    if (provider === "cursor") {
      throw new Error(
        "Cursor uses local token import instead of browser OAuth. Use Import from Cursor or paste your token.",
      );
    }
    if (DEVICE_CODE_OAUTH_PROVIDERS.has(provider)) {
      return this.startDeviceCodeFlow(sessionId, provider, input);
    }
    if (provider === "xiaomi-mimo") {
      return this.startXiaomiMimoFlow(sessionId, input);
    }
    if (PROXY_OAUTH_PROVIDERS.has(provider)) {
      return this.startDynamicProxyFlow(sessionId, provider, input);
    }
    if (FIXED_PORT_OAUTH_PROVIDERS[provider]) {
      return this.startFixedPortProxyFlow(sessionId, provider, input);
    }
    return this.startLoopbackAuthCodeFlow(sessionId, provider, input);
  }

  private async startDeviceCodeFlow(
    sessionId: string,
    provider: string,
    input: StartOAuthInput,
  ): Promise<OAuthSessionSnapshot> {
    const params = new URLSearchParams();
    if (provider === "kiro" && input.idcConfig?.startUrl) {
      params.set("start_url", input.idcConfig.startUrl);
      if (input.idcConfig.region) params.set("region", input.idcConfig.region);
      params.set("auth_method", "idc");
    }
    const qs = params.toString();
    const data = await this.routerApi(
      `/api/oauth/${encodeURIComponent(provider)}/device-code${qs ? `?${qs}` : ""}`,
    );

    const verifyUrl =
      (typeof data["verification_uri_complete"] === "string" &&
        data["verification_uri_complete"]) ||
      (typeof data["verification_uri"] === "string" && data["verification_uri"]) ||
      null;
    const expiresInMs =
      typeof data["expires_in"] === "number" && data["expires_in"] > 0
        ? data["expires_in"] * 1000
        : 5 * 60 * 1000;
    const deviceCode =
      (typeof data["device_code"] === "string" && data["device_code"]) ||
      (typeof data["user_code"] === "string" && data["user_code"]) ||
      "";
    const codeVerifier = typeof data["codeVerifier"] === "string" ? data["codeVerifier"] : null;
    let intervalSec =
      typeof data["interval"] === "number" && data["interval"] > 0 ? data["interval"] : 5;

    const session: InternalOAuthSession = {
      sessionId,
      provider,
      flow: "device_code",
      status: "waiting",
      authUrl: verifyUrl,
      verificationUrl: verifyUrl,
      userCode: typeof data["user_code"] === "string" ? data["user_code"] : null,
      redirectUri: null,
      state: null,
      codeVerifier,
      systemId: null,
      nonce: null,
      reconnectConnectionId: input.reconnectConnectionId ?? null,
      oauthMeta: input.oauthMeta ?? null,
      expiresAt: Date.now() + expiresInMs,
      error: null,
      connection: null,
      proxyStarted: false,
      proxyStopped: false,
      pollCancelled: false,
      exchanging: false,
      consecutivePollErrors: 0,
      callbackServer: null,
      pollTimer: null,
    };
    await this.replaceSession(session);

    const extraData =
      provider === "kiro"
        ? {
            _clientId: data["_clientId"],
            _clientSecret: data["_clientSecret"],
            _region: data["_region"],
            _authMethod: data["_authMethod"],
            _startUrl: data["_startUrl"],
          }
        : provider === "qoder" || provider === "qoder-cn"
          ? {
              _qoderNonce: data["_qoderNonce"],
              _qoderMachineId: data["_qoderMachineId"],
              _qoderVerifier: codeVerifier,
            }
          : provider === "kimi" || provider === "kimi-coding"
            ? { _kimiDeviceId: data["_kimiDeviceId"] }
            : provider === "glm"
              ? { _zcodePollToken: data["_zcodePollToken"] }
              : provider === "minimax-code" || provider === "minimax-code-global"
                ? { _minimaxPollByUser: data["_minimaxPollByUser"] }
                : provider === "opendesign-go"
                  ? { _deviceSecret: data["_deviceSecret"] }
                  : null;

    const scheduleTick = () => {
      if (session.pollCancelled || session.status !== "waiting") return;
      if (Date.now() > session.expiresAt) {
        session.status = "error";
        session.error = "Device authorization timed out.";
        void this.cleanupSession(session);
        return;
      }
      session.pollTimer = setTimeout(async () => {
        if (session.pollCancelled || session.status !== "waiting") return;
        try {
          const pollBody: Record<string, unknown> = {
            deviceCode,
            ...(extraData ? { extraData } : {}),
            ...(codeVerifier && !NO_PKCE_DEVICE_PROVIDERS.has(provider) ? { codeVerifier } : {}),
            ...(provider === "qoder" || provider === "qoder-cn" ? { codeVerifier } : {}),
            ...(session.reconnectConnectionId
              ? { reconnectConnectionId: session.reconnectConnectionId }
              : {}),
          };
          const res = await this.routerApi(`/api/oauth/${encodeURIComponent(provider)}/poll`, {
            method: "POST",
            body: pollBody,
          });
          if (session.pollCancelled) return;
          if (res["success"]) {
            session.consecutivePollErrors = 0;
            session.status = "done";
            session.connection = (res["connection"] as Record<string, unknown>) ?? null;
            this.notifyConnected(session);
            void this.cleanupSession(session);
            return;
          }
          const errCode = typeof res["error"] === "string" ? res["error"] : "";
          if (errCode === "expired_token" || errCode === "access_denied" || res["fatal"]) {
            session.status = "error";
            session.error =
              typeof res["errorDescription"] === "string"
                ? res["errorDescription"]
                : errCode || "Authorization failed.";
            void this.cleanupSession(session);
            return;
          }
          if (errCode === "poll_failed") {
            session.consecutivePollErrors += 1;
            if (session.consecutivePollErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
              session.status = "error";
              session.error =
                typeof res["errorDescription"] === "string"
                  ? res["errorDescription"]
                  : "Authorization polling failed repeatedly. Please try again.";
              void this.cleanupSession(session);
              return;
            }
          } else {
            session.consecutivePollErrors = 0;
          }
          if (errCode === "slow_down") {
            intervalSec = Math.min(intervalSec + 5, 30);
          }
        } catch (err) {
          if (session.pollCancelled) return;
          session.consecutivePollErrors += 1;
          if (session.consecutivePollErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
            session.status = "error";
            session.error = err instanceof Error ? err.message : String(err);
            void this.cleanupSession(session);
            return;
          }
        }
        scheduleTick();
      }, intervalSec * 1000);
    };
    scheduleTick();

    return toSnapshot(session);
  }

  private async startXiaomiMimoFlow(
    sessionId: string,
    input: StartOAuthInput,
  ): Promise<OAuthSessionSnapshot> {
    const data = await this.routerApi("/api/oauth/xiaomi-mimo/authorize");
    const session: InternalOAuthSession = {
      sessionId,
      provider: "xiaomi-mimo",
      flow: "proxy_oauth",
      status: "waiting",
      authUrl: typeof data["authorizeUrl"] === "string" ? data["authorizeUrl"] : null,
      verificationUrl: null,
      userCode: null,
      redirectUri: typeof data["redirectUri"] === "string" ? data["redirectUri"] : null,
      state: typeof data["state"] === "string" ? data["state"] : null,
      codeVerifier: null,
      systemId: null,
      nonce: null,
      reconnectConnectionId: input.reconnectConnectionId ?? null,
      oauthMeta: null,
      expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
      error: null,
      connection: null,
      proxyStarted: true,
      proxyStopped: false,
      pollCancelled: false,
      exchanging: false,
      consecutivePollErrors: 0,
      callbackServer: null,
      pollTimer: null,
    };
    await this.replaceSession(session);
    this.startProxyStatusPoller(session, true);
    return toSnapshot(session);
  }

  private async startDynamicProxyFlow(
    sessionId: string,
    provider: string,
    input: StartOAuthInput,
  ): Promise<OAuthSessionSnapshot> {
    const startData = await this.routerApi(
      `/api/oauth/${encodeURIComponent(provider)}/start-proxy`,
    );
    if (!startData["success"] || typeof startData["callbackUrl"] !== "string") {
      throw new Error(
        String(
          startData["reason"] ??
            startData["error"] ??
            `Failed to start ${provider} callback server`,
        ),
      );
    }

    const session: InternalOAuthSession = {
      sessionId,
      provider,
      flow: "proxy_oauth",
      status: "waiting",
      authUrl: null,
      verificationUrl: null,
      userCode: null,
      redirectUri: startData["callbackUrl"],
      state: null,
      codeVerifier: null,
      systemId: null,
      nonce: null,
      reconnectConnectionId: input.reconnectConnectionId ?? null,
      oauthMeta: input.oauthMeta ?? null,
      expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
      error: null,
      connection: null,
      proxyStarted: true,
      proxyStopped: false,
      pollCancelled: false,
      exchanging: false,
      consecutivePollErrors: 0,
      callbackServer: null,
      pollTimer: null,
    };
    await this.replaceSession(session);

    try {
      const params = new URLSearchParams({ redirect_uri: startData["callbackUrl"] });
      if (input.reconnectConnectionId) params.set("forceConsent", "1");
      if (input.oauthMeta) {
        for (const [k, v] of Object.entries(input.oauthMeta)) {
          if (v) params.set(k, v);
        }
      }
      const authData = await this.routerApi(
        `/api/oauth/${encodeURIComponent(provider)}/authorize?${params.toString()}`,
      );
      session.authUrl = typeof authData["authUrl"] === "string" ? authData["authUrl"] : null;
      session.state = typeof authData["state"] === "string" ? authData["state"] : null;
      session.codeVerifier =
        typeof authData["codeVerifier"] === "string" ? authData["codeVerifier"] : null;
      session.systemId = typeof authData["systemId"] === "string" ? authData["systemId"] : null;
      if (typeof authData["redirectUri"] === "string")
        session.redirectUri = authData["redirectUri"];

      const regBody: Record<string, unknown> = { state: session.state };
      if (session.codeVerifier) regBody["codeVerifier"] = session.codeVerifier;
      if (session.systemId) regBody["systemId"] = session.systemId;
      if (session.redirectUri) regBody["redirectUri"] = session.redirectUri;
      if (session.reconnectConnectionId) {
        regBody["reconnectConnectionId"] = session.reconnectConnectionId;
      }

      const regRes = await this.routerApi(
        `/api/oauth/${encodeURIComponent(provider)}/register-session`,
        { method: "POST", body: regBody },
      );
      if (regRes["success"] === false) {
        throw new Error(String(regRes["error"] ?? "Failed to register OAuth session"));
      }
      this.startProxyStatusPoller(session, false);
      return toSnapshot(session);
    } catch (err) {
      session.status = "error";
      session.error = err instanceof Error ? err.message : String(err);
      await this.cleanupSession(session);
      throw err;
    }
  }

  private async startFixedPortProxyFlow(
    sessionId: string,
    provider: string,
    input: StartOAuthInput,
  ): Promise<OAuthSessionSnapshot> {
    const cfg = FIXED_PORT_OAUTH_PROVIDERS[provider]!;
    const params = new URLSearchParams({ redirect_uri: cfg.redirectUri });
    if (input.oauthMeta) {
      for (const [k, v] of Object.entries(input.oauthMeta)) {
        if (v) params.set(k, v);
      }
    }
    const authData = await this.routerApi(
      `/api/oauth/${encodeURIComponent(provider)}/authorize?${params.toString()}`,
    );

    const session: InternalOAuthSession = {
      sessionId,
      provider,
      flow: "fixed_port_proxy",
      status: "waiting",
      authUrl: typeof authData["authUrl"] === "string" ? authData["authUrl"] : null,
      verificationUrl: null,
      userCode: null,
      redirectUri: cfg.redirectUri,
      state: typeof authData["state"] === "string" ? authData["state"] : null,
      codeVerifier: typeof authData["codeVerifier"] === "string" ? authData["codeVerifier"] : null,
      systemId: null,
      nonce: typeof authData["nonce"] === "string" ? authData["nonce"] : null,
      reconnectConnectionId: input.reconnectConnectionId ?? null,
      oauthMeta: input.oauthMeta ?? null,
      expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
      error: null,
      connection: null,
      proxyStarted: false,
      proxyStopped: false,
      pollCancelled: false,
      exchanging: false,
      consecutivePollErrors: 0,
      callbackServer: null,
      pollTimer: null,
    };
    await this.replaceSession(session);

    const proxyParams = new URLSearchParams({
      app_port: String(cfg.port),
      state: session.state ?? "",
      code_verifier: session.codeVerifier ?? "",
      redirect_uri: cfg.redirectUri,
    });
    if (session.nonce) proxyParams.set("nonce", session.nonce);
    if (session.reconnectConnectionId) {
      proxyParams.set("reconnect_connection_id", session.reconnectConnectionId);
    }
    const proxyRes = await this.routerApi(
      `/api/oauth/${encodeURIComponent(provider)}/start-proxy?${proxyParams.toString()}`,
    );
    if (proxyRes["success"]) {
      session.proxyStarted = true;
      if (proxyRes["serverSide"]) {
        this.startProxyStatusPoller(session, false);
      }
    } else if (proxyRes["reason"] === "port_busy") {
      // Fall back to manual paste without throwing so the user can still complete sign-in.
      session.error = `Callback port ${cfg.port} is busy. Finish signing in and paste the callback URL or code below.`;
    }
    return toSnapshot(session);
  }

  private async startLoopbackAuthCodeFlow(
    sessionId: string,
    provider: string,
    input: StartOAuthInput,
  ): Promise<OAuthSessionSnapshot> {
    // Ephemeral loopback callback server catches the OAuth redirect server-side.
    const server = NodeHttp.createServer();
    const port = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          server.close(() => reject(new Error("Could not allocate OAuth callback port.")));
          return;
        }
        resolve(addr.port);
      });
    });

    const redirectUri = `http://localhost:${port}/callback`;
    const params = new URLSearchParams({ redirect_uri: redirectUri });
    if (input.oauthMeta) {
      for (const [k, v] of Object.entries(input.oauthMeta)) {
        if (v) params.set(k, v);
      }
    }

    let authData: Record<string, unknown>;
    try {
      authData = await this.routerApi(
        `/api/oauth/${encodeURIComponent(provider)}/authorize?${params.toString()}`,
      );
    } catch (err) {
      server.close();
      throw err;
    }

    const session: InternalOAuthSession = {
      sessionId,
      provider,
      flow: "authorization_code",
      status: "waiting",
      authUrl: typeof authData["authUrl"] === "string" ? authData["authUrl"] : null,
      verificationUrl: null,
      userCode: null,
      redirectUri,
      state: typeof authData["state"] === "string" ? authData["state"] : null,
      codeVerifier: typeof authData["codeVerifier"] === "string" ? authData["codeVerifier"] : null,
      systemId: typeof authData["systemId"] === "string" ? authData["systemId"] : null,
      nonce: typeof authData["nonce"] === "string" ? authData["nonce"] : null,
      reconnectConnectionId: input.reconnectConnectionId ?? null,
      oauthMeta: input.oauthMeta ?? null,
      expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
      error: null,
      connection: null,
      proxyStarted: false,
      proxyStopped: false,
      pollCancelled: false,
      exchanging: false,
      consecutivePollErrors: 0,
      callbackServer: server,
      pollTimer: null,
    };
    await this.replaceSession(session);

    server.on("request", async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", `http://localhost:${port}`);
        if (reqUrl.pathname !== "/callback") {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not found");
          return;
        }
        const callbackError = reqUrl.searchParams.get("error");
        if (callbackError) {
          const desc = reqUrl.searchParams.get("error_description") || callbackError;
          session.status = "error";
          session.error = desc;
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(callbackResultHtml(false, desc));
          void this.cleanupSession(session);
          return;
        }
        const code = reqUrl.searchParams.get("code") || reqUrl.searchParams.get("token");
        const state = reqUrl.searchParams.get("state");
        if (!code) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(callbackResultHtml(false, "Missing authorization code in callback."));
          return;
        }
        if (session.exchanging || session.status !== "waiting") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(
            callbackResultHtml(
              session.status === "done",
              session.status === "done"
                ? `${provider} is already connected.`
                : "Sign-in is already being processed.",
            ),
          );
          return;
        }
        const stateRequired = !STATE_OPTIONAL_OAUTH_PROVIDERS.has(provider);
        if (session.state && ((state && state !== session.state) || (stateRequired && !state))) {
          const msg = "This callback does not match the active sign-in attempt.";
          session.status = "error";
          session.error = msg;
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(callbackResultHtml(false, msg));
          void this.cleanupSession(session);
          return;
        }
        await this.exchangeForSession(session, code, state);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(callbackResultHtml(true, `${provider} is now connected.`));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        session.status = "error";
        session.error = msg;
        res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
        res.end(callbackResultHtml(false, msg));
      } finally {
        void this.cleanupSession(session);
      }
    });

    // Auto-close listener after TTL so idle sockets never linger.
    session.pollTimer = setTimeout(() => {
      if (session.status === "waiting") {
        session.status = "error";
        session.error = "Authorization timed out.";
      }
      void this.cleanupSession(session);
    }, DEFAULT_SESSION_TTL_MS);

    return toSnapshot(session);
  }

  private startProxyStatusPoller(session: InternalOAuthSession, exchangeOnDone: boolean): void {
    const tick = async () => {
      if (session.pollCancelled || session.status !== "waiting" || !session.state) return;
      if (Date.now() > session.expiresAt) {
        session.status = "error";
        session.error = "Authorization timed out.";
        void this.cleanupSession(session);
        return;
      }
      try {
        const res = await this.routerApi(
          `/api/oauth/${encodeURIComponent(session.provider)}/poll-status?state=${encodeURIComponent(session.state)}`,
        );
        if (session.pollCancelled) return;
        if (res["status"] === "done") {
          if (exchangeOnDone) {
            const ex = await this.routerApi(
              `/api/oauth/${encodeURIComponent(session.provider)}/exchange`,
              { method: "POST", body: { state: session.state } },
            );
            session.connection = (ex["connection"] as Record<string, unknown>) ?? null;
          } else {
            session.connection = {
              id: res["connectionId"],
              provider: session.provider,
              email: res["email"],
            };
          }
          session.consecutivePollErrors = 0;
          session.status = "done";
          this.notifyConnected(session);
          void this.cleanupSession(session);
          return;
        }
        if (res["status"] === "error") {
          session.status = "error";
          session.error = String(res["error"] ?? "Authorization failed.");
          void this.cleanupSession(session);
          return;
        }
        session.consecutivePollErrors = 0;
      } catch (err) {
        session.consecutivePollErrors += 1;
        if (session.consecutivePollErrors >= MAX_CONSECUTIVE_POLL_ERRORS * 2) {
          session.status = "error";
          session.error = err instanceof Error ? err.message : String(err);
          void this.cleanupSession(session);
          return;
        }
      }
      session.pollTimer = setTimeout(tick, 1500);
    };
    session.pollTimer = setTimeout(tick, 1500);
  }

  private async exchangeForSession(
    session: InternalOAuthSession,
    code: string,
    state: string | null,
    extraMeta?: Record<string, unknown>,
  ): Promise<void> {
    if (session.exchanging) {
      throw new Error("Sign-in completion is already in progress.");
    }
    session.exchanging = true;
    try {
      const body: Record<string, unknown> = {
        code,
        redirectUri: session.redirectUri,
        codeVerifier: session.codeVerifier,
        state: state ?? session.state,
        ...(session.systemId ? { systemId: session.systemId } : {}),
        ...(session.oauthMeta || extraMeta ? { meta: { ...session.oauthMeta, ...extraMeta } } : {}),
        ...(session.reconnectConnectionId
          ? { reconnectConnectionId: session.reconnectConnectionId }
          : {}),
      };
      const res = await this.routerApi(
        `/api/oauth/${encodeURIComponent(session.provider)}/exchange`,
        {
          method: "POST",
          body,
        },
      );
      session.connection = (res["connection"] as Record<string, unknown>) ?? null;
      session.status = "done";
      this.notifyConnected(session);
    } finally {
      session.exchanging = false;
    }
  }

  async complete(provider: string, input: CompleteOAuthInput): Promise<OAuthSessionSnapshot> {
    const trimmed = input.input.trim();
    if (!trimmed) {
      throw new Error("Callback URL, authorization code, or token is required.");
    }

    let session = this.getSession(provider, input.sessionId);
    if (!session) {
      // Allow direct paste-token flow even without an active session (e.g., trae/windsurf/JWT).
      if (input.mode === "paste-token" || (trimmed.startsWith("eyJ") && trimmed.includes("."))) {
        const res = await this.routerApi(`/api/oauth/${encodeURIComponent(provider)}/exchange`, {
          method: "POST",
          body: { code: trimmed },
        });
        const direct: InternalOAuthSession = {
          sessionId: `oauth_${NodeCrypto.randomUUID()}`,
          provider,
          flow: "authorization_code",
          status: "done",
          authUrl: null,
          userCode: null,
          verificationUrl: null,
          redirectUri: null,
          state: null,
          codeVerifier: null,
          systemId: null,
          nonce: null,
          reconnectConnectionId: null,
          oauthMeta: null,
          expiresAt: Date.now() + 60_000,
          error: null,
          connection: (res["connection"] as Record<string, unknown>) ?? null,
          proxyStarted: false,
          proxyStopped: true,
          pollCancelled: true,
          exchanging: false,
          consecutivePollErrors: 0,
          callbackServer: null,
          pollTimer: null,
        };
        return toSnapshot(direct);
      }
      throw new Error("No active OAuth session found for this provider. Start sign-in again.");
    }

    try {
      if (input.mode === "paste-token") {
        await this.exchangeForSession(session, trimmed, null);
      } else if (provider === "xai" && !trimmed.includes("://") && !trimmed.includes("code=")) {
        const res = await this.routerApi("/api/oauth/xai/manual-code", {
          method: "POST",
          body: { code: trimmed, state: session.state },
        });
        session.connection = (res["connection"] as Record<string, unknown>) ?? null;
        session.status = "done";
      } else if (provider === "google-ai-plan") {
        let code = trimmed;
        if (trimmed.includes("://")) {
          const parsed = new URL(trimmed);
          if (session.state && parsed.searchParams.get("state") !== session.state) {
            throw new Error("Callback state does not match the current sign-in attempt.");
          }
          const errParam = parsed.searchParams.get("error");
          if (errParam) throw new Error(parsed.searchParams.get("error_description") || errParam);
          code = parsed.searchParams.get("code") || "";
          if (!code) throw new Error("No authorization code found in callback URL.");
        }
        await this.exchangeForSession(session, code, session.state);
      } else if (provider === "chatgpt" && trimmed.includes("://")) {
        const parsed = new URL(trimmed);
        const errParam = parsed.searchParams.get("error");
        if (errParam) throw new Error(parsed.searchParams.get("error_description") || errParam);
        const code = parsed.searchParams.get("code") || "";
        if (!code) throw new Error("No authorization code found in callback URL.");
        await this.exchangeForSession(
          session,
          code,
          parsed.searchParams.get("state") || session.state,
          {
            clientId: parsed.searchParams.get("client_id") || undefined,
            nonce: session.nonce,
          },
        );
      } else if (PROXY_OAUTH_PROVIDERS.has(provider)) {
        await this.exchangeForSession(session, trimmed, session.state);
      } else if (trimmed.startsWith("eyJ") && trimmed.includes(".")) {
        await this.exchangeForSession(session, trimmed, null);
      } else if (provider === "kimchi" && !trimmed.includes("://") && !trimmed.includes("?")) {
        await this.exchangeForSession(session, trimmed, null);
      } else if (
        trimmed.includes("://") ||
        trimmed.includes("code=") ||
        trimmed.includes("token=")
      ) {
        const parsed = new URL(
          trimmed.includes("://")
            ? trimmed
            : `http://localhost/callback?${trimmed.replace(/^\?/, "")}`,
        );
        const errParam = parsed.searchParams.get("error");
        if (errParam) throw new Error(parsed.searchParams.get("error_description") || errParam);
        const code = parsed.searchParams.get("code") || parsed.searchParams.get("token");
        const state = parsed.searchParams.get("state");
        if (!code) throw new Error("No authorization code found in callback URL.");
        const stateRequired = !STATE_OPTIONAL_OAUTH_PROVIDERS.has(provider);
        if (session.state && ((state && state !== session.state) || (stateRequired && !state))) {
          throw new Error("Callback state does not match the current sign-in attempt.");
        }
        await this.exchangeForSession(session, code, state);
      } else if (trimmed.includes("#")) {
        const hashIdx = trimmed.indexOf("#");
        const code = trimmed.slice(0, hashIdx).trim();
        const state = trimmed.slice(hashIdx + 1).trim() || null;
        if (!code) throw new Error("Authorization code is missing.");
        if (session.state && state && state !== session.state) {
          throw new Error("Callback state does not match the current sign-in attempt.");
        }
        await this.exchangeForSession(session, trimmed, state ?? session.state);
      } else {
        await this.exchangeForSession(session, trimmed, session.state);
      }
      await this.cleanupSession(session);
      return toSnapshot(session);
    } catch (err) {
      session.status = "error";
      session.error = err instanceof Error ? err.message : String(err);
      await this.cleanupSession(session);
      throw err;
    }
  }
}
