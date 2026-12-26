/* oxlint-disable deckcode/no-manual-effect-runtime-in-tests deckcode/no-real-time-wait-in-tests deckcode/no-test-timeout-or-unreasoned-skip -- spawns real standalone 9Router HTTP server */
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@von/contracts";
import { runTurn, rulesForRuntimeMode } from "@von/opencode-loop/server";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { buildNineRouterProviderSnapshots } from "./NineRouterProviderSnapshots.ts";
import {
  detectNineRouterEntrypoint,
  makeNineRouterService,
  resolveNineRouterVendorDir,
} from "./NineRouterService.ts";

function makeTempDir(prefix: string): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
}

function writeSse(res: NodeHttp.ServerResponse, chunks: ReadonlyArray<unknown>): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const c of chunks) {
    res.write(`data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`);
  }
  res.end();
}

describe("9Router standalone integration (mock upstream + no fallback + isolation)", () => {
  const vendorDir = resolveNineRouterVendorDir();
  const entry = detectNineRouterEntrypoint(vendorDir);
  const canRunStandalone = entry.mode === "standalone";

  let stateDir = "";
  let workDir = "";
  let mockUpstream: NodeHttp.Server;
  let mockBaseUrl = "";
  let mockMode: "ok" | "tool" | "429" | "401" | "500" | "overflow" = "ok";
  let upstreamHits = 0;

  beforeAll(async () => {
    stateDir = makeTempDir("von-nr-int-state-");
    workDir = makeTempDir("von-nr-int-work-");

    mockUpstream = NodeHttp.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        if (req.url?.includes("/models")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              object: "list",
              data: [{ id: "mock-chat", object: "model", owned_by: "mock" }],
            }),
          );
          return;
        }
        upstreamHits++;
        if (mockMode === "429") {
          res.writeHead(429, {
            "content-type": "application/json",
            "retry-after": "0",
            "x-should-retry": "false",
          });
          res.end(JSON.stringify({ error: { message: "Rate limit exceeded" } }));
          return;
        }
        if (mockMode === "401") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
          return;
        }
        if (mockMode === "500") {
          res.writeHead(500, { "content-type": "application/json", "x-should-retry": "false" });
          res.end(JSON.stringify({ error: { message: "Upstream server error" } }));
          return;
        }
        if (mockMode === "overflow") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ error: { message: "context_length_exceeded: prompt too long" } }),
          );
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
          messages?: Array<{ role: string }>;
        };
        const hasToolResult = body.messages?.some((m) => m.role === "tool");
        if (mockMode === "tool" && !hasToolResult) {
          writeSse(res, [
            { choices: [{ delta: { reasoning_content: "I should create a file." } }] },
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "tc_1",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({
                            file_path: "nr-e2e.txt",
                            content: "router-ok",
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
              usage: { prompt_tokens: 18, completion_tokens: 12 },
            },
            "[DONE]",
          ]);
          return;
        }
        writeSse(res, [
          {
            choices: [{ delta: { content: "MOCK_ROUTER_OK" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 20, completion_tokens: 5 },
          },
          "[DONE]",
        ]);
      });
    });

    await new Promise<void>((resolve) => mockUpstream.listen(0, "127.0.0.1", resolve));
    const addr = mockUpstream.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind mock upstream");
    mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    await new Promise((r) => setTimeout(r, 250));
    try {
      NodeFS.rmSync(stateDir, { recursive: true, force: true });
    } catch {
      /* Windows delayed SQLite handle release */
    }
    try {
      NodeFS.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it.skipIf(!canRunStandalone)(
    "routes loop turns through standalone 9Router custom node, projects snapshots, enforces no combos/fallback, and isolates state",
    async () => {
      const homeNineRouter = NodePath.join(NodeOS.homedir(), ".9router");
      const appDataNineRouter = process.env["APPDATA"]
        ? NodePath.join(process.env["APPDATA"], "9router")
        : null;
      const homeExistedBefore = NodeFS.existsSync(homeNineRouter);
      const appDataExistedBefore = appDataNineRouter ? NodeFS.existsSync(appDataNineRouter) : false;

      let enabled = true;
      const getSettings = () =>
        Effect.succeed<ServerSettings>({
          ...DEFAULT_SERVER_SETTINGS,
          nativeAiLoopEnabled: enabled,
        });

      const scope = await Effect.runPromise(Scope.make());
      const service = await Effect.runPromise(
        makeNineRouterService({
          stateDir,
          ...(vendorDir ? { vendorDir } : {}),
          getSettings,
          startupTimeoutMs: 30_000,
        }).pipe(Scope.provide(scope)),
      );

      try {
        // 1. Start and verify health + combo disabled
        const ep = await Effect.runPromise(service.ensureRunning());
        expect(ep).toBeDefined();
        const status = await Effect.runPromise(service.getStatus());
        expect(status.state).toBe("running");
        expect(status.dataDir).toBe(NodePath.join(stateDir, "9router"));

        // Verify combos route is blocked
        const comboRes = await fetch(`${status.origin}/api/combos`, {
          headers: { Authorization: `Bearer ${ep!.apiKey}` },
        });
        expect([404, 410]).toContain(comboRes.status);

        // 2. Create custom OpenAI-compatible node pointing to mock upstream
        const nodeRes = await Effect.runPromise(
          service.createNode({
            name: "Mock Upstream",
            prefix: "mock",
            type: "openai-compatible",
            apiType: "chat",
            baseUrl: mockBaseUrl,
            apiKey: "sk-mock-123",
          }),
        );
        expect(nodeRes["node"]).toBeDefined();

        // 3. Project snapshots & confirm model appears under nr-* instance
        const snapshots = await Effect.runPromise(buildNineRouterProviderSnapshots(service));
        expect(snapshots.length).toBeGreaterThanOrEqual(1);
        const mockSnap = snapshots.find((s) => s.models.some((m) => m.slug === "mock/mock-chat"));
        expect(mockSnap).toBeDefined();
        expect(String(mockSnap!.instanceId).startsWith("nr-")).toBe(true);

        // 4. Streaming text + reasoning + tool call through REAL 9Router -> mock upstream
        mockMode = "tool";
        upstreamHits = 0;
        const turnResult = await Effect.runPromise(
          runTurn({
            endpoint: { ...ep!, model: "mock/mock-chat" },
            cwd: workDir,
            history: [{ role: "user", id: "u1", text: "Write nr-e2e.txt" }],
            permissionRules: rulesForRuntimeMode("full-access"),
            sessionApprovedTools: new Set(),
            formatOnWrite: false,
          }),
        );
        expect(turnResult.steps).toBe(2);
        expect(upstreamHits).toBe(2);
        expect(NodeFS.readFileSync(NodePath.join(workDir, "nr-e2e.txt"), "utf8")).toBe("router-ok");
        expect(turnResult.usage.inputTokens).toBeGreaterThan(0);

        // 5. Upstream 401 surfaces cleanly with NO fallback to other providers
        mockMode = "401";
        upstreamHits = 0;
        await expect(
          Effect.runPromise(
            runTurn({
              endpoint: { ...ep!, model: "mock/mock-chat" },
              cwd: workDir,
              history: [{ role: "user", id: "u2", text: "Should fail 401" }],
              permissionRules: rulesForRuntimeMode("full-access"),
              sessionApprovedTools: new Set(),
            }),
          ),
        ).rejects.toThrow(/Authentication|401|Invalid API key/i);
        expect(upstreamHits).toBe(1);

        // 6. Upstream 429 fails on same connection (never falls back to another provider)
        mockMode = "429";
        upstreamHits = 0;
        await expect(
          Effect.runPromise(
            runTurn({
              endpoint: { ...ep!, model: "mock/mock-chat" },
              cwd: workDir,
              history: [{ role: "user", id: "u3", text: "Should hit 429" }],
              permissionRules: rulesForRuntimeMode("full-access"),
              sessionApprovedTools: new Set(),
              signal: AbortSignal.timeout(8_000),
            }),
          ),
        ).rejects.toThrow(/Rate limit|429|aborted/i);
        expect(upstreamHits).toBeGreaterThanOrEqual(1);

        // 6b. Upstream 500 surfaces cleanly without cross-provider fallback
        mockMode = "500";
        upstreamHits = 0;
        await expect(
          Effect.runPromise(
            runTurn({
              endpoint: { ...ep!, model: "mock/mock-chat" },
              cwd: workDir,
              history: [{ role: "user", id: "u4", text: "Should hit 500" }],
              permissionRules: rulesForRuntimeMode("full-access"),
              sessionApprovedTools: new Set(),
              signal: AbortSignal.timeout(8_000),
            }),
          ),
        ).rejects.toThrow(/Upstream server error|500|aborted/i);
        expect(upstreamHits).toBeGreaterThanOrEqual(1);

        // 6c. Context overflow triggers compaction recovery cleanly
        mockMode = "overflow";
        upstreamHits = 0;
        await expect(
          Effect.runPromise(
            runTurn({
              endpoint: { ...ep!, model: "mock/mock-chat" },
              cwd: workDir,
              history: [
                { role: "user", id: "ov1", text: "First" },
                { role: "assistant", id: "ov2", content: [{ type: "text", text: "Reply" }] },
                { role: "user", id: "ov3", text: "Second" },
              ],
              permissionRules: rulesForRuntimeMode("full-access"),
              sessionApprovedTools: new Set(),
            }),
          ),
        ).rejects.toThrow(/context_length_exceeded|prompt too long/i);
        expect(upstreamHits).toBeGreaterThanOrEqual(2);

        // 7. Toggle off stops router cleanly and refuses start
        enabled = false;
        await Effect.runPromise(service.stop());
        const stoppedStatus = await Effect.runPromise(service.getStatus());
        expect(stoppedStatus.state).toBe("stopped");
        expect(stoppedStatus.pid).toBeNull();
        expect(await Effect.runPromise(service.ensureRunning())).toBeUndefined();

        // 8. State isolation: zero files created outside stateDir/9router
        expect(NodeFS.existsSync(NodePath.join(stateDir, "9router"))).toBe(true);
        if (!homeExistedBefore) expect(NodeFS.existsSync(homeNineRouter)).toBe(false);
        if (appDataNineRouter && !appDataExistedBefore) {
          expect(NodeFS.existsSync(appDataNineRouter)).toBe(false);
        }
      } finally {
        await Effect.runPromise(Scope.close(scope, { _tag: "Success", value: undefined } as never));
      }
      // Silence unused import lint warnings
      void ProviderDriverKind;
      void ProviderInstanceId;
    },
    60_000,
  );
});
