import {
  MessageId,
  NodeId,
  NonNegativeInt,
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
  PositiveInt,
  ProviderApprovalDecision,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "@deckcode/contracts";
import type { Event } from "@deckcode/harness-schema/event";
import type { Form } from "@deckcode/harness-schema/form";
import type { Permission } from "@deckcode/harness-schema/permission";
import type { SessionError } from "@deckcode/harness-schema/session-error";
import type { SessionEvent } from "@deckcode/harness-schema/session-event";
import type { TokenUsage } from "@deckcode/harness-schema/token-usage";
import {
  makeProviderFailure,
  makeProviderFailureTurnItem,
  makeProviderRetryTurnItem,
} from "@deckcode/provider-core/server/failure";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import type { ProviderAdapterV2Event } from "@deckcode/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { permissionActionToRequestKind } from "./permissions.ts";
import {
  extractToolContentOutput,
  harnessCommandFailed,
  harnessShellLiveOutput,
  harnessToolToTurnItem,
} from "./toolItems.ts";

type PositiveIntValue = typeof PositiveInt.Type;
type TrimmedNonEmptyStringValue = typeof TrimmedNonEmptyString.Type;

export interface TurnContext {
  readonly driver: ProviderDriverKind;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: ProviderSessionId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly runOrdinal: PositiveIntValue;
  readonly attemptId: RunAttemptId;
  readonly nodeId: NodeId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId;
  readonly providerTurnOrdinal: PositiveIntValue;
  readonly nativeSessionId: string;
  readonly cwd: string;
  readonly modelSlug: string;
  readonly startedAt: DateTime.Utc;
}

export interface PendingNativeRequest {
  readonly requestId: RuntimeRequestId;
  readonly nativeType: "permission" | "form";
  readonly nativeId: string;
  readonly sessionID: string;
  readonly cwd: string;
  readonly formFields?: ReadonlyArray<Form.Field>;
}

interface ActiveMessageState {
  readonly messageId: MessageId;
  readonly itemId: TurnItemId;
  readonly ordinal: PositiveIntValue;
  readonly key: string;
  readonly createdAt: DateTime.Utc;
  text: string;
  ended: boolean;
}

interface ActiveReasoningState {
  readonly itemId: TurnItemId;
  readonly ordinal: PositiveIntValue;
  readonly createdAt: DateTime.Utc;
  text: string;
}

interface ActiveToolState {
  readonly itemId: TurnItemId;
  readonly ordinal: PositiveIntValue;
  readonly name: string;
  readonly createdAt: DateTime.Utc;
  inputText: string;
  input: Record<string, unknown>;
  liveOutput: string;
  metadata: unknown;
}

interface ActiveRequestState {
  readonly requestId: RuntimeRequestId;
  readonly nativeType: "permission" | "form";
  readonly nativeId: string;
  readonly itemId: TurnItemId;
  readonly ordinal: PositiveIntValue;
  readonly kind: OrchestrationV2RuntimeRequest["kind"];
  readonly createdAt: DateTime.Utc;
  readonly prompt?: string | undefined;
  readonly questions?: ReadonlyArray<OrchestrationV2UserInputQuestion> | undefined;
  readonly formFields?: ReadonlyArray<Form.Field> | undefined;
}

interface ActiveTurnState extends TurnContext {
  settled: boolean;
  nextOrdinal: number;
  retryStartedAt?: DateTime.Utc | undefined;
  compactionItem?: {
    readonly itemId: TurnItemId;
    readonly ordinal: PositiveIntValue;
    readonly startedAt: DateTime.Utc;
    summary: string;
  };
  lastTokens?: TokenUsage.Info | undefined;
  readonly messages: Map<string, ActiveMessageState>;
  readonly reasonings: Map<string, ActiveReasoningState>;
  readonly tools: Map<string, ActiveToolState>;
  readonly requestsByNativeId: Map<string, ActiveRequestState>;
  readonly steerByInboxId: Map<string, MessageId>;
}

export function deriveRuntimeRequestId(
  driver: ProviderDriverKind,
  nativeId: string,
): RuntimeRequestId {
  return RuntimeRequestId.make(`req:${driver}:${nativeId}`);
}

function trimmedNonEmpty(value: string | undefined, fallback: string): TrimmedNonEmptyStringValue {
  const trimmed = value?.trim();
  return TrimmedNonEmptyString.make(trimmed && trimmed.length > 0 ? trimmed : fallback);
}

function formFieldsToQuestions(
  fields: ReadonlyArray<Form.Field>,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  return fields.map((field) => ({
    id: trimmedNonEmpty(field.key, "q"),
    header: trimmedNonEmpty(field.title, field.key),
    question: trimmedNonEmpty(field.description ?? field.title, field.key),
    multiSelect: field.type === "multiselect",
    allowCustomAnswer:
      field.type === "string" || field.type === "multiselect" ? (field.custom ?? true) : false,
    options:
      "options" in field && field.options
        ? field.options.map((opt) => ({
            label: trimmedNonEmpty(opt.label, opt.value),
            description: trimmedNonEmpty(opt.description ?? opt.label, opt.value),
            value: opt.value,
          }))
        : [],
  }));
}

function sessionErrorToFailureClass(
  error: SessionError.Error,
): NonNullable<Parameters<typeof makeProviderFailure>[0]["class"]> {
  const status = error.status;
  if (status === 401 || status === 403) return "permission_error";
  if (status === 429) return "usage_limit";
  if (error.type.includes("abort") || error.type.includes("interrupt")) return "unknown";
  return "provider_error";
}

function permissionReplyToDecision(reply: Permission.Reply): ProviderApprovalDecision {
  switch (reply) {
    case "once":
      return "accept";
    case "always":
      return "acceptForSession";
    case "reject":
      return "decline";
  }
}

export class HarnessEventTranslator {
  private readonly turnsBySession = new Map<string, ActiveTurnState>();
  private readonly pendingRequests = new Map<RuntimeRequestId, PendingNativeRequest>();
  private readonly settledTurnCallback: ((nativeSessionId: string) => void) | undefined;

  constructor(options?: { readonly onTurnSettled?: (nativeSessionId: string) => void }) {
    this.settledTurnCallback = options?.onTurnSettled;
  }

  beginTurn(ctx: TurnContext): void {
    this.turnsBySession.set(ctx.nativeSessionId, {
      ...ctx,
      settled: false,
      nextOrdinal: 1,
      messages: new Map(),
      reasonings: new Map(),
      tools: new Map(),
      requestsByNativeId: new Map(),
      steerByInboxId: new Map(),
    });
  }

  trackSteer(nativeSessionId: string, inboxId: string, messageId: MessageId): void {
    const turn = this.turnsBySession.get(nativeSessionId);
    if (turn) {
      turn.steerByInboxId.set(inboxId, messageId);
    }
  }

  getPendingRequest(requestId: RuntimeRequestId): PendingNativeRequest | undefined {
    return this.pendingRequests.get(requestId);
  }

  getActiveTurn(nativeSessionId: string): TurnContext | undefined {
    const turn = this.turnsBySession.get(nativeSessionId);
    return turn && !turn.settled ? turn : undefined;
  }

  private nextOrdinal(turn: ActiveTurnState): PositiveIntValue {
    const value = turn.nextOrdinal;
    turn.nextOrdinal += 1;
    return PositiveInt.make(value);
  }

  private turnTokenUsage(
    tokens: TokenUsage.Info | undefined,
    updatedAt: DateTime.Utc,
  ): OrchestrationV2ProviderTurnTokenUsage | undefined {
    if (!tokens) return undefined;
    return {
      usedTokens: NonNegativeInt.make(
        tokens.input + tokens.output + tokens.reasoning + tokens.cache.read,
      ),
      inputTokens: NonNegativeInt.make(tokens.input),
      cachedInputTokens: NonNegativeInt.make(tokens.cache.read),
      outputTokens: NonNegativeInt.make(tokens.output),
      reasoningOutputTokens: NonNegativeInt.make(tokens.reasoning),
      updatedAt: DateTime.formatIso(updatedAt),
    };
  }

  private emitAssistantMessage(
    turn: ActiveTurnState,
    state: ActiveMessageState,
    now: DateTime.Utc,
    status: "running" | "completed" | "interrupted" | "failed",
    emitted: Array<ProviderAdapterV2Event>,
  ): void {
    const streaming = status === "running";
    const completedAt = streaming ? null : now;
    emitted.push({
      type: "message.updated",
      driver: turn.driver,
      message: {
        id: state.messageId,
        threadId: turn.threadId,
        runId: turn.runId,
        nodeId: turn.nodeId,
        role: "assistant",
        text: state.text,
        attachments: [],
        streaming,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: state.createdAt,
        updatedAt: now,
      },
    });
    emitted.push({
      type: "turn_item.updated",
      driver: turn.driver,
      turnItem: {
        ...this.buildBaseItem(turn, {
          id: state.itemId,
          ordinal: state.ordinal,
          status,
          title: null,
          startedAt: state.createdAt,
          completedAt,
          updatedAt: now,
          nativeItemId: `msg:${state.key}`,
        }),
        type: "assistant_message",
        messageId: state.messageId,
        text: state.text,
        streaming,
      },
    });
  }

  private finalizeOpenMessages(
    turn: ActiveTurnState,
    now: DateTime.Utc,
    status: "completed" | "interrupted" | "failed",
    emitted: Array<ProviderAdapterV2Event>,
  ): void {
    for (const state of turn.messages.values()) {
      if (state.ended) continue;
      state.ended = true;
      this.emitAssistantMessage(turn, state, now, status, emitted);
    }
  }

  private buildBaseItem(
    turn: ActiveTurnState,
    input: {
      readonly id: TurnItemId;
      readonly ordinal: PositiveIntValue;
      readonly status: OrchestrationV2TurnItem["status"];
      readonly title: string | null;
      readonly startedAt: DateTime.Utc | null;
      readonly completedAt: DateTime.Utc | null;
      readonly updatedAt: DateTime.Utc;
      readonly nativeItemId?: string;
      readonly parentItemId?: TurnItemId | null;
    },
  ) {
    return {
      id: input.id,
      threadId: turn.threadId,
      runId: turn.runId,
      nodeId: turn.nodeId,
      providerThreadId: turn.providerThreadId,
      providerTurnId: turn.providerTurnId,
      nativeItemRef: input.nativeItemId
        ? {
            driver: turn.driver,
            nativeId: trimmedNonEmpty(input.nativeItemId, "item"),
            strength: "strong" as const,
          }
        : null,
      parentItemId: input.parentItemId ?? null,
      ordinal: input.ordinal,
      status: input.status,
      title: input.title,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      updatedAt: input.updatedAt,
    };
  }

  translate(event: Event.Payload, now: DateTime.Utc): ReadonlyArray<ProviderAdapterV2Event> {
    const rawData = event.data as Record<string, unknown>;
    const sessionID =
      typeof rawData.sessionID === "string"
        ? rawData.sessionID
        : event.type === "form.created" &&
            typeof rawData.form === "object" &&
            rawData.form !== null &&
            typeof (rawData.form as Record<string, unknown>).sessionID === "string"
          ? ((rawData.form as Record<string, unknown>).sessionID as string)
          : undefined;

    if (!sessionID) return [];
    const turn = this.turnsBySession.get(sessionID);
    if (!turn || turn.settled) return [];

    const emitted: Array<ProviderAdapterV2Event> = [];

    switch (event.type) {
      case "session.text.started": {
        const payload = (event as SessionEvent.Text.Started).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        const existing = turn.messages.get(key);
        if (!existing) {
          const messageId = IdAllocator.derive.messageFromProviderItem({
            driver: turn.driver,
            nativeItemId: key,
          });
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `msg:${key}`,
          });
          const ordinal = this.nextOrdinal(turn);
          const state: ActiveMessageState = {
            messageId,
            itemId,
            ordinal,
            key,
            createdAt: now,
            text: "",
            ended: false,
          };
          turn.messages.set(key, state);
          this.emitAssistantMessage(turn, state, now, "running", emitted);
        }
        break;
      }

      case "session.text.delta": {
        const payload = (event as SessionEvent.Text.Delta).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        let state = turn.messages.get(key);
        if (!state) {
          const messageId = IdAllocator.derive.messageFromProviderItem({
            driver: turn.driver,
            nativeItemId: key,
          });
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `msg:${key}`,
          });
          state = {
            messageId,
            itemId,
            ordinal: this.nextOrdinal(turn),
            key,
            createdAt: now,
            text: "",
            ended: false,
          };
          turn.messages.set(key, state);
        }
        state.text += payload.delta;
        this.emitAssistantMessage(turn, state, now, "running", emitted);
        break;
      }

      case "session.text.ended": {
        const payload = (event as SessionEvent.Text.Ended).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        let state = turn.messages.get(key);
        if (!state) {
          const messageId = IdAllocator.derive.messageFromProviderItem({
            driver: turn.driver,
            nativeItemId: key,
          });
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `msg:${key}`,
          });
          state = {
            messageId,
            itemId,
            ordinal: this.nextOrdinal(turn),
            key,
            createdAt: now,
            text: payload.text,
            ended: true,
          };
          turn.messages.set(key, state);
        } else {
          state.text = payload.text;
          state.ended = true;
        }
        this.emitAssistantMessage(turn, state, now, "completed", emitted);
        break;
      }

      case "session.reasoning.started": {
        const payload = (event as SessionEvent.Reasoning.Started).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        if (!turn.reasonings.has(key)) {
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `reasoning:${key}`,
          });
          const ordinal = this.nextOrdinal(turn);
          turn.reasonings.set(key, { itemId, ordinal, createdAt: now, text: "" });
          emitted.push({
            type: "turn_item.updated",
            driver: turn.driver,
            turnItem: {
              ...this.buildBaseItem(turn, {
                id: itemId,
                ordinal,
                status: "running",
                title: "Thinking",
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                nativeItemId: `reasoning:${key}`,
              }),
              type: "reasoning",
              text: "",
              streaming: true,
            },
          });
        }
        break;
      }

      case "session.reasoning.delta": {
        const payload = (event as SessionEvent.Reasoning.Delta).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        let state = turn.reasonings.get(key);
        if (!state) {
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `reasoning:${key}`,
          });
          state = { itemId, ordinal: this.nextOrdinal(turn), createdAt: now, text: "" };
          turn.reasonings.set(key, state);
        }
        state.text += payload.delta;
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: state.itemId,
              ordinal: state.ordinal,
              status: "running",
              title: "Thinking",
              startedAt: state.createdAt,
              completedAt: null,
              updatedAt: now,
              nativeItemId: `reasoning:${key}`,
            }),
            type: "reasoning",
            text: state.text,
            streaming: true,
          },
        });
        break;
      }

      case "session.reasoning.ended": {
        const payload = (event as SessionEvent.Reasoning.Ended).data;
        const key = `${payload.assistantMessageID}:${payload.ordinal}`;
        let state = turn.reasonings.get(key);
        if (!state) {
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `reasoning:${key}`,
          });
          state = {
            itemId,
            ordinal: this.nextOrdinal(turn),
            createdAt: now,
            text: payload.text,
          };
          turn.reasonings.set(key, state);
        } else {
          state.text = payload.text;
        }
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: state.itemId,
              ordinal: state.ordinal,
              status: "completed",
              title: "Thinking",
              startedAt: state.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: `reasoning:${key}`,
            }),
            type: "reasoning",
            text: state.text,
            streaming: false,
          },
        });
        break;
      }

      case "session.tool.input.started": {
        const payload = (event as SessionEvent.Tool.Input.Started).data;
        const itemId = IdAllocator.derive.turnItemFromProviderItem({
          driver: turn.driver,
          nativeItemId: payload.id,
        });
        const ordinal = this.nextOrdinal(turn);
        const toolState: ActiveToolState = {
          itemId,
          ordinal,
          name: payload.name,
          createdAt: now,
          inputText: "",
          input: {},
          liveOutput: "",
          metadata: undefined,
        };
        turn.tools.set(payload.id, toolState);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: harnessToolToTurnItem(
            this.buildBaseItem(turn, {
              id: itemId,
              ordinal,
              status: "running",
              title: payload.name,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              nativeItemId: payload.id,
            }),
            {
              name: payload.name,
              input: {},
              output: undefined,
              metadata: undefined,
            },
          ),
        });
        break;
      }

      case "session.tool.called": {
        const payload = (event as SessionEvent.Tool.Called).data;
        let toolState = turn.tools.get(payload.id);
        if (!toolState) {
          const itemId = IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: payload.id,
          });
          toolState = {
            itemId,
            ordinal: this.nextOrdinal(turn),
            name: typeof payload.native?.tool === "string" ? payload.native.tool : "tool",
            createdAt: now,
            inputText: "",
            input: { ...payload.input },
            liveOutput: "",
            metadata: undefined,
          };
          turn.tools.set(payload.id, toolState);
        } else {
          toolState.input = { ...payload.input };
        }
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: harnessToolToTurnItem(
            this.buildBaseItem(turn, {
              id: toolState.itemId,
              ordinal: toolState.ordinal,
              status: "running",
              title: toolState.name,
              startedAt: toolState.createdAt,
              completedAt: null,
              updatedAt: now,
              nativeItemId: payload.id,
            }),
            {
              name: toolState.name,
              input: toolState.input,
              output: undefined,
              metadata: undefined,
            },
          ),
        });
        break;
      }

      case "session.tool.progress": {
        const payload = (event as SessionEvent.Tool.Progress).data;
        const toolState = turn.tools.get(payload.id);
        if (!toolState) break;
        toolState.metadata = payload.metadata;
        const nextOutput = harnessShellLiveOutput(payload.metadata);
        if (nextOutput !== undefined && nextOutput.startsWith(toolState.liveOutput)) {
          const delta = nextOutput.slice(toolState.liveOutput.length);
          toolState.liveOutput = nextOutput;
          if (delta.length > 0) {
            emitted.push({
              type: "command_output.delta",
              driver: turn.driver,
              threadId: turn.threadId,
              itemId: toolState.itemId,
              chunk: delta,
            });
          }
        }
        break;
      }

      case "session.tool.success": {
        const payload = (event as SessionEvent.Tool.Success).data;
        const toolState = turn.tools.get(payload.id);
        if (!toolState) break;
        const { output, files } = extractToolContentOutput(payload.content);
        const failedByExit = harnessCommandFailed(toolState.name, payload.metadata);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: harnessToolToTurnItem(
            this.buildBaseItem(turn, {
              id: toolState.itemId,
              ordinal: toolState.ordinal,
              status: failedByExit ? "failed" : "completed",
              title: toolState.name,
              startedAt: toolState.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: payload.id,
            }),
            {
              name: toolState.name,
              input: toolState.input,
              output,
              metadata: payload.metadata,
              files,
            },
          ),
        });
        break;
      }

      case "session.tool.failed": {
        const payload = (event as SessionEvent.Tool.Failed).data;
        const toolState = turn.tools.get(payload.id);
        if (!toolState) break;
        const { output, files } = extractToolContentOutput(payload.content);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: harnessToolToTurnItem(
            this.buildBaseItem(turn, {
              id: toolState.itemId,
              ordinal: toolState.ordinal,
              status: "failed",
              title: toolState.name,
              startedAt: toolState.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: payload.id,
            }),
            {
              name: toolState.name,
              input: toolState.input,
              output: output ?? payload.error.message,
              metadata: payload.metadata,
              files,
            },
          ),
        });
        break;
      }

      case "session.retry.scheduled": {
        const payload = (event as SessionEvent.RetryScheduled).data;
        if (!turn.retryStartedAt) {
          turn.retryStartedAt = now;
        }
        const nowMillis = DateTime.toEpochMillis(now);
        const ordinal = this.nextOrdinal(turn);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: makeProviderRetryTurnItem({
            id: IdAllocator.derive.turnItemFromProviderItem({
              driver: turn.driver,
              nativeItemId: `retry:${payload.assistantMessageID}:${payload.attempt}`,
            }),
            driver: turn.driver,
            threadId: turn.threadId,
            runId: turn.runId,
            nodeId: turn.nodeId,
            providerThreadId: turn.providerThreadId,
            providerTurnId: turn.providerTurnId,
            itemOrdinal: ordinal,
            failure: makeProviderFailure({
              message: payload.error.message,
              class: sessionErrorToFailureClass(payload.error),
              retryable: true,
            }),
            retry: {
              attempt: PositiveInt.make(payload.attempt),
              maxAttempts: null,
              retryDelayMs: NonNegativeInt.make(Math.max(0, payload.at - nowMillis)),
            },
            status: "running",
            startedAt: turn.retryStartedAt,
            updatedAt: now,
          }),
        });
        break;
      }

      case "session.compaction.started": {
        const itemId = IdAllocator.derive.turnItemFromProviderItem({
          driver: turn.driver,
          nativeItemId: `compaction:${turn.providerTurnId}`,
        });
        const ordinal = this.nextOrdinal(turn);
        turn.compactionItem = { itemId, ordinal, startedAt: now, summary: "" };
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: itemId,
              ordinal,
              status: "running",
              title: "Compacting conversation",
              startedAt: now,
              completedAt: null,
              updatedAt: now,
            }),
            type: "compaction",
            driver: turn.driver,
          },
        });
        break;
      }

      case "session.compaction.delta": {
        const payload = (event as SessionEvent.Compaction.Delta).data;
        if (turn.compactionItem) {
          turn.compactionItem.summary += payload.text;
        }
        break;
      }

      case "session.compaction.ended": {
        const payload = (event as SessionEvent.Compaction.Ended).data;
        turn.lastTokens = payload.tokens;
        const item = turn.compactionItem ?? {
          itemId: IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `compaction:${turn.providerTurnId}`,
          }),
          ordinal: this.nextOrdinal(turn),
          startedAt: now,
          summary: payload.text,
        };
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: item.itemId,
              ordinal: item.ordinal,
              status: "completed",
              title: "Compacted conversation",
              startedAt: item.startedAt,
              completedAt: now,
              updatedAt: now,
            }),
            type: "compaction",
            driver: turn.driver,
            summary: payload.text,
          },
        });
        break;
      }

      case "session.compaction.failed": {
        const payload = (event as SessionEvent.Compaction.Failed).data;
        const item = turn.compactionItem ?? {
          itemId: IdAllocator.derive.turnItemFromProviderItem({
            driver: turn.driver,
            nativeItemId: `compaction:${turn.providerTurnId}`,
          }),
          ordinal: this.nextOrdinal(turn),
          startedAt: now,
          summary: "",
        };
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: item.itemId,
              ordinal: item.ordinal,
              status: "failed",
              title: `Compaction failed: ${payload.error.message}`,
              startedAt: item.startedAt,
              completedAt: now,
              updatedAt: now,
            }),
            type: "compaction",
            driver: turn.driver,
          },
        });
        break;
      }

      case "session.inbox.delivered": {
        const payload = (event as SessionEvent.InboxDelivered).data;
        const messageId = turn.steerByInboxId.get(payload.inboxID);
        if (messageId) {
          emitted.push({
            type: "steer.updated",
            driver: turn.driver,
            threadId: turn.threadId,
            runId: turn.runId,
            messageId,
            status: "completed",
          });
        }
        break;
      }

      case "session.inbox.cancelled": {
        const payload = (event as SessionEvent.InboxCancelled).data;
        const messageId = turn.steerByInboxId.get(payload.inboxID);
        if (messageId) {
          emitted.push({
            type: "steer.updated",
            driver: turn.driver,
            threadId: turn.threadId,
            runId: turn.runId,
            messageId,
            status: "cancelled",
          });
        }
        break;
      }

      case "session.step.ended": {
        const payload = (event as SessionEvent.Step.Ended).data;
        turn.lastTokens = payload.tokens;
        break;
      }

      case "permission.asked": {
        const payload = rawData as unknown as Permission.Request;
        const requestId = deriveRuntimeRequestId(turn.driver, payload.id);
        const itemId = IdAllocator.derive.approvalTurnItem({ requestId });
        const ordinal = this.nextOrdinal(turn);
        const kind = permissionActionToRequestKind(payload.action);
        const parentTool =
          payload.source?.type === "tool" ? turn.tools.get(payload.source.id) : undefined;
        const resourceText = payload.resources.join(", ");
        const prompt =
          payload.message ??
          (resourceText ? `${payload.action}: ${resourceText}` : `Approve ${payload.action}?`);

        const reqState: ActiveRequestState = {
          requestId,
          nativeType: "permission",
          nativeId: payload.id,
          itemId,
          ordinal,
          kind,
          createdAt: now,
          prompt,
        };
        turn.requestsByNativeId.set(payload.id, reqState);
        this.pendingRequests.set(requestId, {
          requestId,
          nativeType: "permission",
          nativeId: payload.id,
          sessionID,
          cwd: turn.cwd,
        });

        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: itemId,
              ordinal,
              status: "running",
              title: prompt,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              nativeItemId: payload.id,
              parentItemId: parentTool?.itemId ?? null,
            }),
            type: "approval_request",
            requestId,
            requestKind: kind,
            prompt,
          },
        });
        emitted.push({
          type: "runtime_request.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          runtimeRequest: {
            id: requestId,
            nodeId: turn.nodeId,
            providerTurnId: turn.providerTurnId,
            nativeRequestRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(payload.id, "req"),
              strength: "strong",
            },
            kind,
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: turn.providerSessionId,
              supportsFeedback: true,
            },
            createdAt: now,
            resolvedAt: null,
          },
        });
        break;
      }

      case "permission.replied": {
        const payload = rawData as {
          sessionID: string;
          requestID: string;
          reply: Permission.Reply;
        };
        const reqState = turn.requestsByNativeId.get(payload.requestID);
        if (!reqState) break;
        this.pendingRequests.delete(reqState.requestId);
        const decision = permissionReplyToDecision(payload.reply);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: reqState.itemId,
              ordinal: reqState.ordinal,
              status: payload.reply === "reject" ? "failed" : "completed",
              title: reqState.prompt ?? "Approval",
              startedAt: reqState.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: reqState.nativeId,
            }),
            type: "approval_request",
            requestId: reqState.requestId,
            requestKind:
              reqState.kind === "command" ||
              reqState.kind === "file-read" ||
              reqState.kind === "file-change" ||
              reqState.kind === "mcp-elicitation"
                ? reqState.kind
                : "permission",
            ...(reqState.prompt ? { prompt: reqState.prompt } : {}),
          },
        });
        emitted.push({
          type: "runtime_request.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          runtimeRequest: {
            id: reqState.requestId,
            nodeId: turn.nodeId,
            providerTurnId: turn.providerTurnId,
            nativeRequestRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(reqState.nativeId, "req"),
              strength: "strong",
            },
            kind: reqState.kind,
            status: "resolved",
            responseCapability: {
              type: "live",
              providerSessionId: turn.providerSessionId,
              supportsFeedback: true,
            },
            createdAt: reqState.createdAt,
            resolvedAt: now,
            decision,
          },
        });
        break;
      }

      case "form.created": {
        const payload = rawData as { readonly form: Form.Info };
        const form = payload.form;
        const requestId = deriveRuntimeRequestId(turn.driver, form.id);
        const itemId = IdAllocator.derive.turnItemFromProviderItem({
          driver: turn.driver,
          nativeItemId: `form:${form.id}`,
        });
        const ordinal = this.nextOrdinal(turn);
        const questions = formFieldsToQuestions(form.fields);
        const toolMeta =
          typeof form.metadata?.tool === "object" &&
          form.metadata.tool !== null &&
          typeof (form.metadata.tool as Record<string, unknown>).id === "string"
            ? turn.tools.get((form.metadata.tool as Record<string, unknown>).id as string)
            : undefined;

        const reqState: ActiveRequestState = {
          requestId,
          nativeType: "form",
          nativeId: form.id,
          itemId,
          ordinal,
          kind: "user_input",
          createdAt: now,
          questions,
          formFields: form.fields,
        };
        turn.requestsByNativeId.set(form.id, reqState);
        this.pendingRequests.set(requestId, {
          requestId,
          nativeType: "form",
          nativeId: form.id,
          sessionID,
          cwd: turn.cwd,
          formFields: form.fields,
        });

        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: itemId,
              ordinal,
              status: "running",
              title: form.title,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              nativeItemId: form.id,
              parentItemId: toolMeta?.itemId ?? null,
            }),
            type: "user_input_request",
            requestId,
            questions: [...questions],
          },
        });
        emitted.push({
          type: "runtime_request.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          runtimeRequest: {
            id: requestId,
            nodeId: turn.nodeId,
            providerTurnId: turn.providerTurnId,
            nativeRequestRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(form.id, "form"),
              strength: "strong",
            },
            kind: "user_input",
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: turn.providerSessionId,
            },
            createdAt: now,
            resolvedAt: null,
          },
        });
        break;
      }

      case "form.replied": {
        const payload = rawData as {
          readonly id: string;
          readonly sessionID: string;
          readonly answer: Form.Answer;
        };
        const reqState = turn.requestsByNativeId.get(payload.id);
        if (!reqState) break;
        this.pendingRequests.delete(reqState.requestId);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: reqState.itemId,
              ordinal: reqState.ordinal,
              status: "completed",
              title: "Questions",
              startedAt: reqState.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: reqState.nativeId,
            }),
            type: "user_input_request",
            requestId: reqState.requestId,
            questions: [...(reqState.questions ?? [])],
          },
        });
        emitted.push({
          type: "runtime_request.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          runtimeRequest: {
            id: reqState.requestId,
            nodeId: turn.nodeId,
            providerTurnId: turn.providerTurnId,
            nativeRequestRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(reqState.nativeId, "form"),
              strength: "strong",
            },
            kind: "user_input",
            status: "resolved",
            responseCapability: {
              type: "live",
              providerSessionId: turn.providerSessionId,
            },
            createdAt: reqState.createdAt,
            resolvedAt: now,
            answers: payload.answer,
          },
        });
        break;
      }

      case "form.cancelled": {
        const payload = rawData as { readonly id: string; readonly sessionID: string };
        const reqState = turn.requestsByNativeId.get(payload.id);
        if (!reqState) break;
        this.pendingRequests.delete(reqState.requestId);
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: {
            ...this.buildBaseItem(turn, {
              id: reqState.itemId,
              ordinal: reqState.ordinal,
              status: "failed",
              title: "Questions dismissed",
              startedAt: reqState.createdAt,
              completedAt: now,
              updatedAt: now,
              nativeItemId: reqState.nativeId,
            }),
            type: "user_input_request",
            requestId: reqState.requestId,
            questions: [...(reqState.questions ?? [])],
          },
        });
        emitted.push({
          type: "runtime_request.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          runtimeRequest: {
            id: reqState.requestId,
            nodeId: turn.nodeId,
            providerTurnId: turn.providerTurnId,
            nativeRequestRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(reqState.nativeId, "form"),
              strength: "strong",
            },
            kind: "user_input",
            status: "cancelled",
            responseCapability: {
              type: "live",
              providerSessionId: turn.providerSessionId,
            },
            createdAt: reqState.createdAt,
            resolvedAt: now,
          },
        });
        break;
      }

      case "session.execution.succeeded": {
        turn.settled = true;
        this.settledTurnCallback?.(sessionID);
        this.finalizeOpenMessages(turn, now, "completed", emitted);
        for (const req of turn.requestsByNativeId.values()) {
          this.pendingRequests.delete(req.requestId);
        }
        const tokenUsage = this.turnTokenUsage(turn.lastTokens, now);
        emitted.push({
          type: "provider_turn.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          providerTurn: {
            id: turn.providerTurnId,
            providerThreadId: turn.providerThreadId,
            nodeId: turn.nodeId,
            runAttemptId: turn.attemptId,
            nativeTurnRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(turn.providerTurnId, "turn"),
              strength: "strong",
            },
            ordinal: turn.providerTurnOrdinal,
            status: "completed",
            startedAt: turn.startedAt,
            completedAt: now,
            ...(tokenUsage ? { tokenUsage } : {}),
            ...(turn.modelSlug ? { model: trimmedNonEmpty(turn.modelSlug, "model") } : {}),
          },
        });
        emitted.push({
          type: "turn.terminal",
          driver: turn.driver,
          providerThreadId: turn.providerThreadId,
          providerTurnId: turn.providerTurnId,
          runOrdinal: turn.runOrdinal,
          status: "completed",
          failure: null,
          threadDisposition: "reusable",
        });
        break;
      }

      case "session.execution.interrupted": {
        const payload = (event as SessionEvent.Execution.Interrupted).data;
        turn.settled = true;
        this.settledTurnCallback?.(sessionID);
        this.finalizeOpenMessages(turn, now, "interrupted", emitted);
        for (const req of turn.requestsByNativeId.values()) {
          this.pendingRequests.delete(req.requestId);
        }
        emitted.push({
          type: "provider_turn.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          providerTurn: {
            id: turn.providerTurnId,
            providerThreadId: turn.providerThreadId,
            nodeId: turn.nodeId,
            runAttemptId: turn.attemptId,
            nativeTurnRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(turn.providerTurnId, "turn"),
              strength: "strong",
            },
            ordinal: turn.providerTurnOrdinal,
            status: "interrupted",
            startedAt: turn.startedAt,
            completedAt: now,
            ...(turn.modelSlug ? { model: trimmedNonEmpty(turn.modelSlug, "model") } : {}),
          },
        });
        emitted.push({
          type: "turn.terminal",
          driver: turn.driver,
          providerThreadId: turn.providerThreadId,
          providerTurnId: turn.providerTurnId,
          runOrdinal: turn.runOrdinal,
          status: "interrupted",
          failure: null,
          reason: payload.reason,
          threadDisposition: "reusable",
        });
        break;
      }

      case "session.execution.failed": {
        const payload = (event as SessionEvent.Execution.Failed).data;
        turn.settled = true;
        this.settledTurnCallback?.(sessionID);
        this.finalizeOpenMessages(turn, now, "failed", emitted);
        for (const req of turn.requestsByNativeId.values()) {
          this.pendingRequests.delete(req.requestId);
        }
        const failureItemOrdinal = this.nextOrdinal(turn);
        const failure = makeProviderFailure({
          message: payload.error.message,
          class: sessionErrorToFailureClass(payload.error),
          retryable: payload.error.retryAfterMs !== undefined,
        });
        const failureItem = makeProviderFailureTurnItem({
          driver: turn.driver,
          threadId: turn.threadId,
          runId: turn.runId,
          nodeId: turn.nodeId,
          providerThreadId: turn.providerThreadId,
          providerTurnId: turn.providerTurnId,
          itemOrdinal: failureItemOrdinal,
          failure,
          occurredAt: now,
          ...(turn.retryStartedAt ? { retryStartedAt: turn.retryStartedAt } : {}),
        });
        emitted.push({
          type: "turn_item.updated",
          driver: turn.driver,
          turnItem: failureItem,
        });
        emitted.push({
          type: "provider_turn.updated",
          driver: turn.driver,
          threadId: turn.threadId,
          providerTurn: {
            id: turn.providerTurnId,
            providerThreadId: turn.providerThreadId,
            nodeId: turn.nodeId,
            runAttemptId: turn.attemptId,
            nativeTurnRef: {
              driver: turn.driver,
              nativeId: trimmedNonEmpty(turn.providerTurnId, "turn"),
              strength: "strong",
            },
            ordinal: turn.providerTurnOrdinal,
            status: "failed",
            startedAt: turn.startedAt,
            completedAt: now,
            ...(turn.modelSlug ? { model: trimmedNonEmpty(turn.modelSlug, "model") } : {}),
          },
        });
        emitted.push({
          type: "turn.terminal",
          driver: turn.driver,
          providerThreadId: turn.providerThreadId,
          providerTurnId: turn.providerTurnId,
          runOrdinal: turn.runOrdinal,
          failureItemOrdinal,
          failureItemId: failureItem.id,
          status: "failed",
          failure,
          threadDisposition: "reusable",
        });
        break;
      }
    }

    return emitted;
  }
}
