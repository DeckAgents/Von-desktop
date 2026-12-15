// @effect-diagnostics nodeBuiltinImport:off - Integration test starts a real local HTTP server and temp directories for live protocol verification.
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type MessageId,
  type OrchestrationV2AppThread,
  type ServerSettings,
} from "@deckcode/contracts";
import type { Model } from "@deckcode/harness-core/model";
import type { ProviderAdapterV2Event } from "@deckcode/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { getHarnessProviderDescriptor, resolveHarnessProviderId } from "../providers.ts";
import { makeHarnessProviderSettingsSchema } from "../settings.ts";
import { makeHarnessAdapterV2 } from "./adapter.ts";
import {
  makeHarnessAuthController,
  readStoredHarnessApiKey,
  resolveEffectiveHarnessApiKey,
} from "./auth.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";
import { checkHarnessProviderStatus } from "./status.ts";

const makeTempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "deck-harness-conn-"))),
  (dir) =>
    Effect.sync(() => {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }),
);

function makeTestProviderHost(tempDir: string) {
  const credStore = new Map<string, Uint8Array>();

  const hostService: ProviderHost.ProviderHost["Service"] = {
    paths: {
      cwd: tempDir,
      baseDir: tempDir,
      stateDir: tempDir,
      providerStatusCacheDir: NodePath.join(tempDir, "status-cache"),
      attachmentsDir: NodePath.join(tempDir, "attachments"),
    },
    settings: {
      get: Effect.succeed({} as ServerSettings),
      withSnapshot: (use) => use({} as ServerSettings),
      changes: Stream.empty,
      subscribe: Effect.succeed(Stream.empty),
    },
    shouldRunBackgroundWork: () => Effect.succeed(true),
    resolveAttachmentPath: () => null,
    credentials: (namespace, bindingId) => {
      const key = `${namespace}:${bindingId}`;
      return Effect.succeed({
        binding: { owner: "deck", key },
        get: Effect.sync(() => {
          const val = credStore.get(key);
          return val ? Option.some(val) : Option.none<Uint8Array>();
        }),
        set: (value) =>
          Effect.sync(() => {
            credStore.set(key, value);
          }),
        remove: Effect.sync(() => {
          credStore.delete(key);
        }),
      });
    },
    compatibility: {} as ProviderHost.ProviderHost["Service"]["compatibility"],
  };

  return { hostService };
}

function makeAppThread(
  threadId: ThreadId,
  instanceId: ProviderInstanceId,
  model: string,
  now: DateTime.Utc,
): OrchestrationV2AppThread {
  return {
    id: threadId,
    title: "Connectivity test thread",
    archivedAt: null,
    settledAt: null,
    settledOverride: null,
    pinnedAt: null,
    pinOrderKey: null,
    snoozedAt: null,
    snoozedUntil: null,
    autoSettleDisabledAt: null,
    createdAt: now,
    updatedAt: now,
    createdBy: "user",
    creationSource: "web",
    providerInstanceId: instanceId,
    modelSelection: {
      instanceId,
      model,
    },
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: "root",
      rootThreadId: threadId,
    },
    forkedFrom: null,
    linkedPullRequest: null,
    pullRequests: [],
    titleRegeneration: null,
    titleRenamed: false,
  } as unknown as OrchestrationV2AppThread;
}

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

const withLocalOpenAIServer = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        readonly baseUrl: string;
        readonly requests: Array<CapturedRequest>;
        readonly close: () => Promise<void>;
      }>((resolve) => {
        const requests: Array<CapturedRequest> = [];
        let completionCount = 0;

        const server = NodeHttp.createServer((req, res) => {
          const chunks: Array<Buffer> = [];
          req.on("data", (chunk: Buffer) => chunks.push(chunk));
          req.on("end", () => {
            const rawBody = Buffer.concat(chunks).toString("utf8");
            const parsedBody = rawBody.length > 0 ? JSON.parse(rawBody) : undefined;
            requests.push({
              method: req.method ?? "GET",
              url: req.url ?? "/",
              authorization: req.headers.authorization,
              body: parsedBody,
            });

            if (req.method === "GET" && req.url === "/v1/models") {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  object: "list",
                  data: [
                    {
                      id: "local-coder-32b",
                      name: "Local Coder 32B",
                      context_length: 32768,
                    },
                  ],
                }),
              );
              return;
            }

            if (req.method === "POST" && req.url === "/v1/chat/completions") {
              res.writeHead(200, {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-cache",
                connection: "keep-alive",
              });

              const sendChunk = (payload: unknown) => {
                res.write(`data: ${JSON.stringify(payload)}\n\n`);
              };

              const hasTools =
                typeof parsedBody === "object" &&
                parsedBody !== null &&
                Array.isArray((parsedBody as { tools?: unknown }).tools) &&
                (parsedBody as { tools: Array<unknown> }).tools.length > 0;

              if (!hasTools) {
                sendChunk({
                  id: "chatcmpl-title",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", content: "HTTP Connectivity Test" },
                      finish_reason: null,
                    },
                  ],
                });
                sendChunk({
                  id: "chatcmpl-title",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                  usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
                });
                res.write("data: [DONE]\n\n");
                res.end();
                return;
              }

              completionCount += 1;

              if (completionCount === 1) {
                sendChunk({
                  id: "chatcmpl-1",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [
                    {
                      index: 0,
                      delta: {
                        role: "assistant",
                        tool_calls: [
                          {
                            index: 0,
                            id: "call_http_write_1",
                            type: "function",
                            function: {
                              name: "write",
                              arguments: JSON.stringify({
                                path: "http-check.txt",
                                content: "verified-via-real-http\n",
                              }),
                            },
                          },
                        ],
                      },
                      finish_reason: null,
                    },
                  ],
                });
                sendChunk({
                  id: "chatcmpl-1",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
                  usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
                });
              } else {
                sendChunk({
                  id: "chatcmpl-2",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", content: "Real HTTP streaming complete." },
                      finish_reason: null,
                    },
                  ],
                });
                sendChunk({
                  id: "chatcmpl-2",
                  object: "chat.completion.chunk",
                  model: "local-coder-32b",
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                  usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
                });
              }

              res.write("data: [DONE]\n\n");
              res.end();
              return;
            }

            res.writeHead(404);
            res.end("Not Found");
          });
        });

        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          if (!addr || typeof addr === "string") {
            throw new Error("Expected TCP address");
          }
          resolve({
            baseUrl: `http://127.0.0.1:${addr.port}/v1`,
            requests,
            close: () =>
              new Promise<void>((done) => {
                server.close(() => done());
              }),
          });
        });
      }),
  ),
  (srv) => Effect.promise(() => srv.close()),
);

const antDescriptor = getHarnessProviderDescriptor(ProviderDriverKind.make("anthropic"));
const decodeAntSettings = Schema.decodeSync(makeHarnessProviderSettingsSchema(antDescriptor));
const compatDescriptor = getHarnessProviderDescriptor(ProviderDriverKind.make("openaiCompatible"));
const decodeCompatSettings = Schema.decodeSync(makeHarnessProviderSettingsSchema(compatDescriptor));

describe("provider-harness connectivity, auth, status, and live HTTP streaming", () => {
  it.live("verifies auth controller credential storage, logout, and resolution priority", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        const tempDir = yield* makeTempDir;
        const { hostService } = makeTestProviderHost(tempDir);

        const runtimeCtx = yield* Layer.buildWithScope(
          HarnessRuntime.layer({
            stateDir: tempDir,
            dbPath: NodePath.join(tempDir, "harness.db"),
          }),
          scope,
        );
        const harnessRuntime = Context.get(runtimeCtx, HarnessRuntime);
        const instanceId = ProviderInstanceId.make("anthropic");
        const initialSettings = decodeAntSettings({ enabled: true });

        expect(
          resolveEffectiveHarnessApiKey({
            config: decodeAntSettings({ enabled: true, apiKey: "sk-from-config" }),
            storedApiKey: "sk-from-store",
            env: { ANTHROPIC_API_KEY: "sk-from-env" },
            descriptor: antDescriptor,
          }),
        ).toBe("sk-from-config");

        expect(
          resolveEffectiveHarnessApiKey({
            config: initialSettings,
            storedApiKey: "sk-from-store",
            env: { ANTHROPIC_API_KEY: "sk-from-env" },
            descriptor: antDescriptor,
          }),
        ).toBe("sk-from-store");

        expect(
          resolveEffectiveHarnessApiKey({
            config: initialSettings,
            storedApiKey: undefined,
            env: { ANTHROPIC_API_KEY: "sk-from-env" },
            descriptor: antDescriptor,
          }),
        ).toBe("sk-from-env");

        let refreshed = 0;
        const authController = yield* makeHarnessAuthController({
          descriptor: antDescriptor,
          instanceId,
          harnessProviderId: antDescriptor.baseProviderId,
          displayName: antDescriptor.label,
          config: initialSettings,
          onCredentialsChanged: Effect.sync(() => {
            refreshed += 1;
          }),
        }).pipe(
          Effect.provideService(ProviderHost.ProviderHost, hostService),
          Effect.provideService(HarnessRuntime, harnessRuntime),
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        const ownerSessionId = "owner-session-1";
        const stateDeferred =
          yield* Deferred.make<import("@deckcode/contracts").ProviderAuthState>();
        const succeededDeferred =
          yield* Deferred.make<import("@deckcode/contracts").ProviderAuthState>();
        const subFiber = yield* authController.subscribe(ownerSessionId).pipe(
          Stream.runForEach((state) =>
            Effect.sync(() => {
              if (state.interaction?.type === "credentials" && state.flowId) {
                Deferred.doneUnsafe(stateDeferred, Exit.succeed(state));
              }
              if (state.phase === "succeeded") {
                Deferred.doneUnsafe(succeededDeferred, Exit.succeed(state));
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* authController.start(ownerSessionId);
        const waitingState = yield* Deferred.await(stateDeferred).pipe(Effect.timeout("5 seconds"));
        expect(waitingState.interaction?.type).toBe("credentials");
        expect(waitingState.flowId).toBeTruthy();

        yield* authController.respond!(ownerSessionId, {
          instanceId,
          flowId: waitingState.flowId!,
          interactionId: waitingState.interaction!.id,
          response: {
            type: "credentials",
            values: {
              apiKey: "sk-ant-stored-via-auth",
            },
          },
        });
        const succeeded = yield* Deferred.await(succeededDeferred).pipe(
          Effect.timeout("5 seconds"),
        );
        yield* Fiber.interrupt(subFiber);
        expect(succeeded.phase).toBe("succeeded");

        const stored = yield* readStoredHarnessApiKey(hostService, antDescriptor, instanceId);
        expect(stored).toBe("sk-ant-stored-via-auth");
        expect(refreshed).toBe(1);

        yield* authController.logout(Effect.void);
        const afterLogout = yield* readStoredHarnessApiKey(hostService, antDescriptor, instanceId);
        expect(afterLogout).toBeUndefined();
      }),
    ),
  );

  it.live("verifies status probing for built-in and OpenAI-compatible HTTP endpoints", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        const tempDir = yield* makeTempDir;
        const { hostService } = makeTestProviderHost(tempDir);
        const httpCtx = yield* Layer.buildWithScope(FetchHttpClient.layer, scope);
        const httpClient = Context.get(httpCtx, HttpClient.HttpClient);

        const runtimeCtx = yield* Layer.buildWithScope(
          HarnessRuntime.layer({
            stateDir: tempDir,
            dbPath: NodePath.join(tempDir, "harness.db"),
          }),
          scope,
        );
        const harnessRuntime = Context.get(runtimeCtx, HarnessRuntime);

        // 1. Built-in Anthropic without key -> warning / unauthenticated
        const antCache = new Map<string, Model.Info>();
        const antUnauth = yield* checkHarnessProviderStatus({
          descriptor: antDescriptor,
          instanceId: ProviderInstanceId.make("anthropic"),
          harnessProviderId: antDescriptor.baseProviderId,
          displayName: antDescriptor.label,
          settings: decodeAntSettings({ enabled: true }),
          processEnv: {},
          host: hostService,
          httpClient,
          harnessRuntime,
          modelCache: antCache,
        });
        expect(antUnauth.status).toBe("warning");
        expect(antUnauth.auth.status).toBe("unauthenticated");

        // 2. Built-in Anthropic with key -> ready / authenticated
        const antReady = yield* checkHarnessProviderStatus({
          descriptor: antDescriptor,
          instanceId: ProviderInstanceId.make("anthropic"),
          harnessProviderId: antDescriptor.baseProviderId,
          displayName: antDescriptor.label,
          settings: decodeAntSettings({ enabled: true, apiKey: "sk-ant-live-key" }),
          processEnv: {},
          host: hostService,
          httpClient,
          harnessRuntime,
          modelCache: antCache,
        });
        expect(antReady.status).toBe("ready");
        expect(antReady.auth.status).toBe("authenticated");
        expect(antReady.models.length).toBeGreaterThan(0);

        // 3. OpenAI-compatible against real local HTTP server
        const localServer = yield* withLocalOpenAIServer;
        const compatId = ProviderInstanceId.make("openai-compat-local");
        const compatHarnessId = resolveHarnessProviderId(compatDescriptor, compatId);
        const compatCache = new Map<string, Model.Info>();

        const missingUrl = yield* checkHarnessProviderStatus({
          descriptor: compatDescriptor,
          instanceId: compatId,
          harnessProviderId: compatHarnessId,
          displayName: "Local Server",
          settings: decodeCompatSettings({ enabled: true }),
          processEnv: {},
          host: hostService,
          httpClient,
          harnessRuntime,
          modelCache: compatCache,
        });
        expect(missingUrl.status).toBe("warning");
        expect(missingUrl.message).toContain("Configure a valid Base URL");

        const compatReady = yield* checkHarnessProviderStatus({
          descriptor: compatDescriptor,
          instanceId: compatId,
          harnessProviderId: compatHarnessId,
          displayName: "Local Server",
          settings: decodeCompatSettings({
            enabled: true,
            baseUrl: localServer.baseUrl,
            apiKey: "sk-local-http-test",
          }),
          processEnv: {},
          host: hostService,
          httpClient,
          harnessRuntime,
          modelCache: compatCache,
        });
        expect(compatReady.status).toBe("ready");
        expect(compatReady.auth.status).toBe("authenticated");
        expect(compatReady.models.some((m) => m.slug === "local-coder-32b")).toBe(true);
        expect(localServer.requests[0]).toMatchObject({
          method: "GET",
          url: "/v1/models",
          authorization: "Bearer sk-local-http-test",
        });
      }),
    ),
  );

  it.live(
    "streams a real HTTP OpenAI-compatible multi-step tool turn through AI.Service and HarnessRuntime (no TestLLM)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          const tempDir = yield* makeTempDir;
          const workDir = NodePath.join(tempDir, "workspace");
          NodeFS.mkdirSync(workDir, { recursive: true });

          const localServer = yield* withLocalOpenAIServer;
          const { hostService } = makeTestProviderHost(tempDir);
          const httpCtx = yield* Layer.buildWithScope(FetchHttpClient.layer, scope);
          const httpClient = Context.get(httpCtx, HttpClient.HttpClient);

          // Boot HarnessRuntime with real AI.Service (no aiLayer override!)
          const runtimeCtx = yield* Layer.buildWithScope(
            HarnessRuntime.layer({
              stateDir: tempDir,
              dbPath: NodePath.join(tempDir, "harness.db"),
            }),
            scope,
          );
          const harnessRuntime = Context.get(runtimeCtx, HarnessRuntime);

          const instanceId = ProviderInstanceId.make("openai-compat-live");
          const harnessProviderId = resolveHarnessProviderId(compatDescriptor, instanceId);
          const modelCache = new Map<string, Model.Info>();

          const probed = yield* checkHarnessProviderStatus({
            descriptor: compatDescriptor,
            instanceId,
            harnessProviderId,
            displayName: "Local OpenAI Server",
            settings: decodeCompatSettings({
              enabled: true,
              baseUrl: localServer.baseUrl,
              apiKey: "sk-local-http-test",
            }),
            processEnv: {},
            host: hostService,
            httpClient,
            harnessRuntime,
            modelCache,
          });
          expect(probed.status).toBe("ready");

          const adapter = makeHarnessAdapterV2({
            descriptor: compatDescriptor,
            instanceId,
            harnessProviderId,
            harnessRuntime,
          });

          const threadId = ThreadId.make("thread-http-1");
          const now = yield* DateTime.now;
          const modelSelection = {
            instanceId,
            model: "local-coder-32b",
          };
          const runtimePolicy = {
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            cwd: workDir,
          };
          const appThread = makeAppThread(threadId, instanceId, "local-coder-32b", now);

          const session = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("ps-http-1"),
            modelSelection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection,
            runtimePolicy,
          });

          const collectedEvents: Array<ProviderAdapterV2Event> = [];
          const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();

          const sub = yield* session.subscribeEvents!;
          const consumerFiber = yield* sub.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                collectedEvents.push(event);
                if (event.type === "turn.terminal") {
                  Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
                }
              }),
            ),
            Effect.forkChild({ startImmediately: true }),
          );

          yield* session.startTurn({
            appThread,
            threadId,
            runId: RunId.make("run-http-1"),
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId: RunAttemptId.make("att-http-1"),
            rootNodeId: NodeId.make("node-http-1"),
            providerThread,
            message: {
              messageId: "msg-http-user-1" as MessageId,
              text: "Write http-check.txt and confirm.",
              attachments: [],
              createdBy: "user",
              creationSource: "web",
            },
            modelSelection,
            runtimePolicy,
          });

          const terminal = yield* Deferred.await(terminalDeferred).pipe(
            Effect.timeout("15 seconds"),
          );
          yield* Fiber.interrupt(consumerFiber);
          yield* sub.close;

          expect(terminal).toMatchObject({ type: "turn.terminal", status: "completed" });

          // Verify disk side-effect from real OpenCode `write` tool execution
          const writtenPath = NodePath.join(workDir, "http-check.txt");
          expect(NodeFS.existsSync(writtenPath)).toBe(true);
          expect(NodeFS.readFileSync(writtenPath, "utf8")).toBe("verified-via-real-http\n");

          // Verify real HTTP requests hit the server with Bearer auth
          const chatRequests = localServer.requests.filter((r) => r.url === "/v1/chat/completions");
          const toolChatRequests = chatRequests.filter(
            (r) =>
              typeof r.body === "object" &&
              r.body !== null &&
              Array.isArray((r.body as { tools?: unknown }).tools) &&
              (r.body as { tools: Array<unknown> }).tools.length > 0,
          );
          expect(toolChatRequests).toHaveLength(2);
          expect(toolChatRequests[0]?.authorization).toBe("Bearer sk-local-http-test");
          expect(toolChatRequests[1]?.authorization).toBe("Bearer sk-local-http-test");

          const hasAssistantText = collectedEvents.some(
            (e) =>
              e.type === "message.updated" &&
              e.message.role === "assistant" &&
              e.message.text.includes("Real HTTP streaming complete."),
          );
          expect(hasAssistantText).toBe(true);
        }),
      ),
  );
});
