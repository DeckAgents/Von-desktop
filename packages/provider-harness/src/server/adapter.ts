// @effect-diagnostics nodeBuiltinImport:off - Normalizes workspace directory paths and converts attachment file paths into file:// URIs.
import {
  ContextHandoffId,
  MessageId,
  NodeId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderCapabilities,
  OrchestrationV2ProviderThread,
  OrchestrationV2RuntimeRequest,
  PositiveInt,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  TrimmedNonEmptyString,
  type ChatAttachment,
  type ModelSelection,
} from "@deckcode/contracts";
import { Form } from "@deckcode/harness-core/form";
import { Location } from "@deckcode/harness-core/location";
import type { Model } from "@deckcode/harness-core/model";
import { Permission } from "@deckcode/harness-core/permission";
import { Provider } from "@deckcode/harness-core/provider";
import { AbsolutePath } from "@deckcode/harness-core/schema";
import type { SessionMessage } from "@deckcode/harness-core/session/message";
import { SessionID } from "@deckcode/harness-schema/session-id";
import { Model as HarnessModelSchema } from "@deckcode/harness-schema/model";
import type { PromptInput } from "@deckcode/harness-schema/prompt-input";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import {
  ProviderAdapterEnsureThreadError,
  ProviderAdapterForkThreadError,
  ProviderAdapterInterruptError,
  ProviderAdapterReadThreadSnapshotError,
  ProviderAdapterResumeThreadError,
  ProviderAdapterRollbackThreadError,
  ProviderAdapterRuntimeRequestResponseError,
  ProviderAdapterTurnStartError,
  ProviderAdapterV2,
  type ProviderAdapterV2Error,
  type ProviderAdapterV2Event,
  type ProviderAdapterV2SessionRuntime,
} from "@deckcode/provider-core/server/ProviderAdapter";
import { turnScopedSelectionTransition } from "@deckcode/provider-core/server/selectionTransition";
import { getModelSelectionStringOptionValue } from "@deckcode/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { HarnessProviderDescriptor } from "../providers.ts";
import { deriveRuntimeRequestId, HarnessEventTranslator } from "./eventTranslator.ts";
import type { HarnessRuntimeService } from "./HarnessRuntime.ts";
import {
  approvalDecisionToPermissionReply,
  interactionModeToAgentId,
  permissionActionToRequestKind,
  runtimeModeToPermissionRuleset,
} from "./permissions.ts";

const decodeSessionId = Schema.decodeUnknownOption(SessionID);

function extractNativeThreadId(providerThread: OrchestrationV2ProviderThread): string | undefined {
  const nativeId = providerThread.nativeThreadRef?.nativeId;
  return nativeId && nativeId.length > 0 ? nativeId : undefined;
}

function formatPromptWithAppContext(
  text: string,
  appContext?: ReadonlyArray<{ readonly key: string; readonly text: string }>,
): string {
  if (!appContext || appContext.length === 0) return text;
  const header = appContext.map((note) => `[${note.key}]\n${note.text}`).join("\n\n");
  return text.trim().length > 0 ? `${header}\n\n${text}` : header;
}

function buildCapabilityDescriptor(): OrchestrationV2ProviderCapabilities {
  return {
    sessions: {
      supportsMultipleProviderThreadsPerSession: true,
      supportsModelSwitchInSession: true,
      supportsProviderSwitchingViaHandoff: true,
      supportsRuntimeModeSwitchInSession: true,
      pendingRequestsSurviveRestart: false,
    },
    threads: {
      canCreateEmptyThread: true,
      canReadThreadSnapshot: true,
      canRollbackThread: true,
      canForkThread: true,
      canForkFromTurn: true,
      canForkWhileSourceRunning: false,
      canForkFromSubagentThread: true,
      exposesNativeThreadId: true,
    },
    turns: {
      exposesNativeTurnId: true,
      emitsTurnStarted: true,
      emitsTurnCompleted: true,
      supportsInterrupt: true,
      supportsNativeResume: true,
      supportsActiveSteering: true,
      activeSteeringInterruptsTools: false,
      activeSteeringAcceptsAttachments: true,
      supportsSteeringByInterruptRestart: false,
      supportsQueuedMessages: true,
      terminalStatusQuality: "strong",
    },
    streaming: {
      streamsAssistantText: true,
      streamsReasoning: true,
      streamsToolOutput: true,
      streamsPlanText: false,
      emitsMessageCompleted: true,
    },
    tools: {
      exposesToolItemIds: true,
      emitsToolStarted: true,
      emitsToolCompleted: true,
      emitsToolOutput: true,
      supportsMcpTools: true,
      supportsDynamicToolCallbacks: true,
    },
    approvals: {
      supportsCommandApproval: true,
      supportsFileReadApproval: true,
      supportsFileChangeApproval: true,
      supportsApplyPatchApproval: true,
      approvalsHaveNativeRequestIds: true,
      approvalCallbacksAreLiveOnly: true,
      approvalsCanOriginateFromSubagents: true,
    },
    planning: {
      emitsPlanUpdated: false,
      emitsTodoList: false,
      emitsProposedPlan: false,
      supportsStructuredQuestions: true,
      planDeltasHaveItemIds: false,
    },
    subagents: {
      supportsSubagents: true,
      exposesSubagentThreadIds: true,
      emitsSubagentLifecycle: false,
      canWaitForSubagents: false,
      canCloseSubagents: false,
      canForkSubagentThread: true,
    },
    context: {
      acceptsSystemContext: false,
      acceptsDeveloperContext: false,
      acceptsSyntheticUserContext: true,
      canGenerateSummaries: true,
      canConsumeHandoffSummaries: true,
      supportsDeltaHandoff: false,
      supportsFullThreadHandoff: false,
      maxRecommendedHandoffChars: null,
    },
    checkpointing: {
      appCanCheckpointFilesystem: true,
      supportsNestedCheckpointScopes: false,
      providerCanRollbackConversation: true,
      providerRollbackReturnsSnapshot: true,
      providerCanReadConversationSnapshot: true,
    },
    identity: {
      nativeThreadIds: "strong",
      nativeTurnIds: "strong",
      nativeItemIds: "strong",
      nativeRequestIds: "strong",
    },
    runtimePolicy: {
      enforcement: "native",
    },
  };
}

export function makeHarnessAdapterV2(input: {
  readonly descriptor: Pick<HarnessProviderDescriptor, "driverKind" | "defaultModel"> & {
    readonly label?: string | undefined;
  };
  readonly instanceId: ProviderInstanceId;
  readonly harnessProviderId: string;
  readonly harnessRuntime: HarnessRuntimeService;
  readonly modelCache?: Map<string, Model.Info> | undefined;
  readonly syncCredentials?: (context?: {
    readonly modelSelection?: ModelSelection | undefined;
    readonly cwd?: string | undefined;
  }) => Effect.Effect<void>;
  readonly resolveAttachmentPath?: ((attachment: ChatAttachment) => string | null) | undefined;
}): ProviderAdapterV2["Service"] {
  const driver: ProviderDriverKind = input.descriptor.driverKind;
  const capabilities = buildCapabilityDescriptor();
  const resolvedModelCache = input.modelCache ?? new Map<string, Model.Info>();

  const resolveModelRef = (selection: ModelSelection | undefined): HarnessModelSchema.Ref => {
    const modelId = selection?.model.trim() || input.descriptor.defaultModel || "default";
    const requestedVariant =
      getModelSelectionStringOptionValue(selection, "reasoning") ??
      getModelSelectionStringOptionValue(selection, "reasoningEffort") ??
      getModelSelectionStringOptionValue(selection, "effort") ??
      getModelSelectionStringOptionValue(selection, "thinking") ??
      getModelSelectionStringOptionValue(selection, "variant") ??
      getModelSelectionStringOptionValue(selection, "thought_level");
    const cachedModel = resolvedModelCache.get(modelId);
    const hasVariant =
      requestedVariant !== undefined &&
      (cachedModel?.variants.some((v) => String(v.id) === requestedVariant) ?? false);
    return HarnessModelSchema.Ref.make({
      providerID: Provider.ID.make(input.harnessProviderId),
      id: HarnessModelSchema.ID.make(modelId),
      ...(hasVariant && requestedVariant
        ? { variant: HarnessModelSchema.VariantID.make(requestedVariant) }
        : {}),
    });
  };

  const toAttachmentFiles = (
    attachments: ReadonlyArray<ChatAttachment>,
  ): ReadonlyArray<PromptInput.FileAttachment> => {
    const resolve = input.resolveAttachmentPath;
    if (!resolve) return [];
    const files: Array<PromptInput.FileAttachment> = [];
    for (const attachment of attachments) {
      const diskPath = resolve(attachment);
      if (!diskPath) continue;
      files.push({
        uri: NodeURL.pathToFileURL(diskPath).toString(),
        ...("name" in attachment && typeof attachment.name === "string"
          ? { name: attachment.name }
          : {}),
      });
    }
    return files;
  };

  const toNativeRequestAnswer = (
    fields: ReadonlyArray<Form.Field> | undefined,
    answers: Readonly<Record<string, unknown>>,
  ): Form.Answer => {
    const out: Record<string, Form.Answer[string]> = {};
    if (!fields || fields.length === 0) {
      for (const [k, v] of Object.entries(answers)) {
        if (
          typeof v === "string" ||
          typeof v === "number" ||
          typeof v === "boolean" ||
          (Array.isArray(v) && v.every((item) => typeof item === "string"))
        ) {
          out[k] = v;
        } else if (v !== undefined && v !== null) {
          out[k] = String(v);
        }
      }
      return out;
    }
    for (const field of fields) {
      const raw = answers[field.key];
      if (raw === undefined) continue;
      if (field.type === "multiselect") {
        if (Array.isArray(raw)) {
          out[field.key] = raw.map(String);
        } else {
          out[field.key] = [String(raw)];
        }
      } else if (field.type === "number" || field.type === "integer") {
        const num = typeof raw === "number" ? raw : Number(raw);
        if (Number.isFinite(num)) out[field.key] = num;
      } else if (field.type === "boolean") {
        out[field.key] = Boolean(raw);
      } else {
        out[field.key] = Array.isArray(raw) ? raw.map(String).join(", ") : String(raw);
      }
    }
    return out;
  };

  return {
    instanceId: input.instanceId,
    driver,
    getCapabilities: () => Effect.succeed(capabilities),
    planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
    openSession: Effect.fn("HarnessAdapterV2.openSession")(function* (openInput) {
      const scope = yield* Scope.Scope;
      const now = yield* DateTime.now;
      const pubsub = yield* PubSub.unbounded<ProviderAdapterV2Event>();
      const sessionCwds = new Map<string, string>();
      const seededNativeByProviderThreadId = new Map<ProviderThreadId, string>();
      const sessionThreadIds = new Map<
        string,
        {
          readonly threadId: import("@deckcode/contracts").ThreadId;
          readonly providerThreadId: ProviderThreadId;
        }
      >();
      const rememberThread = (
        nativeSessionId: string,
        threadId: import("@deckcode/contracts").ThreadId,
        providerThreadId: ProviderThreadId,
      ) => {
        sessionThreadIds.set(nativeSessionId, { threadId, providerThreadId });
        input.harnessRuntime.bindComputerSession(nativeSessionId, String(threadId));
      };
      const resolveExistingNativeId = (
        providerThread: OrchestrationV2ProviderThread,
      ): string | undefined =>
        seededNativeByProviderThreadId.get(providerThread.id) ??
        extractNativeThreadId(providerThread);
      const resolveNativeSessionId = (
        providerThread: OrchestrationV2ProviderThread,
      ): SessionID | undefined => {
        const raw = resolveExistingNativeId(providerThread);
        const parsed = raw ? decodeSessionId(raw) : Option.none();
        return Option.isSome(parsed) ? parsed.value : undefined;
      };
      const lookupExistingSession = (rawId: string | undefined) => {
        const parsed = rawId ? decodeSessionId(rawId) : Option.none();
        return Option.isSome(parsed)
          ? input.harnessRuntime.sessions.get(parsed.value).pipe(Effect.option)
          : Effect.succeedNone;
      };
      const syncAndRefreshModels = Effect.fn("HarnessAdapterV2.syncAndRefreshModels")(
        function* (context?: {
          readonly modelSelection?: ModelSelection | undefined;
          readonly cwd?: string | undefined;
        }) {
          if (input.syncCredentials) {
            yield* input.syncCredentials(context);
          }
          const models = yield* input.harnessRuntime
            .listModels(input.harnessProviderId, context?.cwd)
            .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Model.Info>));
          if (models.length > 0) {
            for (const model of models) {
              resolvedModelCache.set(String(model.id), model);
            }
          }
        },
      );
      const translator = new HarnessEventTranslator();

      const resolvedSessionCwd = openInput.runtimePolicy.cwd ?? input.harnessRuntime.stateDir;
      const modelName = openInput.modelSelection.model.trim() || input.descriptor.defaultModel;

      // Subscribe BEFORE any ensure/startTurn so no synchronous/early step or permission event is lost.
      yield* input.harnessRuntime.bus.subscribe().pipe(
        Stream.runForEach((busEvent) =>
          Effect.gen(function* () {
            const eventNow = yield* DateTime.now;
            const translated = translator.translate(busEvent, eventNow);
            for (const item of translated) {
              yield* PubSub.publish(pubsub, item);
            }
          }),
        ),
        Effect.forkIn(scope, { startImmediately: true }),
      );

      const getCwdForSession = (nativeSessionId: string): string =>
        sessionCwds.get(nativeSessionId) ?? resolvedSessionCwd;

      const buildThreadRecord = (args: {
        readonly nativeSessionId: string;
        readonly appThreadId: import("@deckcode/contracts").ThreadId | null;
        readonly status: OrchestrationV2ProviderThread["status"];
        readonly forkedFrom?: OrchestrationV2ProviderThread["forkedFrom"];
        readonly timestamp: DateTime.Utc;
      }): OrchestrationV2ProviderThread => ({
        id: IdAllocator.derive.providerThread({
          driver,
          providerInstanceId: input.instanceId,
          nativeThreadId: args.nativeSessionId,
        }),
        driver,
        providerInstanceId: input.instanceId,
        providerSessionId: openInput.providerSessionId,
        appThreadId: args.appThreadId,
        ownerNodeId: null,
        nativeThreadRef: {
          driver,
          nativeId: args.nativeSessionId,
          strength: "strong",
        },
        nativeConversationHeadRef: {
          driver,
          nativeId: args.nativeSessionId,
          strength: "strong",
        },
        status: args.status,
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [] as ReadonlyArray<ContextHandoffId>,
        forkedFrom: args.forkedFrom ?? null,
        createdAt: args.timestamp,
        updatedAt: args.timestamp,
      });

      const readSnapshotInternal = Effect.fn("HarnessAdapterV2.readSnapshotInternal")(function* (
        providerThread: OrchestrationV2ProviderThread,
      ) {
        const snapNow = yield* DateTime.now;
        const candidateId = resolveExistingNativeId(providerThread);
        const existing = yield* lookupExistingSession(candidateId);
        if (Option.isNone(existing)) {
          return {
            providerThread: { ...providerThread, status: "idle" as const, updatedAt: snapNow },
            messages: [] as ReadonlyArray<OrchestrationV2ConversationMessage>,
            runtimeRequests: [] as ReadonlyArray<OrchestrationV2RuntimeRequest>,
          };
        }

        const sessionInfo = existing.value;
        const sessionId = sessionInfo.id;
        const nativeSessionId = String(sessionId);
        const appThreadId =
          providerThread.appThreadId ??
          sessionThreadIds.get(nativeSessionId)?.threadId ??
          openInput.threadId;

        const cwd = getCwdForSession(nativeSessionId) || String(sessionInfo.location.directory);
        sessionCwds.set(nativeSessionId, cwd);

        const rawMessages = yield* input.harnessRuntime.sessions.messages({ sessionID: sessionId });
        const conversationMessages: Array<OrchestrationV2ConversationMessage> = [];
        const reasoningMessageIds: Array<MessageId> = [];

        for (const msg of rawMessages) {
          if (msg.type === "user" || msg.type === "synthetic") {
            conversationMessages.push({
              id: IdAllocator.derive.messageFromProviderItem({
                driver,
                nativeItemId: msg.id,
              }),
              threadId: appThreadId,
              runId: null,
              nodeId: null,
              role: msg.type === "user" ? "user" : "system",
              text: msg.text,
              attachments: [],
              streaming: false,
              createdBy: msg.type === "user" ? "user" : "system",
              creationSource: "provider",
              createdAt: msg.time.created,
              updatedAt: msg.time.created,
            });
          } else if (msg.type === "assistant") {
            for (let idx = 0; idx < msg.content.length; idx++) {
              const part = msg.content[idx]!;
              if (part.type === "text") {
                conversationMessages.push({
                  id: IdAllocator.derive.messageFromProviderItem({
                    driver,
                    nativeItemId: `${msg.id}:text:${idx}`,
                  }),
                  threadId: appThreadId,
                  runId: null,
                  nodeId: null,
                  role: "assistant",
                  text: part.text,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent",
                  creationSource: "provider",
                  createdAt: msg.time.created,
                  updatedAt: msg.time.completed ?? msg.time.created,
                });
              } else if (part.type === "reasoning") {
                const reasoningId = IdAllocator.derive.messageFromProviderItem({
                  driver,
                  nativeItemId: `${msg.id}:reasoning:${idx}`,
                });
                reasoningMessageIds.push(reasoningId);
                conversationMessages.push({
                  id: reasoningId,
                  threadId: appThreadId,
                  runId: null,
                  nodeId: null,
                  role: "assistant",
                  text: part.text,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent",
                  creationSource: "provider",
                  createdAt: msg.time.created,
                  updatedAt: msg.time.completed ?? msg.time.created,
                });
              }
            }
          }
        }

        const pendingRequests = yield* input.harnessRuntime.withLocation(
          cwd,
          Effect.gen(function* () {
            const permissions = yield* Permission.Service;
            const forms = yield* Form.Service;
            const permList = yield* permissions.forSession(sessionId);
            const formList = yield* forms.list({ sessionID: sessionId });
            const activeNodeId =
              translator.getActiveTurn(nativeSessionId)?.nodeId ??
              NodeId.make(`node:${driver}:snapshot`);
            const activeTurnId = translator.getActiveTurn(nativeSessionId)?.providerTurnId ?? null;
            const result: Array<OrchestrationV2RuntimeRequest> = [];
            for (const req of permList) {
              result.push({
                id: deriveRuntimeRequestId(driver, req.id),
                nodeId: activeNodeId,
                providerTurnId: activeTurnId,
                nativeRequestRef: {
                  driver,
                  nativeId: req.id,
                  strength: "strong",
                },
                kind: permissionActionToRequestKind(req.action),
                status: "pending",
                responseCapability: {
                  type: "live",
                  providerSessionId: openInput.providerSessionId,
                  supportsFeedback: true,
                },
                createdAt: snapNow,
                resolvedAt: null,
              });
            }
            for (const form of formList) {
              result.push({
                id: deriveRuntimeRequestId(driver, form.id),
                nodeId: activeNodeId,
                providerTurnId: activeTurnId,
                nativeRequestRef: {
                  driver,
                  nativeId: form.id,
                  strength: "strong",
                },
                kind: "user_input",
                status: "pending",
                responseCapability: {
                  type: "live",
                  providerSessionId: openInput.providerSessionId,
                },
                createdAt: snapNow,
                resolvedAt: null,
              });
            }
            return result;
          }),
        );

        return {
          providerThread: { ...providerThread, status: "idle" as const, updatedAt: snapNow },
          messages: conversationMessages,
          ...(reasoningMessageIds.length > 0 ? { reasoningMessageIds } : {}),
          runtimeRequests: pendingRequests,
        };
      });

      const ensureThread: ProviderAdapterV2SessionRuntime["ensureThread"] = Effect.fn(
        "HarnessAdapterV2.ensureThread",
      )(function* (ensureInput) {
        const cwd = NodePath.resolve(ensureInput.runtimePolicy.cwd ?? resolvedSessionCwd);
        yield* syncAndRefreshModels({ modelSelection: ensureInput.modelSelection, cwd });
        const existingNative = ensureInput.existingProviderThread
          ? resolveExistingNativeId(ensureInput.existingProviderThread)
          : undefined;

        if (existingNative && !ensureInput.forceNewNativeThread) {
          const existing = yield* lookupExistingSession(existingNative);
          if (Option.isSome(existing)) {
            sessionCwds.set(existing.value.id, cwd);
            const record = buildThreadRecord({
              nativeSessionId: existing.value.id,
              appThreadId: ensureInput.threadId,
              status: "idle",
              timestamp: yield* DateTime.now,
            });
            rememberThread(existing.value.id, ensureInput.threadId, record.id);
            return record;
          }
        }

        const created = yield* input.harnessRuntime.sessions
          .create({
            location: Location.Ref.make({ directory: AbsolutePath.make(cwd) }),
            ...(ensureInput.title ? { title: ensureInput.title } : {}),
            agent: interactionModeToAgentId(ensureInput.runtimePolicy.interactionMode),
            model: resolveModelRef(ensureInput.modelSelection),
            permissions: runtimeModeToPermissionRuleset(ensureInput.runtimePolicy.runtimeMode),
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterEnsureThreadError({
                  driver,
                  threadId: ensureInput.threadId,
                  cause,
                }),
            ),
          );

        if (ensureInput.existingProviderThread) {
          seededNativeByProviderThreadId.set(ensureInput.existingProviderThread.id, created.id);
        }
        sessionCwds.set(created.id, cwd);
        const record = buildThreadRecord({
          nativeSessionId: created.id,
          appThreadId: ensureInput.threadId,
          status: "idle",
          timestamp: yield* DateTime.now,
        });
        rememberThread(created.id, ensureInput.threadId, record.id);
        return record;
      });

      const resumeThread: ProviderAdapterV2SessionRuntime["resumeThread"] = Effect.fn(
        "HarnessAdapterV2.resumeThread",
      )(function* (resumeInput) {
        const policyCwd = resumeInput.runtimePolicy?.cwd;
        yield* syncAndRefreshModels({
          modelSelection: resumeInput.modelSelection ?? openInput.modelSelection,
          ...(policyCwd ? { cwd: NodePath.resolve(policyCwd) } : {}),
        });
        const existingNative = resolveExistingNativeId(resumeInput.providerThread);
        const existing = yield* lookupExistingSession(existingNative);
        const appThreadId = resumeInput.threadId ?? resumeInput.providerThread.appThreadId;

        if (Option.isSome(existing)) {
          const sessionInfo = existing.value;
          const sessionId = sessionInfo.id;
          const nativeSessionId = String(sessionId);
          const cwd = NodePath.resolve(
            resumeInput.runtimePolicy?.cwd ?? String(sessionInfo.location.directory),
          );
          sessionCwds.set(nativeSessionId, cwd);
          if (resumeInput.modelSelection) {
            yield* input.harnessRuntime.sessions
              .switchModel({
                sessionID: sessionId,
                model: resolveModelRef(resumeInput.modelSelection),
              })
              .pipe(Effect.ignore);
          }
          if (resumeInput.runtimePolicy) {
            yield* input.harnessRuntime.sessions
              .switchAgent({
                sessionID: sessionId,
                agent: interactionModeToAgentId(resumeInput.runtimePolicy.interactionMode),
              })
              .pipe(Effect.ignore);
            yield* input.harnessRuntime.sessions
              .setPermissions({
                sessionID: sessionId,
                permissions: runtimeModeToPermissionRuleset(resumeInput.runtimePolicy.runtimeMode),
              })
              .pipe(Effect.ignore);
          }
          const record = buildThreadRecord({
            nativeSessionId,
            appThreadId,
            status: "idle",
            forkedFrom: resumeInput.providerThread.forkedFrom,
            timestamp: yield* DateTime.now,
          });
          if (appThreadId) {
            rememberThread(nativeSessionId, appThreadId, record.id);
          }
          return record;
        }

        // Pre-harness or unseeded thread: create a fresh harness session cleanly.
        const fallbackCwd = NodePath.resolve(resumeInput.runtimePolicy?.cwd ?? resolvedSessionCwd);
        const targetModel = resumeInput.modelSelection ?? openInput.modelSelection;
        const targetPolicy = resumeInput.runtimePolicy ?? openInput.runtimePolicy;
        const created = yield* input.harnessRuntime.sessions
          .create({
            location: Location.Ref.make({ directory: AbsolutePath.make(fallbackCwd) }),
            agent: interactionModeToAgentId(targetPolicy.interactionMode),
            model: resolveModelRef(targetModel),
            permissions: runtimeModeToPermissionRuleset(targetPolicy.runtimeMode),
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterResumeThreadError({
                  driver,
                  providerSessionId: openInput.providerSessionId,
                  providerThreadId: resumeInput.providerThread.id,
                  cause,
                }),
            ),
          );

        seededNativeByProviderThreadId.set(resumeInput.providerThread.id, created.id);
        sessionCwds.set(created.id, fallbackCwd);
        const record = buildThreadRecord({
          nativeSessionId: created.id,
          appThreadId,
          status: "idle",
          forkedFrom: resumeInput.providerThread.forkedFrom,
          timestamp: yield* DateTime.now,
        });
        if (appThreadId) {
          rememberThread(created.id, appThreadId, record.id);
        }
        return record;
      });

      const runTurnInternal = Effect.fn("HarnessAdapterV2.runTurnInternal")(function* (
        turnInput: Parameters<ProviderAdapterV2SessionRuntime["startTurn"]>[0],
        mode: "prompt" | "compact",
      ) {
        const turnNow = yield* DateTime.now;
        const initialCandidate = resolveExistingNativeId(turnInput.providerThread);
        const cwd = NodePath.resolve(
          turnInput.runtimePolicy.cwd ??
            (initialCandidate ? getCwdForSession(initialCandidate) : resolvedSessionCwd),
        );

        yield* syncAndRefreshModels({ modelSelection: turnInput.modelSelection, cwd });

        const modelRef = resolveModelRef(turnInput.modelSelection);
        const agent = interactionModeToAgentId(turnInput.runtimePolicy.interactionMode);
        const permissions = runtimeModeToPermissionRuleset(turnInput.runtimePolicy.runtimeMode);

        const existing = yield* lookupExistingSession(initialCandidate);
        const sessionInfo = Option.isSome(existing)
          ? existing.value
          : yield* input.harnessRuntime.sessions
              .create({
                location: Location.Ref.make({ directory: AbsolutePath.make(cwd) }),
                agent,
                model: modelRef,
                permissions,
              })
              .pipe(
                Effect.tap((created) =>
                  Effect.sync(() => {
                    seededNativeByProviderThreadId.set(turnInput.providerThread.id, created.id);
                  }),
                ),
                Effect.mapError(
                  (cause) =>
                    new ProviderAdapterTurnStartError({
                      driver,
                      threadId: turnInput.threadId,
                      providerThreadId: turnInput.providerThread.id,
                      runId: turnInput.runId,
                      cause,
                      refusedBeforePrompt: true,
                    }),
                ),
              );

        const sessionId = sessionInfo.id;
        const nativeSessionId = String(sessionId);
        sessionCwds.set(nativeSessionId, cwd);
        rememberThread(nativeSessionId, turnInput.threadId, turnInput.providerThread.id);

        yield* input.harnessRuntime.sessions
          .switchModel({ sessionID: sessionId, model: modelRef })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterTurnStartError({
                  driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause,
                  refusedBeforePrompt: true,
                }),
            ),
          );
        yield* input.harnessRuntime.sessions.switchAgent({ sessionID: sessionId, agent }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterTurnStartError({
                driver,
                threadId: turnInput.threadId,
                providerThreadId: turnInput.providerThread.id,
                runId: turnInput.runId,
                cause,
                refusedBeforePrompt: true,
              }),
          ),
        );
        yield* input.harnessRuntime.sessions
          .setPermissions({ sessionID: sessionId, permissions })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterTurnStartError({
                  driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause,
                  refusedBeforePrompt: true,
                }),
            ),
          );

        const providerTurnId = IdAllocator.derive.providerTurn({
          driver,
          nativeTurnId: `${turnInput.runId}:${turnInput.providerTurnOrdinal}`,
        });
        const providerTurnOrdinal = PositiveInt.make(Math.max(1, turnInput.providerTurnOrdinal));
        const runOrdinal = PositiveInt.make(Math.max(1, turnInput.runOrdinal));

        translator.beginTurn({
          driver,
          providerInstanceId: input.instanceId,
          providerSessionId: openInput.providerSessionId,
          threadId: turnInput.threadId,
          runId: turnInput.runId,
          runOrdinal,
          attemptId: turnInput.attemptId,
          nodeId: turnInput.rootNodeId,
          providerThreadId: turnInput.providerThread.id,
          providerTurnId,
          providerTurnOrdinal,
          nativeSessionId,
          cwd,
          modelSlug: String(modelRef.id),
          startedAt: turnNow,
        });

        yield* PubSub.publish(pubsub, {
          type: "provider_turn.updated",
          driver,
          threadId: turnInput.threadId,
          providerTurn: {
            id: providerTurnId,
            providerThreadId: turnInput.providerThread.id,
            nodeId: turnInput.rootNodeId,
            runAttemptId: turnInput.attemptId,
            nativeTurnRef: {
              driver,
              nativeId: providerTurnId,
              strength: "strong",
            },
            ordinal: providerTurnOrdinal,
            status: "running",
            startedAt: turnNow,
            completedAt: null,
            ...(String(modelRef.id)
              ? { model: TrimmedNonEmptyString.make(String(modelRef.id)) }
              : {}),
          },
        });

        if (mode === "compact") {
          yield* input.harnessRuntime.sessions
            .compact({ sessionID: sessionId, delivery: "steer" })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapterTurnStartError({
                    driver,
                    threadId: turnInput.threadId,
                    providerThreadId: turnInput.providerThread.id,
                    runId: turnInput.runId,
                    cause,
                    refusedBeforePrompt: true,
                  }),
              ),
            );
          return;
        }

        const fullText = formatPromptWithAppContext(turnInput.message.text, turnInput.appContext);
        const files = toAttachmentFiles(turnInput.message.attachments);

        if (turnInput.resume && fullText.trim().length === 0 && files.length === 0) {
          yield* input.harnessRuntime.sessions.resume(sessionId).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterTurnStartError({
                  driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause,
                }),
            ),
          );
          return;
        }

        yield* input.harnessRuntime.sessions
          .prompt({
            sessionID: sessionId,
            text: fullText,
            ...(files.length > 0 ? { files: [...files] } : {}),
            delivery: "steer",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterTurnStartError({
                  driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause,
                  refusedBeforePrompt: true,
                }),
            ),
          );
      });

      const steerTurn: ProviderAdapterV2SessionRuntime["steerTurn"] = Effect.fn(
        "HarnessAdapterV2.steerTurn",
      )(function* (steerInput) {
        const sessionId = resolveNativeSessionId(steerInput.providerThread);
        if (!sessionId) {
          return yield* new ProviderAdapterTurnStartError({
            driver,
            threadId: steerInput.threadId,
            providerThreadId: steerInput.providerThread.id,
            runId: steerInput.runId,
            cause: new Error("Cannot steer before a harness session is initialized."),
          });
        }
        const nativeSessionId = String(sessionId);
        if (steerInput.modelSelection) {
          yield* syncAndRefreshModels({
            modelSelection: steerInput.modelSelection,
            cwd: getCwdForSession(nativeSessionId),
          });
          yield* input.harnessRuntime.sessions
            .switchModel({
              sessionID: sessionId,
              model: resolveModelRef(steerInput.modelSelection),
            })
            .pipe(Effect.ignore);
        }
        const fullText = formatPromptWithAppContext(steerInput.message.text, steerInput.appContext);
        const files = toAttachmentFiles(steerInput.message.attachments);
        const admitted = yield* input.harnessRuntime.sessions
          .prompt({
            sessionID: sessionId,
            text: fullText,
            ...(files.length > 0 ? { files: [...files] } : {}),
            delivery: "steer",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterTurnStartError({
                  driver,
                  threadId: steerInput.threadId,
                  providerThreadId: steerInput.providerThread.id,
                  runId: steerInput.runId,
                  cause,
                }),
            ),
          );
        translator.trackSteer(nativeSessionId, admitted.id, steerInput.message.messageId);
        yield* PubSub.publish(pubsub, {
          type: "steer.updated",
          driver,
          threadId: steerInput.threadId,
          runId: steerInput.runId,
          messageId: steerInput.message.messageId,
          status: "pending",
        });
      });

      const interruptTurn: ProviderAdapterV2SessionRuntime["interruptTurn"] = Effect.fn(
        "HarnessAdapterV2.interruptTurn",
      )(function* (interruptInput) {
        const sessionId = resolveNativeSessionId(interruptInput.providerThread);
        if (!sessionId) return;
        yield* input.harnessRuntime.sessions.interrupt(sessionId, { resume: false }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterInterruptError({
                driver,
                providerThreadId: interruptInput.providerThread.id,
                providerTurnId: interruptInput.providerTurnId,
                cause,
              }),
          ),
        );
      });

      const respondToRuntimeRequest: ProviderAdapterV2SessionRuntime["respondToRuntimeRequest"] =
        Effect.fn("HarnessAdapterV2.respondToRuntimeRequest")(function* (responseInput) {
          const pending = translator.getPendingRequest(responseInput.requestId);
          if (!pending) {
            return yield* new ProviderAdapterRuntimeRequestResponseError({
              driver,
              requestId: responseInput.requestId,
              cause: new Error(`No pending runtime request found for ${responseInput.requestId}`),
            });
          }

          yield* input.harnessRuntime
            .withLocation(
              pending.cwd,
              Effect.gen(function* () {
                if (pending.nativeType === "permission") {
                  const permissions = yield* Permission.Service;
                  const reply = approvalDecisionToPermissionReply(responseInput.decision);
                  yield* permissions.reply({
                    requestID: Permission.ID.make(pending.nativeId),
                    reply,
                    ...(responseInput.feedback ? { message: responseInput.feedback } : {}),
                  });
                } else {
                  const forms = yield* Form.Service;
                  if (
                    responseInput.decision === "cancel" ||
                    responseInput.decision === "decline" ||
                    responseInput.answers === undefined
                  ) {
                    yield* forms.cancel(
                      Form.ID.make(pending.nativeId),
                      responseInput.feedback ? { message: responseInput.feedback } : undefined,
                    );
                  } else {
                    yield* forms.reply({
                      id: Form.ID.make(pending.nativeId),
                      answer: toNativeRequestAnswer(pending.formFields, responseInput.answers),
                    });
                  }
                }
              }),
            )
            .pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapterRuntimeRequestResponseError({
                    driver,
                    requestId: responseInput.requestId,
                    cause,
                  }),
              ),
            );
        });

      const readThreadSnapshot: ProviderAdapterV2SessionRuntime["readThreadSnapshot"] = Effect.fn(
        "HarnessAdapterV2.readThreadSnapshot",
      )(function* (readInput) {
        return yield* readSnapshotInternal(readInput.providerThread).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterReadThreadSnapshotError({
                driver,
                providerThreadId: readInput.providerThread.id,
                cause,
              }),
          ),
        );
      });

      const rollbackThread: ProviderAdapterV2SessionRuntime["rollbackThread"] = Effect.fn(
        "HarnessAdapterV2.rollbackThread",
      )(function* (rollbackInput) {
        const sessionID = resolveNativeSessionId(rollbackInput.providerThread);
        if (!sessionID) {
          return yield* readSnapshotInternal(rollbackInput.providerThread).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterRollbackThreadError({
                  driver,
                  providerThreadId: rollbackInput.providerThread.id,
                  checkpointId: rollbackInput.target.checkpointId,
                  cause,
                }),
            ),
          );
        }
        const messages = yield* input.harnessRuntime.sessions.messages({ sessionID }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterRollbackThreadError({
                driver,
                providerThreadId: rollbackInput.providerThread.id,
                checkpointId: rollbackInput.target.checkpointId,
                cause,
              }),
          ),
        );
        const userMessages = messages.filter(
          (msg): msg is Extract<SessionMessage.Info, { type: "user" }> => msg.type === "user",
        );
        const targetIndex =
          rollbackInput.target.type === "thread_start"
            ? 0
            : Math.max(0, rollbackInput.target.appRunOrdinal - 1);
        const targetMessage = userMessages[targetIndex];

        if (targetMessage) {
          yield* input.harnessRuntime.sessions.revert
            .stage({ sessionID, messageID: targetMessage.id, files: true })
            .pipe(
              Effect.andThen(input.harnessRuntime.sessions.revert.commit(sessionID)),
              Effect.mapError(
                (cause) =>
                  new ProviderAdapterRollbackThreadError({
                    driver,
                    providerThreadId: rollbackInput.providerThread.id,
                    checkpointId: rollbackInput.target.checkpointId,
                    cause,
                  }),
              ),
            );
        }

        return yield* readSnapshotInternal(rollbackInput.providerThread).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterRollbackThreadError({
                driver,
                providerThreadId: rollbackInput.providerThread.id,
                checkpointId: rollbackInput.target.checkpointId,
                cause,
              }),
          ),
        );
      });

      const forkThread: ProviderAdapterV2SessionRuntime["forkThread"] = Effect.fn(
        "HarnessAdapterV2.forkThread",
      )(function* (forkInput) {
        const sourceSessionId = resolveNativeSessionId(forkInput.sourceProviderThread);
        if (!sourceSessionId) {
          return yield* new ProviderAdapterForkThreadError({
            driver,
            providerThreadId: forkInput.sourceProviderThread.id,
            cause: new Error("Cannot fork a thread before a harness session exists."),
          });
        }
        const sourceNativeId = String(sourceSessionId);
        let before: SessionMessage.ID | undefined;

        if (forkInput.providerTurnId && forkInput.sourceProviderTurns) {
          const turnIndex = forkInput.sourceProviderTurns.findIndex(
            (t) => t.id === forkInput.providerTurnId,
          );
          if (turnIndex >= 0) {
            const messages = yield* input.harnessRuntime.sessions
              .messages({ sessionID: sourceSessionId })
              .pipe(Effect.orElseSucceed(() => [] as SessionMessage.Info[]));
            const userMessages = messages.filter(
              (m): m is Extract<SessionMessage.Info, { type: "user" }> => m.type === "user",
            );
            before = userMessages[turnIndex + 1]?.id;
          }
        }

        const forked = yield* input.harnessRuntime.sessions
          .fork({
            sessionID: sourceSessionId,
            ...(before ? { before } : {}),
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterForkThreadError({
                  driver,
                  providerThreadId: forkInput.sourceProviderThread.id,
                  cause,
                }),
            ),
          );

        const forkCwd = forkInput.runtimePolicy?.cwd ?? getCwdForSession(sourceNativeId);
        sessionCwds.set(forked.id, forkCwd);
        const record = buildThreadRecord({
          nativeSessionId: forked.id,
          appThreadId: forkInput.targetThreadId,
          status: "idle",
          forkedFrom: {
            providerThreadId: forkInput.sourceProviderThread.id,
            ...(forkInput.providerTurnId ? { providerTurnId: forkInput.providerTurnId } : {}),
          },
          timestamp: yield* DateTime.now,
        });
        rememberThread(forked.id, forkInput.targetThreadId, record.id);
        return record;
      });

      const subscribeEvents: ProviderAdapterV2SessionRuntime["subscribeEvents"] = Effect.gen(
        function* () {
          const subScope = yield* Scope.make();
          const subscription = yield* PubSub.subscribe(pubsub).pipe(
            Effect.provideService(Scope.Scope, subScope),
          );
          return {
            events: Stream.fromSubscription(subscription) as Stream.Stream<
              ProviderAdapterV2Event,
              ProviderAdapterV2Error
            >,
            close: Scope.close(subScope, Exit.void),
          };
        },
      );

      const runtime: ProviderAdapterV2SessionRuntime = {
        instanceId: input.instanceId,
        driver,
        providerSessionId: openInput.providerSessionId,
        providerSession: {
          id: openInput.providerSessionId,
          driver,
          providerInstanceId: input.instanceId,
          status: "ready",
          cwd: TrimmedNonEmptyString.make(
            resolvedSessionCwd.trim() || input.harnessRuntime.stateDir,
          ),
          model: modelName ? TrimmedNonEmptyString.make(modelName) : null,
          capabilities,
          extensionStatuses: [],
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
        canResumeAfterRestart: true,
        events: Stream.fromPubSub(pubsub) as Stream.Stream<
          ProviderAdapterV2Event,
          ProviderAdapterV2Error
        >,
        subscribeEvents,
        getModelContextWindow: (modelSelection) =>
          resolvedModelCache.get(modelSelection.model.trim())?.limit.context,
        ensureThread,
        resumeThread,
        startTurn: (turnInput) => runTurnInternal(turnInput, "prompt"),
        compactThread: (turnInput) => runTurnInternal(turnInput, "compact"),
        steerTurn,
        applyModelSelection: ({ providerThread, modelSelection }) => {
          const sessionID = resolveNativeSessionId(providerThread);
          if (!sessionID) return Effect.void;
          return syncAndRefreshModels({
            modelSelection,
            cwd: getCwdForSession(String(sessionID)),
          }).pipe(
            Effect.andThen(
              input.harnessRuntime.sessions.switchModel({
                sessionID,
                model: resolveModelRef(modelSelection),
              }),
            ),
            Effect.ignore,
          );
        },
        applyThreadTitle: ({ providerThread, title }) => {
          const sessionID = resolveNativeSessionId(providerThread);
          if (!sessionID) return Effect.void;
          return input.harnessRuntime.sessions
            .rename({
              sessionID,
              title,
            })
            .pipe(Effect.ignore);
        },
        interruptTurn,
        respondToRuntimeRequest,
        readThreadSnapshot,
        rollbackThread,
        forkThread,
      };

      return runtime;
    }),
  };
}
