// @effect-diagnostics nodeBuiltinImport:off effectFnOpportunity:off globalDateInEffect:off globalDate:off globalRandom:off globalTimers:off abortControllerInEffect:off runEffectInsideEffect:off
// Full OpenCode AI loop adapter wrapping any Von ProviderAdapterV2 (or 9Router virtual instance).
// All loop-on traffic routes exclusively through Von's managed local 9Router OpenAI-compatible endpoint.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  NodeId,
  PositiveInt,
  ProviderThreadId,
  ProviderTurnId,
  TrimmedNonEmptyString,
  type ChatAttachment,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type ProviderApprovalDecision,
} from "@von/contracts";
import * as ProviderAdapter from "@von/provider-core/server/ProviderAdapter";
import { turnScopedSelectionTransition } from "@von/provider-core/server/selectionTransition";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { AgentRegistry } from "./agents/registry.ts";
import { resolveSlashCommand } from "./config/commands.ts";
import { resolveFileReferences } from "./config/references.ts";
import {
  makeApprovalRequestEvents,
  makeApprovalResolvedEvent,
  makeAssistantMessageEvent,
  makeAssistantMessageTurnItemEvent,
  makeBackgroundWorkEvent,
  makeCommandTurnItemEvent,
  makeCompactionTurnItemEvent,
  makeDynamicToolTurnItemEvent,
  makeFileChangeTurnItemEvent,
  makeProposedPlanEvents,
  makeProviderSessionEvent,
  makeProviderThreadEvent,
  makeProviderTurnEvent,
  makeReasoningTurnItemEvent,
  makeSubagentEvents,
  makeTerminalFailureEvent,
  makeTerminalSuccessEvent,
  makeTodoEvents,
  makeUserInputRequestEvents,
  makeUserInputResolvedEvent,
  nowUtc,
  type TurnEventContext,
} from "./events/von-event-bridge.ts";
import { compactLoopHistory, runTurn } from "./llm.ts";
import { McpClientPool } from "./mcp/client.ts";
import { mergePermissionRules, rulesForRuntimeMode } from "./permission.ts";
import { loadWorkspacePlugins } from "./plugins/loader.ts";
import type { HostServices } from "./runtime/host-services.ts";
import { buildSystemPrompt } from "./runtime/system-prompt.ts";
import { TurnSnapshotManager } from "./session/snapshot.ts";
import { LoopSessionStore } from "./session/store.ts";
import { discoverSkills } from "./skills/discovery.ts";
import { SubagentRuntime } from "./subagents/runtime.ts";
import { buildToolRegistry } from "./tools/registry.ts";
import {
  addUsage,
  type LoopAttachment,
  type LoopMessage,
  type ModelEndpointConfig,
  type QuestionPrompt,
  type Usage,
} from "./types.ts";

export interface WrapAdapterOptions {
  readonly baseAdapter: ProviderAdapter.ProviderAdapterV2["Service"];
  readonly resolveEndpoint: (
    model: string,
    options?: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>,
  ) => Effect.Effect<ModelEndpointConfig | undefined, { readonly message: string }>;
  readonly host?: HostServices | undefined;
}

type PendingRequestEntry =
  | {
      readonly kind: "approval";
      readonly toolName: string;
      readonly ctx: TurnEventContext;
      readonly createdAt: DateTime.Utc;
      readonly deferred: Deferred.Deferred<"allow" | "allow-session" | "decline">;
    }
  | {
      readonly kind: "user_input";
      readonly questions: ReadonlyArray<QuestionPrompt>;
      readonly ctx: TurnEventContext;
      readonly createdAt: DateTime.Utc;
      readonly deferred: Deferred.Deferred<ReadonlyArray<ReadonlyArray<string>> | null>;
    };

function convertAttachments(
  attachments: ReadonlyArray<ChatAttachment>,
  cwd: string,
): ReadonlyArray<LoopAttachment> {
  const out: LoopAttachment[] = [];
  for (const att of attachments) {
    if (att.type === "image") {
      const maybeDataUrl =
        "dataUrl" in att && typeof att.dataUrl === "string" ? att.dataUrl : undefined;
      if (maybeDataUrl) {
        out.push({
          type: "image",
          name: att.name,
          mimeType: att.mimeType,
          dataUrl: maybeDataUrl,
        });
      } else {
        out.push({
          type: "text",
          name: att.name,
          mimeType: att.mimeType,
          textContent: `[Image attachment: ${att.name} (${att.mimeType}, ${att.sizeBytes} bytes)]`,
        });
      }
      continue;
    }
    if (att.type === "file") {
      const src =
        "source" in att && att.source && typeof att.source === "object" ? att.source : undefined;
      const srcPath =
        src && "path" in src && typeof (src as { path?: unknown }).path === "string"
          ? (src as { path: string }).path
          : undefined;
      let textContent: string | undefined;
      if (srcPath) {
        const resolved = NodePath.isAbsolute(srcPath) ? srcPath : NodePath.resolve(cwd, srcPath);
        try {
          if (NodeFS.existsSync(resolved)) {
            const raw = NodeFS.readFileSync(resolved, "utf8");
            if (!raw.includes("\0")) {
              textContent = raw.length > 32_000 ? `${raw.slice(0, 32_000)}\n... [truncated]` : raw;
            }
          }
        } catch {
          /* ignore unreadable attachment */
        }
      }
      out.push({
        type: att.mimeType === "application/pdf" ? "pdf" : "text",
        name: att.name,
        mimeType: att.mimeType,
        ...(srcPath ? { filePath: srcPath } : {}),
        textContent:
          textContent ?? `[Attached file: ${att.name} (${att.mimeType}, ${att.sizeBytes} bytes)]`,
      });
    }
  }
  return out;
}

function mapApprovalDecision(
  decision?: ProviderApprovalDecision,
): "allow" | "allow-session" | "decline" {
  if (decision === "decline" || decision === "cancel") return "decline";
  if (decision === "acceptForSession" || decision === "acceptAlways") return "allow-session";
  return "allow";
}

function makeProviderThreadRecord(input: {
  readonly id: ProviderThreadId;
  readonly driver: ProviderAdapter.ProviderAdapterV2["Service"]["driver"];
  readonly instanceId: ProviderAdapter.ProviderAdapterV2["Service"]["instanceId"];
  readonly providerSessionId: OrchestrationV2ProviderSession["id"];
  readonly appThreadId: OrchestrationV2ProviderThread["appThreadId"];
  readonly ownerNodeId: OrchestrationV2ProviderThread["ownerNodeId"];
  readonly status: OrchestrationV2ProviderThread["status"];
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
  readonly forkedFrom?: OrchestrationV2ProviderThread["forkedFrom"];
}): OrchestrationV2ProviderThread {
  return {
    id: input.id,
    driver: input.driver,
    providerInstanceId: input.instanceId,
    providerSessionId: input.providerSessionId,
    appThreadId: input.appThreadId,
    ownerNodeId: input.ownerNodeId,
    nativeThreadRef: {
      driver: input.driver,
      nativeId: TrimmedNonEmptyString.make(String(input.id)),
      strength: "strong",
    },
    nativeConversationHeadRef: null,
    status: input.status,
    firstRunOrdinal: PositiveInt.make(1),
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: input.forkedFrom ?? null,
    pendingBackgroundTasks: [],
    contextUsage: null,
    nativeMetadata: null,
    goal: null,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

function makeSnapshotMessages(
  history: ReadonlyArray<LoopMessage>,
  threadId: OrchestrationV2ProviderThread["appThreadId"],
  nodeId: NodeId | null,
): ReadonlyArray<OrchestrationV2ConversationMessage> {
  if (!threadId) return [];
  const ts = nowUtc();
  const out: OrchestrationV2ConversationMessage[] = [];
  for (const msg of history) {
    if (msg.role === "synthetic") continue;
    const text =
      msg.role === "user"
        ? msg.text
        : msg.content
            .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
            .map((p) => p.text)
            .join("");
    out.push({
      id: msg.id as OrchestrationV2ConversationMessage["id"],
      threadId,
      runId: null,
      nodeId,
      role: msg.role,
      text,
      attachments: [],
      streaming: false,
      createdBy: msg.role === "user" ? "user" : "agent",
      creationSource: "provider",
      createdAt: ts,
      updatedAt: ts,
    });
  }
  return out;
}

export function wrapAdapterWithOpenCodeLoop(
  options: WrapAdapterOptions,
): ProviderAdapter.ProviderAdapterV2["Service"] {
  const { baseAdapter, resolveEndpoint, host } = options;
  const sessionStore = new LoopSessionStore(host?.stateDir);

  return ProviderAdapter.ProviderAdapterV2.of({
    ...baseAdapter,
    planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
    openSession: Effect.fn("OpenCodeLoopAdapter.openSession")(function* (input) {
      const baseCapabilities = yield* baseAdapter.getCapabilities();
      const events = yield* Queue.unbounded<
        ProviderAdapter.ProviderAdapterV2Event,
        ProviderAdapter.ProviderAdapterV2Error
      >();
      const snapshots = new TurnSnapshotManager();
      const mcpPool = new McpClientPool();
      const pendingRequests = new Map<string, PendingRequestEntry>();
      const steerQueue: Array<LoopMessage> = [];
      const activeSubagentRuntimes = new Set<SubagentRuntime>();
      const providerThreads = new Map<string, OrchestrationV2ProviderThread>();
      const subagentStartedAt = new Map<string, DateTime.Utc>();
      const subagentItemIds = new Map<string, string>();
      const toolItemIds = new Map<string, string>();
      const toolOrdinals = new Map<string, number>();

      let currentModel = input.modelSelection.model;
      let currentCwd = input.runtimePolicy.cwd ?? process.cwd();
      let currentRuntimeMode = input.runtimePolicy.runtimeMode;
      let currentInteractionMode = input.runtimePolicy.interactionMode;
      let activeAbort: AbortController | undefined;
      let activeFiber: Fiber.Fiber<void, never> | undefined;
      let activeInterruptionReason: "user" | "shutdown" | undefined;
      let activeTurnCtx: TurnEventContext | undefined;

      const emit = (event: ProviderAdapter.ProviderAdapterV2Event) =>
        Queue.offer(events, event).pipe(Effect.asVoid);

      const emitMany = (list: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>) =>
        Effect.forEach(list, emit, { discard: true });

      const emitSync = (event: ProviderAdapter.ProviderAdapterV2Event) => {
        void Effect.runPromise(emit(event));
      };

      const emitManySync = (list: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>) => {
        if (list.length === 0) return;
        void Effect.runPromise(emitMany(list));
      };

      const sessionCreatedAt = yield* DateTime.now;
      const providerSession: OrchestrationV2ProviderSession = {
        id: input.providerSessionId,
        driver: baseAdapter.driver,
        providerInstanceId: baseAdapter.instanceId,
        status: "ready",
        cwd: TrimmedNonEmptyString.make(currentCwd),
        model: currentModel ? TrimmedNonEmptyString.make(currentModel) : null,
        capabilities: baseCapabilities,
        extensionStatuses: [],
        createdAt: sessionCreatedAt,
        updatedAt: sessionCreatedAt,
        lastError: null,
      };

      yield* emit(makeProviderSessionEvent(providerSession));

      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          activeInterruptionReason = "shutdown";
          activeAbort?.abort();
          for (const rt of activeSubagentRuntimes) {
            await rt.cancelAll().catch(() => {});
          }
          mcpPool.closeAll();
          for (const [, pending] of pendingRequests) {
            if (pending.kind === "approval") {
              Deferred.doneUnsafe(pending.deferred, Exit.succeed("decline"));
            } else {
              Deferred.doneUnsafe(pending.deferred, Exit.succeed(null));
            }
          }
          pendingRequests.clear();
          if (activeFiber) {
            await Effect.runPromise(Fiber.interrupt(activeFiber).pipe(Effect.ignore));
          }
        }),
      );

      const loadSessionForThread = (threadKey: string) =>
        sessionStore.loadOrCreate({ sessionId: threadKey, cwd: currentCwd });

      const refreshMcpIfConfigured = async () => {
        const caps = await host?.getLoopCapabilities?.().catch(() => undefined);
        if (caps?.mcpServers && caps.mcpServers.length > 0) {
          mcpPool.configure(caps.mcpServers);
          await mcpPool.refreshAll().catch(() => {});
        } else {
          mcpPool.configure([]);
        }
        return caps;
      };

      // oxlint-disable-next-line deckcode/prefer-effect-fn -- inline session turn closure
      const executeTurnEffect = (
        req: ProviderAdapter.ProviderAdapterV2TurnInput,
        opts?: { readonly compactOnly?: boolean },
      ) =>
        Effect.gen(function* () {
          const model = req.modelSelection?.model ?? currentModel;
          currentModel = model;
          if (req.runtimePolicy.cwd) currentCwd = req.runtimePolicy.cwd;
          currentRuntimeMode = req.runtimePolicy.runtimeMode;
          currentInteractionMode = req.runtimePolicy.interactionMode;

          const threadKey = String(req.providerThread.id);
          const persisted = loadSessionForThread(threadKey);
          const sessionApprovedTools = new Set(persisted.sessionApprovedTools);

          let ordinalCounter = 1;
          const nextOrdinal = () => ordinalCounter++;

          const ctx: TurnEventContext = {
            driver: baseAdapter.driver,
            providerInstanceId: baseAdapter.instanceId,
            providerSessionId: input.providerSessionId,
            threadId: req.threadId,
            providerThreadId: req.providerThread.id,
            providerTurnId: ProviderTurnId.make(`turn_${req.runId}_${req.providerTurnOrdinal}`),
            runId: req.runId,
            attemptId: req.attemptId,
            rootNodeId: req.rootNodeId,
            runOrdinal: req.runOrdinal,
            turnOrdinal: req.providerTurnOrdinal,
            model,
          };
          // Ensure deterministic providerTurnId even though TurnInput omits optional providerTurnId
          activeTurnCtx = ctx;

          const startedAt = yield* DateTime.now;
          yield* emit(makeProviderTurnEvent(ctx, "running", startedAt, null));

          const resolved = yield* resolveEndpoint(model, req.modelSelection?.options).pipe(
            Effect.map((endpoint) => ({ ok: true as const, endpoint })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
          );

          if (!resolved.ok || !resolved.endpoint) {
            const errMessage = !resolved.ok
              ? resolved.error.message
              : `No active 9Router connection is configured for model "${model}". Open Settings → Providers to connect a provider.`;
            const endedAt = yield* DateTime.now;
            yield* emit(makeProviderTurnEvent(ctx, "failed", startedAt, endedAt));
            yield* emit(
              makeTerminalFailureEvent(ctx, nextOrdinal(), {
                type: !resolved.ok ? "provider" : "notconnected",
                message: errMessage,
              }),
            );
            return;
          }

          const endpoint = resolved.endpoint;
          const loopCaps = yield* Effect.promise(() => refreshMcpIfConfigured());
          const loadedPlugins = yield* Effect.promise(() => loadWorkspacePlugins(currentCwd));
          const agents = new AgentRegistry(currentCwd);

          // Handle slash command expansion (e.g. /review foo)
          const rawUserText = req.message.text ?? "";
          const slashMatch = !opts?.compactOnly
            ? resolveSlashCommand(currentCwd, rawUserText)
            : null;
          const effectiveUserText = slashMatch ? slashMatch.prompt : rawUserText;
          const planMode =
            currentInteractionMode === "plan" || slashMatch?.command.agent === "plan";
          const agent = agents.resolve(
            planMode ? "plan" : (slashMatch?.command.agent ?? persisted.agentId ?? "build"),
          );
          const effectiveEndpoint: ModelEndpointConfig = {
            ...endpoint,
            ...(slashMatch?.command.model
              ? { model: slashMatch.command.model }
              : agent.model
                ? { model: agent.model }
                : {}),
            ...(agent.temperature !== undefined ? { temperature: agent.temperature } : {}),
          };

          const refs = resolveFileReferences(currentCwd, effectiveUserText);
          const skills = discoverSkills(currentCwd);
          const systemPrompt = buildSystemPrompt({
            agentPrompt: agent.prompt,
            cwd: currentCwd,
            mode: "primary",
            planMode,
            skills: skills.map((s) => ({ name: s.name, description: s.description })),
            subagents: agents
              .listSubagents()
              .map((a) => ({ id: a.id, description: a.description })),
            referenceBlock: refs.contextBlock || undefined,
          });

          if (opts?.compactOnly) {
            const abortController = new AbortController();
            activeAbort = abortController;
            const compacted = yield* Effect.promise(() =>
              compactLoopHistory({
                endpoint: effectiveEndpoint,
                system: systemPrompt,
                history: persisted.history,
                reason: "manual",
                signal: abortController.signal,
                onCompacted: (summary, beforeTokens, afterTokens) => {
                  persisted.compactionCount += 1;
                  persisted.lastCompactionSummary = summary;
                  sessionStore.save(persisted);
                  emitSync(
                    makeCompactionTurnItemEvent(
                      ctx,
                      `cmp_${NodeCrypto.randomUUID()}`,
                      nextOrdinal(),
                      summary,
                      beforeTokens,
                      afterTokens,
                    ),
                  );
                },
              }),
            );
            const endedAt = yield* DateTime.now;
            yield* emit(makeProviderTurnEvent(ctx, "completed", startedAt, endedAt));
            yield* emit(
              makeTerminalSuccessEvent(
                ctx,
                "completed",
                compacted ? "Compacted conversation history." : "History is already short.",
              ),
            );
            return;
          }

          const loopAttachments = convertAttachments(req.message.attachments, currentCwd);
          if (!req.resume) {
            persisted.history.push({
              role: "user",
              id: String(req.message.messageId),
              text: effectiveUserText,
              ...(loopAttachments.length > 0 ? { attachments: loopAttachments } : {}),
            });
            sessionStore.save(persisted);
          }

          const abortController = new AbortController();
          activeAbort = abortController;
          activeInterruptionReason = undefined;
          snapshots.beginTurn(String(ctx.providerTurnId));

          const baseRules = rulesForRuntimeMode(planMode ? "plan" : currentRuntimeMode);
          const effectiveRules = mergePermissionRules(baseRules, agent.permissionOverrides);
          const formatOnWrite = loopCaps?.formattersEnabled ?? true;
          const autoCompact = loopCaps?.compactionEnabled ?? true;

          const requestApproval = async (approval: {
            readonly toolName: string;
            readonly resource: string;
            readonly summary: string;
            readonly detail: string;
          }): Promise<"allow" | "allow-session" | "decline"> => {
            const requestId = `req_${NodeCrypto.randomUUID()}`;
            const itemId = `apr_${NodeCrypto.randomUUID()}`;
            const createdAt = nowUtc();
            const deferred = Deferred.makeUnsafe<"allow" | "allow-session" | "decline">();
            pendingRequests.set(requestId, {
              kind: "approval",
              toolName: approval.toolName,
              ctx,
              createdAt,
              deferred,
            });
            emitManySync(
              makeApprovalRequestEvents(ctx, requestId, itemId, nextOrdinal(), {
                toolName: approval.toolName,
                summary: approval.summary,
                detail: approval.detail,
              }),
            );
            try {
              return await Effect.runPromise(Deferred.await(deferred));
            } finally {
              pendingRequests.delete(requestId);
            }
          };

          const askQuestions = async (
            questions: ReadonlyArray<QuestionPrompt>,
          ): Promise<ReadonlyArray<ReadonlyArray<string>> | null> => {
            const requestId = `q_${NodeCrypto.randomUUID()}`;
            const itemId = `ui_${NodeCrypto.randomUUID()}`;
            const createdAt = nowUtc();
            const deferred = Deferred.makeUnsafe<ReadonlyArray<ReadonlyArray<string>> | null>();
            pendingRequests.set(requestId, {
              kind: "user_input",
              questions,
              ctx,
              createdAt,
              deferred,
            });
            emitManySync(
              makeUserInputRequestEvents(ctx, requestId, itemId, nextOrdinal(), questions),
            );
            try {
              return await Effect.runPromise(Deferred.await(deferred));
            } finally {
              pendingRequests.delete(requestId);
            }
          };

          let turnUsage: Usage = { inputTokens: 0, outputTokens: 0 };

          const subagentRuntime = new SubagentRuntime({
            parentSessionId: threadKey,
            cwd: currentCwd,
            currentDepth: persisted.depth,
            maxDepth: loopCaps?.maxSubagentDepth ?? 3,
            maxConcurrent: loopCaps?.maxConcurrentSubagents ?? 4,
            store: sessionStore,
            agents,
            basePermissionRules: baseRules,
            sessionApprovedTools,
            resolveEndpoint: async (requestedModel) => {
              const res = await Effect.runPromise(
                resolveEndpoint(requestedModel ?? model).pipe(
                  Effect.map((endpoint) => ({ ok: true as const, endpoint })),
                  Effect.catch((e) => Effect.succeed({ ok: false as const, message: e.message })),
                ),
              );
              if (!res.ok) throw new Error(res.message);
              if (!res.endpoint) {
                throw new Error(
                  `No active 9Router endpoint available for subagent model "${requestedModel ?? model}".`,
                );
              }
              return res.endpoint;
            },
            host,
            mcpPool,
            plugins: loadedPlugins.tools,
            formatOnWrite,
            onRequestApproval: requestApproval,
            onUsageRollup: (delta) => {
              turnUsage = addUsage(turnUsage, delta);
              persisted.usage = addUsage(persisted.usage, delta);
              sessionStore.save(persisted);
            },
            onEvent: (sub) => {
              const started = subagentStartedAt.get(sub.sessionId) ?? nowUtc();
              if (!subagentStartedAt.has(sub.sessionId))
                subagentStartedAt.set(sub.sessionId, started);
              const itemId = subagentItemIds.get(sub.sessionId) ?? `subitem_${sub.sessionId}`;
              if (!subagentItemIds.has(sub.sessionId)) subagentItemIds.set(sub.sessionId, itemId);
              emitManySync(
                makeSubagentEvents(ctx, itemId, toolOrdinals.get(itemId) ?? nextOrdinal(), {
                  sessionId: sub.sessionId,
                  agent: sub.agent,
                  description: sub.description,
                  prompt: sub.prompt,
                  model: sub.model,
                  status: sub.status,
                  progress: sub.progress,
                  result: sub.result,
                  startedAt: started,
                }),
              );
              if (sub.status === "running") {
                emitSync(makeBackgroundWorkEvent(ctx, true));
              }
            },
            onBackgroundComplete: (done) => {
              persisted.history.push({
                role: "synthetic",
                id: `bg_${NodeCrypto.randomUUID()}`,
                text: `<background-result kind="subagent" session_id="${done.sessionId}" status="${done.status}">\n${done.result}\n</background-result>`,
              });
              sessionStore.save(persisted);
              emitSync(makeBackgroundWorkEvent(ctx, subagentRuntime.hasPending()));
            },
          });
          activeSubagentRuntimes.add(subagentRuntime);

          const toolRegistry = buildToolRegistry({
            cwd: currentCwd,
            agent,
            host,
            subagentRuntime,
            mcpPool,
            plugins: loadedPlugins.tools,
          });

          const messageCreatedAt = new Map<string, DateTime.Utc>();
          const msgItemIds = new Map<string, string>();
          const reasoningItemIds = new Map<string, string>();
          const toolInputs = new Map<string, Record<string, unknown>>();
          const planId = `plan_${NodeCrypto.randomUUID()}`;
          const todoItemId = `todo_${NodeCrypto.randomUUID()}`;
          let deltaTimer: ReturnType<typeof setTimeout> | undefined;
          let pendingText: { msgId: string; text: string } | undefined;
          let reasoningTimer: ReturnType<typeof setTimeout> | undefined;
          let pendingReasoning: { msgId: string; text: string } | undefined;

          const flushReasoning = () => {
            if (reasoningTimer) {
              clearTimeout(reasoningTimer);
              reasoningTimer = undefined;
            }
            if (pendingReasoning) {
              const { msgId, text } = pendingReasoning;
              pendingReasoning = undefined;
              const itemId = reasoningItemIds.get(msgId) ?? `rsn_${msgId}`;
              emitSync(
                makeReasoningTurnItemEvent(
                  ctx,
                  itemId,
                  toolOrdinals.get(itemId) ?? nextOrdinal(),
                  text,
                  true,
                ),
              );
            }
          };

          const flushText = () => {
            if (deltaTimer) {
              clearTimeout(deltaTimer);
              deltaTimer = undefined;
            }
            if (pendingText) {
              const { msgId, text } = pendingText;
              pendingText = undefined;
              const createdAt = messageCreatedAt.get(msgId) ?? nowUtc();
              messageCreatedAt.set(msgId, createdAt);
              const itemId = msgItemIds.get(msgId) ?? `item_${msgId}`;
              msgItemIds.set(msgId, itemId);
              const ord = toolOrdinals.get(itemId) ?? nextOrdinal();
              toolOrdinals.set(itemId, ord);
              emitSync(makeAssistantMessageEvent(ctx, msgId, text, true, createdAt));
              emitSync(makeAssistantMessageTurnItemEvent(ctx, itemId, msgId, ord, text, true));
            }
          };

          const turnExit = yield* runTurn({
            endpoint: effectiveEndpoint,
            cwd: currentCwd,
            threadId: String(req.threadId),
            sessionId: threadKey,
            system: systemPrompt,
            history: persisted.history,
            toolRegistry,
            maxSteps: agent.maxSteps ?? 60,
            autoCompact,
            permissionRules: effectiveRules,
            sessionApprovedTools,
            formatOnWrite,
            recordSnapshot: (fp) => snapshots.recordBeforeChange(fp),
            getTodos: () => persisted.todos,
            setTodos: (todos) => {
              persisted.todos = [...todos];
              sessionStore.save(persisted);
            },
            drainSteerMessages: () => {
              if (steerQueue.length === 0) return [];
              const drained = steerQueue.splice(0, steerQueue.length);
              persisted.history.push(...drained);
              sessionStore.save(persisted);
              return drained;
            },
            onCompacted: (summary, beforeTokens, afterTokens) => {
              persisted.compactionCount += 1;
              persisted.lastCompactionSummary = summary;
              sessionStore.save(persisted);
              emitSync(
                makeCompactionTurnItemEvent(
                  ctx,
                  `cmp_${NodeCrypto.randomUUID()}`,
                  nextOrdinal(),
                  summary,
                  beforeTokens,
                  afterTokens,
                ),
              );
            },
            signal: abortController.signal,
            interruption: () => activeInterruptionReason,
            callbacks: {
              onTextStart: (msgId) => {
                messageCreatedAt.set(msgId, nowUtc());
                const itemId = `item_${msgId}`;
                msgItemIds.set(msgId, itemId);
                toolOrdinals.set(itemId, nextOrdinal());
              },
              onTextDelta: (msgId, _delta, fullText) => {
                pendingText = { msgId, text: fullText };
                if (!deltaTimer) deltaTimer = setTimeout(flushText, 80);
                if (planMode) {
                  emitManySync(
                    makeProposedPlanEvents(ctx, `plan_item_${msgId}`, planId, 0, fullText, true),
                  );
                }
              },
              onTextEnd: (msgId, fullText) => {
                flushText();
                const createdAt = messageCreatedAt.get(msgId) ?? nowUtc();
                const itemId = msgItemIds.get(msgId) ?? `item_${msgId}`;
                const ord = toolOrdinals.get(itemId) ?? nextOrdinal();
                emitSync(makeAssistantMessageEvent(ctx, msgId, fullText, false, createdAt));
                emitSync(
                  makeAssistantMessageTurnItemEvent(ctx, itemId, msgId, ord, fullText, false),
                );
                if (planMode && fullText.trim()) {
                  emitManySync(
                    makeProposedPlanEvents(
                      ctx,
                      `plan_item_${msgId}`,
                      planId,
                      ord + 1,
                      fullText,
                      false,
                    ),
                  );
                }
              },
              onReasoningDelta: (msgId, _delta, fullText) => {
                const itemId = reasoningItemIds.get(msgId) ?? `rsn_${msgId}`;
                if (!reasoningItemIds.has(msgId)) {
                  reasoningItemIds.set(msgId, itemId);
                  toolOrdinals.set(itemId, nextOrdinal());
                }
                pendingReasoning = { msgId, text: fullText };
                if (!reasoningTimer) reasoningTimer = setTimeout(flushReasoning, 100);
              },
              onReasoningEnd: (msgId, fullText) => {
                if (reasoningTimer) {
                  clearTimeout(reasoningTimer);
                  reasoningTimer = undefined;
                }
                pendingReasoning = undefined;
                const itemId = reasoningItemIds.get(msgId) ?? `rsn_${msgId}`;
                if (!reasoningItemIds.has(msgId)) {
                  reasoningItemIds.set(msgId, itemId);
                  toolOrdinals.set(itemId, nextOrdinal());
                }
                emitSync(
                  makeReasoningTurnItemEvent(
                    ctx,
                    itemId,
                    toolOrdinals.get(itemId) ?? nextOrdinal(),
                    fullText,
                    false,
                  ),
                );
              },
              onToolCalled: (_msgId, call) => {
                const itemId = `tool_${call.id}`;
                toolItemIds.set(call.id, itemId);
                toolInputs.set(call.id, call.input);
                const ord = nextOrdinal();
                toolOrdinals.set(itemId, ord);
                if (call.name === "bash" || call.name === "shell") {
                  emitSync(
                    makeCommandTurnItemEvent(
                      ctx,
                      itemId,
                      ord,
                      String(call.input["command"] ?? ""),
                      "running",
                    ),
                  );
                } else {
                  emitSync(
                    makeDynamicToolTurnItemEvent(
                      ctx,
                      itemId,
                      ord,
                      call.name,
                      "running",
                      call.input,
                    ),
                  );
                }
              },
              onToolSuccess: (_msgId, callId, name, output) => {
                const itemId = toolItemIds.get(callId) ?? `tool_${callId}`;
                const ord = toolOrdinals.get(itemId) ?? nextOrdinal();
                const origInput = toolInputs.get(callId) ?? {};
                if (name === "bash" || name === "shell") {
                  const exitMatch = output.match(/^Command exited with code (\d+)/);
                  const exitCode = exitMatch ? Number(exitMatch[1]) : 0;
                  emitSync(
                    makeCommandTurnItemEvent(
                      ctx,
                      itemId,
                      ord,
                      String(origInput["command"] ?? name),
                      exitCode === 0 ? "completed" : "failed",
                      output,
                      exitCode,
                    ),
                  );
                } else {
                  emitSync(
                    makeDynamicToolTurnItemEvent(
                      ctx,
                      itemId,
                      ord,
                      name,
                      "completed",
                      origInput,
                      output,
                    ),
                  );
                }
              },
              onToolFailed: (_msgId, callId, name, error) => {
                const itemId = toolItemIds.get(callId) ?? `tool_${callId}`;
                const ord = toolOrdinals.get(itemId) ?? nextOrdinal();
                const origInput = toolInputs.get(callId) ?? {};
                if (name === "bash" || name === "shell") {
                  emitSync(
                    makeCommandTurnItemEvent(
                      ctx,
                      itemId,
                      ord,
                      String(origInput["command"] ?? name),
                      "failed",
                      error.message,
                      1,
                    ),
                  );
                } else {
                  emitSync(
                    makeDynamicToolTurnItemEvent(ctx, itemId, ord, name, "failed", origInput, {
                      error: error.message,
                    }),
                  );
                }
              },
              onFileChanged: (change) => {
                emitSync(
                  makeFileChangeTurnItemEvent(
                    ctx,
                    `chg_${NodeCrypto.randomUUID()}`,
                    nextOrdinal(),
                    change,
                  ),
                );
              },
              onTodosUpdated: (todos) => {
                emitManySync(makeTodoEvents(ctx, todoItemId, planId, nextOrdinal(), todos));
              },
              onRequestApproval: requestApproval,
              onAskQuestions: askQuestions,
              onStepEnded: (_msgId, _finish, stepUsage) => {
                turnUsage = addUsage(turnUsage, stepUsage);
                persisted.usage = addUsage(persisted.usage, stepUsage);
                sessionStore.save(persisted);
              },
            },
          }).pipe(Effect.exit);

          flushReasoning();
          flushText();
          snapshots.endTurn();
          persisted.sessionApprovedTools = [...sessionApprovedTools];
          sessionStore.save(persisted);

          const endedAt = yield* DateTime.now;
          if (Exit.isSuccess(turnExit)) {
            yield* emit(
              makeProviderTurnEvent(
                ctx,
                "completed",
                startedAt,
                endedAt,
                turnUsage,
                effectiveEndpoint.contextWindow,
              ),
            );
            yield* emit(makeTerminalSuccessEvent(ctx, "completed"));
          } else {
            const errOpt = Exit.findErrorOption(turnExit);
            const errMsg = Option.isSome(errOpt)
              ? errOpt.value instanceof Error
                ? errOpt.value.message
                : String(errOpt.value)
              : Cause.pretty(turnExit.cause);
            const isAbort = activeInterruptionReason === "user" || abortController.signal.aborted;
            yield* emit(
              makeProviderTurnEvent(
                ctx,
                isAbort ? "interrupted" : "failed",
                startedAt,
                endedAt,
                turnUsage,
                effectiveEndpoint.contextWindow,
              ),
            );
            if (isAbort) {
              yield* emit(
                makeTerminalSuccessEvent(ctx, "interrupted", "Turn interrupted by user."),
              );
            } else {
              yield* emit(
                makeTerminalFailureEvent(ctx, nextOrdinal(), {
                  type: "loop_error",
                  message: errMsg.slice(0, 2000),
                }),
              );
            }
          }
        });

      const runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime = {
        instanceId: baseAdapter.instanceId,
        driver: baseAdapter.driver,
        providerSessionId: input.providerSessionId,
        providerSession,
        canResumeAfterRestart: true,
        events: Stream.fromQueue(events),
        hasPendingBackgroundWork: Effect.sync(() =>
          [...activeSubagentRuntimes].some((rt) => rt.hasPending()),
        ),
        ensureThread: Effect.fn("OpenCodeLoopAdapter.ensureThread")(function* (req) {
          if (req.runtimePolicy.cwd) currentCwd = req.runtimePolicy.cwd;
          currentRuntimeMode = req.runtimePolicy.runtimeMode;
          currentInteractionMode = req.runtimePolicy.interactionMode;
          const id =
            req.existingProviderThread?.id ??
            ProviderThreadId.make(`opencode_thread_${req.threadId}`);
          const ts = yield* DateTime.now;
          const record = makeProviderThreadRecord({
            id,
            driver: baseAdapter.driver,
            instanceId: baseAdapter.instanceId,
            providerSessionId: input.providerSessionId,
            appThreadId: req.threadId,
            ownerNodeId: req.existingProviderThread?.ownerNodeId ?? null,
            status: "idle",
            createdAt: req.existingProviderThread?.createdAt ?? ts,
            updatedAt: ts,
            forkedFrom: req.existingProviderThread?.forkedFrom ?? null,
          });
          providerThreads.set(String(id), record);
          loadSessionForThread(String(id));
          yield* emit(makeProviderThreadEvent(record));
          return record;
        }),
        resumeThread: Effect.fn("OpenCodeLoopAdapter.resumeThread")(function* (req) {
          if (req.runtimePolicy?.cwd) currentCwd = req.runtimePolicy.cwd;
          if (req.runtimePolicy?.runtimeMode) currentRuntimeMode = req.runtimePolicy.runtimeMode;
          if (req.runtimePolicy?.interactionMode) {
            currentInteractionMode = req.runtimePolicy.interactionMode;
          }
          const ts = yield* DateTime.now;
          const updated: OrchestrationV2ProviderThread = {
            ...req.providerThread,
            providerSessionId: input.providerSessionId,
            status: "idle",
            updatedAt: ts,
          };
          providerThreads.set(String(updated.id), updated);
          loadSessionForThread(String(updated.id));
          yield* emit(makeProviderThreadEvent(updated));
          return updated;
        }),
        startTurn: Effect.fn("OpenCodeLoopAdapter.startTurn")(function* (req) {
          activeFiber = yield* Effect.forkDetach(executeTurnEffect(req));
        }),
        compactThread: Effect.fn("OpenCodeLoopAdapter.compactThread")(function* (req) {
          activeFiber = yield* Effect.forkDetach(executeTurnEffect(req, { compactOnly: true }));
        }),
        steerTurn: Effect.fn("OpenCodeLoopAdapter.steerTurn")(function* (req) {
          const text = req.message.text ?? "";
          if (!text.trim()) return;
          steerQueue.push({
            role: "user",
            id: String(req.message.messageId),
            text,
            attachments: convertAttachments(req.message.attachments, currentCwd),
          });
          yield* emit({
            type: "steer.updated",
            driver: baseAdapter.driver,
            threadId: req.threadId,
            runId: req.runId,
            messageId: req.message.messageId,
            status: "pending",
          });
        }),
        interruptTurn: Effect.fn("OpenCodeLoopAdapter.interruptTurn")(function* () {
          activeInterruptionReason = "user";
          activeAbort?.abort();
          for (const rt of activeSubagentRuntimes) {
            yield* Effect.promise(() => rt.cancelAll().catch(() => {}));
          }
          if (activeFiber) {
            yield* Fiber.interrupt(activeFiber).pipe(Effect.ignore);
            activeFiber = undefined;
          }
        }),
        stopSubagent: Effect.fn("OpenCodeLoopAdapter.stopSubagent")(function* (req) {
          for (const rt of activeSubagentRuntimes) {
            yield* Effect.promise(() => rt.cancel(req.nativeTaskId).catch(() => {}));
          }
        }),
        respondToRuntimeRequest: Effect.fn("OpenCodeLoopAdapter.respondToRuntimeRequest")(
          function* (req) {
            const key = String(req.requestId);
            const pending = pendingRequests.get(key);
            if (!pending) return;
            if (pending.kind === "approval") {
              const mapped = mapApprovalDecision(req.decision);
              Deferred.doneUnsafe(pending.deferred, Exit.succeed(mapped));
              yield* emit(
                makeApprovalResolvedEvent(
                  pending.ctx,
                  key,
                  pending.toolName,
                  req.decision ?? "accept",
                  pending.createdAt,
                  req.feedback,
                ),
              );
            } else {
              const answersRecord = req.answers;
              const rows: Array<Array<string>> = pending.questions.map((q) => {
                const rawVal = answersRecord?.[q.id];
                if (Array.isArray(rawVal)) return rawVal.map((v) => String(v));
                if (typeof rawVal === "string") return [rawVal];
                return [];
              });
              const cancelled = req.decision === "cancel" || req.decision === "decline";
              Deferred.doneUnsafe(pending.deferred, Exit.succeed(cancelled ? null : rows));
              yield* emit(
                makeUserInputResolvedEvent(
                  pending.ctx,
                  key,
                  pending.createdAt,
                  answersRecord,
                  cancelled,
                ),
              );
            }
          },
        ),
        readThreadSnapshot: (req) =>
          Effect.sync(() => {
            const persisted = loadSessionForThread(String(req.providerThread.id));
            return {
              providerThread: req.providerThread,
              messages: makeSnapshotMessages(
                persisted.history,
                req.providerThread.appThreadId,
                req.providerThread.ownerNodeId,
              ),
              runtimeRequests: [],
            };
          }),
        rollbackThread: (req) =>
          Effect.sync(() => {
            const persisted = loadSessionForThread(String(req.providerThread.id));
            if (req.target.type === "thread_start") {
              snapshots.revertTo({ turnCount: snapshots.getTurns().length });
              persisted.history.length = 0;
            } else {
              snapshots.revertTo({ turnId: String(req.target.providerTurn.id) });
              const keepTurns = Math.max(0, req.target.appRunOrdinal);
              const userIndices: number[] = [];
              persisted.history.forEach((m, idx) => {
                if (m.role === "user") userIndices.push(idx);
              });
              if (keepTurns < userIndices.length) {
                persisted.history.length = userIndices[keepTurns]!;
              }
            }
            sessionStore.save(persisted);
            return {
              providerThread: req.providerThread,
              messages: makeSnapshotMessages(
                persisted.history,
                req.providerThread.appThreadId,
                req.providerThread.ownerNodeId,
              ),
              runtimeRequests: [],
            };
          }),
        forkThread: Effect.fn("OpenCodeLoopAdapter.forkThread")(function* (req) {
          const source = loadSessionForThread(String(req.sourceProviderThread.id));
          const forkedId = ProviderThreadId.make(`opencode_thread_${req.targetThreadId}`);
          const target = sessionStore.loadOrCreate({
            sessionId: String(forkedId),
            cwd: currentCwd,
            agentId: source.agentId,
          });
          target.history = structuredClone(source.history);
          target.todos = structuredClone(source.todos);
          sessionStore.save(target);
          const ts = yield* DateTime.now;
          const record = makeProviderThreadRecord({
            id: forkedId,
            driver: baseAdapter.driver,
            instanceId: baseAdapter.instanceId,
            providerSessionId: input.providerSessionId,
            appThreadId: req.targetThreadId,
            ownerNodeId: req.ownerNodeId ?? null,
            status: "idle",
            createdAt: ts,
            updatedAt: ts,
            forkedFrom: {
              providerThreadId: req.sourceProviderThread.id,
              ...(req.providerTurnId ? { providerTurnId: req.providerTurnId } : {}),
            },
          });
          providerThreads.set(String(forkedId), record);
          yield* emit(makeProviderThreadEvent(record));
          return record;
        }),
      };

      void activeTurnCtx;
      void NodeId;
      return runtime;
    }),
  });
}
