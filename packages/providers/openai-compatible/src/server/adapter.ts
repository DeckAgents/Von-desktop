// @effect-diagnostics tryCatchInEffectGen:off
import { ProviderDriverKind, type ModelSelection } from "@deckcode/contracts";
import { OpenAICompatibleSettings } from "../settings.ts";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@deckcode/provider-core/server/ProviderAdapter";
import { turnScopedSelectionTransition } from "@deckcode/provider-core/server/selectionTransition";

import { createChatCompletion, type OpenAICompatibleConnection } from "./http.ts";

const DRIVER_KIND = ProviderDriverKind.make("openaiCompatible");

const OPENAI_COMPATIBLE_CAPABILITIES = {
  runtimePolicy: { enforcement: "native" },
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: false,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: false,
  },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: false,
    supportsNativeResume: false,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: false,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: false,
    streamsReasoning: false,
    streamsToolOutput: false,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: false,
    emitsToolStarted: false,
    emitsToolCompleted: false,
    emitsToolOutput: false,
    supportsMcpTools: false,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: false,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: false,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: false,
    approvalCallbacksAreLiveOnly: false,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: false,
    emitsTodoList: false,
    emitsProposedPlan: false,
    supportsStructuredQuestions: false,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: false,
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: false,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: false,
    supportsDeltaHandoff: false,
    supportsFullThreadHandoff: false,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: false,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
} as const;

export interface OpenAICompatibleAdapterOptions {
  readonly instanceId: ProviderAdapter.ProviderAdapterV2["Service"]["instanceId"];
  readonly settings: OpenAICompatibleSettings;
  readonly httpClient: HttpClient.HttpClient;
}

export const makeOpenAICompatibleAdapterV2 = Effect.fn("makeOpenAICompatibleAdapterV2")(function* (
  options: OpenAICompatibleAdapterOptions,
) {
  const idAllocator = yield* IdAllocator.IdAllocatorV2;

  return ProviderAdapter.ProviderAdapterV2.of({
    instanceId: options.instanceId as any,
    driver: DRIVER_KIND,
    getCapabilities: Effect.fn("OpenAICompatibleAdapter.getCapabilities")(function () {
      return Effect.succeed(OPENAI_COMPATIBLE_CAPABILITIES as any);
    }),
    planSelectionTransition: Effect.fn("OpenAICompatibleAdapter.planSelectionTransition")(
      function () {
        return Effect.succeed(turnScopedSelectionTransition());
      },
    ),
    openSession: Effect.fn("OpenAICompatibleAdapter.openSession")(function* (
      input: ProviderAdapter.ProviderAdapterV2OpenSessionInput,
    ) {
      const scope = yield* Effect.scope;
      const now = yield* DateTime.now;
      let session: any = {
        id: input.providerSessionId,
        driver: DRIVER_KIND,
        providerInstanceId: options.instanceId,
        status: "ready",
        cwd: input.runtimePolicy.cwd ?? null,
        model: input.modelSelection.model,
        capabilities: OPENAI_COMPATIBLE_CAPABILITIES,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };
      const events = yield* Queue.unbounded<any, any>();

      const emit = (event: any) => Queue.offer(events, event).pipe(Effect.asVoid);

      yield* emit({
        type: "provider_session.updated",
        driver: DRIVER_KIND,
        providerSession: session,
      });

      return {
        instanceId: options.instanceId,
        driver: DRIVER_KIND,
        providerSessionId: input.providerSessionId,
        providerSession: session,
        events: Stream.fromQueue(events),
        ensureThread: Effect.fn("OpenAICompatibleAdapter.ensureThread")(function* (
          threadInput: any,
        ) {
          const threadNow = yield* DateTime.now;
          const providerThread: any = {
            id: threadInput.providerThreadId ?? threadInput.threadId,
            driver: DRIVER_KIND,
            providerInstanceId: options.instanceId,
            status: "idle",
            cwd: threadInput.runtimePolicy?.cwd ?? null,
            model: threadInput.modelSelection?.model ?? input.modelSelection.model,
            capabilities: OPENAI_COMPATIBLE_CAPABILITIES,
            createdAt: threadNow,
            updatedAt: threadNow,
            lastError: null,
            nativeConversationHeadRef: null,
          };
          yield* emit({
            type: "provider_thread.updated",
            driver: DRIVER_KIND,
            providerThread,
          });
          return providerThread;
        }),
        resumeThread: Effect.fn("OpenAICompatibleAdapter.resumeThread")(function* (
          threadInput: any,
        ) {
          return threadInput.providerThread;
        }),
        startTurn: Effect.fn("OpenAICompatibleAdapter.startTurn")(function* (turnInput: any) {
          const turnNow = yield* DateTime.now;
          const providerTurnId = `turn-${DateTime.toEpochMillis(turnNow)}`;
          const providerTurn: any = {
            id: providerTurnId,
            driver: DRIVER_KIND,
            providerInstanceId: options.instanceId,
            status: "running",
            providerThreadId: turnInput.providerThread.id,
            model: turnInput.modelSelection?.model ?? session.model,
            createdAt: turnNow,
            updatedAt: turnNow,
          };
          yield* emit({
            type: "provider_turn.updated",
            driver: DRIVER_KIND,
            threadId: turnInput.threadId,
            providerTurn,
          });

          const connection: OpenAICompatibleConnection = {
            baseUrl: options.settings.baseUrl,
            apiKey: typeof options.settings.apiKey === "string" ? options.settings.apiKey : "",
          };
          const model =
            (typeof turnInput.modelSelection?.model === "string" &&
              turnInput.modelSelection.model.trim()) ||
            options.settings.modelId ||
            "Opus";
          const messages = [{ role: "user", content: turnInput.message?.text ?? "" }] as const;

          try {
            const result = yield* createChatCompletion(connection, {
              model,
              messages: [...messages],
            }).pipe(
              Effect.provideService(HttpClient.HttpClient, options.httpClient),
              Effect.mapError(
                (e: any) =>
                  new ProviderAdapter.ProviderAdapterProtocolError({
                    driver: DRIVER_KIND,
                    detail: e?.message ?? String(e),
                  }),
              ),
            );
            const text = result.content?.trim() ?? "";
            const messageId = idAllocator.derive.messageFromProviderItem({
              driver: DRIVER_KIND,
              nativeItemId: `${providerTurnId}:assistant`,
            });
            const turnItemId = idAllocator.derive.turnItemFromProviderItem({
              driver: DRIVER_KIND,
              nativeItemId: `${providerTurnId}:assistant`,
            });
            const nodeId = idAllocator.derive.nodeFromProviderItem({
              driver: DRIVER_KIND,
              nativeItemId: `${providerTurnId}:assistant`,
            });
            const message: any = {
              id: messageId,
              threadId: turnInput.threadId,
              runId: turnInput.runId,
              nodeId,
              role: "assistant",
              text,
              attachments: [],
              streaming: false,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: turnNow,
              updatedAt: yield* DateTime.now,
            };
            yield* emit({ type: "message.updated", driver: DRIVER_KIND, message });

            const turnItem: any = {
              id: turnItemId,
              threadId: turnInput.threadId,
              runId: turnInput.runId,
              nodeId,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId,
              nativeItemRef: {
                driver: DRIVER_KIND,
                nativeId: `${providerTurnId}:assistant`,
                strength: "strong",
              },
              parentItemId: null,
              ordinal: 1,
              startedAt: turnNow,
              updatedAt: yield* DateTime.now,
              status: "completed",
              completedAt: yield* DateTime.now,
              type: "assistant_message",
              messageId,
              text,
              streaming: false,
            };
            yield* emit({ type: "turn_item.updated", driver: DRIVER_KIND, turnItem });

            providerTurn.status = "completed";
            providerTurn.completedAt = yield* DateTime.now;
            providerTurn.updatedAt = providerTurn.completedAt;
            yield* emit({
              type: "provider_turn.updated",
              driver: DRIVER_KIND,
              threadId: turnInput.threadId,
              providerTurn,
            });

            yield* emit({
              type: "turn.terminal",
              driver: DRIVER_KIND,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId,
              runOrdinal: turnInput.runOrdinal,
              status: "completed",
              failure: null,
              threadDisposition: "reusable",
            });
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            providerTurn.status = "failed";
            providerTurn.updatedAt = yield* DateTime.now;
            yield* emit({
              type: "provider_turn.updated",
              driver: DRIVER_KIND,
              threadId: turnInput.threadId,
              providerTurn,
            });

            yield* emit({
              type: "turn.terminal",
              driver: DRIVER_KIND,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId,
              runOrdinal: turnInput.runOrdinal,
              status: "failed",
              failure: { message: detail, class: "provider_error" },
              threadDisposition: "reusable",
            });
          }
        }),
        steerTurn: Effect.fn("OpenAICompatibleAdapter.steerTurn")(function* () {
          return;
        }),
        interruptTurn: Effect.fn("OpenAICompatibleAdapter.interruptTurn")(function* () {
          return;
        }),
        respondToRuntimeRequest: Effect.fn("OpenAICompatibleAdapter.respondToRuntimeRequest")(
          function* () {
            return;
          },
        ),
        readThreadSnapshot: Effect.fn("OpenAICompatibleAdapter.readThreadSnapshot")(function* (
          snapInput: any,
        ) {
          return {
            providerThread: snapInput.providerThread,
            messages: [],
            runtimeRequests: [],
          };
        }),
        rollbackThread: Effect.fn("OpenAICompatibleAdapter.rollbackThread")(function* (
          rollbackInput: any,
        ) {
          return {
            providerThread: rollbackInput.providerThread,
            messages: [],
            runtimeRequests: [],
          };
        }),
        forkThread: Effect.fn("OpenAICompatibleAdapter.forkThread")(function* (forkInput: any) {
          return forkInput.sourceProviderThread as any;
        }),
      };
    }),
  });
});
