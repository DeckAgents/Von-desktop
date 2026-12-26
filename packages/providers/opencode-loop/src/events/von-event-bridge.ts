// @effect-diagnostics globalDate:off
// Strictly typed builder mapping OpenCode loop lifecycle events onto Von's real
// ProviderAdapterV2Event / OrchestrationV2 contract union (zero untyped ad-hoc events).

import {
  MessageId,
  NodeId,
  NonNegativeInt,
  PlanId,
  PositiveInt,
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
  type OrchestrationV2PlanStep,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2ProviderRetry,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2ProviderTurnTokenUsage,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProviderApprovalDecision,
  type ProviderRequestKind,
  type ProviderUserInputAnswers,
  type TurnTokenUsage,
} from "@von/contracts";
import type { ProviderAdapterV2Event } from "@von/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";

import type { QuestionPrompt, SessionError, TodoItem, Usage } from "../types.ts";

export interface TurnEventContext {
  readonly driver: ProviderDriverKind;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: ProviderSessionId;
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId;
  readonly runId: RunId;
  readonly attemptId: RunAttemptId;
  readonly rootNodeId: NodeId;
  readonly runOrdinal: number;
  readonly turnOrdinal: number;
  readonly model: string;
}

export function nowUtc(): DateTime.Utc {
  return DateTime.makeUnsafe(Date.now());
}

type NonEmptyStr = typeof TrimmedNonEmptyString.Type;

function asNonEmpty(raw: string, fallback: string): NonEmptyStr {
  const trimmed = raw.trim();
  return TrimmedNonEmptyString.make(trimmed.length > 0 ? trimmed.slice(0, 4096) : fallback);
}

function asFailureMessage(raw: string): NonEmptyStr {
  const trimmed = raw.trim();
  return TrimmedNonEmptyString.make(trimmed.length > 0 ? trimmed.slice(0, 4000) : "Unknown error");
}

function asFailureCode(raw: string): NonEmptyStr {
  const trimmed = raw.trim();
  return TrimmedNonEmptyString.make(trimmed.length > 0 ? trimmed.slice(0, 120) : "loop_error");
}

export function classifyFailureClass(error: SessionError): OrchestrationV2ProviderFailureClass {
  const type = error.type.toLowerCase();
  if (type === "ratelimit" || type === "quotaexceeded") return "usage_limit";
  if (type === "auth" || type === "notconnected" || type === "aborted") return "permission_error";
  if (type === "network" || type === "timeout") return "transport_error";
  if (type === "contextoverflow" || type === "payloadtoolarge" || type === "medialimit") {
    return "validation_error";
  }
  return "provider_error";
}

export function toProviderFailure(
  error: SessionError,
  retryable: boolean | null = null,
): OrchestrationV2ProviderFailure {
  return {
    class: classifyFailureClass(error),
    message: asFailureMessage(error.message),
    code: asFailureCode(error.type),
    retryable,
  };
}

export function toTurnTokenUsage(usage: Usage, hasSubagents = false): TurnTokenUsage {
  return {
    usageScope: "main_agent",
    hasSubagents,
    usageStatus: "complete",
    inputTokens: NonNegativeInt.make(Math.max(0, Math.round(usage.inputTokens))),
    outputTokens: NonNegativeInt.make(Math.max(0, Math.round(usage.outputTokens))),
    ...(usage.cacheReadInputTokens !== undefined
      ? {
          cachedInputTokens: NonNegativeInt.make(
            Math.max(0, Math.round(usage.cacheReadInputTokens)),
          ),
        }
      : {}),
    ...(usage.reasoningTokens !== undefined
      ? { reasoningTokens: NonNegativeInt.make(Math.max(0, Math.round(usage.reasoningTokens))) }
      : {}),
  };
}

export function toProviderTurnTokenUsage(
  usage: Usage,
  contextWindow?: number,
): OrchestrationV2ProviderTurnTokenUsage {
  const used = Math.max(0, Math.round(usage.inputTokens + usage.outputTokens));
  return {
    usedTokens: NonNegativeInt.make(used),
    maxTokens: contextWindow ? NonNegativeInt.make(contextWindow) : null,
    inputTokens: NonNegativeInt.make(Math.max(0, Math.round(usage.inputTokens))),
    outputTokens: NonNegativeInt.make(Math.max(0, Math.round(usage.outputTokens))),
    ...(usage.cacheReadInputTokens !== undefined
      ? {
          cachedInputTokens: NonNegativeInt.make(
            Math.max(0, Math.round(usage.cacheReadInputTokens)),
          ),
        }
      : {}),
    ...(usage.reasoningTokens !== undefined
      ? {
          reasoningOutputTokens: NonNegativeInt.make(
            Math.max(0, Math.round(usage.reasoningTokens)),
          ),
        }
      : {}),
    updatedAt: new Date().toISOString(),
  };
}

function itemBase(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  status: OrchestrationV2TurnItem["status"],
  title: string | null = null,
) {
  const ts = nowUtc();
  return {
    id: TurnItemId.make(itemId),
    threadId: ctx.threadId,
    runId: ctx.runId,
    nodeId: ctx.rootNodeId,
    providerThreadId: ctx.providerThreadId,
    providerTurnId: ctx.providerTurnId,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: NonNegativeInt.make(Math.max(0, ordinal)),
    status,
    title,
    startedAt: ts,
    completedAt:
      status === "completed" ||
      status === "failed" ||
      status === "cancelled" ||
      status === "interrupted"
        ? ts
        : null,
    updatedAt: ts,
  };
}

export function makeProviderSessionEvent(
  session: OrchestrationV2ProviderSession,
): ProviderAdapterV2Event {
  return {
    type: "provider_session.updated",
    driver: session.driver,
    providerSession: session,
  };
}

export function makeProviderThreadEvent(
  providerThread: OrchestrationV2ProviderThread,
  pendingBackgroundWork?: boolean,
): ProviderAdapterV2Event {
  return {
    type: "provider_thread.updated",
    driver: providerThread.driver,
    providerThread,
    ...(pendingBackgroundWork !== undefined ? { pendingBackgroundWork } : {}),
  };
}

export function makeProviderTurnEvent(
  ctx: TurnEventContext,
  status: OrchestrationV2ProviderTurn["status"],
  startedAt: DateTime.Utc,
  completedAt: DateTime.Utc | null,
  usage?: Usage,
  contextWindow?: number,
): ProviderAdapterV2Event {
  return {
    type: "provider_turn.updated",
    driver: ctx.driver,
    threadId: ctx.threadId,
    providerTurn: {
      id: ctx.providerTurnId,
      providerThreadId: ctx.providerThreadId,
      nodeId: ctx.rootNodeId,
      runAttemptId: ctx.attemptId,
      nativeTurnRef: null,
      ordinal: PositiveInt.make(Math.max(1, ctx.turnOrdinal)),
      status,
      startedAt,
      completedAt,
      model: asNonEmpty(ctx.model, "auto"),
      ...(usage
        ? {
            tokenUsage: toProviderTurnTokenUsage(usage, contextWindow),
            turnTokenUsage: toTurnTokenUsage(usage),
          }
        : {}),
    },
  };
}

export function makeAssistantMessageEvent(
  ctx: TurnEventContext,
  messageId: string,
  text: string,
  streaming: boolean,
  createdAt: DateTime.Utc,
): ProviderAdapterV2Event {
  return {
    type: "message.updated",
    driver: ctx.driver,
    message: {
      id: MessageId.make(messageId),
      threadId: ctx.threadId,
      runId: ctx.runId,
      nodeId: ctx.rootNodeId,
      role: "assistant",
      text,
      attachments: [],
      streaming,
      createdBy: "agent",
      creationSource: "provider",
      createdAt,
      updatedAt: nowUtc(),
    },
  };
}

export function makeAssistantMessageTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  messageId: string,
  ordinal: number,
  text: string,
  streaming: boolean,
): ProviderAdapterV2Event {
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, streaming ? "running" : "completed"),
      type: "assistant_message",
      messageId: MessageId.make(messageId),
      text,
      streaming,
    },
  };
}

export function makeReasoningTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  text: string,
  streaming: boolean,
): ProviderAdapterV2Event {
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, streaming ? "running" : "completed"),
      type: "reasoning",
      text,
      streaming,
    },
  };
}

export function makeCommandTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  command: string,
  status: OrchestrationV2TurnItem["status"],
  output?: string,
  exitCode?: number,
): ProviderAdapterV2Event {
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, status),
      type: "command_execution",
      input: command,
      ...(output !== undefined ? { output } : {}),
      ...(exitCode !== undefined ? { exitCode, outputIndicatesFailure: exitCode !== 0 } : {}),
    },
  };
}

export function makeFileChangeTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  change: {
    readonly path: string;
    readonly operation: "write" | "edit" | "delete" | "move";
    readonly before: string;
    readonly after: string;
    readonly diff: string;
  },
): ProviderAdapterV2Event {
  const diffLines = change.diff ? change.diff.split("\n") : [];
  const additions = diffLines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
  const deletions = diffLines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, "completed"),
      type: "file_change",
      fileName: asNonEmpty(change.path, "file"),
      additions: NonNegativeInt.make(additions),
      deletions: NonNegativeInt.make(deletions),
      diffStr: change.diff,
      oldStr: change.before.slice(0, 16_000),
      newStr: change.after.slice(0, 16_000),
      changes: [
        { operation: asNonEmpty(change.operation, "edit"), path: asNonEmpty(change.path, "file") },
      ],
    },
  };
}

export function makeDynamicToolTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  toolName: string,
  status: OrchestrationV2TurnItem["status"],
  input: Record<string, unknown>,
  output?: unknown,
): ProviderAdapterV2Event {
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, status),
      type: "dynamic_tool",
      toolName: asNonEmpty(toolName, "tool"),
      input,
      ...(output !== undefined ? { output } : {}),
    },
  };
}

export function makeCompactionTurnItemEvent(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  summary: string,
  beforeTokens: number,
  afterTokens: number,
): ProviderAdapterV2Event {
  return {
    type: "turn_item.updated",
    driver: ctx.driver,
    turnItem: {
      ...itemBase(ctx, itemId, ordinal, "completed"),
      type: "compaction",
      driver: ctx.driver,
      summary,
      beforeTokenCount: NonNegativeInt.make(Math.max(0, Math.round(beforeTokens))),
      afterTokenCount: NonNegativeInt.make(Math.max(0, Math.round(afterTokens))),
    },
  };
}

export function makeTodoEvents(
  ctx: TurnEventContext,
  itemId: string,
  planId: string,
  ordinal: number,
  todos: ReadonlyArray<TodoItem>,
): ReadonlyArray<ProviderAdapterV2Event> {
  const steps: ReadonlyArray<OrchestrationV2PlanStep> = todos.map((t, idx) => ({
    id: asNonEmpty(t.id, `todo_${idx + 1}`),
    text: asNonEmpty(t.content, "Task"),
    status:
      t.status === "completed" ? "completed" : t.status === "in_progress" ? "running" : "pending",
  }));
  return [
    {
      type: "turn_item.updated",
      driver: ctx.driver,
      turnItem: {
        ...itemBase(ctx, itemId, ordinal, "completed"),
        type: "todo_list",
        planId: PlanId.make(planId),
        steps,
      },
    },
    {
      type: "plan.updated",
      driver: ctx.driver,
      plan: {
        id: PlanId.make(planId),
        threadId: ctx.threadId,
        runId: ctx.runId,
        nodeId: ctx.rootNodeId,
        status:
          todos.length > 0 && todos.every((t) => t.status === "completed") ? "completed" : "active",
        kind: "todo_list",
        steps,
      },
    },
  ];
}

export function makeProposedPlanEvents(
  ctx: TurnEventContext,
  itemId: string,
  planId: string,
  ordinal: number,
  markdown: string,
  streaming: boolean,
): ReadonlyArray<ProviderAdapterV2Event> {
  return [
    {
      type: "turn_item.updated",
      driver: ctx.driver,
      turnItem: {
        ...itemBase(ctx, itemId, ordinal, streaming ? "running" : "completed"),
        type: "proposed_plan",
        planId: PlanId.make(planId),
        markdown,
        streaming,
      },
    },
    {
      type: "plan.updated",
      driver: ctx.driver,
      plan: {
        id: PlanId.make(planId),
        threadId: ctx.threadId,
        runId: ctx.runId,
        nodeId: ctx.rootNodeId,
        status: streaming ? "draft" : "active",
        kind: "proposed_plan",
        markdown,
      },
    },
  ];
}

export function toolToRequestKind(toolName: string): ProviderRequestKind {
  if (toolName === "bash" || toolName === "shell") return "command";
  if (toolName === "read" || toolName === "glob" || toolName === "grep") return "file-read";
  if (toolName === "write" || toolName === "edit" || toolName === "patch") return "file-change";
  if (toolName.startsWith("mcp_")) return "mcp-elicitation";
  return "permission";
}

export function makeApprovalRequestEvents(
  ctx: TurnEventContext,
  requestId: string,
  itemId: string,
  ordinal: number,
  input: {
    readonly toolName: string;
    readonly summary: string;
    readonly detail: string;
  },
): ReadonlyArray<ProviderAdapterV2Event> {
  const ts = nowUtc();
  const reqId = RuntimeRequestId.make(requestId);
  const requestKind = toolToRequestKind(input.toolName);
  const runtimeRequest: OrchestrationV2RuntimeRequest = {
    id: reqId,
    nodeId: ctx.rootNodeId,
    providerTurnId: ctx.providerTurnId,
    nativeRequestRef: null,
    kind: requestKind,
    status: "pending",
    responseCapability: {
      type: "live",
      providerSessionId: ctx.providerSessionId,
      supportsFeedback: true,
    },
    createdAt: ts,
    resolvedAt: null,
  };
  return [
    {
      type: "runtime_request.updated",
      driver: ctx.driver,
      threadId: ctx.threadId,
      runtimeRequest,
    },
    {
      type: "turn_item.updated",
      driver: ctx.driver,
      turnItem: {
        ...itemBase(ctx, itemId, ordinal, "waiting"),
        type: "approval_request",
        requestId: reqId,
        requestKind,
        prompt: input.summary,
        reason: input.detail,
        options: [
          { decision: "accept", label: TrimmedNonEmptyString.make("Allow once") },
          { decision: "acceptForSession", label: TrimmedNonEmptyString.make("Allow for session") },
          { decision: "decline", label: TrimmedNonEmptyString.make("Decline") },
        ],
      },
    },
  ];
}

export function makeApprovalResolvedEvent(
  ctx: TurnEventContext,
  requestId: string,
  toolName: string,
  decision: ProviderApprovalDecision,
  createdAt: DateTime.Utc,
  feedback?: string,
): ProviderAdapterV2Event {
  return {
    type: "runtime_request.updated",
    driver: ctx.driver,
    threadId: ctx.threadId,
    runtimeRequest: {
      id: RuntimeRequestId.make(requestId),
      nodeId: ctx.rootNodeId,
      providerTurnId: ctx.providerTurnId,
      nativeRequestRef: null,
      kind: toolToRequestKind(toolName),
      status: "resolved",
      responseCapability: {
        type: "live",
        providerSessionId: ctx.providerSessionId,
        supportsFeedback: true,
      },
      createdAt,
      resolvedAt: nowUtc(),
      decision,
      ...(feedback ? { feedback } : {}),
    },
  };
}

export function makeUserInputRequestEvents(
  ctx: TurnEventContext,
  requestId: string,
  itemId: string,
  ordinal: number,
  questions: ReadonlyArray<QuestionPrompt>,
): ReadonlyArray<ProviderAdapterV2Event> {
  const ts = nowUtc();
  const reqId = RuntimeRequestId.make(requestId);
  const mapped: ReadonlyArray<OrchestrationV2UserInputQuestion> = questions.map((q) => ({
    id: asNonEmpty(q.id, "q_1"),
    header: asNonEmpty(q.header, "Question"),
    question: asNonEmpty(q.question, "Please provide input"),
    options: q.options.map((o) => ({
      label: asNonEmpty(o.label, "Option"),
      description: asNonEmpty(o.description || o.label, "Option"),
    })),
    ...(q.multiSelect ? { multiSelect: true } : {}),
    ...(q.allowCustomAnswer !== undefined ? { allowCustomAnswer: q.allowCustomAnswer } : {}),
  }));
  return [
    {
      type: "runtime_request.updated",
      driver: ctx.driver,
      threadId: ctx.threadId,
      runtimeRequest: {
        id: reqId,
        nodeId: ctx.rootNodeId,
        providerTurnId: ctx.providerTurnId,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: ctx.providerSessionId },
        createdAt: ts,
        resolvedAt: null,
      },
    },
    {
      type: "turn_item.updated",
      driver: ctx.driver,
      turnItem: {
        ...itemBase(ctx, itemId, ordinal, "waiting"),
        type: "user_input_request",
        requestId: reqId,
        questions: mapped,
      },
    },
  ];
}

export function makeUserInputResolvedEvent(
  ctx: TurnEventContext,
  requestId: string,
  createdAt: DateTime.Utc,
  answers?: ProviderUserInputAnswers,
  cancelled = false,
): ProviderAdapterV2Event {
  return {
    type: "runtime_request.updated",
    driver: ctx.driver,
    threadId: ctx.threadId,
    runtimeRequest: {
      id: RuntimeRequestId.make(requestId),
      nodeId: ctx.rootNodeId,
      providerTurnId: ctx.providerTurnId,
      nativeRequestRef: null,
      kind: "user_input",
      status: cancelled ? "cancelled" : "resolved",
      responseCapability: { type: "live", providerSessionId: ctx.providerSessionId },
      createdAt,
      resolvedAt: nowUtc(),
      ...(answers ? { answers } : {}),
    },
  };
}

export function makeSubagentEvents(
  ctx: TurnEventContext,
  itemId: string,
  ordinal: number,
  input: {
    readonly sessionId: string;
    readonly agent: string;
    readonly description: string;
    readonly prompt: string;
    readonly model?: string | undefined;
    readonly status: "pending" | "running" | "completed" | "failed" | "cancelled";
    readonly progress?: string | undefined;
    readonly result?: string | undefined;
    readonly startedAt: DateTime.Utc;
  },
): ReadonlyArray<ProviderAdapterV2Event> {
  const ts = nowUtc();
  const subNodeId = NodeId.make(input.sessionId);
  const completedAt =
    input.status === "completed" || input.status === "failed" || input.status === "cancelled"
      ? ts
      : null;
  const subagent: OrchestrationV2Subagent = {
    id: subNodeId,
    threadId: ctx.threadId,
    runId: ctx.runId,
    parentNodeId: ctx.rootNodeId,
    origin: "provider_native",
    createdBy: "agent",
    driver: ctx.driver,
    providerInstanceId: ctx.providerInstanceId,
    providerThreadId: ctx.providerThreadId,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: input.prompt,
    title: `${input.agent}: ${input.description}`,
    model: input.model ?? null,
    status: input.status,
    ...(input.progress ? { progress: input.progress } : {}),
    result: input.result ?? null,
    startedAt: input.startedAt,
    completedAt,
    updatedAt: ts,
  };
  return [
    { type: "subagent.updated", driver: ctx.driver, subagent },
    {
      type: "turn_item.updated",
      driver: ctx.driver,
      turnItem: {
        ...itemBase(ctx, itemId, ordinal, input.status),
        type: "subagent",
        subagentId: subNodeId,
        origin: "provider_native",
        driver: ctx.driver,
        providerInstanceId: ctx.providerInstanceId,
        childThreadId: null,
        prompt: input.prompt,
        ...(input.progress ? { progress: input.progress } : {}),
        result: input.result ?? null,
      },
    },
  ];
}

export function makeBackgroundWorkEvent(
  ctx: TurnEventContext,
  pending: boolean,
): ProviderAdapterV2Event {
  return {
    type: "background_work.updated",
    driver: ctx.driver,
    providerTurnId: ctx.providerTurnId,
    pending,
  };
}

export function makeTerminalSuccessEvent(
  ctx: TurnEventContext,
  status: "completed" | "interrupted" | "cancelled",
  reason?: string,
): ProviderAdapterV2Event {
  return {
    type: "turn.terminal",
    driver: ctx.driver,
    providerThreadId: ctx.providerThreadId,
    providerTurnId: ctx.providerTurnId,
    runOrdinal: PositiveInt.make(Math.max(1, ctx.runOrdinal)),
    status,
    failure: null,
    ...(reason ? { reason } : {}),
    threadDisposition: "reusable",
  };
}

export function makeTerminalFailureEvent(
  ctx: TurnEventContext,
  failureItemOrdinal: number,
  error: SessionError,
  retry?: OrchestrationV2ProviderRetry,
): ProviderAdapterV2Event {
  return {
    type: "turn.terminal",
    driver: ctx.driver,
    providerThreadId: ctx.providerThreadId,
    providerTurnId: ctx.providerTurnId,
    runOrdinal: PositiveInt.make(Math.max(1, ctx.runOrdinal)),
    failureItemOrdinal: PositiveInt.make(Math.max(1, failureItemOrdinal)),
    status: "failed",
    failure: toProviderFailure(error, retry !== undefined),
    ...(retry ? { retry } : {}),
    threadDisposition: "reusable",
  };
}
