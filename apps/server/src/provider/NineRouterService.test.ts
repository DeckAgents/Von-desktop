/* oxlint-disable deckcode/no-manual-effect-runtime-in-tests deckcode/no-real-time-wait-in-tests deckcode/no-global-process-runtime -- spawns real loopback HTTP test sidecar */
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@von/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { enrichCatalogResponse, groupRouterModels } from "./NineRouterCatalog.ts";
import { readMigrationMarker, runOneTimeMigration } from "./NineRouterMigration.ts";
import { NineRouterOAuthManager } from "./NineRouterOAuth.ts";
import {
  assertSafeNineRouterDataDir,
  buildSanitizedRouterEnv,
  redactRouterSecrets,
} from "./NineRouterRuntime.ts";
import {
  buildNineRouterProviderSnapshots,
  hydrateNineRouterEffortRoutes,
  resolveNineRouterEffortModel,
  resolveNineRouterEffortRoute,
} from "./NineRouterProviderSnapshots.ts";
import {
  collectSeedEntriesFromSettings,
  detectNineRouterEntrypoint,
  makeNineRouterService,
  type NineRouterServiceShape,
} from "./NineRouterService.ts";

describe("NineRouterService", () => {
  it("collects API-key entries, custom OpenAI-compatible nodes, and OAuth reconnect hints", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        codex: {
          driver: "codex",
          displayName: "My OpenAI",
          config: { apiKey: "sk-openai-test-123" },
        },
        claude: {
          driver: "claude",
          displayName: "Claude Account",
          enabled: true,
          config: {},
        },
        antigravity: {
          driver: "antigravity",
          displayName: "Antigravity",
          enabled: true,
          config: {},
        },
        antigravity_2: {
          driver: "antigravity",
          displayName: "antigravity_2",
          enabled: true,
          config: {},
        },
        localOllama: {
          driver: "openaiCompatible",
          displayName: "Local Ollama",
          config: { baseUrl: "http://127.0.0.1:11434/v1" },
        },
      } as ServerSettings["providerInstances"],
    };

    const { entries, skippedOAuth } = collectSeedEntriesFromSettings(settings, {
      OPENAI_API_KEY: "sk-openai-test-123", // duplicate of codex
      GROQ_API_KEY: "gsk-groq-test-789",
    });

    expect(entries.map((e) => e.kind)).toEqual(["provider", "custom-node", "provider"]);
    expect(entries.map((e) => e.provider)).toEqual(["openai", "openai-compatible", "groq"]);
    expect(skippedOAuth).toHaveLength(2);
    expect(skippedOAuth[0]?.instanceId).toBe("claude");
    expect(skippedOAuth[0]?.provider).toBe("claude");
    expect(skippedOAuth[1]?.instanceId).toBe("antigravity");
    expect(skippedOAuth[1]?.provider).toBe("antigravity");
  });

  it("normalizes and deduplicates legacy skippedOAuth entries in readMigrationMarker", () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-marker-"));
    try {
      NodeFS.writeFileSync(
        NodePath.join(tmp, "von-migrated.json"),
        JSON.stringify({
          migratedAt: "2026-12-26T09:06:28.067Z",
          skippedOAuth: [
            {
              instanceId: "antigravity",
              driver: "antigravity",
              provider: "gemini",
              displayName: "Antigravity",
              reason: "Sign in again",
            },
            {
              instanceId: "antigravity_2",
              driver: "antigravity",
              provider: "gemini",
              displayName: "antigravity_2",
              reason: "Sign in again",
            },
          ],
        }),
        "utf8",
      );
      const marker = readMigrationMarker(tmp);
      expect(marker?.skippedOAuth).toHaveLength(1);
      expect(marker?.skippedOAuth?.[0]).toEqual(
        expect.objectContaining({
          instanceId: "antigravity",
          driver: "antigravity",
          provider: "antigravity",
          displayName: "Antigravity",
        }),
      );
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("runs one-time migration idempotently and skips second run", async () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-mig-"));
    try {
      const createdNodes: Array<unknown> = [];
      const createdConns: Array<unknown> = [];
      const settings: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          custom: {
            driver: "openaiCompatible",
            displayName: "My VLLM",
            config: { baseUrl: "http://127.0.0.1:8000/v1", apiKey: "sk-vllm-123456" },
          },
          codex: {
            driver: "codex",
            displayName: "Codex OAuth",
            enabled: true,
            config: {},
          },
        } as ServerSettings["providerInstances"],
      };
      const first = await runOneTimeMigration({
        dataDir: tmp,
        settings,
        env: {},
        createNode: async (n) => {
          createdNodes.push(n);
          return { node: { id: "openai-compatible-chat-1" } };
        },
        createConnection: async (c) => {
          createdConns.push(c);
          return { id: "c1" };
        },
      });
      expect(first.skipped).toBe(false);
      expect(createdNodes).toHaveLength(1);
      expect(createdConns).toHaveLength(1);
      expect(first.skippedOAuth).toHaveLength(1);

      const second = await runOneTimeMigration({
        dataDir: tmp,
        settings,
        env: {},
        createNode: async () => ({ node: { id: "should-not-run" } }),
        createConnection: async () => ({}),
      });
      expect(second.skipped).toBe(true);
      expect(second.skippedOAuth).toHaveLength(1);
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses unsafe user-home 9Router data directories", () => {
    expect(() =>
      assertSafeNineRouterDataDir(NodePath.join(NodeOS.homedir(), ".9router")),
    ).toThrow();
    expect(() =>
      assertSafeNineRouterDataDir(NodePath.join(NodeOS.homedir(), ".9router", "nested")),
    ).toThrow();
    if (process.platform === "win32") {
      const appData =
        process.env["APPDATA"] ?? NodePath.join(NodeOS.homedir(), "AppData", "Roaming");
      expect(() => assertSafeNineRouterDataDir(NodePath.join(appData, "9router"))).toThrow();
    }
    const safeDir = NodePath.join(NodeOS.tmpdir(), "von-state", "9router");
    expect(assertSafeNineRouterDataDir(safeDir)).toBe(NodePath.resolve(safeDir));
  });

  it("sanitizes child env, strips global proxies, and sets ELECTRON_RUN_AS_NODE when requested", () => {
    const env = buildSanitizedRouterEnv({
      port: 43210,
      dataDir: NodePath.join(NodeOS.tmpdir(), "von-9r-env"),
      token: "secret-tok-123456",
      useElectronAsNode: true,
      baseEnv: {
        PATH: "/usr/bin",
        HTTP_PROXY: "http://evil-proxy:8080",
        HTTPS_PROXY: "http://evil-proxy:8080",
        ALL_PROXY: "socks5://evil-proxy:1080",
        OPENAI_API_KEY: "sk-leak-should-not-pass",
      },
    });
    expect(env["HOSTNAME"]).toBe("127.0.0.1");
    expect(env["PORT"]).toBe("43210");
    expect(env["VON_ROUTER_HEADLESS"]).toBe("1");
    expect(env["ELECTRON_RUN_AS_NODE"]).toBe("1");
    expect(env["HTTP_PROXY"]).toBeUndefined();
    expect(env["HTTPS_PROXY"]).toBeUndefined();
    expect(env["ALL_PROXY"]).toBeUndefined();
    expect(env["OPENAI_API_KEY"]).toBeUndefined();
  });

  it("redacts bearer tokens and API keys from logs/errors", () => {
    const raw =
      "Authorization: Bearer abcdef1234567890 token=mysecretval sk-proj-123456789012345678";
    const redacted = redactRouterSecrets(raw, ["mysecretval"]);
    expect(redacted).not.toContain("abcdef1234567890");
    expect(redacted).not.toContain("mysecretval");
    expect(redacted).not.toContain("sk-proj-123456789012345678");
  });

  it("classifies catalog auth flows and strips combos when grouping models", () => {
    const catalog = enrichCatalogResponse({
      providers: [
        {
          id: "github",
          alias: "gh",
          name: "GitHub Copilot",
          category: "oauth",
          authModes: ["oauth"],
          hasOAuth: true,
          hidden: false,
          serviceKinds: ["llm"],
        },
        {
          id: "opencode",
          alias: "oc",
          name: "OpenCode Free",
          category: "free",
          authModes: ["none"],
          hasOAuth: false,
          noAuth: true,
          hidden: false,
          serviceKinds: ["llm"],
        },
      ],
      customNodeTypes: [],
    });
    expect(catalog.providers[0]?.oauthFlow).toBe("device_code");
    expect(catalog.providers[1]?.oauthFlow).toBeNull();

    const cursorCat = enrichCatalogResponse({
      providers: [
        {
          id: "cursor",
          alias: "cu",
          name: "Cursor",
          category: "oauth",
          authModes: ["oauth"],
          hasOAuth: true,
          hidden: false,
          serviceKinds: ["llm"],
        },
      ],
      customNodeTypes: [],
    });
    expect(cursorCat.providers[0]?.oauthFlow).toBe("import_token");

    const grouped = groupRouterModels({
      data: [
        { id: "fast-combo", owned_by: "combo" },
        { id: "oc/union-alpha", owned_by: "oc" },
        { id: "openai/gpt-4o", owned_by: "openai" },
      ],
    });
    expect(grouped.models.map((m) => m.id)).toEqual(["oc/union-alpha", "openai/gpt-4o"]);
    expect(grouped.groups.map((g) => g.providerKey)).toEqual(["oc", "openai"]);
  });

  it("drives device-code OAuth polling and loopback authorization-code completion", async () => {
    let pollCalls = 0;
    const manager = new NineRouterOAuthManager(async (path, init) => {
      if (path.startsWith("/api/oauth/github/device-code")) {
        return {
          device_code: "dev_123",
          user_code: "ABCD-EFGH",
          verification_uri: "https://github.com/login/device",
          interval: 0.05,
          expires_in: 30,
        };
      }
      if (path === "/api/oauth/github/poll") {
        pollCalls += 1;
        if (pollCalls >= 2) {
          return { success: true, connection: { id: "gh_conn", provider: "github" } };
        }
        return { success: false, pending: true, error: "authorization_pending" };
      }
      if (path.startsWith("/api/oauth/claude/authorize")) {
        const u = new URL(`http://127.0.0.1${path}`);
        return {
          authUrl: "https://claude.ai/oauth/authorize",
          state: "st_abc",
          codeVerifier: "ver_123",
          redirectUri: u.searchParams.get("redirect_uri"),
        };
      }
      if (path === "/api/oauth/claude/exchange") {
        expect((init?.body as Record<string, unknown> | undefined)?.["code"]).toBe("code_xyz");
        return { success: true, connection: { id: "cl_conn", provider: "claude" } };
      }
      return { success: true };
    });

    try {
      const device = await manager.start({ provider: "github" });
      expect(device.flow).toBe("device_code");
      expect(device.userCode).toBe("ABCD-EFGH");
      await new Promise((r) => setTimeout(r, 260));
      const deviceStatus = manager.getStatus("github", device.sessionId);
      expect(deviceStatus?.status).toBe("done");
      expect(deviceStatus?.connection?.["id"]).toBe("gh_conn");

      const authCode = await manager.start({ provider: "claude" });
      expect(authCode.flow).toBe("authorization_code");
      expect(authCode.redirectUri).toMatch(/^http:\/\/localhost:\d+\/callback$/);
      const cbRes = await fetch(`${authCode.redirectUri}?code=code_xyz&state=st_abc`);
      expect(cbRes.status).toBe(200);
      expect(manager.getStatus("claude", authCode.sessionId)?.status).toBe("done");
    } finally {
      await manager.cancelAll();
    }
  });

  it("enforces CSRF state for all providers, handles code#state, tolerates transient poll_failed, and fires onConnected", async () => {
    let pollCalls = 0;
    const connectedIds: Array<string | undefined> = [];
    let claudeExchanges = 0;
    const manager = new NineRouterOAuthManager(
      async (path, init) => {
        if (path.startsWith("/api/oauth/github/device-code")) {
          return {
            device_code: "dev_retry",
            user_code: "RETRY-123",
            verification_uri: "https://github.com/login/device",
            interval: 0.05,
            expires_in: 30,
          };
        }
        if (path === "/api/oauth/github/poll") {
          pollCalls += 1;
          if (pollCalls === 1) {
            return { success: false, error: "poll_failed", errorDescription: "Temporary blip" };
          }
          return { success: true, connection: { id: "gh_ok", provider: "github" } };
        }
        if (path.startsWith("/api/oauth/claude/authorize")) {
          const u = new URL(`http://127.0.0.1${path}`);
          return {
            authUrl: "https://claude.ai/oauth/authorize",
            state: "expected_state",
            codeVerifier: "ver_claude",
            redirectUri: u.searchParams.get("redirect_uri"),
          };
        }
        if (path === "/api/oauth/claude/exchange") {
          claudeExchanges += 1;
          expect((init?.body as Record<string, unknown> | undefined)?.["code"]).toBe(
            "abc123#expected_state",
          );
          return { success: true, connection: { id: "cl_ok", provider: "claude" } };
        }
        if (path.startsWith("/api/oauth/google-ai-plan/start-proxy")) {
          return { success: true, callbackUrl: "http://127.0.0.1:49999/cb" };
        }
        if (path.startsWith("/api/oauth/google-ai-plan/authorize")) {
          expect(path).toContain("forceConsent=1");
          return { authUrl: "https://accounts.google.com/o/oauth2/auth", state: "gap_state" };
        }
        if (path.startsWith("/api/oauth/google-ai-plan/register-session")) {
          return { success: true };
        }
        if (path.startsWith("/api/oauth/google-ai-plan/poll-status")) {
          return { status: "waiting" };
        }
        return { success: true };
      },
      { onConnected: (id) => connectedIds.push(id) },
    );

    try {
      await expect(manager.start({ provider: "cursor" })).rejects.toThrow(/token import/i);

      const dev = await manager.start({ provider: "github" });
      await new Promise((r) => setTimeout(r, 220));
      expect(manager.getStatus("github", dev.sessionId)?.status).toBe("done");
      expect(connectedIds).toContain("gh_ok");

      const claude = await manager.start({ provider: "claude" });
      const badCb = await fetch(`${claude.redirectUri}?code=evil&state=wrong_state`);
      expect(badCb.status).toBe(400);
      expect(claudeExchanges).toBe(0);

      const claude2 = await manager.start({ provider: "claude" });
      const manual = await manager.complete("claude", {
        sessionId: claude2.sessionId,
        input: "abc123#expected_state",
      });
      expect(manual.status).toBe("done");
      expect(claudeExchanges).toBe(1);
      expect(connectedIds).toContain("cl_ok");

      await manager.start({ provider: "google-ai-plan", reconnectConnectionId: "gap_old" });
    } finally {
      await manager.cancelAll();
    }
  });

  it("detects missing entrypoint cleanly when vendor dir has no server files", () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-empty-"));
    try {
      expect(detectNineRouterEntrypoint(tmp)).toEqual({
        mode: "missing",
        scriptPath: null,
        cwd: null,
      });
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ignores legacy nineRouter.enabled and stays stopped when nativeAiLoopEnabled is false", async () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-off-"));
    try {
      const legacyEnabled: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        nativeAiLoopEnabled: false,
        nineRouter: {
          ...DEFAULT_SERVER_SETTINGS.nineRouter,
          enabled: true,
        },
      };
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const service = yield* makeNineRouterService({
              stateDir: tmp,
              getSettings: () => Effect.succeed(legacyEnabled),
            });
            const ep = yield* service.resolveEndpoint("gpt-4o");
            expect(ep).toBeUndefined();
            const status = yield* service.getStatus();
            expect(status.enabled).toBe(false);
            expect(status.state).toBe("stopped");
            expect(status.pid).toBeNull();
          }),
        ),
      );
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("manages a loopback HTTP sidecar lifecycle, restart, and bearer auth", async () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-mock-"));
    const vendorTmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "von-9r-vendor-"));
    try {
      const mockScript = `
const http = require("node:http");
const port = Number(process.env.PORT);
const token = process.env.VON_ROUTER_TOKEN;
let refreshed = false;
const server = http.createServer((req, res) => {
  if (req.url === "/api/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const auth = req.headers.authorization || "";
  if (auth !== "Bearer " + token) {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Unauthorized" }));
    return;
  }
  if (req.url === "/v1/models" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        object: "list",
        data: [{ id: refreshed ? "ag/gemini-4-neon-high" : "oc/union-alpha", owned_by: refreshed ? "ag" : "oc" }],
      }),
    );
    return;
  }
  if (req.url === "/api/providers/c1/test" && req.method === "POST") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ valid: true, error: null }));
    return;
  }
  if (req.url === "/api/providers/c1/models" && req.method === "POST") {
    refreshed = true;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ models: [{ id: "gemini-4-neon-high" }] }));
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true }));
});
server.listen(port, "127.0.0.1");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`;
      NodeFS.writeFileSync(
        NodePath.join(vendorTmp, "package.json"),
        JSON.stringify({ name: "mock-9r" }),
      );
      NodeFS.writeFileSync(NodePath.join(vendorTmp, "custom-server.js"), mockScript);

      const settings: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        nativeAiLoopEnabled: true,
      };

      let origin = "";
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const service = yield* makeNineRouterService({
              stateDir: tmp,
              vendorDir: vendorTmp,
              getSettings: () => Effect.succeed(settings),
              startupTimeoutMs: 10_000,
            });
            const ep = yield* service.resolveEndpoint("oc/union-alpha");
            expect(ep?.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
            expect(ep?.apiKey).toBeTruthy();

            const status = yield* service.getStatus();
            expect(status.state).toBe("running");
            expect(status.pid).toBeTypeOf("number");
            origin = status.origin ?? "";

            const models = yield* service.listModels();
            expect(models.data).toHaveLength(1);
            expect((models.models[0] as { id: string }).id).toBe("oc/union-alpha");

            const testRes = yield* service.testProvider("c1");
            expect(testRes["valid"]).toBe(true);
            const refreshedModels = yield* service.listModels();
            expect((refreshedModels.models[0] as { id: string }).id).toBe("ag/gemini-4-neon-high");

            const unauthStatus = yield* Effect.promise(
              () =>
                new Promise<number>((resolve) => {
                  NodeHttp.get(`${origin}/v1/models`, (res) => {
                    res.resume();
                    resolve(res.statusCode ?? 0);
                  }).on("error", () => resolve(0));
                }),
            );
            expect(unauthStatus).toBe(401);

            const restarted = yield* service.restart();
            expect(restarted.state).toBe("running");
            origin = restarted.origin ?? "";

            expect(NodeFS.existsSync(NodePath.join(tmp, "9router", "von-migrated.json"))).toBe(
              true,
            );
          }),
        ),
      );

      const afterClose = await new Promise<boolean>((resolve) => {
        const req = NodeHttp.get(`${origin}/api/health`, (res) => {
          res.resume();
          resolve(true);
        });
        req.on("error", () => resolve(false));
      });
      expect(afterClose).toBe(false);
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
      NodeFS.rmSync(vendorTmp, { recursive: true, force: true });
    }
  });

  it("enables synthesized nr-* instances only when nativeAiLoopEnabled is ON and honors overrides", () => {
    const projectId = ProjectId.make("proj-1");
    const nrAntigravity = ProviderInstanceId.make("nr-antigravity");
    const legacyAntigravity = ProviderInstanceId.make("antigravity");

    // Feature OFF: nr-* stays disabled, legacy defaults untouched
    expect(
      resolveProjectProviderInstanceEnabled(
        { ...DEFAULT_SERVER_SETTINGS, nativeAiLoopEnabled: false },
        projectId,
        nrAntigravity,
      ),
    ).toBe(false);
    expect(
      resolveProjectProviderInstanceEnabled(
        { ...DEFAULT_SERVER_SETTINGS, nativeAiLoopEnabled: false },
        projectId,
        legacyAntigravity,
      ),
    ).toBe(false);

    // Feature ON: synthesized nr-* instances are enabled by default
    expect(
      resolveProjectProviderInstanceEnabled(
        { ...DEFAULT_SERVER_SETTINGS, nativeAiLoopEnabled: true },
        projectId,
        nrAntigravity,
      ),
    ).toBe(true);
    // Unconfigured non-nr-* providers stay governed by legacy defaults
    expect(
      resolveProjectProviderInstanceEnabled(
        { ...DEFAULT_SERVER_SETTINGS, nativeAiLoopEnabled: true },
        projectId,
        legacyAntigravity,
      ),
    ).toBe(false);

    // Project override can still explicitly disable an nr-* instance
    expect(
      resolveProjectProviderInstanceEnabled(
        {
          ...DEFAULT_SERVER_SETTINGS,
          nativeAiLoopEnabled: true,
          projectSettingsOverrides: {
            [projectId]: {
              providerInstances: {
                [nrAntigravity]: { enabled: false },
              },
            },
          },
        },
        projectId,
        nrAntigravity,
      ),
    ).toBe(false);
  });

  it("consolidates effort variants into single clean models with effort routing and no badge accent", async () => {
    const stubRouter = {
      listProviders: () =>
        Effect.succeed({
          connections: [
            { id: "c1", provider: "antigravity", isActive: true, testStatus: "active" },
            { id: "c2", provider: "opencode", isActive: true, testStatus: "active" },
          ],
        }),
      getCatalog: () =>
        Effect.succeed({
          providers: [
            {
              id: "antigravity",
              alias: "ag",
              name: "Antigravity",
              icon: null,
              color: "#5b87bf",
              textIcon: null,
              description: null,
              website: null,
              category: "oauth",
              priority: 1,
              hidden: false,
              hasFree: false,
              noAuth: false,
              passthroughModels: true,
              authModes: ["oauth"],
              authType: "oauth",
              authHint: null,
              hasOAuth: true,
              apiKeyOptionalWith: null,
              credentialForm: null,
              hasProviderSpecificData: false,
              riskNotice: null,
              regions: null,
              defaultRegion: null,
              serviceKinds: ["llm"],
              supportsWebSearch: false,
              supportsWebFetch: false,
              supportsImage: false,
              supportsVideo: false,
              supportsAudio: false,
              defaultBaseUrl: null,
              defaultModel: "gemini-helium-medium",
              models: [
                { id: "gemini-2.5-flash", name: "Gemini 3.5 Flash Lite", kind: "llm" },
                { id: "gemini-2.5-flash-lite", name: "Gemini 3.5 Flash Lite", kind: "llm" },
              ],
              hasModelsFetcher: true,
            },
            {
              id: "opencode",
              alias: "oc",
              name: "OpenCode Free",
              icon: null,
              color: null,
              textIcon: null,
              description: null,
              website: null,
              category: "free",
              priority: 2,
              hidden: false,
              hasFree: true,
              noAuth: true,
              passthroughModels: true,
              authModes: ["none"],
              authType: "none",
              authHint: null,
              hasOAuth: false,
              apiKeyOptionalWith: null,
              credentialForm: null,
              hasProviderSpecificData: false,
              riskNotice: null,
              regions: null,
              defaultRegion: null,
              serviceKinds: ["llm"],
              supportsWebSearch: false,
              supportsWebFetch: false,
              supportsImage: false,
              supportsVideo: false,
              supportsAudio: false,
              defaultBaseUrl: null,
              defaultModel: "big-pickle",
              models: [],
              hasModelsFetcher: true,
            },
          ],
          customNodeTypes: [],
          counts: { total: 2, visible: 2, llm: 2 },
        }),
      listModels: () =>
        Effect.succeed({
          object: "list" as const,
          data: [],
          models: [
            { id: "ag/gemini-helium-tiered-high", owned_by: "ag" },
            { id: "ag/gemini-helium-low", owned_by: "ag" },
            { id: "ag/gemini-helium-medium", owned_by: "ag" },
            { id: "ag/gemini-helium-high", owned_by: "ag" },
            { id: "ag/gemini-helium-xhigh", owned_by: "ag" },
            { id: "ag/gemini-helium-tiered-xhigh", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-tiered-high", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-low", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-medium", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-high", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-xhigh", owned_by: "ag" },
            { id: "ag/gemini-4-hydrogen-sonar", owned_by: "ag" },
            { id: "ag/gemini-3.8-flash-tiered", owned_by: "ag" },
            { id: "ag/gemini-3.5-flash-lite", owned_by: "ag" },
            { id: "ag/gemini-2.5-flash", owned_by: "ag" },
            { id: "ag/gemini-2.5-flash-lite", owned_by: "ag" },
            { id: "oc/big-pickle", owned_by: "oc" },
          ],
          groups: [],
        }),
      listNodes: () => Effect.succeed({ nodes: [] }),
    } as unknown as NineRouterServiceShape;

    const snapshots = await Effect.runPromise(buildNineRouterProviderSnapshots(stubRouter));
    const ag = snapshots.find((s) => s.instanceId === "nr-antigravity");
    const oc = snapshots.find((s) => s.instanceId === "nr-opencode");
    expect(ag).toBeDefined();
    expect(oc).toBeDefined();
    expect(ag!.accentColor).toBeUndefined();

    // 16 raw Antigravity models collapse into 7 distinct entries (1 Helium, 1 Hydrogen, etc.).
    expect(ag!.models.map((m) => m.name)).toEqual([
      "Helium",
      "Hydrogen",
      "Hydrogen Sonar",
      "3.8 Flash",
      "3.5 Flash Lite",
      "2.5 Flash",
      "2.5 Flash Lite",
    ]);

    const helium = ag!.models.find((m) => m.name === "Helium")!;
    expect(helium.slug).toBe("ag/gemini-helium-medium");
    expect(helium.shortName).toBe("Helium");
    expect(helium.isDefault).toBe(true);
    expect(helium.aliases).toHaveLength(5);
    expect(helium.capabilities?.optionDescriptors?.[0]).toEqual(
      expect.objectContaining({
        id: "effort",
        role: "reasoning",
        currentValue: "medium",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
          { id: "xhigh", label: "XHigh" },
        ],
      }),
    );

    // Non-tiered slugs win over tiered duplicates when routing effort selections.
    expect(resolveNineRouterEffortModel("nr-antigravity", helium.slug, "low")).toBe(
      "ag/gemini-helium-low",
    );
    expect(resolveNineRouterEffortModel("nr-antigravity", helium.slug, "high")).toBe(
      "ag/gemini-helium-high",
    );
    expect(resolveNineRouterEffortModel("nr-antigravity", helium.slug, "xhigh")).toBe(
      "ag/gemini-helium-xhigh",
    );

    const hydrogen = ag!.models.find((m) => m.name === "Hydrogen")!;
    expect(hydrogen.slug).toBe("ag/gemini-4-hydrogen-medium");
    expect(resolveNineRouterEffortModel("nr-antigravity", hydrogen.slug, "high")).toBe(
      "ag/gemini-4-hydrogen-high",
    );
    expect(oc!.models[0]?.name).toBe("Big Pickle");
    expect(oc!.models[0]?.shortName).toBe("Big Pickle");
  });

  it("formats, deduplicates, and routes models cleanly across all provider families", async () => {
    const stubRouter = {
      listProviders: () =>
        Effect.succeed({
          connections: [
            { id: "c_oai", provider: "openai", isActive: true, authType: "apikey" },
            { id: "c_ant", provider: "anthropic", isActive: true, authType: "apikey" },
            { id: "c_or", provider: "openrouter", isActive: true, authType: "apikey" },
            { id: "c_cx", provider: "codex", isActive: true, authType: "oauth" },
          ],
        }),
      getCatalog: () =>
        Effect.succeed({
          providers: [
            { id: "openai", alias: "openai", name: "OpenAI" },
            { id: "anthropic", alias: "anthropic", name: "Anthropic" },
            { id: "openrouter", alias: "openrouter", name: "OpenRouter" },
            { id: "codex", alias: "cx", name: "Codex" },
          ],
          customNodeTypes: [],
          counts: { total: 4, visible: 4, llm: 4 },
        }),
      listModels: () =>
        Effect.succeed({
          object: "list" as const,
          data: [],
          models: [
            {
              id: "openai/gpt-4.1-mini-2025-04-14",
              owned_by: "openai",
            },
            {
              id: "openai/gpt-4.1-mini-2025-04-14",
              owned_by: "openai",
            },
            {
              id: "openai/o3-mini",
              owned_by: "openai",
              thinking_levels: ["low", "medium", "high"],
            },
            {
              id: "anthropic/claude-sonnet-4-5-20250929",
              owned_by: "anthropic",
              thinking_levels: ["low", "medium", "high"],
            },
            {
              id: "anthropic/claude-opus-4-6",
              owned_by: "anthropic",
            },
            {
              id: "openrouter/deepseek/deepseek-r1:free",
              owned_by: "openrouter",
            },
            {
              id: "openrouter/meta-llama/llama-3.3-70b-instruct:free",
              owned_by: "openrouter",
            },
            { id: "cx/gpt-5-codex-low", owned_by: "cx" },
            { id: "cx/gpt-5-codex-medium", owned_by: "cx" },
            { id: "cx/gpt-5-codex-high", owned_by: "cx" },
          ],
          groups: [],
        }),
      listNodes: () => Effect.succeed({ nodes: [] }),
    } as unknown as NineRouterServiceShape;

    const snapshots = await Effect.runPromise(buildNineRouterProviderSnapshots(stubRouter));
    const openai = snapshots.find((s) => s.instanceId === "nr-openai")!;
    const anthropic = snapshots.find((s) => s.instanceId === "nr-anthropic")!;
    const openrouter = snapshots.find((s) => s.instanceId === "nr-openrouter")!;
    const codex = snapshots.find((s) => s.instanceId === "nr-codex")!;

    expect(openai.models.map((m) => m.name)).toEqual(["GPT-4.1 Mini", "o3 Mini"]);
    expect(anthropic.models.map((m) => m.name)).toEqual(["Sonnet 4.5", "Opus 4.6"]);
    expect(openrouter.models.map((m) => m.name)).toEqual([
      "DeepSeek R1 Free",
      "Llama 3.3 70B Instruct Free",
    ]);
    expect(codex.models.map((m) => m.name)).toEqual(["GPT-5 Codex"]);
    expect(resolveNineRouterEffortRoute("nr-codex", "cx/gpt-5-codex-medium", "high")).toEqual({
      model: "cx/gpt-5-codex-high",
      usedSlugVariant: true,
      cacheHit: true,
    });
    // Non-suffixed thinking models keep the same slug and report usedSlugVariant: false
    // so the loop forwards `reasoning_effort` in the request payload instead.
    expect(resolveNineRouterEffortRoute("nr-openai", "openai/o3-mini", "high")).toEqual({
      model: "openai/o3-mini",
      usedSlugVariant: false,
      cacheHit: true,
    });

    // Cold-start lazy hydration works for an instance not yet built via snapshots.
    const coldInstance = ProviderInstanceId.make("nr-cold-test");
    expect(resolveNineRouterEffortRoute(coldInstance, "ct/model-medium", "high").cacheHit).toBe(
      false,
    );
    hydrateNineRouterEffortRoutes(coldInstance, [
      { id: "ct/model-low" },
      { id: "ct/model-medium" },
      { id: "ct/model-high" },
    ]);
    expect(resolveNineRouterEffortRoute(coldInstance, "ct/model-medium", "high")).toEqual({
      model: "ct/model-high",
      usedSlugVariant: true,
      cacheHit: true,
    });
  });
});
