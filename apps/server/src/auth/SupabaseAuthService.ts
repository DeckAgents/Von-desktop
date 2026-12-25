// @effect-diagnostics nodeBuiltinImport:off - OAuth loopback listener uses Node APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";

import {
  type SupabaseAuthEmailOtpSendInput,
  type SupabaseAuthEmailOtpSendResult,
  type SupabaseAuthEmailOtpVerifyInput,
  type SupabaseAuthOAuthStartResult,
  type SupabaseAuthOnboardingInput,
  type SupabaseAuthOnboardingProfile,
  type SupabaseAuthPasswordInput,
  SupabaseAuthRpcError,
  type SupabaseAuthSessionResult,
  type SupabaseAuthSetPasswordInput,
  type SupabaseAuthSignUpResult,
  type SupabaseAuthUser,
} from "@von/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { fetch as undiciFetch } from "undici";

import * as HostProcess from "@von/shared/HostProcess";
import packageJson from "../../package.json" with { type: "json" };
import * as ServerSecretStore from "./ServerSecretStore.ts";

export const SUPABASE_USER_SESSION_SECRET = "supabase_user_session";
export const SUPABASE_LEGACY_ANON_SESSION_SECRET = "supabase_composio_session";

const DEFAULT_SUPABASE_URL = "https://nrjbgsghxqkugivppmrd.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yamJnc2doeHFrdWdpdnBwbXJkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyODQwODQsImV4cCI6MjExMTg2MDA4NH0.LUzzyaMbgoKI6MwaPfKkH5M2fZmF8gQ7Hyo-4p-B7E4";

const OAUTH_TIMEOUT_MS = 5 * 60 * 1000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type SupabaseLoginMethod = "password" | "signup" | "email_otp" | "google_oauth";

export interface StoredSupabaseUserSession {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAtMs: number;
  readonly user: SupabaseAuthUser;
  readonly isAnonymous?: boolean;
  readonly hasPassword?: boolean;
  readonly onboardingCompleted?: boolean;
  readonly onboardingProfile?: SupabaseAuthOnboardingProfile | null;
}

export interface SupabaseProxyAuthContext {
  readonly url: string;
  readonly anonKey: string;
  readonly accessToken: string;
  readonly userId: string;
}

export interface SupabaseAuthServiceShape {
  readonly getSession: Effect.Effect<SupabaseAuthSessionResult, SupabaseAuthRpcError>;
  readonly signInWithPassword: (
    input: SupabaseAuthPasswordInput,
  ) => Effect.Effect<SupabaseAuthSessionResult, SupabaseAuthRpcError>;
  readonly signUp: (
    input: SupabaseAuthPasswordInput,
  ) => Effect.Effect<SupabaseAuthSignUpResult, SupabaseAuthRpcError>;
  readonly sendEmailOtp: (
    input: SupabaseAuthEmailOtpSendInput,
  ) => Effect.Effect<SupabaseAuthEmailOtpSendResult, SupabaseAuthRpcError>;
  readonly verifyEmailOtp: (
    input: SupabaseAuthEmailOtpVerifyInput,
  ) => Effect.Effect<SupabaseAuthSessionResult, SupabaseAuthRpcError>;
  readonly setPassword: (
    input: SupabaseAuthSetPasswordInput,
  ) => Effect.Effect<SupabaseAuthSessionResult, SupabaseAuthRpcError>;
  readonly startGoogleOAuth: Effect.Effect<SupabaseAuthOAuthStartResult, SupabaseAuthRpcError>;
  readonly signOut: Effect.Effect<void, SupabaseAuthRpcError>;
  readonly saveOnboarding: (
    input: SupabaseAuthOnboardingInput,
  ) => Effect.Effect<void, SupabaseAuthRpcError>;
  readonly getProxyAuth: Effect.Effect<SupabaseProxyAuthContext | null>;
}

export class SupabaseAuthService extends Context.Service<
  SupabaseAuthService,
  SupabaseAuthServiceShape
>()("von/auth/SupabaseAuthService") {}

export function getSupabaseConfig(): { readonly url: string; readonly anonKey: string } {
  return {
    url: (process.env.DECK_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL).replace(/\/+$/, ""),
    anonKey: process.env.DECK_SUPABASE_ANON_KEY?.trim() || DEFAULT_SUPABASE_ANON_KEY,
  };
}

interface RawSupabaseUser {
  readonly id?: string;
  readonly email?: string | null;
  readonly is_anonymous?: boolean;
  readonly user_metadata?: {
    readonly full_name?: string;
    readonly name?: string;
    readonly avatar_url?: string;
    readonly picture?: string;
  };
}

interface RawSupabaseAuthPayload {
  readonly access_token?: string;
  readonly refresh_token?: string;
  readonly expires_in?: number;
  readonly expires_at?: number;
  readonly user?: RawSupabaseUser;
  readonly code?: number;
  readonly error_code?: string;
  readonly error?: string;
  readonly error_description?: string;
  readonly msg?: string;
  readonly message?: string;
}

const AUTH_REQUEST_TIMEOUT_MS = 15_000;
const REFRESH_SKEW_MS = 2 * 60_000;

const PERMANENT_REFRESH_ERROR_CODES = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "invalid_refresh_token",
  "session_not_found",
  "session_expired",
  "user_not_found",
  "user_banned",
]);

class SupabaseAuthHttpError extends Schema.TaggedError<
  SupabaseAuthHttpError,
  { readonly brand: unique symbol }
>()("SupabaseAuthHttpError", {
  status: Schema.Number,
  message: Schema.String,
  errorCode: Schema.NullOr(Schema.String),
  errorType: Schema.NullOr(Schema.String),
}) {}

class SupabaseAuthTransportError extends Schema.TaggedError<
  SupabaseAuthTransportError,
  { readonly brand: unique symbol }
>()("SupabaseAuthTransportError", {
  message: Schema.String,
}) {}

const isSupabaseAuthHttpError = Schema.is(SupabaseAuthHttpError);

function isPermanentRefreshError(
  cause: SupabaseAuthHttpError | SupabaseAuthTransportError,
): boolean {
  if (cause._tag !== "SupabaseAuthHttpError") {
    return false;
  }
  if (cause.status !== 400 && cause.status !== 401 && cause.status !== 403) {
    return false;
  }
  if (cause.errorCode && PERMANENT_REFRESH_ERROR_CODES.has(cause.errorCode)) {
    return true;
  }
  if (cause.errorType === "invalid_grant") {
    return true;
  }
  return /invalid refresh token|refresh token not found|refresh token.*expired|already used|session.*not found|session.*expired/i.test(
    cause.message,
  );
}

function toSupabaseAuthUser(raw: RawSupabaseUser): SupabaseAuthUser {
  const displayName =
    raw.user_metadata?.full_name?.trim() || raw.user_metadata?.name?.trim() || null;
  const avatarUrl =
    raw.user_metadata?.avatar_url?.trim() || raw.user_metadata?.picture?.trim() || null;
  return {
    id: raw.id ?? "",
    email: raw.email?.trim() || null,
    displayName,
    avatarUrl,
  };
}

function parseSupabaseAuthError(status: number, rawText: string): SupabaseAuthHttpError {
  try {
    const parsed = JSON.parse(rawText) as RawSupabaseAuthPayload;
    const message = parsed.error_description || parsed.msg || parsed.message || parsed.error;
    const resolvedMessage =
      typeof message === "string" && message.trim()
        ? message.trim()
        : `Supabase auth failed (${status}).`;
    return new SupabaseAuthHttpError({
      status,
      message: resolvedMessage,
      errorCode: typeof parsed.error_code === "string" ? parsed.error_code : null,
      errorType: typeof parsed.error === "string" ? parsed.error : null,
    });
  } catch {
    return new SupabaseAuthHttpError({
      status,
      message: `Supabase auth failed (${status}).`,
      errorCode: null,
      errorType: null,
    });
  }
}

function extractSupabaseError(status: number, rawText: string): string {
  return parseSupabaseAuthError(status, rawText).message;
}

function parseStoredSession(raw: string): StoredSupabaseUserSession | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSupabaseUserSession>;
    if (
      typeof parsed?.accessToken === "string" &&
      typeof parsed?.refreshToken === "string" &&
      typeof parsed?.expiresAtMs === "number" &&
      parsed?.user &&
      typeof parsed.user.id === "string"
    ) {
      return parsed as StoredSupabaseUserSession;
    }
    return null;
  } catch {
    return null;
  }
}

function toSessionResult(
  configured: boolean,
  session: StoredSupabaseUserSession | null,
): SupabaseAuthSessionResult {
  if (!session || session.isAnonymous) {
    return {
      authenticated: false,
      configured,
      user: null,
    };
  }
  const hasOnboarding =
    session.onboardingCompleted !== undefined || session.onboardingProfile !== undefined;
  return {
    authenticated: true,
    configured,
    user: session.user,
    ...(session.hasPassword !== undefined ? { hasPassword: session.hasPassword } : {}),
    ...(hasOnboarding
      ? {
          onboardingCompleted: Boolean(session.onboardingCompleted || session.onboardingProfile),
          onboardingProfile: session.onboardingProfile ?? null,
        }
      : {}),
  };
}

interface RawOnboardingMetadata {
  readonly useCase?: string;
  readonly customUseCase?: string | null;
  readonly usedAiBefore?: boolean;
  readonly aiTools?: readonly string[];
  readonly otherAiTools?: string | null;
  readonly username?: string;
  readonly completedAt?: string;
}

function parseOnboardingFromMetadata(raw: unknown): SupabaseAuthOnboardingProfile | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const data = raw as RawOnboardingMetadata;
  if (typeof data.completedAt !== "string" || typeof data.username !== "string") {
    return null;
  }
  return {
    useCase: typeof data.useCase === "string" ? data.useCase : "",
    ...(typeof data.customUseCase === "string" && data.customUseCase
      ? { customUseCase: data.customUseCase }
      : {}),
    usedAiBefore: Boolean(data.usedAiBefore),
    aiTools: Array.isArray(data.aiTools)
      ? data.aiTools.filter((item): item is string => typeof item === "string")
      : [],
    ...(typeof data.otherAiTools === "string" && data.otherAiTools
      ? { otherAiTools: data.otherAiTools }
      : {}),
    username: data.username,
    completedAt: data.completedAt,
  };
}

function parseAuthPayloadToSession(
  payload: RawSupabaseAuthPayload,
  nowMs: number,
): StoredSupabaseUserSession | null {
  if (!payload.access_token || !payload.refresh_token || !payload.user?.id) {
    return null;
  }
  const expiresAtMs = payload.expires_at
    ? payload.expires_at * 1000
    : nowMs + (payload.expires_in ?? 3600) * 1000;
  const userMeta = payload.user.user_metadata as
    | (RawSupabaseUser["user_metadata"] & {
        readonly onboarding?: unknown;
        readonly has_password?: boolean;
      })
    | undefined;
  const onboardingProfile = parseOnboardingFromMetadata(userMeta?.onboarding);
  const hasPassword = userMeta?.has_password === true;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAtMs,
    user: toSupabaseAuthUser(payload.user),
    ...(payload.user.is_anonymous ? { isAnonymous: true } : {}),
    ...(hasPassword ? { hasPassword: true } : {}),
    ...(onboardingProfile ? { onboardingCompleted: true, onboardingProfile } : {}),
  };
}

async function postSupabaseAuth(
  url: string,
  anonKey: string,
  path: string,
  body: Record<string, unknown>,
): Promise<RawSupabaseAuthPayload> {
  const response = await undiciFetch(`${url}${path}`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    throw parseSupabaseAuthError(response.status, text);
  }
  return JSON.parse(text) as RawSupabaseAuthPayload;
}

async function updateSupabaseUserMetadata(
  url: string,
  anonKey: string,
  accessToken: string,
  data: Record<string, unknown>,
): Promise<void> {
  const response = await undiciFetch(`${url}/auth/v1/user`, {
    method: "PUT",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ data }),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(extractSupabaseError(response.status, text));
  }
}

async function updateSupabaseUserPassword(
  url: string,
  anonKey: string,
  accessToken: string,
  password: string,
): Promise<void> {
  const response = await undiciFetch(`${url}/auth/v1/user`, {
    method: "PUT",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      password,
      data: { has_password: true },
    }),
    signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(extractSupabaseError(response.status, text));
  }
}

async function upsertSupabaseOnboardingRow(
  url: string,
  anonKey: string,
  accessToken: string,
  row: Record<string, unknown>,
): Promise<{ readonly ok: boolean; readonly status: number; readonly error?: string }> {
  const response = await undiciFetch(`${url}/rest/v1/onboarding_responses?on_conflict=user_id`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    return { ok: false, status: response.status, error: await response.text() };
  }
  return { ok: true, status: response.status };
}

interface RawOnboardingTableRow {
  readonly username?: string;
  readonly use_case?: string;
  readonly custom_use_case?: string | null;
  readonly used_ai_before?: boolean;
  readonly ai_tools?: readonly string[] | null;
  readonly other_ai_tools?: string | null;
  readonly completed_at?: string;
}

async function fetchSupabaseOnboardingRow(
  url: string,
  anonKey: string,
  accessToken: string,
  userId: string,
): Promise<SupabaseAuthOnboardingProfile | null> {
  const response = await undiciFetch(
    `${url}/rest/v1/onboarding_responses?user_id=eq.${encodeURIComponent(userId)}&select=username,use_case,custom_use_case,used_ai_before,ai_tools,other_ai_tools,completed_at&limit=1`,
    {
      method: "GET",
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    return null;
  }
  const rows = (await response.json()) as RawOnboardingTableRow[];
  const row = rows[0];
  if (!row || typeof row.username !== "string" || typeof row.completed_at !== "string") {
    return null;
  }
  return {
    useCase: typeof row.use_case === "string" ? row.use_case : "",
    ...(typeof row.custom_use_case === "string" && row.custom_use_case
      ? { customUseCase: row.custom_use_case }
      : {}),
    usedAiBefore: Boolean(row.used_ai_before),
    aiTools: Array.isArray(row.ai_tools)
      ? row.ai_tools.filter((item): item is string => typeof item === "string")
      : [],
    ...(typeof row.other_ai_tools === "string" && row.other_ai_tools
      ? { otherAiTools: row.other_ai_tools }
      : {}),
    username: row.username,
    completedAt: row.completed_at,
  };
}

async function insertSupabaseLoginEvent(
  url: string,
  anonKey: string,
  session: StoredSupabaseUserSession,
  loginMethod: SupabaseLoginMethod,
  provider: string,
  platform: string,
): Promise<{ readonly ok: boolean; readonly status: number; readonly error?: string }> {
  const response = await undiciFetch(`${url}/rest/v1/login_events`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${session.accessToken}`,
      "content-type": "application/json",
      prefer: "return=minimal",
    },
    body: JSON.stringify({
      user_id: session.user.id,
      email: session.user.email,
      display_name: session.user.displayName,
      login_method: loginMethod,
      provider,
      platform,
      app_version: typeof packageJson.version === "string" ? packageJson.version : null,
    }),
    signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    return { ok: false, status: response.status, error: await response.text() };
  }
  return { ok: true, status: response.status };
}

async function triggerCloudUsersDocxSync(
  url: string,
  anonKey: string,
  accessToken: string,
): Promise<{ readonly ok: boolean; readonly status: number; readonly error?: string }> {
  const response = await undiciFetch(`${url}/functions/v1/sync-users-docx`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: "{}",
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    return { ok: false, status: response.status, error: await response.text() };
  }
  return { ok: true, status: response.status };
}

function hydrateSessionWithOnboarding(
  url: string,
  anonKey: string,
  session: StoredSupabaseUserSession,
): Effect.Effect<StoredSupabaseUserSession> {
  if (session.isAnonymous || session.onboardingProfile) {
    return Effect.succeed(session);
  }
  return Effect.tryPromise({
    try: () => fetchSupabaseOnboardingRow(url, anonKey, session.accessToken, session.user.id),
    catch: () => null,
  }).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((profile) => {
      if (!profile) {
        return session;
      }
      return {
        ...session,
        onboardingCompleted: true,
        onboardingProfile: profile,
        user: {
          ...session.user,
          displayName: session.user.displayName ?? profile.username,
        },
      };
    }),
  );
}

function recordLoginAndSyncCloudDocx(
  url: string,
  anonKey: string,
  session: StoredSupabaseUserSession,
  loginMethod: SupabaseLoginMethod,
  provider: string,
  platform: string,
): Effect.Effect<void> {
  if (session.isAnonymous) {
    return Effect.void;
  }
  return Effect.gen(function* () {
    const loginResult = yield* Effect.tryPromise({
      try: () => insertSupabaseLoginEvent(url, anonKey, session, loginMethod, provider, platform),
      catch: (cause) => ({
        ok: false as const,
        status: 0,
        error: cause instanceof Error ? cause.message : String(cause),
      }),
    }).pipe(Effect.catch((err) => Effect.succeed(err)));
    if (!loginResult.ok) {
      yield* Effect.logWarning(
        "Failed to record login event in Supabase (apply supabase/migrations SQL if missing).",
      ).pipe(
        Effect.annotateLogs({
          status: loginResult.status,
          error: loginResult.error ?? "",
          loginMethod,
        }),
      );
    }

    const syncResult = yield* Effect.tryPromise({
      try: () => triggerCloudUsersDocxSync(url, anonKey, session.accessToken),
      catch: (cause) => ({
        ok: false as const,
        status: 0,
        error: cause instanceof Error ? cause.message : String(cause),
      }),
    }).pipe(Effect.catch((err) => Effect.succeed(err)));
    if (!syncResult.ok) {
      yield* Effect.logWarning("Cloud Word database export (sync-users-docx) did not run.").pipe(
        Effect.annotateLogs({
          status: syncResult.status,
          error: syncResult.error ?? "",
        }),
      );
    }
  });
}

function generatePkcePair(): { readonly verifier: string; readonly challenge: string } {
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderOAuthCallbackHtml(success: boolean, message: string): string {
  const title = success ? "Signed in to Von" : "Sign-in failed";
  const safeMessage = escapeHtml(message);
  const statusIcon = success
    ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`
    : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      * { box-sizing: border-box; }
      body {
        position: relative;
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
        background: #0b0c0f;
        color: #f4f4f5;
      }
      .rings-bg {
        pointer-events: none;
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
      }
      main {
        position: relative;
        z-index: 10;
        width: 100%;
        max-width: 380px;
        text-align: center;
      }
      .brand {
        font-size: 13px;
        font-weight: 500;
        letter-spacing: 0.02em;
        color: #a1a1aa;
        margin-bottom: 18px;
      }
      .status-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        border-radius: 9999px;
        border: 1px solid ${success ? "rgba(255,255,255,0.16)" : "rgba(239,68,68,0.35)"};
        background: ${success ? "rgba(255,255,255,0.05)" : "rgba(239,68,68,0.1)"};
        color: ${success ? "#ffffff" : "#f87171"};
        margin-bottom: 16px;
      }
      h1 {
        margin: 0;
        font-size: 22px;
        font-weight: 600;
        letter-spacing: -0.02em;
        color: #fafafa;
      }
      p.desc {
        margin: 8px 0 0;
        font-size: 14px;
        line-height: 1.55;
        color: #a1a1aa;
      }
      .divider {
        margin: 28px auto 20px;
        height: 1px;
        width: 100%;
        background: rgba(255, 255, 255, 0.1);
      }
      .promo-text {
        margin: 0 0 12px;
        font-size: 12px;
        color: #71717a;
      }
      .github-link {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 9px 16px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.04);
        color: #e4e4e7;
        font-size: 13px;
        font-weight: 500;
        text-decoration: none;
        transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
      }
      .github-link:hover {
        background: rgba(255, 255, 255, 0.09);
        border-color: rgba(255, 255, 255, 0.28);
        color: #ffffff;
      }
    </style>
  </head>
  <body>
    <svg
      aria-hidden="true"
      class="rings-bg"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
    >
      <defs>
        <linearGradient id="ring-3d-bl-outer" x1="85%" y1="15%" x2="10%" y2="95%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.75" />
          <stop offset="40%" stop-color="#ffffff" stop-opacity="0.24" />
          <stop offset="78%" stop-color="#ffffff" stop-opacity="0.04" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.16" />
        </linearGradient>
        <linearGradient id="ring-3d-bl-inner" x1="85%" y1="20%" x2="15%" y2="90%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.52" />
          <stop offset="45%" stop-color="#ffffff" stop-opacity="0.14" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.04" />
        </linearGradient>
        <linearGradient id="ring-3d-br-outer" x1="15%" y1="15%" x2="90%" y2="95%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.75" />
          <stop offset="40%" stop-color="#ffffff" stop-opacity="0.24" />
          <stop offset="78%" stop-color="#ffffff" stop-opacity="0.04" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.16" />
        </linearGradient>
        <linearGradient id="ring-3d-br-inner" x1="15%" y1="20%" x2="85%" y2="90%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.52" />
          <stop offset="45%" stop-color="#ffffff" stop-opacity="0.14" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.04" />
        </linearGradient>
      </defs>
      <g transform="translate(110, 880) rotate(24)">
        <ellipse cx="0" cy="0" rx="420" ry="152" stroke="url(#ring-3d-bl-outer)" stroke-width="3.6" />
        <ellipse cx="0" cy="4" rx="417" ry="148" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.1" />
        <ellipse cx="0" cy="0" rx="362" ry="128" stroke="url(#ring-3d-bl-inner)" stroke-width="2.4" />
        <ellipse cx="0" cy="3" rx="359" ry="124" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1" />
      </g>
      <g transform="translate(1330, 880) rotate(-24)">
        <ellipse cx="0" cy="0" rx="420" ry="152" stroke="url(#ring-3d-br-outer)" stroke-width="3.6" />
        <ellipse cx="0" cy="4" rx="417" ry="148" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.1" />
        <ellipse cx="0" cy="0" rx="362" ry="128" stroke="url(#ring-3d-br-inner)" stroke-width="2.4" />
        <ellipse cx="0" cy="3" rx="359" ry="124" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1" />
      </g>
    </svg>
    <main>
      <div class="brand">Von</div>
      <div class="status-pill">${statusIcon}</div>
      <h1>${title}</h1>
      <p class="desc">${safeMessage}</p>
      <div class="divider"></div>
      <p class="promo-text">Open-source AI workspace built for speed.</p>
      <a
        class="github-link"
        href="https://github.com/ianimatethings12-stack/deck-code"
        target="_blank"
        rel="noopener noreferrer"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
        </svg>
        <span>Star Von on GitHub</span>
      </a>
    </main>
  </body>
</html>`;
}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const hostPlatform = yield* HostProcess.Platform;
  const sessionMutex = yield* Semaphore.make(1);
  let activeOAuthServer: { close: () => void } | null = null;

  const readStoredSession = secrets.get(SUPABASE_USER_SESSION_SECRET).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) ? parseStoredSession(textDecoder.decode(opt.value)) : null,
    ),
    Effect.orElseSucceed(() => null),
  );

  const persistSession = (session: StoredSupabaseUserSession) =>
    secrets
      .set(SUPABASE_USER_SESSION_SECRET, textEncoder.encode(JSON.stringify(session)))
      .pipe(Effect.ignore);

  const clearStoredSessions = Effect.all([
    secrets.remove(SUPABASE_USER_SESSION_SECRET).pipe(Effect.ignore),
    secrets.remove(SUPABASE_LEGACY_ANON_SESSION_SECRET).pipe(Effect.ignore),
  ]).pipe(Effect.asVoid);

  const ensureValidSession = Effect.fn("SupabaseAuthService.ensureValidSession")(function* (
    allowAnonymousFallback: boolean,
  ) {
    return yield* sessionMutex.withPermits(1)(
      Effect.gen(function* () {
        const { url, anonKey } = getSupabaseConfig();
        if (!url || !anonKey) {
          return {
            configured: false,
            session: null as StoredSupabaseUserSession | null,
            stale: false,
          };
        }
        const current = yield* readStoredSession;
        const nowMs = yield* Clock.currentTimeMillis;

        if (current && (!current.isAnonymous || allowAnonymousFallback)) {
          if (current.expiresAtMs - nowMs > REFRESH_SKEW_MS) {
            return { configured: true, session: current, stale: false };
          }
          const refreshResult = yield* Effect.tryPromise({
            try: async () =>
              await postSupabaseAuth(url, anonKey, "/auth/v1/token?grant_type=refresh_token", {
                refresh_token: current.refreshToken,
              }),
            catch: (cause): SupabaseAuthHttpError | SupabaseAuthTransportError =>
              isSupabaseAuthHttpError(cause)
                ? cause
                : new SupabaseAuthTransportError({
                    message: cause instanceof Error ? cause.message : String(cause),
                  }),
          }).pipe(
            Effect.flatMap((payload) =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((refreshedAtMs) => {
                  const parsed = parseAuthPayloadToSession(payload, refreshedAtMs);
                  return parsed
                    ? Effect.succeed(parsed)
                    : Effect.fail(
                        new SupabaseAuthTransportError({
                          message: "Supabase did not return a valid refreshed session.",
                        }),
                      );
                }),
              ),
            ),
            Effect.map((session) => ({ ok: true as const, session })),
            Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
          );

          if (refreshResult.ok) {
            yield* persistSession(refreshResult.session);
            return { configured: true, session: refreshResult.session, stale: false };
          }

          if (!isPermanentRefreshError(refreshResult.cause)) {
            yield* Effect.logWarning(
              "Supabase session refresh failed transiently; keeping stored session.",
            ).pipe(
              Effect.annotateLogs({
                error: refreshResult.cause.message,
              }),
            );
            return { configured: true, session: current, stale: true };
          }

          yield* Effect.logWarning(
            "Supabase session refresh token rejected; clearing stored session.",
          ).pipe(
            Effect.annotateLogs({
              error: refreshResult.cause.message,
            }),
          );
          yield* clearStoredSessions;

          // Never silently replace a revoked user session with an anonymous session.
          if (!current.isAnonymous) {
            return {
              configured: true,
              session: null as StoredSupabaseUserSession | null,
              stale: false,
            };
          }
        }

        if (!allowAnonymousFallback) {
          return {
            configured: true,
            session: null as StoredSupabaseUserSession | null,
            stale: false,
          };
        }

        const anon = yield* Effect.tryPromise({
          try: () => postSupabaseAuth(url, anonKey, "/auth/v1/signup", {}),
          catch: () => new SupabaseAuthTransportError({ message: "Anonymous signup failed." }),
        }).pipe(
          Effect.flatMap((payload) =>
            Clock.currentTimeMillis.pipe(
              Effect.map((anonAtMs) => {
                const parsed = parseAuthPayloadToSession(payload, anonAtMs);
                return parsed ? { ...parsed, isAnonymous: true } : null;
              }),
            ),
          ),
          Effect.orElseSucceed(() => null),
        );

        if (anon) {
          yield* persistSession(anon);
        }
        return { configured: true, session: anon, stale: false };
      }),
    );
  });

  const getSession: SupabaseAuthServiceShape["getSession"] = ensureValidSession(false).pipe(
    Effect.map(({ configured, session }) => toSessionResult(configured, session)),
  );

  const signInWithPassword: SupabaseAuthServiceShape["signInWithPassword"] = Effect.fn(
    "SupabaseAuthService.signInWithPassword",
  )(function* (input) {
    const email = input.email.trim();
    const password = input.password;
    if (!email || !password) {
      return yield* new SupabaseAuthRpcError({
        message: "Email and password are required.",
      });
    }
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return yield* new SupabaseAuthRpcError({
        message: "Supabase is not configured.",
      });
    }
    const nowMs = yield* Clock.currentTimeMillis;
    const rawSession = yield* Effect.tryPromise({
      try: async () => {
        const payload = await postSupabaseAuth(url, anonKey, "/auth/v1/token?grant_type=password", {
          email,
          password,
        });
        const parsed = parseAuthPayloadToSession(payload, nowMs);
        if (!parsed) {
          throw new Error("Supabase did not return a valid session.");
        }
        return parsed;
      },
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });
    const session = {
      ...(yield* hydrateSessionWithOnboarding(url, anonKey, rawSession)),
      hasPassword: true,
    };
    yield* sessionMutex.withPermits(1)(persistSession(session));
    yield* Effect.forkDetach(
      recordLoginAndSyncCloudDocx(url, anonKey, session, "password", "email", hostPlatform),
    );
    return toSessionResult(true, session);
  });

  const signUp: SupabaseAuthServiceShape["signUp"] = Effect.fn("SupabaseAuthService.signUp")(
    function* (input) {
      const email = input.email.trim();
      const password = input.password;
      if (!email || !password) {
        return yield* new SupabaseAuthRpcError({
          message: "Email and password are required.",
        });
      }
      const { url, anonKey } = getSupabaseConfig();
      if (!url || !anonKey) {
        return yield* new SupabaseAuthRpcError({
          message: "Supabase is not configured.",
        });
      }
      const nowMs = yield* Clock.currentTimeMillis;
      const payload = yield* Effect.tryPromise({
        try: () => postSupabaseAuth(url, anonKey, "/auth/v1/signup", { email, password }),
        catch: (cause) =>
          new SupabaseAuthRpcError({
            message: cause instanceof Error ? cause.message : String(cause),
          }),
      });
      const rawSession = parseAuthPayloadToSession(payload, nowMs);
      if (rawSession) {
        const session = yield* hydrateSessionWithOnboarding(url, anonKey, rawSession);
        yield* sessionMutex.withPermits(1)(persistSession(session));
        yield* Effect.forkDetach(
          recordLoginAndSyncCloudDocx(url, anonKey, session, "signup", "email", hostPlatform),
        );
        return {
          status: "signed_in",
          session: toSessionResult(true, session),
        } satisfies SupabaseAuthSignUpResult;
      }
      return {
        status: "confirmation_required",
        session: toSessionResult(true, null),
        message: "Check your email for a 6-digit verification code to confirm your account.",
      } satisfies SupabaseAuthSignUpResult;
    },
  );

  const sendEmailOtp: SupabaseAuthServiceShape["sendEmailOtp"] = Effect.fn(
    "SupabaseAuthService.sendEmailOtp",
  )(function* (input) {
    const email = input.email.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return yield* new SupabaseAuthRpcError({
        message: "Please enter a valid email address.",
      });
    }
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return yield* new SupabaseAuthRpcError({
        message: "Supabase is not configured.",
      });
    }
    const payload = yield* Effect.tryPromise({
      try: () =>
        postSupabaseAuth(url, anonKey, "/functions/v1/email-otp/send", {
          email,
        }) as Promise<{
          readonly sent?: boolean;
          readonly email?: string;
          readonly message?: string;
        }>,
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });
    return {
      sent: payload.sent !== false,
      email: payload.email ?? email,
      message:
        payload.message ??
        `We sent a 6-digit login code to ${email}. Check your inbox (and spam folder).`,
    } satisfies SupabaseAuthEmailOtpSendResult;
  });

  const verifyEmailOtp: SupabaseAuthServiceShape["verifyEmailOtp"] = Effect.fn(
    "SupabaseAuthService.verifyEmailOtp",
  )(function* (input) {
    const email = input.email.trim().toLowerCase();
    const token = input.code.replace(/\s+/g, "").trim();
    const verifyType = input.type ?? "email";
    if (!email || !token) {
      return yield* new SupabaseAuthRpcError({
        message: "Email and verification code are required.",
      });
    }
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return yield* new SupabaseAuthRpcError({
        message: "Supabase is not configured.",
      });
    }
    const nowMs = yield* Clock.currentTimeMillis;
    const rawSession = yield* Effect.tryPromise({
      try: async () => {
        const payload =
          verifyType === "signup"
            ? await postSupabaseAuth(url, anonKey, "/auth/v1/verify", {
                email,
                token,
                type: "signup",
              })
            : await postSupabaseAuth(url, anonKey, "/functions/v1/email-otp/verify", {
                email,
                code: token,
              });
        const parsed = parseAuthPayloadToSession(payload, nowMs);
        if (!parsed) {
          throw new Error("Supabase did not return a valid session for that code.");
        }
        return parsed;
      },
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });
    const session = yield* hydrateSessionWithOnboarding(url, anonKey, rawSession);
    yield* sessionMutex.withPermits(1)(persistSession(session));
    const loginMethod: SupabaseLoginMethod = verifyType === "signup" ? "signup" : "email_otp";
    yield* Effect.forkDetach(
      recordLoginAndSyncCloudDocx(url, anonKey, session, loginMethod, "email", hostPlatform),
    );
    return toSessionResult(true, session);
  });

  const setPassword: SupabaseAuthServiceShape["setPassword"] = Effect.fn(
    "SupabaseAuthService.setPassword",
  )(function* (input) {
    const password = input.password;
    if (!password || password.length < 6) {
      return yield* new SupabaseAuthRpcError({
        message: "Password must be at least 6 characters.",
      });
    }
    const { configured, session, stale } = yield* ensureValidSession(false);
    if (!configured || !session) {
      return yield* new SupabaseAuthRpcError({
        message: "Your session expired. Please sign in again.",
      });
    }
    if (stale) {
      return yield* new SupabaseAuthRpcError({
        message: "Unable to refresh your session right now. Please try again.",
      });
    }
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return yield* new SupabaseAuthRpcError({
        message: "Supabase is not configured.",
      });
    }
    yield* Effect.tryPromise({
      try: () => updateSupabaseUserPassword(url, anonKey, session.accessToken, password),
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });
    const updatedSession: StoredSupabaseUserSession = {
      ...session,
      hasPassword: true,
    };
    yield* sessionMutex.withPermits(1)(persistSession(updatedSession));
    return toSessionResult(true, updatedSession);
  });

  const startGoogleOAuth: SupabaseAuthServiceShape["startGoogleOAuth"] = Effect.gen(function* () {
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return yield* new SupabaseAuthRpcError({
        message: "Supabase is not configured.",
      });
    }

    if (activeOAuthServer) {
      activeOAuthServer.close();
      activeOAuthServer = null;
    }

    const { verifier, challenge } = generatePkcePair();
    const services = yield* Effect.context<never>();
    const runPromise = Effect.runPromiseWith(services);
    let closeServer: (() => void) | null = null;
    const { redirectUri } = yield* Effect.tryPromise({
      try: () =>
        new Promise<{ redirectUri: string }>((resolve, reject) => {
          const server = NodeHttp.createServer(async (req, res) => {
            try {
              const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
              if (req.method !== "GET" || reqUrl.pathname !== "/auth/callback") {
                res.writeHead(404, { "content-type": "text/plain" });
                res.end("Not found");
                return;
              }
              const errorParam =
                reqUrl.searchParams.get("error_description") || reqUrl.searchParams.get("error");
              if (errorParam) {
                res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
                res.end(renderOAuthCallbackHtml(false, errorParam));
                cleanup();
                return;
              }
              const code = reqUrl.searchParams.get("code");
              if (!code) {
                res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
                res.end(renderOAuthCallbackHtml(false, "Missing authorization code."));
                cleanup();
                return;
              }

              const payload = await postSupabaseAuth(
                url,
                anonKey,
                "/auth/v1/token?grant_type=pkce",
                { auth_code: code, code_verifier: verifier },
              );
              const exchangedAtMs = await runPromise(Clock.currentTimeMillis);
              const rawSession = parseAuthPayloadToSession(payload, exchangedAtMs);
              if (!rawSession) {
                res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
                res.end(renderOAuthCallbackHtml(false, "Supabase did not return a valid session."));
                cleanup();
                return;
              }

              const session = await runPromise(
                hydrateSessionWithOnboarding(url, anonKey, rawSession),
              );
              await runPromise(sessionMutex.withPermits(1)(persistSession(session)));
              await runPromise(
                Effect.forkDetach(
                  recordLoginAndSyncCloudDocx(
                    url,
                    anonKey,
                    session,
                    "google_oauth",
                    "google",
                    hostPlatform,
                  ),
                ),
              );
              res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
              res.end(
                renderOAuthCallbackHtml(
                  true,
                  "You are signed in. You can close this tab and return to Von.",
                ),
              );
              cleanup();
            } catch (cause) {
              const msg = cause instanceof Error ? cause.message : String(cause);
              res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
              res.end(renderOAuthCallbackHtml(false, msg));
              cleanup();
            }
          });

          const cleanup = () => {
            if (activeOAuthServer === controller) {
              activeOAuthServer = null;
            }
            server.close();
          };

          const controller = { close: cleanup };
          activeOAuthServer = controller;
          closeServer = cleanup;

          server.on("error", (err) => {
            cleanup();
            reject(err);
          });

          server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            if (!addr || typeof addr === "string") {
              cleanup();
              reject(new Error("Failed to bind OAuth callback server."));
              return;
            }
            resolve({ redirectUri: `http://127.0.0.1:${addr.port}/auth/callback` });
          });
        }),
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });

    if (closeServer) {
      const closeFn = closeServer;
      yield* Effect.forkDetach(
        Effect.sleep(OAUTH_TIMEOUT_MS).pipe(Effect.andThen(Effect.sync(closeFn))),
      );
    }

    const params = new URLSearchParams({
      provider: "google",
      redirect_to: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "s256",
    });

    return {
      authorizeUrl: `${url}/auth/v1/authorize?${params.toString()}`,
    } satisfies SupabaseAuthOAuthStartResult;
  });

  const signOut: SupabaseAuthServiceShape["signOut"] = sessionMutex.withPermits(1)(
    Effect.gen(function* () {
      const { url, anonKey } = getSupabaseConfig();
      const current = yield* readStoredSession;
      if (url && anonKey && current?.accessToken) {
        yield* Effect.tryPromise({
          try: () =>
            undiciFetch(`${url}/auth/v1/logout`, {
              method: "POST",
              headers: {
                apikey: anonKey,
                authorization: `Bearer ${current.accessToken}`,
              },
              signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
            }),
          catch: () => undefined,
        }).pipe(Effect.ignore);
      }
      yield* clearStoredSessions;
    }),
  );

  const saveOnboarding: SupabaseAuthServiceShape["saveOnboarding"] = Effect.fn(
    "SupabaseAuthService.saveOnboarding",
  )(function* (input) {
    const { configured, session, stale } = yield* ensureValidSession(false);
    if (!configured || !session) {
      return;
    }
    if (stale) {
      return yield* new SupabaseAuthRpcError({
        message: "Unable to refresh your session right now. Please try again.",
      });
    }
    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
      return;
    }

    const completedAt = DateTime.formatIso(yield* DateTime.now);
    const onboardingPayload = {
      useCase: input.useCase,
      customUseCase: input.customUseCase ?? null,
      usedAiBefore: input.usedAiBefore,
      aiTools: input.aiTools,
      otherAiTools: input.otherAiTools ?? null,
      username: input.username,
      theme: input.theme,
      font: input.font,
      completedAt,
    };

    // 1. Save into Supabase Auth user_metadata (works out-of-the-box in Dashboard -> Auth -> Users).
    yield* Effect.tryPromise({
      try: () =>
        updateSupabaseUserMetadata(url, anonKey, session.accessToken, {
          full_name: input.username,
          name: input.username,
          onboarding: onboardingPayload,
        }),
      catch: (cause) =>
        new SupabaseAuthRpcError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });

    const completedProfile: SupabaseAuthOnboardingProfile = {
      useCase: input.useCase,
      ...(input.customUseCase ? { customUseCase: input.customUseCase } : {}),
      usedAiBefore: input.usedAiBefore,
      aiTools: [...input.aiTools],
      ...(input.otherAiTools ? { otherAiTools: input.otherAiTools } : {}),
      username: input.username,
      completedAt,
    };

    // Update locally cached displayName & onboarding state immediately.
    yield* sessionMutex.withPermits(1)(
      persistSession({
        ...session,
        onboardingCompleted: true,
        onboardingProfile: completedProfile,
        user: {
          ...session.user,
          displayName: input.username,
        },
      }),
    );

    // 2. Upsert into `onboarding_responses` table in Supabase (logs clearly if migration missing).
    const upsertResult = yield* Effect.tryPromise({
      try: () =>
        upsertSupabaseOnboardingRow(url, anonKey, session.accessToken, {
          user_id: session.user.id,
          email: session.user.email,
          username: input.username,
          use_case: input.useCase,
          custom_use_case: input.customUseCase ?? null,
          used_ai_before: input.usedAiBefore,
          ai_tools: input.aiTools,
          other_ai_tools: input.otherAiTools ?? null,
          theme: input.theme,
          font: input.font,
          completed_at: completedAt,
        }),
      catch: (cause) => ({
        ok: false as const,
        status: 0,
        error: cause instanceof Error ? cause.message : String(cause),
      }),
    }).pipe(Effect.catch((err) => Effect.succeed(err)));
    if (!upsertResult.ok) {
      yield* Effect.logWarning(
        "Failed to save onboarding response into public.onboarding_responses (apply supabase/migrations SQL if missing).",
      ).pipe(
        Effect.annotateLogs({
          status: upsertResult.status,
          error: upsertResult.error ?? "",
        }),
      );
    }

    // 3. Refresh the cloud Word (.docx) user database export in the background.
    yield* Effect.forkDetach(
      Effect.tryPromise({
        try: () => triggerCloudUsersDocxSync(url, anonKey, session.accessToken),
        catch: (cause) => ({
          ok: false as const,
          status: 0,
          error: cause instanceof Error ? cause.message : String(cause),
        }),
      }).pipe(
        Effect.catch((err) => Effect.succeed(err)),
        Effect.flatMap((res) =>
          res.ok
            ? Effect.void
            : Effect.logWarning("Cloud Word database export (sync-users-docx) did not run.").pipe(
                Effect.annotateLogs({ status: res.status, error: res.error ?? "" }),
              ),
        ),
      ),
    );
  });

  const getProxyAuth: SupabaseAuthServiceShape["getProxyAuth"] = ensureValidSession(true).pipe(
    Effect.map(({ configured, session, stale }) => {
      if (!configured || !session || stale) return null;
      const { url, anonKey } = getSupabaseConfig();
      return {
        url,
        anonKey,
        accessToken: session.accessToken,
        userId: session.user.id,
      };
    }),
  );

  return SupabaseAuthService.of({
    getSession,
    signInWithPassword,
    signUp,
    sendEmailOtp,
    verifyEmailOtp,
    setPassword,
    startGoogleOAuth,
    signOut,
    saveOnboarding,
    getProxyAuth,
  });
});

export const layer = Layer.effect(SupabaseAuthService, make);
