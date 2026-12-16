// @effect-diagnostics nodeBuiltinImport:off - Integration test creates temporary directories on disk for real file/shell tool verification.
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderTurn,
} from "@deckcode/contracts";
import { AI, StreamEvent } from "@deckcode/harness-ai/effect";
import { TestLLM } from "@deckcode/harness-ai/testing";
import type { ProviderAdapterV2Event } from "@deckcode/provider-core/server/ProviderAdapter";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ComputerViewportUpdate } from "./HarnessRuntime.ts";
import { getHarnessProviderDescriptor } from "../providers.ts";
import { makeHarnessAdapterV2 } from "./adapter.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";

const makeTempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "deck-harness-int-"))),
  (dir) =>
    Effect.sync(() => {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }),
);

function makeAppThread(threadId: ThreadId, now: DateTime.Utc): OrchestrationV2AppThread {
  return {
    id: threadId,
    title: "Integration test thread",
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
    providerInstanceId: ProviderInstanceId.make("anthropic"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("anthropic"),
      model: "claude-sonnet-5",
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

const llmText = (value: string, id: string): TestLLM.Response =>
  TestLLM.text(value, id) as unknown as TestLLM.Response;

const llmToolCall = (id: string, name: string, input: unknown): TestLLM.Response =>
  TestLLM.toolCall(id, name, input) as unknown as TestLLM.Response;

const llmHangAfter = (...events: ReadonlyArray<StreamEvent>): TestLLM.Response =>
  (TestLLM.hangAfter as (...args: ReadonlyArray<unknown>) => TestLLM.Response)(...events);

const buildHarnessFixture = Effect.fn("buildHarnessFixture")(function* () {
  const scope = yield* Scope.Scope;
  const tempDir = yield* makeTempDir;
  const workDir = NodePath.join(tempDir, "workspace");
  NodeFS.mkdirSync(workDir, { recursive: true });

  const aiCtx = yield* Layer.buildWithScope(TestLLM.layer(), scope);
  const aiService = Context.get(aiCtx, AI.Service);
  const llm = Context.get(aiCtx, TestLLM.Test);

  const runtimeLayer = HarnessRuntime.layer({
    stateDir: tempDir,
    dbPath: NodePath.join(tempDir, "harness.db"),
    aiLayer: Layer.succeed(AI.Service, aiService),
  });
  const runtimeCtx = yield* Layer.buildWithScope(runtimeLayer, scope);
  const harnessRuntime = Context.get(runtimeCtx, HarnessRuntime);

  const descriptor = getHarnessProviderDescriptor(ProviderDriverKind.make("anthropic"));
  const instanceId = ProviderInstanceId.make("anthropic");

  yield* harnessRuntime.registerProviderConfig({
    harnessProviderId: descriptor.baseProviderId,
    baseProviderId: descriptor.baseProviderId,
    name: descriptor.label,
    packageName: descriptor.package,
    apiKey: "sk-ant-test-key",
    enabled: true,
  });

  const adapter = makeHarnessAdapterV2({
    descriptor,
    instanceId,
    harnessProviderId: descriptor.baseProviderId,
    harnessRuntime,
  });

  return { tempDir, workDir, llm, harnessRuntime, adapter };
});

describe("provider-harness integration", () => {
  it.live(
    "executes multi-step write, read, and shell tools through OpenCode loop and emits ProviderAdapterV2Events",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { workDir, llm, adapter } = yield* buildHarnessFixture();
          const now = yield* DateTime.now;
          const threadId = ThreadId.make("thread-multi-step");
          const modelSelection = {
            instanceId: ProviderInstanceId.make("anthropic"),
            model: "claude-sonnet-5",
          };
          const runtimePolicy = {
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            cwd: workDir,
          };

          let toolStep = 0;
          yield* llm.serve((request) => {
            if (!request.tools || request.tools.length === 0) {
              return llmText("Multi-step tool run", "title");
            }
            const idx = toolStep++;
            if (idx === 0) {
              return llmToolCall("call_w", "write", {
                path: "hello.txt",
                content: "hello from harness",
              });
            }
            if (idx === 1) {
              return llmToolCall("call_r", "read", {
                path: "hello.txt",
              });
            }
            if (idx === 2) {
              return llmToolCall("call_s", "shell", {
                command: "node -p 6*7",
              });
            }
            return llmText("Completed write, read, and shell.", "msg_final");
          });

          const session = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("ps-multi"),
            modelSelection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection,
            runtimePolicy,
          });

          const collected: Array<ProviderAdapterV2Event> = [];
          const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();

          const sub = yield* session.subscribeEvents!;
          const consumerFiber = yield* sub.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                collected.push(event);
                if (event.type === "turn.terminal") {
                  Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
                }
              }),
            ),
            Effect.forkChild({ startImmediately: true }),
          );

          yield* session.startTurn({
            appThread: makeAppThread(threadId, now),
            threadId,
            runId: RunId.make("run-1"),
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId: RunAttemptId.make("att-1"),
            rootNodeId: NodeId.make("node-1"),
            providerThread,
            message: {
              messageId: "msg-user-1" as import("@deckcode/contracts").MessageId,
              text: "Write hello.txt, read it, and run node -p 6*7.",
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

          expect(terminal.type).toBe("turn.terminal");
          if (terminal.type === "turn.terminal") {
            expect(terminal.status).toBe("completed");
          }
          expect(NodeFS.readFileSync(NodePath.join(workDir, "hello.txt"), "utf8")).toBe(
            "hello from harness",
          );

          const turnItems = collected.filter(
            (e): e is Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }> =>
              e.type === "turn_item.updated",
          );
          const fileChangeCompleted = turnItems.find(
            (e) => e.turnItem.type === "file_change" && e.turnItem.status === "completed",
          );
          expect(fileChangeCompleted).toBeDefined();

          const readCompleted = turnItems.find(
            (e) =>
              e.turnItem.type === "dynamic_tool" &&
              e.turnItem.toolName === "read" &&
              e.turnItem.status === "completed",
          );
          expect(readCompleted).toBeDefined();
          if (readCompleted?.turnItem.type === "dynamic_tool") {
            expect(String(readCompleted.turnItem.output)).toContain("hello from harness");
          }

          const shellCompleted = turnItems.find(
            (e) => e.turnItem.type === "command_execution" && e.turnItem.status === "completed",
          );
          expect(shellCompleted).toBeDefined();
          if (shellCompleted?.turnItem.type === "command_execution") {
            expect(shellCompleted.turnItem.exitCode).toBe(0);
            expect(shellCompleted.turnItem.output).toContain("42");
          }

          const assistantDone = collected.find(
            (e) =>
              e.type === "message.updated" &&
              e.message.role === "assistant" &&
              !e.message.streaming &&
              e.message.text.includes("Completed write, read, and shell."),
          );
          expect(assistantDone).toBeDefined();

          const assistantItemStreaming = turnItems.find(
            (e) => e.turnItem.type === "assistant_message" && e.turnItem.streaming,
          );
          expect(assistantItemStreaming).toBeDefined();

          const assistantItemDone = turnItems.find(
            (e) =>
              e.turnItem.type === "assistant_message" &&
              !e.turnItem.streaming &&
              e.turnItem.status === "completed" &&
              e.turnItem.text.includes("Completed write, read, and shell."),
          );
          expect(assistantItemDone).toBeDefined();
        }),
      ),
  );

  it.live("drives the Deck browser through browser tools with its own isolated Chromium", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { workDir, llm, adapter } = yield* buildHarnessFixture();
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-browser");
        const modelSelection = {
          instanceId: ProviderInstanceId.make("anthropic"),
          model: "claude-sonnet-5",
        };
        const runtimePolicy = {
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          cwd: workDir,
        };
        const page =
          "data:text/html,<title>Deck</title><button style='width:200px;height:80px' onclick=\"document.title='clicked'\">Press</button>";

        let toolStep = 0;
        yield* llm.serve((request) => {
          if (!request.tools || request.tools.length === 0) {
            return llmText("Browser title", "title");
          }
          switch (toolStep++) {
            case 0:
              return llmToolCall("call_nav", "browser", {
                url: page,
                actions: [{ action: "click", x: 100, y: 40 }, { action: "screenshot" }],
              });
            default:
              return llmText("The Deck browser works.", "msg_browser_done");
          }
        });

        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("ps-browser"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });

        const events: Array<ProviderAdapterV2Event> = [];
        const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();
        const sub = yield* session.subscribeEvents!;
        const consumerFiber = yield* sub.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
              if (event.type === "turn.terminal") {
                Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-browser"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("att-browser"),
          rootNodeId: NodeId.make("node-browser"),
          providerThread,
          message: {
            messageId: "msg-browser-1" as import("@deckcode/contracts").MessageId,
            text: "Open the page, press the button and capture it.",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        const terminal = yield* Deferred.await(terminalDeferred).pipe(Effect.timeout("60 seconds"));
        yield* Fiber.interrupt(consumerFiber);
        yield* sub.close;

        expect(terminal.type).toBe("turn.terminal");
        if (terminal.type === "turn.terminal") {
          expect(terminal.status).toBe("completed");
        }

        const items = events.filter(
          (event): event is Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }> =>
            event.type === "turn_item.updated",
        );
        const browserItem = items.find(
          (event) =>
            event.turnItem.type === "dynamic_tool" &&
            event.turnItem.toolName === "browser" &&
            event.turnItem.status === "completed",
        );
        expect(browserItem, "browser should complete").toBeDefined();
      }),
    ),
  );

  it.live("handles live permission approval requests in approval-required mode", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { workDir, llm, adapter } = yield* buildHarnessFixture();
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-approval");
        const modelSelection = {
          instanceId: ProviderInstanceId.make("anthropic"),
          model: "claude-sonnet-5",
        };
        const runtimePolicy = {
          runtimeMode: "approval-required" as const,
          interactionMode: "default" as const,
          cwd: workDir,
        };

        let toolStep = 0;
        yield* llm.serve((request) => {
          if (!request.tools || request.tools.length === 0) {
            return llmText("Approval title", "title");
          }
          if (toolStep++ === 0) {
            return llmToolCall("call_perm", "write", {
              path: "gated.txt",
              content: "approved content",
            });
          }
          return llmText("Written after approval.", "msg_done");
        });

        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("ps-perm"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });

        const events: Array<ProviderAdapterV2Event> = [];
        const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();

        const sub = yield* session.subscribeEvents!;
        const consumerFiber = yield* sub.events.pipe(
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              events.push(event);
              if (
                event.type === "runtime_request.updated" &&
                event.runtimeRequest.status === "pending"
              ) {
                yield* session.respondToRuntimeRequest({
                  requestId: event.runtimeRequest.id,
                  decision: "accept",
                });
              }
              if (event.type === "turn.terminal") {
                Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-perm"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("att-perm"),
          rootNodeId: NodeId.make("node-perm"),
          providerThread,
          message: {
            messageId: "msg-perm-1" as import("@deckcode/contracts").MessageId,
            text: "Create gated.txt",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        const terminal = yield* Deferred.await(terminalDeferred).pipe(Effect.timeout("15 seconds"));
        yield* Fiber.interrupt(consumerFiber);
        yield* sub.close;

        expect(terminal.type).toBe("turn.terminal");
        if (terminal.type === "turn.terminal") {
          expect(terminal.status).toBe("completed");
        }
        expect(NodeFS.readFileSync(NodePath.join(workDir, "gated.txt"), "utf8")).toBe(
          "approved content",
        );

        const resolvedApproval = events.find(
          (e) =>
            e.type === "runtime_request.updated" &&
            e.runtimeRequest.status === "resolved" &&
            e.runtimeRequest.kind === "file-change",
        );
        expect(resolvedApproval).toBeDefined();
      }),
    ),
  );

  it.live("handles interactive question form requests and returns user answers to the loop", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { workDir, llm, adapter } = yield* buildHarnessFixture();
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-question");
        const modelSelection = {
          instanceId: ProviderInstanceId.make("anthropic"),
          model: "claude-sonnet-5",
        };
        const runtimePolicy = {
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          cwd: workDir,
        };

        let toolStep = 0;
        let sawBlueAnswer = false;
        yield* llm.serve((request) => {
          if (!request.tools || request.tools.length === 0) {
            return llmText("Question title", "title");
          }
          if (toolStep++ === 0) {
            return llmToolCall("call_q", "question", {
              questions: [
                {
                  header: "Color",
                  question: "Pick a color?",
                  options: [
                    { label: "Blue", description: "Sky blue" },
                    { label: "Green", description: "Forest green" },
                  ],
                },
              ],
            });
          }
          if (JSON.stringify(request.messages).includes("Blue")) {
            sawBlueAnswer = true;
          }
          return llmText("Thanks for choosing Blue.", "msg_q_done");
        });

        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("ps-q"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });

        const events: Array<ProviderAdapterV2Event> = [];
        const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();

        const sub = yield* session.subscribeEvents!;
        const consumerFiber = yield* sub.events.pipe(
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              events.push(event);
              if (
                event.type === "runtime_request.updated" &&
                event.runtimeRequest.status === "pending" &&
                event.runtimeRequest.kind === "user_input"
              ) {
                yield* session.respondToRuntimeRequest({
                  requestId: event.runtimeRequest.id,
                  answers: { q0: "Blue" },
                });
              }
              if (event.type === "turn.terminal") {
                Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-q"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("att-q"),
          rootNodeId: NodeId.make("node-q"),
          providerThread,
          message: {
            messageId: "msg-q-1" as import("@deckcode/contracts").MessageId,
            text: "Ask me my favorite color",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        const terminal = yield* Deferred.await(terminalDeferred).pipe(Effect.timeout("15 seconds"));
        yield* Fiber.interrupt(consumerFiber);
        yield* sub.close;

        expect(terminal.type).toBe("turn.terminal");
        expect(sawBlueAnswer).toBe(true);
        const resolvedQuestion = events.find(
          (e) =>
            e.type === "runtime_request.updated" &&
            e.runtimeRequest.kind === "user_input" &&
            e.runtimeRequest.status === "resolved",
        );
        expect(resolvedQuestion).toBeDefined();
      }),
    ),
  );

  it.live("supports readThreadSnapshot, forkThread, rollbackThread, and interruptTurn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { workDir, llm, adapter } = yield* buildHarnessFixture();
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-lifecycle");
        const modelSelection = {
          instanceId: ProviderInstanceId.make("anthropic"),
          model: "claude-sonnet-5",
        };
        const runtimePolicy = {
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          cwd: workDir,
        };

        let mode: "normal" | "hang" = "normal";
        yield* llm.serve((request) => {
          if (!request.tools || request.tools.length === 0) {
            return llmText("Lifecycle title", "title");
          }
          if (mode === "hang") {
            return llmHangAfter(
              StreamEvent.textStart({ id: "hang_1" }),
              StreamEvent.textDelta({ id: "hang_1", text: "Streaming before interrupt..." }),
            );
          }
          return llmText("Turn 1 answer.", "msg_1");
        });

        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("ps-life"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });

        const completedDeferred = yield* Deferred.make<ProviderAdapterV2Event>();
        const hangMessageSeen = yield* Deferred.make<void>();
        const interruptedDeferred = yield* Deferred.make<ProviderAdapterV2Event>();

        const sub = yield* session.subscribeEvents!;
        const consumerFiber = yield* sub.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              if (event.type === "turn.terminal") {
                if (event.status === "completed") {
                  Deferred.doneUnsafe(completedDeferred, Exit.succeed(event));
                } else if (event.status === "interrupted") {
                  Deferred.doneUnsafe(interruptedDeferred, Exit.succeed(event));
                }
              }
              if (
                event.type === "message.updated" &&
                event.message.text.includes("Streaming before interrupt")
              ) {
                Deferred.doneUnsafe(hangMessageSeen, Exit.void);
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-l1"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("att-l1"),
          rootNodeId: NodeId.make("node-l1"),
          providerThread,
          message: {
            messageId: "msg-l1" as import("@deckcode/contracts").MessageId,
            text: "Say Turn 1 answer",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        yield* Deferred.await(completedDeferred).pipe(Effect.timeout("15 seconds"));

        const snapshot = yield* session.readThreadSnapshot({ providerThread });
        expect(snapshot.messages.length).toBeGreaterThanOrEqual(2);
        expect(snapshot.messages.some((m) => m.text.includes("Turn 1 answer"))).toBe(true);

        const forkedThread = yield* session.forkThread({
          sourceProviderThread: providerThread,
          targetThreadId: ThreadId.make("thread-forked"),
          runtimePolicy,
        });
        expect(forkedThread.nativeThreadRef?.nativeId).toBeTruthy();
        expect(forkedThread.nativeThreadRef?.nativeId).not.toBe(
          providerThread.nativeThreadRef?.nativeId,
        );
        const forkedSnapshot = yield* session.readThreadSnapshot({ providerThread: forkedThread });
        expect(forkedSnapshot.messages.some((m) => m.text.includes("Turn 1 answer"))).toBe(true);

        const rolledBack = yield* session.rollbackThread({
          providerThread,
          target: {
            type: "thread_start",
            checkpointId: "chk-0" as import("@deckcode/contracts").CheckpointId,
            appRunOrdinal: 0,
          },
          providerThreadTurns: [] as ReadonlyArray<OrchestrationV2ProviderTurn>,
        });
        expect(rolledBack.messages.some((m) => m.text.includes("Turn 1 answer"))).toBe(false);

        mode = "hang";
        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-l2"),
          runOrdinal: 2,
          providerTurnOrdinal: 2,
          attemptId: RunAttemptId.make("att-l2"),
          rootNodeId: NodeId.make("node-l2"),
          providerThread,
          message: {
            messageId: "msg-l2" as import("@deckcode/contracts").MessageId,
            text: "Start a slow turn",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        yield* Deferred.await(hangMessageSeen).pipe(Effect.timeout("10 seconds"));
        yield* session.interruptTurn({
          providerThread,
          providerTurnId: "pt-l2" as import("@deckcode/contracts").ProviderTurnId,
        });

        const interrupted = yield* Deferred.await(interruptedDeferred).pipe(
          Effect.timeout("15 seconds"),
        );
        expect(interrupted.type).toBe("turn.terminal");
        if (interrupted.type === "turn.terminal") {
          expect(interrupted.status).toBe("interrupted");
        }

        yield* Fiber.interrupt(consumerFiber);
        yield* sub.close;
      }),
    ),
  );

  it.live(
    "executes browser_navigate -> browser_snapshot -> browser_click against a local HTTP server and streams viewport updates",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { workDir, llm, adapter, harnessRuntime } = yield* buildHarnessFixture();
          const now = yield* DateTime.now;
          const threadId = ThreadId.make("thread-browser-loop");
          const modelSelection = {
            instanceId: ProviderInstanceId.make("anthropic"),
            model: "claude-sonnet-5",
          };
          const runtimePolicy = {
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            cwd: workDir,
          };

          const html = `<!doctype html><html><head><title>Local Loop</title></head><body><button id="confirm" style="width:160px;height:48px" onclick="document.getElementById('state').textContent='confirmed'">Confirm</button><h2 id="state">waiting</h2></body></html>`;
          const { url } = yield* Effect.acquireRelease(
            Effect.promise(
              () =>
                new Promise<{ readonly server: NodeHttp.Server; readonly url: string }>(
                  (resolve, reject) => {
                    const server = NodeHttp.createServer((_req, res) => {
                      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
                      res.end(html);
                    });
                    server.once("error", reject);
                    server.listen(0, "127.0.0.1", () => {
                      const addr = server.address();
                      if (!addr || typeof addr === "string") {
                        reject(new Error("Failed to bind local test server"));
                        return;
                      }
                      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
                    });
                  },
                ),
            ),
            ({ server }) =>
              Effect.promise(
                () =>
                  new Promise<void>((resolve) => {
                    server.close(() => resolve());
                  }),
              ),
          );

          const viewportUpdates: Array<ComputerViewportUpdate> = [];
          const frameSeen = yield* Deferred.make<void>();
          const viewportFiber = yield* harnessRuntime.computerViewport(String(threadId)).pipe(
            Stream.runForEach((update) =>
              Effect.sync(() => {
                viewportUpdates.push(update);
                if (update.type === "frame") {
                  Deferred.doneUnsafe(frameSeen, Exit.void);
                }
              }),
            ),
            Effect.forkChild({ startImmediately: true }),
          );

          let toolStep = 0;
          yield* llm.serve((request) => {
            if (!request.tools || request.tools.length === 0) {
              return llmText("Browser loop", "title");
            }
            switch (toolStep++) {
              case 0:
                return llmToolCall("call_nav_1", "browser", {
                  url,
                  actions: [{ action: "snapshot" }],
                });
              case 1: {
                const match = /button "Confirm" \[ref=(e\d+)\]/.exec(JSON.stringify(request));
                return llmToolCall("call_click_1", "browser", {
                  actions: [{ action: "click", ref: match?.[1] ?? "e1" }, { action: "snapshot" }],
                });
              }
              default:
                return llmText("Confirmed via snapshot ref.", "msg_loop_done");
            }
          });

          const session = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("ps-browser-loop"),
            modelSelection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection,
            runtimePolicy,
          });

          const events: Array<ProviderAdapterV2Event> = [];
          const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();
          const sub = yield* session.subscribeEvents!;
          const consumerFiber = yield* sub.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
                if (event.type === "turn.terminal") {
                  Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
                }
              }),
            ),
            Effect.forkChild({ startImmediately: true }),
          );

          yield* session.startTurn({
            appThread: makeAppThread(threadId, now),
            threadId,
            runId: RunId.make("run-browser-loop"),
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId: RunAttemptId.make("att-browser-loop"),
            rootNodeId: NodeId.make("node-browser-loop"),
            providerThread,
            message: {
              messageId: "msg-browser-loop" as import("@deckcode/contracts").MessageId,
              text: "Navigate, inspect snapshot, and click Confirm.",
              attachments: [],
              createdBy: "user",
              creationSource: "web",
            },
            modelSelection,
            runtimePolicy,
          });

          const terminal = yield* Deferred.await(terminalDeferred).pipe(
            Effect.timeout("60 seconds"),
          );
          expect(terminal.type).toBe("turn.terminal");
          if (terminal.type === "turn.terminal") {
            expect(terminal.status).toBe("completed");
          }

          const finalSnap = events.find(
            (event): event is Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }> =>
              event.type === "turn_item.updated" &&
              event.turnItem.type === "dynamic_tool" &&
              event.turnItem.toolName === "browser" &&
              event.turnItem.status === "completed" &&
              JSON.stringify(event.turnItem.output).includes("confirmed"),
          );
          expect(finalSnap).toBeDefined();

          yield* Deferred.await(frameSeen).pipe(Effect.timeout("5 seconds"));
          const updateTypes = new Set(viewportUpdates.map((u) => u.type));
          expect(updateTypes.has("started")).toBe(true);
          expect(updateTypes.has("navigated")).toBe(true);
          expect(updateTypes.has("action")).toBe(true);
          expect(updateTypes.has("frame")).toBe(true);

          yield* harnessRuntime.computerInput(String(threadId), { type: "click", x: 50, y: 20 });

          yield* Fiber.interrupt(viewportFiber);
          yield* Fiber.interrupt(consumerFiber);
          yield* sub.close;
        }),
      ),
  );

  it.live("gates computer actions through Permission in approval-required mode", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { workDir, llm, adapter } = yield* buildHarnessFixture();
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-computer-approval");
        const modelSelection = {
          instanceId: ProviderInstanceId.make("anthropic"),
          model: "claude-sonnet-5",
        };
        const runtimePolicy = {
          runtimeMode: "approval-required" as const,
          interactionMode: "default" as const,
          cwd: workDir,
        };

        let toolStep = 0;
        yield* llm.serve((request) => {
          if (!request.tools || request.tools.length === 0) {
            return llmText("Computer permission title", "title");
          }
          if (toolStep++ === 0) {
            return llmToolCall("call_comp_click", "computer", {
              actions: [{ action: "click", x: 40, y: 40 }],
            });
          }
          return llmText("Computer action was declined.", "msg_comp_declined");
        });

        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("ps-comp-perm"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });

        const events: Array<ProviderAdapterV2Event> = [];
        const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();
        let sawPermissionRequest = false;

        const sub = yield* session.subscribeEvents!;
        const consumerFiber = yield* sub.events.pipe(
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              events.push(event);
              if (
                event.type === "runtime_request.updated" &&
                event.runtimeRequest.status === "pending"
              ) {
                sawPermissionRequest = true;
                yield* session.respondToRuntimeRequest({
                  requestId: event.runtimeRequest.id,
                  decision: "decline",
                });
              }
              if (event.type === "turn.terminal") {
                Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
              }
            }),
          ),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* session.startTurn({
          appThread: makeAppThread(threadId, now),
          threadId,
          runId: RunId.make("run-comp-perm"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("att-comp-perm"),
          rootNodeId: NodeId.make("node-comp-perm"),
          providerThread,
          message: {
            messageId: "msg-comp-perm" as import("@deckcode/contracts").MessageId,
            text: "Click on the virtual desktop.",
            attachments: [],
            createdBy: "user",
            creationSource: "web",
          },
          modelSelection,
          runtimePolicy,
        });

        const terminal = yield* Deferred.await(terminalDeferred).pipe(Effect.timeout("30 seconds"));
        yield* Fiber.interrupt(consumerFiber);
        yield* sub.close;

        expect(sawPermissionRequest).toBe(true);
        expect(terminal.type).toBe("turn.terminal");
        if (terminal.type === "turn.terminal") {
          expect(terminal.status).toBe("interrupted");
        }
      }),
    ),
  );

  it.live(
    "routes wrapped provider turns via registerWrappedProvider and custom transport with browser_* and computer tools",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          const tempDir = yield* makeTempDir;
          const workDir = NodePath.join(tempDir, "workspace");
          NodeFS.mkdirSync(workDir, { recursive: true });

          const runtimeLayer = HarnessRuntime.layer({
            stateDir: tempDir,
            dbPath: NodePath.join(tempDir, "harness.db"),
          });
          const runtimeCtx = yield* Layer.buildWithScope(runtimeLayer, scope);
          const harnessRuntime = Context.get(runtimeCtx, HarnessRuntime);

          const observedToolNames: Array<string> = [];
          const instanceId = ProviderInstanceId.make("antigravity");
          const driverKind = ProviderDriverKind.make("antigravity");

          const harnessProviderId = yield* harnessRuntime.registerWrappedProvider({
            instanceId,
            driverKind,
            name: "Antigravity Wrapped",
            baseProviderId: "google",
            packageName: "@opencode/ai/providers/google",
            enabled: true,
            models: [
              {
                slug: "gemini-2.5-pro",
                name: "Gemini 2.5 Pro",
                isCustom: false,
                isDefault: true,
                capabilities: null,
              },
            ],
            transport: ({ request }) => {
              for (const tool of request.tools ?? []) {
                observedToolNames.push(tool.name);
              }
              const events: ReadonlyArray<StreamEvent> = [
                {
                  type: "step-start",
                  index: 0,
                },
                {
                  type: "text-start",
                  id: "wrapped-text-1",
                },
                {
                  type: "text-delta",
                  id: "wrapped-text-1",
                  text: "Wrapped OpenCode loop reply",
                },
                {
                  type: "text-end",
                  id: "wrapped-text-1",
                },
                {
                  type: "finish",
                  reason: "stop",
                },
              ];
              return Stream.fromIterable(events);
            },
          });

          const descriptor = getHarnessProviderDescriptor(ProviderDriverKind.make("google"));
          const adapter = makeHarnessAdapterV2({
            descriptor: {
              ...descriptor,
              driverKind,
              label: "Antigravity Wrapped",
              defaultModel: "gemini-2.5-pro",
            },
            instanceId,
            harnessProviderId,
            harnessRuntime,
          });

          const now = yield* DateTime.now;
          const threadId = ThreadId.make("thread-wrapped-provider");
          const modelSelection = {
            instanceId,
            model: "gemini-2.5-pro",
          };
          const runtimePolicy = {
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            cwd: workDir,
          };

          const session = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("ps-wrapped"),
            modelSelection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection,
            runtimePolicy,
          });

          const terminalDeferred = yield* Deferred.make<ProviderAdapterV2Event>();
          const sub = yield* session.subscribeEvents!;
          const consumerFiber = yield* sub.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                if (event.type === "turn.terminal") {
                  Deferred.doneUnsafe(terminalDeferred, Exit.succeed(event));
                }
              }),
            ),
            Effect.forkChild({ startImmediately: true }),
          );

          yield* session.startTurn({
            appThread: makeAppThread(threadId, now),
            threadId,
            runId: RunId.make("run-wrapped"),
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId: RunAttemptId.make("att-wrapped"),
            rootNodeId: NodeId.make("node-wrapped"),
            providerThread,
            message: {
              messageId: "msg-wrapped-1" as import("@deckcode/contracts").MessageId,
              text: "Hello from wrapped provider",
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

          expect(terminal.type).toBe("turn.terminal");
          if (terminal.type === "turn.terminal") {
            expect(terminal.status).toBe("completed");
          }
          expect(observedToolNames).toEqual(expect.arrayContaining(["browser", "computer"]));
        }),
      ),
  );
});
