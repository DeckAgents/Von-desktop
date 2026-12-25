const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3";
const TOOLKIT_CACHE_TTL_MS = 15 * 60 * 1000;

interface CachedEntry {
  readonly expiresAt: number;
  readonly status: number;
  readonly body: string;
}

const toolkitCache = new Map<string, CachedEntry>();

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json",
    },
  });
}

function rawJsonResponse(text: string, status: number): Response {
  return new Response(text, {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json",
    },
  });
}

async function verifySupabaseUser(authHeader: string | null): Promise<{ id: string } | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: "GET",
    headers: {
      authorization: authHeader,
      apikey: supabaseAnonKey,
    },
  });
  if (!res.ok) {
    return null;
  }
  const user = (await res.json()) as { id?: string; is_anonymous?: boolean };
  if (!user?.id || user.is_anonymous) {
    return null;
  }
  return { id: user.id };
}

async function forwardToComposio(
  apiKey: string,
  pathWithQuery: string,
  init?: {
    readonly method?: "GET" | "POST" | "DELETE";
    readonly body?: unknown;
  },
): Promise<{ status: number; text: string }> {
  const response = await fetch(`${COMPOSIO_BASE_URL}${pathWithQuery}`, {
    method: init?.method ?? "GET",
    headers: {
      "x-api-key": apiKey,
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, text };
}

function buildAllowedQuery(url: URL, allowedKeys: ReadonlyArray<string>): string {
  const params = new URLSearchParams();
  for (const key of allowedKeys) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== "") {
      params.set(key, value);
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const composioApiKey = Deno.env.get("COMPOSIO_API_KEY")?.trim();
  if (!composioApiKey) {
    return jsonResponse({ error: { message: "Server missing COMPOSIO_API_KEY." } }, 500);
  }

  const user = await verifySupabaseUser(req.headers.get("authorization"));
  if (!user) {
    return jsonResponse({ error: { message: "Unauthorized." } }, 401);
  }

  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^(\/functions\/v1)?\/composio-proxy/, "") || "/";

  // 1. GET /toolkits (cached per isolate)
  if (req.method === "GET" && subPath === "/toolkits") {
    const query = buildAllowedQuery(url, ["search", "cursor", "limit"]);
    const cacheKey = `/toolkits${query}`;
    const cached = toolkitCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return rawJsonResponse(cached.body, cached.status);
    }
    const result = await forwardToComposio(composioApiKey, cacheKey);
    if (result.status >= 200 && result.status < 300) {
      if (toolkitCache.size > 200) {
        toolkitCache.clear();
      }
      toolkitCache.set(cacheKey, {
        expiresAt: Date.now() + TOOLKIT_CACHE_TTL_MS,
        status: result.status,
        body: result.text,
      });
    }
    return rawJsonResponse(result.text, result.status);
  }

  // 2. GET /tools
  if (req.method === "GET" && subPath === "/tools") {
    const query = buildAllowedQuery(url, ["toolkit_slug", "search", "limit"]);
    const result = await forwardToComposio(composioApiKey, `/tools${query}`);
    return rawJsonResponse(result.text, result.status);
  }

  // 3. GET /auth_configs
  if (req.method === "GET" && subPath === "/auth_configs") {
    const query = buildAllowedQuery(url, ["toolkit_slug", "limit"]);
    const result = await forwardToComposio(composioApiKey, `/auth_configs${query}`);
    return rawJsonResponse(result.text, result.status);
  }

  // 4. POST /auth_configs (managed auth only)
  if (req.method === "POST" && subPath === "/auth_configs") {
    const body = await parseJsonBody(req);
    const toolkit = body?.toolkit as { slug?: unknown } | undefined;
    const authConfig = body?.auth_config as { type?: unknown } | undefined;
    if (
      typeof toolkit?.slug !== "string" ||
      !toolkit.slug.trim() ||
      authConfig?.type !== "use_composio_managed_auth"
    ) {
      return jsonResponse({ error: { message: "Invalid auth_config request." } }, 400);
    }
    const result = await forwardToComposio(composioApiKey, "/auth_configs", {
      method: "POST",
      body: {
        toolkit: { slug: toolkit.slug.trim() },
        auth_config: { type: "use_composio_managed_auth" },
      },
    });
    return rawJsonResponse(result.text, result.status);
  }

  // 5. GET /connected_accounts (forced to verified user.id)
  if (req.method === "GET" && subPath === "/connected_accounts") {
    const params = new URLSearchParams({ user_ids: user.id, limit: "200" });
    const result = await forwardToComposio(
      composioApiKey,
      `/connected_accounts?${params.toString()}`,
    );
    return rawJsonResponse(result.text, result.status);
  }

  // 6. POST /connected_accounts/link (forced to verified user.id)
  if (req.method === "POST" && subPath === "/connected_accounts/link") {
    const body = await parseJsonBody(req);
    if (!body || typeof body.auth_config_id !== "string" || !body.auth_config_id.trim()) {
      return jsonResponse({ error: { message: "auth_config_id is required." } }, 400);
    }
    const result = await forwardToComposio(composioApiKey, "/connected_accounts/link", {
      method: "POST",
      body: {
        auth_config_id: body.auth_config_id.trim(),
        user_id: user.id,
        ...(typeof body.callback_url === "string" && body.callback_url.trim()
          ? { callback_url: body.callback_url.trim() }
          : {}),
      },
    });
    return rawJsonResponse(result.text, result.status);
  }

  // 7. GET or DELETE /connected_accounts/:id (ownership verified)
  const accountMatch = /^\/connected_accounts\/([^/]+)$/.exec(subPath);
  if (accountMatch && (req.method === "GET" || req.method === "DELETE")) {
    const accountId = decodeURIComponent(accountMatch[1]!);
    const lookup = await forwardToComposio(
      composioApiKey,
      `/connected_accounts/${encodeURIComponent(accountId)}`,
    );
    if (lookup.status < 200 || lookup.status >= 300) {
      return rawJsonResponse(lookup.text, lookup.status);
    }
    let account: { user_id?: string } | null = null;
    try {
      account = JSON.parse(lookup.text) as { user_id?: string };
    } catch {
      return jsonResponse({ error: { message: "Invalid response from Composio." } }, 502);
    }
    if (!account?.user_id || account.user_id !== user.id) {
      return jsonResponse({ error: { message: "Forbidden." } }, 403);
    }
    if (req.method === "GET") {
      return rawJsonResponse(lookup.text, lookup.status);
    }
    const deleted = await forwardToComposio(
      composioApiKey,
      `/connected_accounts/${encodeURIComponent(accountId)}`,
      { method: "DELETE" },
    );
    return rawJsonResponse(deleted.text, deleted.status);
  }

  // 8. POST /tools/execute/:toolSlug (forced to verified user.id)
  const executeMatch = /^\/tools\/execute\/([^/]+)$/.exec(subPath);
  if (executeMatch && req.method === "POST") {
    const toolSlug = decodeURIComponent(executeMatch[1]!);
    const body = await parseJsonBody(req);
    if (!body) {
      return jsonResponse({ error: { message: "Invalid JSON body." } }, 400);
    }
    const result = await forwardToComposio(
      composioApiKey,
      `/tools/execute/${encodeURIComponent(toolSlug)}`,
      {
        method: "POST",
        body: {
          user_id: user.id,
          ...(typeof body.connected_account_id === "string" && body.connected_account_id.trim()
            ? { connected_account_id: body.connected_account_id.trim() }
            : {}),
          arguments:
            body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
              ? body.arguments
              : {},
        },
      },
    );
    return rawJsonResponse(result.text, result.status);
  }

  return jsonResponse({ error: { message: "Not found." } }, 404);
});
