// @effect-diagnostics effectFnOpportunity:off
// Authenticated HTTP management bridge for Von's headless 9Router backend.
// Mounted at /api/nine-router/* so Von's Settings panel and model picker can
// manage catalog providers, OAuth flows, custom nodes, live models, and usage
// without exposing 9Router's per-launch bearer token to the renderer.

import { AuthOrchestrationReadScope, AuthProvidersManageScope } from "@von/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { ProviderRegistry } from "./ProviderRegistry.ts";
import {
  NineRouterError,
  NineRouterService,
  type NineRouterConnectionInput,
  type NineRouterNodeInput,
} from "./NineRouterService.ts";

const triggerProviderRegistryRefresh = Effect.gen(function* () {
  const registryOpt = yield* Effect.serviceOption(ProviderRegistry);
  if (registryOpt._tag === "Some") {
    yield* registryOpt.value.refresh().pipe(Effect.forkDetach, Effect.asVoid);
  }
});

function jsonError(status: number, message: string): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.jsonUnsafe({ error: message }, { status });
}

function mapRouterError(err: NineRouterError): HttpServerResponse.HttpServerResponse {
  const status = err.status === 400 || err.status === 404 || err.status === 409 ? err.status : 502;
  return jsonError(status, err.message);
}

const authorize = Effect.fn("NineRouterHttp.authorize")(function* (requiredScope: string) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* serverAuth
    .authenticateHttpRequest(request)
    .pipe(Effect.mapError(() => jsonError(401, "Unauthorized")));
  if (!session.scopes.includes(requiredScope as never)) {
    return yield* Effect.fail(jsonError(403, `Missing required scope: ${requiredScope}`));
  }
  return session;
});

function readJsonBody(
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<Record<string, unknown>> {
  return request.json.pipe(
    Effect.map((v) =>
      v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {},
    ),
    Effect.orElseSucceed(() => ({}) as Record<string, unknown>),
  );
}

function getQueryParam(request: HttpServerRequest.HttpServerRequest, key: string): string | null {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    return url.searchParams.get(key);
  } catch {
    return null;
  }
}

const getStatusRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/status",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const nineRouter = yield* NineRouterService;
    return HttpServerResponse.jsonUnsafe(yield* nineRouter.getStatus());
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getCatalogRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/catalog",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const refresh = getQueryParam(request, "refresh") === "1";
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.getCatalog(refresh).pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getProvidersRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/providers",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.listProviders(true).pipe(Effect.mapError(mapRouterError));
    const hints = yield* nineRouter.getReconnectHints();
    return HttpServerResponse.jsonUnsafe({ ...data, reconnectHints: hints });
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const createProviderRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    if (typeof body["provider"] !== "string" || body["provider"].trim().length === 0) {
      return jsonError(400, "provider is required");
    }
    const nineRouter = yield* NineRouterService;
    const input: NineRouterConnectionInput = {
      provider: body["provider"].trim(),
      allowOverwrite: body["allowOverwrite"] !== false,
      ...(typeof body["id"] === "string" ? { id: body["id"] } : {}),
      ...(typeof body["apiKey"] === "string" ? { apiKey: body["apiKey"] } : {}),
      ...(typeof body["name"] === "string" ? { name: body["name"] } : {}),
      ...(typeof body["displayName"] === "string" ? { displayName: body["displayName"] } : {}),
      ...(typeof body["defaultModel"] === "string" ? { defaultModel: body["defaultModel"] } : {}),
      ...(body["providerSpecificData"] && typeof body["providerSpecificData"] === "object"
        ? { providerSpecificData: body["providerSpecificData"] as Record<string, unknown> }
        : {}),
    };
    const data = yield* nineRouter.createProvider(input).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data, { status: 201 });
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const validateProviderRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers/validate",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    if (typeof body["provider"] !== "string" || body["provider"].trim().length === 0) {
      return jsonError(400, "provider is required");
    }
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter
      .validateProvider({
        provider: body["provider"].trim(),
        ...(typeof body["apiKey"] === "string" ? { apiKey: body["apiKey"] } : {}),
        ...(body["providerSpecificData"] && typeof body["providerSpecificData"] === "object"
          ? { providerSpecificData: body["providerSpecificData"] as Record<string, unknown> }
          : {}),
      })
      .pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const webLoginRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers/web-login",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.webLogin(body).pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getWebLoginStatusRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/providers/web-login",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const provider = getQueryParam(request, "provider") ?? "";
    if (!provider.trim()) return jsonError(400, "provider is required");
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter
      .getWebLoginStatus(provider.trim())
      .pipe(Effect.mapError(mapRouterError));
    if (data["status"] === "success") {
      yield* triggerProviderRegistryRefresh;
    }
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const cancelWebLoginRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers/web-login/cancel",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const provider = typeof body["provider"] === "string" ? body["provider"].trim() : "";
    if (!provider) return jsonError(400, "provider is required");
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.cancelWebLogin(provider).pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const cursorAutoImportRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/cursor/auto-import",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.autoImportCursor().pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const cursorImportRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/cursor/import",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.importCursor(body).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const gitlabPatRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/gitlab/pat",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.gitlabPat(body).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const testProviderRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers/:id/test",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const id = params["id"];
    if (!id) return jsonError(400, "id is required");
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.testProvider(id).pipe(Effect.mapError(mapRouterError));
    if (data["valid"] === true) {
      yield* triggerProviderRegistryRefresh;
    }
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const deleteProviderRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/providers/:id/delete",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const id = params["id"];
    if (!id) return jsonError(400, "id is required");
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.deleteProvider(id).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getProviderModelsRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/providers/:id/models",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const params = yield* HttpRouter.params;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const id = params["id"];
    if (!id) return jsonError(400, "id is required");
    const refresh = getQueryParam(request, "refresh") === "1";
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter
      .getProviderModels(id, refresh)
      .pipe(Effect.mapError(mapRouterError));
    if (refresh) {
      yield* triggerProviderRegistryRefresh;
    }
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getNodesRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/nodes",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.listNodes().pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

function validateHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const createNodeRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/nodes",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const name = typeof body["name"] === "string" ? body["name"].trim() : "";
    const prefix = typeof body["prefix"] === "string" ? body["prefix"].trim() : "";
    const baseUrl = typeof body["baseUrl"] === "string" ? body["baseUrl"].trim() : "";
    const rawType = typeof body["type"] === "string" ? body["type"] : "openai-compatible";
    if (!name || !prefix || !baseUrl) {
      return jsonError(400, "name, prefix, and baseUrl are required");
    }
    if (
      rawType !== "openai-compatible" &&
      rawType !== "anthropic-compatible" &&
      rawType !== "custom-embedding"
    ) {
      return jsonError(400, "Invalid node type");
    }
    if (!validateHttpUrl(baseUrl)) {
      return jsonError(400, "baseUrl must be a valid http or https URL");
    }
    const input: NineRouterNodeInput = {
      name,
      prefix,
      type: rawType,
      baseUrl,
      ...(body["apiType"] === "chat" || body["apiType"] === "responses"
        ? { apiType: body["apiType"] }
        : rawType === "openai-compatible"
          ? { apiType: "chat" }
          : {}),
      ...(typeof body["apiKey"] === "string" ? { apiKey: body["apiKey"] } : {}),
    };
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.createNode(input).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data, { status: 201 });
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const deleteNodeRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/nodes/:id/delete",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const id = params["id"];
    if (!id) return jsonError(400, "id is required");
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.deleteNode(id).pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getModelsRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/models",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const kind = getQueryParam(request, "kind") ?? undefined;
    const refresh = getQueryParam(request, "refresh") === "1";
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter
      .listModels({ kind, refresh })
      .pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const refreshModelsRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/models/refresh",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const kind = typeof body["kind"] === "string" ? body["kind"] : undefined;
    const nineRouter = yield* NineRouterService;
    const provRes = yield* nineRouter
      .listProviders(false)
      .pipe(Effect.orElseSucceed(() => ({ connections: [] })));
    const connections = Array.isArray(provRes["connections"])
      ? (provRes["connections"] as ReadonlyArray<Record<string, unknown>>)
      : [];
    const activeIds = connections
      .filter((c) => c["isActive"] !== false && typeof c["id"] === "string")
      .map((c) => String(c["id"]));
    if (activeIds.length > 0) {
      yield* Effect.forEach(
        activeIds,
        (connId) => nineRouter.getProviderModels(connId, true).pipe(Effect.ignore),
        { concurrency: 4 },
      );
    }
    const data = yield* nineRouter
      .listModels({ kind, refresh: true })
      .pipe(Effect.mapError(mapRouterError));
    yield* triggerProviderRegistryRefresh;
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getUsageRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/usage",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const nineRouter = yield* NineRouterService;
    const data = yield* nineRouter.getUsageStats().pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(data);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getLogsRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/logs",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const nineRouter = yield* NineRouterService;
    const lines = yield* nineRouter.getRecentLogs();
    return HttpServerResponse.jsonUnsafe({ lines });
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const restartRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/restart",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const nineRouter = yield* NineRouterService;
    const status = yield* nineRouter.restart().pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(status);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const startOAuthRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/:provider/start",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const provider = params["provider"];
    if (!provider) return jsonError(400, "provider is required");
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const nineRouter = yield* NineRouterService;
    const session = yield* nineRouter
      .startOAuth({
        provider,
        ...(body["oauthMeta"] && typeof body["oauthMeta"] === "object"
          ? { oauthMeta: body["oauthMeta"] as Record<string, string> }
          : {}),
        ...(body["idcConfig"] && typeof body["idcConfig"] === "object"
          ? {
              idcConfig: body["idcConfig"] as { startUrl?: string; region?: string },
            }
          : {}),
        ...(typeof body["reconnectConnectionId"] === "string"
          ? { reconnectConnectionId: body["reconnectConnectionId"] }
          : {}),
      })
      .pipe(Effect.mapError(mapRouterError));
    return HttpServerResponse.jsonUnsafe(session);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const getOAuthStatusRoute = HttpRouter.add(
  "GET",
  "/api/nine-router/oauth/:provider/status",
  Effect.gen(function* () {
    yield* authorize(AuthOrchestrationReadScope);
    const params = yield* HttpRouter.params;
    const provider = params["provider"];
    if (!provider) return jsonError(400, "provider is required");
    const request = yield* HttpServerRequest.HttpServerRequest;
    const sessionId = getQueryParam(request, "sessionId") ?? undefined;
    const nineRouter = yield* NineRouterService;
    const status = yield* nineRouter.getOAuthStatus(provider, sessionId);
    if (!status) return jsonError(404, "No active OAuth session");
    if (status.status === "done") {
      yield* triggerProviderRegistryRefresh;
    }
    return HttpServerResponse.jsonUnsafe(status);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const completeOAuthRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/:provider/complete",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const provider = params["provider"];
    if (!provider) return jsonError(400, "provider is required");
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const input = typeof body["input"] === "string" ? body["input"] : "";
    if (!input.trim()) return jsonError(400, "input is required");
    const mode =
      body["mode"] === "callback" ||
      body["mode"] === "manual-code" ||
      body["mode"] === "paste-token"
        ? body["mode"]
        : undefined;
    const nineRouter = yield* NineRouterService;
    const session = yield* nineRouter
      .completeOAuth(provider, {
        input,
        ...(typeof body["sessionId"] === "string" ? { sessionId: body["sessionId"] } : {}),
        ...(mode ? { mode } : {}),
      })
      .pipe(Effect.mapError(mapRouterError));
    if (session.status === "done") {
      yield* triggerProviderRegistryRefresh;
    }
    return HttpServerResponse.jsonUnsafe(session);
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

const cancelOAuthRoute = HttpRouter.add(
  "POST",
  "/api/nine-router/oauth/:provider/cancel",
  Effect.gen(function* () {
    yield* authorize(AuthProvidersManageScope);
    const params = yield* HttpRouter.params;
    const provider = params["provider"];
    if (!provider) return jsonError(400, "provider is required");
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJsonBody(request);
    const nineRouter = yield* NineRouterService;
    const cancelled = yield* nineRouter.cancelOAuth(
      provider,
      typeof body["sessionId"] === "string" ? body["sessionId"] : undefined,
    );
    return HttpServerResponse.jsonUnsafe({ cancelled });
  }).pipe(Effect.catch((res) => Effect.succeed(res))),
);

export const routeLayer = Layer.mergeAll(
  getStatusRoute,
  getCatalogRoute,
  getProvidersRoute,
  createProviderRoute,
  validateProviderRoute,
  webLoginRoute,
  getWebLoginStatusRoute,
  cancelWebLoginRoute,
  cursorAutoImportRoute,
  cursorImportRoute,
  gitlabPatRoute,
  testProviderRoute,
  deleteProviderRoute,
  getProviderModelsRoute,
  getNodesRoute,
  createNodeRoute,
  deleteNodeRoute,
  getModelsRoute,
  refreshModelsRoute,
  getUsageRoute,
  getLogsRoute,
  restartRoute,
  startOAuthRoute,
  getOAuthStatusRoute,
  completeOAuthRoute,
  cancelOAuthRoute,
);
