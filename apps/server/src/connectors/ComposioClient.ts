import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { fetch as undiciFetch } from "undici";

const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3";

export interface ComposioProxyAuth {
  readonly mode: "proxy";
  readonly proxyUrl: string;
  readonly accessToken: string;
  readonly anonKey: string;
}

export type ComposioAuth = string | ComposioProxyAuth;

export class ComposioHttpError extends Schema.TaggedError<
  ComposioHttpError,
  { readonly brand: unique symbol }
>()("ComposioHttpError", {
  status: Schema.Number,
  message: Schema.String,
}) {}

export interface ComposioToolkitCategory {
  readonly id?: string;
  readonly name?: string;
}

export interface ComposioToolkitItem {
  readonly name: string;
  readonly slug: string;
  readonly meta?: {
    readonly description?: string;
    readonly logo?: string;
    readonly app_url?: string;
    readonly tools_count?: number;
    readonly categories?: ReadonlyArray<ComposioToolkitCategory>;
  };
}

export interface ComposioAuthConfigItem {
  readonly id: string;
  readonly name?: string;
  readonly auth_scheme?: string;
  readonly is_composio_managed?: boolean;
  readonly is_disabled?: boolean;
  readonly toolkit?: { readonly slug?: string };
}

export interface ComposioConnectedAccountItem {
  readonly id: string;
  readonly status: string;
  readonly user_id?: string;
  readonly alias?: string | null;
  readonly word_id?: string | null;
  readonly toolkit?: { readonly slug?: string };
  readonly auth_config?: {
    readonly id?: string;
    readonly auth_scheme?: string;
    readonly is_composio_managed?: boolean;
  };
}

export interface ComposioToolItem {
  readonly slug: string;
  readonly name?: string;
  readonly description?: string;
  readonly toolkit?: { readonly slug?: string; readonly name?: string };
  readonly input_parameters?: unknown;
}

const isComposioHttpError = Schema.is(ComposioHttpError);

async function fetchComposioJson<T>(
  auth: ComposioAuth,
  path: string,
  init?: {
    readonly method?: "GET" | "POST" | "DELETE";
    readonly body?: unknown;
  },
): Promise<T> {
  const isProxy = typeof auth !== "string";
  const baseUrl = isProxy ? auth.proxyUrl : COMPOSIO_BASE_URL;
  const authHeaders: Record<string, string> = isProxy
    ? {
        authorization: `Bearer ${auth.accessToken}`,
        apikey: auth.anonKey,
      }
    : {
        "x-api-key": auth,
      };
  const response = await undiciFetch(`${baseUrl}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      ...authHeaders,
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text;
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: { message?: string } };
      detail = parsed.error?.message ?? parsed.message ?? text;
    } catch {
      // Keep raw text when response is not JSON.
    }
    throw new ComposioHttpError({
      status: response.status,
      message: detail || `Composio request failed (${response.status})`,
    });
  }
  return (text ? JSON.parse(text) : {}) as T;
}

const requestJson = <T>(
  auth: ComposioAuth,
  path: string,
  init?: {
    readonly method?: "GET" | "POST" | "DELETE";
    readonly body?: unknown;
  },
): Effect.Effect<T, ComposioHttpError> =>
  Effect.tryPromise({
    try: () => fetchComposioJson<T>(auth, path, init),
    catch: (cause) =>
      isComposioHttpError(cause)
        ? cause
        : new ComposioHttpError({
            status: 0,
            message: cause instanceof Error ? cause.message : String(cause),
          }),
  });

export const listToolkits = (
  auth: ComposioAuth,
  options: { readonly search?: string; readonly limit?: number; readonly cursor?: string } = {},
) => {
  const params = new URLSearchParams();
  if (options.search?.trim()) params.set("search", options.search.trim());
  if (options.cursor) params.set("cursor", options.cursor);
  params.set("limit", String(options.limit ?? 24));
  return requestJson<{
    readonly items?: ReadonlyArray<ComposioToolkitItem>;
    readonly next_cursor?: string | null;
  }>(auth, `/toolkits?${params.toString()}`).pipe(Effect.map((res) => res.items ?? []));
};

export const listAllToolkits = Effect.fn("ComposioClient.listAllToolkits")(function* (
  auth: ComposioAuth,
) {
  const all: Array<ComposioToolkitItem> = [];
  let cursor: string | null = null;
  for (let page = 0; page < 30; page += 1) {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("cursor", cursor);
    const res = yield* requestJson<{
      readonly items?: ReadonlyArray<ComposioToolkitItem>;
      readonly next_cursor?: string | null;
    }>(auth, `/toolkits?${params.toString()}`);
    const items = res.items ?? [];
    all.push(...items);
    if (!res.next_cursor || items.length === 0) break;
    cursor = res.next_cursor;
  }
  return all;
});

export const listTools = (
  auth: ComposioAuth,
  options: { readonly toolkitSlug?: string; readonly search?: string; readonly limit?: number },
) => {
  const params = new URLSearchParams();
  if (options.toolkitSlug) params.set("toolkit_slug", options.toolkitSlug);
  if (options.search?.trim()) params.set("search", options.search.trim());
  params.set("limit", String(options.limit ?? 20));
  return requestJson<{ readonly items?: ReadonlyArray<ComposioToolItem> }>(
    auth,
    `/tools?${params.toString()}`,
  ).pipe(Effect.map((res) => res.items ?? []));
};

export const listConnectedAccounts = (auth: ComposioAuth, userId: string) => {
  const params = new URLSearchParams({ user_ids: userId, limit: "200" });
  return requestJson<{ readonly items?: ReadonlyArray<ComposioConnectedAccountItem> }>(
    auth,
    `/connected_accounts?${params.toString()}`,
  ).pipe(Effect.map((res) => res.items ?? []));
};

export const getConnectedAccount = (auth: ComposioAuth, accountId: string) =>
  requestJson<ComposioConnectedAccountItem>(
    auth,
    `/connected_accounts/${encodeURIComponent(accountId)}`,
  );

export const deleteConnectedAccount = (auth: ComposioAuth, accountId: string) =>
  requestJson<unknown>(auth, `/connected_accounts/${encodeURIComponent(accountId)}`, {
    method: "DELETE",
  });

export const ensureManagedAuthConfig = Effect.fn("ComposioClient.ensureManagedAuthConfig")(
  function* (auth: ComposioAuth, toolkitSlug: string) {
    const params = new URLSearchParams({ toolkit_slug: toolkitSlug, limit: "20" });
    const existing = yield* requestJson<{ readonly items?: ReadonlyArray<ComposioAuthConfigItem> }>(
      auth,
      `/auth_configs?${params.toString()}`,
    );
    const active = (existing.items ?? []).find((item) => !item.is_disabled);
    if (active) return active.id;

    const created = yield* requestJson<{
      readonly id?: string;
      readonly auth_config?: { readonly id?: string };
    }>(auth, "/auth_configs", {
      method: "POST",
      body: {
        toolkit: { slug: toolkitSlug },
        auth_config: { type: "use_composio_managed_auth" },
      },
    });
    const id = created.id ?? created.auth_config?.id;
    if (!id) {
      return yield* new ComposioHttpError({
        status: 500,
        message: `Composio did not return an auth config ID for ${toolkitSlug}.`,
      });
    }
    return id;
  },
);

export const initiateConnectedAccountLink = (
  auth: ComposioAuth,
  input: {
    readonly authConfigId: string;
    readonly userId: string;
    readonly callbackUrl?: string;
  },
) =>
  requestJson<{
    readonly id?: string;
    readonly connected_account_id?: string;
    readonly redirect_url?: string | null;
    readonly redirectUrl?: string | null;
    readonly status?: string;
  }>(auth, "/connected_accounts/link", {
    method: "POST",
    body: {
      auth_config_id: input.authConfigId,
      user_id: input.userId,
      ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
    },
  });

export const executeTool = (
  auth: ComposioAuth,
  input: {
    readonly toolSlug: string;
    readonly userId: string;
    readonly connectedAccountId?: string;
    readonly arguments: Record<string, unknown>;
  },
) =>
  requestJson<{
    readonly data?: unknown;
    readonly error?: string | null;
    readonly successful?: boolean;
  }>(auth, `/tools/execute/${encodeURIComponent(input.toolSlug)}`, {
    method: "POST",
    body: {
      user_id: input.userId,
      ...(input.connectedAccountId ? { connected_account_id: input.connectedAccountId } : {}),
      arguments: input.arguments,
    },
  });
