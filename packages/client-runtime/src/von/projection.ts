import type {
  CommandId,
  EventId,
  GitRefName,
  IsoDateTime,
  MessageId,
  ModelSelection,
  NodeId,
  NonNegativeInt as NonNegativeIntSchema,
  OrchestrationProjectShell,
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2ExecutionNode,
  OrchestrationV2FileChangeDetail,
  OrchestrationV2FileSearchResult,
  OrchestrationV2PlanStep,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProviderFailure,
  OrchestrationV2ProviderFailureClass,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ShellThreadStatus,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemStatus,
  OrchestrationV2UserInputQuestion,
  OrchestrationV2WebSearchResult,
  PlanId,
  PositiveInt as PositiveIntSchema,
  ProjectId,
  ProviderApprovalOption,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderInteractionMode,
  ProviderRequestKind,
  ProviderThreadId,
  RunId,
  RuntimeMode,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString as TrimmedNonEmptyStringSchema,
  TurnItemId,
} from "@deckcode/contracts";

type NonNegativeInt = typeof NonNegativeIntSchema.Type;
type PositiveInt = typeof PositiveIntSchema.Type;
type TrimmedNonEmptyString = typeof TrimmedNonEmptyStringSchema.Type;
type GitRefNameType = typeof GitRefName.Type;
import * as DateTime from "effect/DateTime";
import { mFallback, msg } from "gt-i18n";

import type {
  VonAssistantContentPart,
  VonAssistantMessage,
  VonAssistantToolPart,
  VonCompactionMessage,
  VonFormField,
  VonFormInfo,
  VonInboxItem,
  VonJobInfo,
  VonModelRef,
  VonPermissionRequest,
  VonProjectInfo,
  VonSessionInfo,
  VonSessionMessage,
  VonShellMessage,
  VonSseEvent,
  VonStructuredError,
  VonToolContentPart,
} from "./types.ts";

export const VON_PROVIDER_INSTANCE_ID = "von" as ProviderInstanceId;
export const VON_PROVIDER_DRIVER_KIND = "von" as ProviderDriverKind;
export const VON_DEFAULT_MODEL = "default" as TrimmedNonEmptyString;
export const VON_DEFAULT_RUNTIME_MODE: RuntimeMode = "approval-required";

const EPOCH_DATE = DateTime.makeUnsafe(0);

export function toVonThreadId(id: string): ThreadId {
  return id as ThreadId;
}

export function toVonProjectId(id: string): ProjectId {
  return id as ProjectId;
}

export function toVonMessageId(id: string): MessageId {
  return id as MessageId;
}

export function toVonRunId(id: string): RunId {
  return id as RunId;
}

export function toVonNodeId(id: string): NodeId {
  return id as NodeId;
}

export function toVonTurnItemId(id: string): TurnItemId {
  return id as TurnItemId;
}

export function toVonRuntimeRequestId(id: string): RuntimeRequestId {
  return id as RuntimeRequestId;
}

export function toVonEventId(id: string): EventId {
  return id as EventId;
}

export function toVonCommandId(id: string): CommandId {
  return id as CommandId;
}

export function toVonPlanId(id: string): PlanId {
  return id as PlanId;
}

export function toVonProviderThreadId(id: string): ProviderThreadId {
  return id as ProviderThreadId;
}

export function toNonNegativeInt(value: number): NonNegativeInt {
  return Math.max(0, Math.floor(Number.isFinite(value) ? value : 0)) as NonNegativeInt;
}

export function toPositiveInt(value: number): PositiveInt {
  return Math.max(1, Math.floor(Number.isFinite(value) ? value : 1)) as PositiveInt;
}

export function toTrimmedNonEmpty(value: string, fallback: string): TrimmedNonEmptyString {
  const trimmed = value.trim();
  return (trimmed.length > 0 ? trimmed : fallback) as TrimmedNonEmptyString;
}

export function parseVonDateTimeUtc(
  value: number | string | undefined | null,
): DateTime.Utc | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return DateTime.makeUnsafe(value);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return DateTime.makeUnsafe(parsed);
    }
  }
  return null;
}

export function parseVonDateTimeUtcOrEpoch(
  value: number | string | undefined | null,
): DateTime.Utc {
  return parseVonDateTimeUtc(value) ?? EPOCH_DATE;
}

export function toVonIsoDateTime(value: number | string | undefined | null): IsoDateTime {
  const dt = parseVonDateTimeUtc(value) ?? EPOCH_DATE;
  return DateTime.formatIso(dt) as IsoDateTime;
}

export function mapVonModelSelection(model: VonModelRef | undefined): ModelSelection {
  if (model === undefined) {
    return {
      instanceId: VON_PROVIDER_INSTANCE_ID,
      model: VON_DEFAULT_MODEL,
    };
  }
  const qualified = model.providerID ? `${model.providerID}/${model.id}` : model.id;
  return {
    instanceId: VON_PROVIDER_INSTANCE_ID,
    model: toTrimmedNonEmpty(qualified, VON_DEFAULT_MODEL),
    ...(model.variant !== undefined ? { options: [{ id: "variant", value: model.variant }] } : {}),
  };
}

function mapAgentToInteractionMode(agent: string | undefined): ProviderInteractionMode {
  return agent === "plan" ? "plan" : "default";
}

function mapStructuredError(error: VonStructuredError): OrchestrationV2ProviderFailure {
  const failureClass = classifyVonError(error);
  const message = toTrimmedNonEmpty(error.message, error.type || "Unknown error").slice(0, 4_096);
  const code = error.type
    ? error.type.slice(0, 128)
    : error.status !== undefined
      ? String(error.status)
      : null;
  const retryable =
    error.status === 429 || (error.status !== undefined && error.status >= 500)
      ? true
      : error.retryAfterMs !== undefined
        ? true
        : null;
  return {
    class: failureClass,
    message: message as TrimmedNonEmptyString,
    code: code as TrimmedNonEmptyString | null,
    retryable,
  };
}

function classifyVonError(error: VonStructuredError): OrchestrationV2ProviderFailureClass {
  const type = error.type.toLowerCase();
  if (
    error.status === 429 ||
    type.includes("rate") ||
    type.includes("quota") ||
    type.includes("limit")
  ) {
    return "usage_limit";
  }
  if (
    error.status === 401 ||
    error.status === 403 ||
    type.includes("auth") ||
    type.includes("permission")
  ) {
    return "permission_error";
  }
  if (
    error.status === 400 ||
    error.status === 422 ||
    type.includes("invalid") ||
    type.includes("validation")
  ) {
    return "validation_error";
  }
  if (
    type.includes("network") ||
    type.includes("timeout") ||
    type.includes("transport") ||
    type.includes("connection")
  ) {
    return "transport_error";
  }
  if (type.length > 0 || error.status !== undefined) {
    return "provider_error";
  }
  return "unknown";
}

export function mapProjectInfoToProjectShell(project: VonProjectInfo): OrchestrationProjectShell {
  const fallbackTitle = project.canonical.split(/[\\/]/).filter(Boolean).pop() ?? project.id;
  return {
    id: toVonProjectId(project.id),
    title: toTrimmedNonEmpty(project.name ?? fallbackTitle, fallbackTitle),
    hasCustomTitle: project.name !== undefined && project.name.trim().length > 0,
    workspaceRoot: toTrimmedNonEmpty(project.canonical, "/"),
    defaultModelSelection: null,
    scripts: project.commands?.start
      ? [
          {
            id: "start",
            name: "Start",
            command: project.commands.start,
            icon: "play",
            runOnWorktreeCreate: true,
          },
        ]
      : [],
    archivedAt:
      project.time.archived !== undefined ? toVonIsoDateTime(project.time.archived) : null,
    createdAt: toVonIsoDateTime(project.time.created),
    updatedAt: toVonIsoDateTime(project.time.updated),
  };
}

export function mapSessionInfoToAppThread(
  session: VonSessionInfo,
  _isRunning: boolean,
): OrchestrationV2AppThread {
  const threadId = toVonThreadId(session.id);
  const parentThreadId =
    session.parentID !== undefined
      ? toVonThreadId(session.parentID)
      : session.fork?.sessionID !== undefined
        ? toVonThreadId(session.fork.sessionID)
        : null;
  const relationshipToParent: "fork" | "subagent" | null =
    session.parentID !== undefined
      ? "subagent"
      : session.fork?.sessionID !== undefined
        ? "fork"
        : null;

  return {
    createdBy: session.parentID !== undefined ? "agent" : "user",
    creationSource: "web",
    id: threadId,
    projectId: toVonProjectId(session.projectID),
    title: toTrimmedNonEmpty(session.title ?? "", "Untitled session"),
    providerInstanceId: VON_PROVIDER_INSTANCE_ID,
    modelSelection: mapVonModelSelection(session.model),
    runtimeMode: VON_DEFAULT_RUNTIME_MODE,
    interactionMode: mapAgentToInteractionMode(session.agent),
    branch: null,
    worktreePath: session.location.directory
      ? toTrimmedNonEmpty(session.location.directory, "/")
      : null,
    activeProviderThreadId: toVonProviderThreadId(session.id),
    lineage: {
      parentThreadId,
      relationshipToParent,
      rootThreadId: parentThreadId ?? threadId,
    },
    forkedFrom:
      session.fork?.sessionID !== undefined
        ? {
            type: "provider_thread",
            providerThreadId: toVonProviderThreadId(session.fork.sessionID),
          }
        : null,
    createdAt: parseVonDateTimeUtcOrEpoch(session.time.created),
    updatedAt: parseVonDateTimeUtcOrEpoch(session.time.updated),
    archivedAt: parseVonDateTimeUtc(session.time.archived),
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: parseVonDateTimeUtc(session.time.viewed),
    deletedAt: null,
  };
}

export interface MapSessionShellOptions {
  readonly isRunning: boolean;
  readonly itemCount?: number;
  readonly visibleItemCount?: number;
  readonly latestVisibleMessage?: OrchestrationV2ThreadShell["latestVisibleMessage"];
  readonly latestUserMessageAt?: DateTime.Utc | null;
  readonly pendingRuntimeRequest?: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
  readonly rootThreadId?: ThreadId;
  readonly lastError?: string | null;
  readonly branch?: GitRefNameType | null;
}

export function mapSessionInfoToThreadShell(
  session: VonSessionInfo,
  options: MapSessionShellOptions,
): OrchestrationV2ThreadShell {
  const threadId = toVonThreadId(session.id);
  const parentThreadId =
    session.parentID !== undefined
      ? toVonThreadId(session.parentID)
      : session.fork?.sessionID !== undefined
        ? toVonThreadId(session.fork.sessionID)
        : null;
  const relationshipToParent: "fork" | "subagent" | null =
    session.parentID !== undefined
      ? "subagent"
      : session.fork?.sessionID !== undefined
        ? "fork"
        : null;

  const status: OrchestrationV2ShellThreadStatus = options.isRunning
    ? "running"
    : session.outcome === "failed"
      ? "failed"
      : session.outcome === "interrupted"
        ? "interrupted"
        : session.outcome === "succeeded"
          ? "completed"
          : "idle";

  const busyAt = parseVonDateTimeUtc(session.time.busy);
  const idleAt = parseVonDateTimeUtc(session.time.idle);
  const activeRunId = options.isRunning ? toVonRunId(`run_${session.id}_active`) : null;

  return {
    createdBy: session.parentID !== undefined ? "agent" : "user",
    creationSource: "web",
    id: threadId,
    projectId: toVonProjectId(session.projectID),
    title: session.title ?? "",
    providerInstanceId: VON_PROVIDER_INSTANCE_ID,
    modelSelection: mapVonModelSelection(session.model),
    runtimeMode: VON_DEFAULT_RUNTIME_MODE,
    interactionMode: mapAgentToInteractionMode(session.agent),
    branch: options.branch ?? null,
    worktreePath: session.location.directory
      ? toTrimmedNonEmpty(session.location.directory, "/")
      : null,
    lineage: {
      parentThreadId,
      relationshipToParent,
      rootThreadId: options.rootThreadId ?? parentThreadId ?? threadId,
    },
    forkedFrom:
      session.fork?.sessionID !== undefined
        ? {
            type: "provider_thread",
            providerThreadId: toVonProviderThreadId(session.fork.sessionID),
          }
        : null,
    activeProviderThreadId: toVonProviderThreadId(session.id),
    latestRunId: activeRunId,
    latestRunStartedAt: busyAt,
    latestRunCompletedAt: options.isRunning ? null : idleAt,
    activeRunId,
    activityRunStartedAt: options.isRunning ? busyAt : null,
    activityRunStatus: options.isRunning ? "running" : null,
    status,
    lastError: options.lastError ?? null,
    pendingRuntimeRequest: options.pendingRuntimeRequest ?? null,
    latestVisibleMessage: options.latestVisibleMessage ?? null,
    latestUserMessageAt: options.latestUserMessageAt ?? null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [VON_PROVIDER_INSTANCE_ID],
    itemCount: toNonNegativeInt(options.itemCount ?? 0),
    visibleItemCount: toNonNegativeInt(options.visibleItemCount ?? 0),
    createdAt: parseVonDateTimeUtcOrEpoch(session.time.created),
    updatedAt: parseVonDateTimeUtcOrEpoch(session.time.updated),
    archivedAt: parseVonDateTimeUtc(session.time.archived),
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: parseVonDateTimeUtc(session.time.viewed),
    deletedAt: null,
  };
}

export interface TurnItemMapContext {
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly nodeId: NodeId | null;
  readonly ordinal: number;
  readonly parentItemId?: TurnItemId | null;
}

function makeItemBase(
  id: string,
  status: OrchestrationV2TurnItemStatus,
  title: string | null,
  startedAt: DateTime.Utc | null,
  completedAt: DateTime.Utc | null,
  updatedAt: DateTime.Utc,
  ctx: TurnItemMapContext,
) {
  return {
    id: toVonTurnItemId(id),
    threadId: ctx.threadId,
    runId: ctx.runId,
    nodeId: ctx.nodeId,
    providerThreadId: toVonProviderThreadId(ctx.threadId),
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: ctx.parentItemId ?? null,
    ordinal: toNonNegativeInt(ctx.ordinal),
    status,
    title,
    startedAt,
    completedAt,
    updatedAt,
  };
}

function toolStateStatus(state: VonAssistantToolPart["state"]): OrchestrationV2TurnItemStatus {
  switch (state.status) {
    case "streaming":
    case "running":
      return "running";
    case "completed":
      return "completed";
    case "error":
      return "failed";
  }
}

function toolStateInputObject(state: VonAssistantToolPart["state"]): Record<string, unknown> {
  if (state.status === "streaming") return {};
  return state.input;
}

function toolStateOutputText(state: VonAssistantToolPart["state"]): string | undefined {
  if (state.status === "completed") {
    return joinToolContentText(state.content);
  }
  if (state.status === "error") {
    const contentText = state.content ? joinToolContentText(state.content) : "";
    return contentText.length > 0 ? `${contentText}\n${state.error.message}` : state.error.message;
  }
  if (state.status === "running") {
    const out = state.metadata.output;
    return typeof out === "string" ? out : undefined;
  }
  return undefined;
}

function joinToolContentText(parts: ReadonlyArray<VonToolContentPart>): string {
  return parts
    .map((part) => (part.type === "text" && typeof part.text === "string" ? part.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

function readString(
  record: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function readNumber(
  record: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function normalizeToolCategory(
  name: string,
):
  | "command_execution"
  | "file_change"
  | "file_search"
  | "web_search"
  | "todo_list"
  | "subagent"
  | "dynamic_tool" {
  const lower = name.toLowerCase();
  if (
    lower === "bash" ||
    lower === "shell" ||
    lower === "run_command" ||
    lower === "terminal" ||
    lower === "execute"
  ) {
    return "command_execution";
  }
  if (
    lower === "edit" ||
    lower === "write" ||
    lower === "patch" ||
    lower === "str_replace" ||
    lower === "apply_patch" ||
    lower === "write_file" ||
    lower === "edit_file" ||
    lower === "multiedit"
  ) {
    return "file_change";
  }
  if (
    lower === "grep" ||
    lower === "glob" ||
    lower === "find" ||
    lower === "search" ||
    lower === "file_search" ||
    lower === "list_files" ||
    lower === "ripgrep"
  ) {
    return "file_search";
  }
  if (
    lower === "websearch" ||
    lower === "web_search" ||
    lower === "webfetch" ||
    lower === "web_fetch"
  ) {
    return "web_search";
  }
  if (
    lower === "todowrite" ||
    lower === "todo" ||
    lower === "todo_write" ||
    lower === "update_plan"
  ) {
    return "todo_list";
  }
  if (lower === "task" || lower === "subagent" || lower === "agent" || lower === "spawn_agent") {
    return "subagent";
  }
  return "dynamic_tool";
}

function parseTodoSteps(input: Record<string, unknown>): ReadonlyArray<OrchestrationV2PlanStep> {
  const raw = Array.isArray(input.todos)
    ? input.todos
    : Array.isArray(input.steps)
      ? input.steps
      : Array.isArray(input.items)
        ? input.items
        : [];
  const steps: Array<OrchestrationV2PlanStep> = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry !== "object" || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    const text = readString(rec, "content", "text", "title", "step") ?? "";
    if (text.length === 0) continue;
    const rawStatus = readString(rec, "status") ?? "pending";
    const status: OrchestrationV2PlanStep["status"] =
      rawStatus === "completed" || rawStatus === "done"
        ? "completed"
        : rawStatus === "in_progress" || rawStatus === "running"
          ? "running"
          : "pending";
    steps.push({
      id: toTrimmedNonEmpty(readString(rec, "id") ?? `step_${i}`, `step_${i}`),
      text: toTrimmedNonEmpty(text, "Step"),
      status,
    });
  }
  return steps;
}

function parseFileSearchResults(
  outputText: string | undefined,
  metadata: Record<string, unknown> | undefined,
): ReadonlyArray<OrchestrationV2FileSearchResult> | undefined {
  if (metadata && Array.isArray(metadata.results)) {
    const mapped: Array<OrchestrationV2FileSearchResult> = [];
    for (const entry of metadata.results) {
      if (typeof entry !== "object" || entry === null) continue;
      const rec = entry as Record<string, unknown>;
      const fileName = readString(rec, "file", "fileName", "path");
      if (!fileName) continue;
      const line = readNumber(rec, "line");
      const column = readNumber(rec, "column");
      const preview = readString(rec, "preview", "text", "match");
      mapped.push({
        fileName: toTrimmedNonEmpty(fileName, fileName),
        ...(line !== undefined && line >= 1 ? { line: toPositiveInt(line) } : {}),
        ...(column !== undefined && column >= 1 ? { column: toPositiveInt(column) } : {}),
        ...(preview !== undefined ? { preview } : {}),
      });
    }
    if (mapped.length > 0) return mapped;
  }
  if (!outputText) return undefined;
  const lines = outputText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 100);
  if (lines.length === 0) return undefined;
  return lines.map((line) => ({
    fileName: toTrimmedNonEmpty(line, line),
  }));
}

function parseWebSearchResults(
  metadata: Record<string, unknown> | undefined,
): ReadonlyArray<OrchestrationV2WebSearchResult> | undefined {
  if (!metadata || !Array.isArray(metadata.results)) return undefined;
  const mapped: Array<OrchestrationV2WebSearchResult> = [];
  for (const entry of metadata.results) {
    if (typeof entry !== "object" || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    const url = readString(rec, "url", "href");
    if (!url) continue;
    const title = readString(rec, "title");
    const snippet = readString(rec, "snippet", "description");
    mapped.push({
      url: toTrimmedNonEmpty(url, url),
      ...(title !== undefined ? { title } : {}),
      ...(snippet !== undefined ? { snippet } : {}),
    });
  }
  return mapped.length > 0 ? mapped : undefined;
}

export function mapVonToolToTurnItem(
  tool: VonAssistantToolPart,
  assistantMessageId: string,
  ctx: TurnItemMapContext,
): OrchestrationV2TurnItem {
  const status = toolStateStatus(tool.state);
  const startedAt = parseVonDateTimeUtcOrEpoch(tool.time.created);
  const completedAt = parseVonDateTimeUtc(tool.time.completed);
  const updatedAt = completedAt ?? parseVonDateTimeUtc(tool.time.ran) ?? startedAt;
  const input = toolStateInputObject(tool.state);
  const metadata = tool.state.status === "streaming" ? undefined : tool.state.metadata;
  const outputText = toolStateOutputText(tool.state);
  const itemId = `${assistantMessageId}:tool:${tool.id}`;
  const category = normalizeToolCategory(tool.name);

  switch (category) {
    case "command_execution": {
      const command =
        readString(input, "command", "CommandLine", "cmd") ??
        (tool.state.status === "streaming" ? tool.state.input : tool.name);
      const exitCode = metadata ? readNumber(metadata, "exit", "exitCode") : undefined;
      return {
        ...makeItemBase(itemId, status, command, startedAt, completedAt, updatedAt, ctx),
        type: "command_execution",
        input: command,
        ...(outputText !== undefined ? { output: outputText } : {}),
        ...(status === "failed" ? { outputIndicatesFailure: true } : {}),
        ...(exitCode !== undefined ? { exitCode: Math.trunc(exitCode) } : {}),
      };
    }

    case "file_change": {
      const rawPath =
        readString(input, "filePath", "file_path", "path", "Path", "file") ??
        (metadata ? readString(metadata, "file", "filePath", "path") : undefined) ??
        "file";
      const fileName = toTrimmedNonEmpty(rawPath, "file");
      const diffStr = metadata ? readString(metadata, "diff", "patch") : undefined;
      const oldStr = readString(input, "oldString", "old_string", "Target");
      const newStr = readString(
        input,
        "newString",
        "new_string",
        "Replacement",
        "content",
        "Content",
      );
      const additions = metadata ? readNumber(metadata, "additions") : undefined;
      const deletions = metadata ? readNumber(metadata, "deletions") : undefined;
      const operation = tool.name.toLowerCase().includes("write") ? "write" : "edit";
      const changes: ReadonlyArray<OrchestrationV2FileChangeDetail> = [
        { operation: toTrimmedNonEmpty(operation, "edit"), path: fileName },
      ];
      return {
        ...makeItemBase(itemId, status, fileName, startedAt, completedAt, updatedAt, ctx),
        type: "file_change",
        fileName,
        ...(additions !== undefined ? { additions: toNonNegativeInt(additions) } : {}),
        ...(deletions !== undefined ? { deletions: toNonNegativeInt(deletions) } : {}),
        ...(diffStr !== undefined ? { diffStr } : {}),
        ...(oldStr !== undefined ? { oldStr } : {}),
        ...(newStr !== undefined ? { newStr } : {}),
        changes,
      };
    }

    case "file_search": {
      const pattern = readString(input, "pattern", "query", "Pattern", "Query", "glob");
      const results = parseFileSearchResults(outputText, metadata);
      return {
        ...makeItemBase(
          itemId,
          status,
          pattern ?? tool.name,
          startedAt,
          completedAt,
          updatedAt,
          ctx,
        ),
        type: "file_search",
        ...(pattern !== undefined ? { pattern } : {}),
        ...(results !== undefined ? { results } : {}),
      };
    }

    case "web_search": {
      const query = readString(input, "query", "url", "Query");
      const results = parseWebSearchResults(metadata);
      return {
        ...makeItemBase(itemId, status, query ?? tool.name, startedAt, completedAt, updatedAt, ctx),
        type: "web_search",
        ...(query !== undefined ? { patterns: [query] } : {}),
        ...(results !== undefined ? { results } : {}),
      };
    }

    case "todo_list": {
      const steps = parseTodoSteps(input);
      const explanation = readString(input, "explanation");
      return {
        ...makeItemBase(itemId, status, "Tasks", startedAt, completedAt, updatedAt, ctx),
        type: "todo_list",
        planId: toVonPlanId(itemId),
        steps,
        ...(explanation !== undefined ? { explanation } : {}),
      };
    }

    case "subagent": {
      const prompt = readString(input, "prompt", "Prompt", "description") ?? "";
      const childSessionId = metadata
        ? readString(metadata, "sessionID", "sessionId", "childSessionID", "childSessionId")
        : undefined;
      const progress = metadata ? readString(metadata, "status", "message", "phase") : undefined;
      const title = readString(input, "description", "Role", "title") ?? tool.name;
      return {
        ...makeItemBase(itemId, status, title, startedAt, completedAt, updatedAt, ctx),
        type: "subagent",
        subagentId: toVonNodeId(tool.id),
        origin: "app_owned",
        driver: VON_PROVIDER_DRIVER_KIND,
        providerInstanceId: VON_PROVIDER_INSTANCE_ID,
        childThreadId: childSessionId !== undefined ? toVonThreadId(childSessionId) : null,
        prompt,
        ...(progress !== undefined ? { progress } : {}),
        result: status === "completed" || status === "failed" ? (outputText ?? null) : null,
      };
    }

    case "dynamic_tool": {
      return {
        ...makeItemBase(itemId, status, tool.name, startedAt, completedAt, updatedAt, ctx),
        type: "dynamic_tool",
        toolName: toTrimmedNonEmpty(tool.name, "tool"),
        input: tool.state.status === "streaming" ? tool.state.input : tool.state.input,
        ...(outputText !== undefined ? { output: outputText } : {}),
      };
    }
  }
}

export function mapVonPermissionToTurnItem(
  request: VonPermissionRequest,
  ctx: TurnItemMapContext,
  timestamp?: number | string,
): {
  readonly turnItem: OrchestrationV2TurnItem;
  readonly runtimeRequest: OrchestrationV2RuntimeRequest;
} {
  const createdAt = parseVonDateTimeUtcOrEpoch(timestamp);
  const requestId = toVonRuntimeRequestId(request.id);
  const actionLower = request.action.toLowerCase();
  const requestKind: ProviderRequestKind =
    actionLower.includes("bash") || actionLower.includes("shell") || actionLower.includes("command")
      ? "command"
      : actionLower.includes("read")
        ? "file-read"
        : actionLower.includes("edit") ||
            actionLower.includes("write") ||
            actionLower.includes("patch")
          ? "file-change"
          : actionLower.includes("mcp")
            ? "mcp-elicitation"
            : "permission";

  const resourceList = request.resources.join(", ");
  const prompt =
    request.message ??
    (resourceList.length > 0 ? `${request.action}: ${resourceList}` : request.action);
  const options: ReadonlyArray<ProviderApprovalOption> = [
    { decision: "accept", label: toTrimmedNonEmpty("Allow once", "Allow once") },
    { decision: "acceptAlways", label: toTrimmedNonEmpty("Always allow", "Always allow") },
    { decision: "decline", label: toTrimmedNonEmpty("Reject", "Reject") },
  ];

  const nodeId = ctx.nodeId ?? toVonNodeId(`perm_${request.id}`);

  const turnItem: OrchestrationV2TurnItem = {
    ...makeItemBase(`perm:${request.id}`, "waiting", request.action, createdAt, null, createdAt, {
      ...ctx,
      nodeId,
    }),
    type: "approval_request",
    requestId,
    requestKind,
    prompt,
    options,
  };

  const runtimeRequest: OrchestrationV2RuntimeRequest = {
    id: requestId,
    nodeId,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: requestKind,
    status: "pending",
    responseCapability: {
      type: "live",
      providerSessionId:
        ctx.threadId as unknown as OrchestrationV2RuntimeRequest["responseCapability"] extends {
          readonly type: "live";
          readonly providerSessionId: infer P;
        }
          ? P
          : never,
    },
    createdAt,
    resolvedAt: null,
  };

  return { turnItem, runtimeRequest };
}

function mapFormFieldToQuestion(field: VonFormField): OrchestrationV2UserInputQuestion | null {
  if (field.hidden === true) return null;
  const header = toTrimmedNonEmpty(field.title ?? field.key, field.key);
  const question = toTrimmedNonEmpty(field.description ?? field.title ?? field.key, header);
  const options = (field.options ?? []).map((opt) => ({
    label: toTrimmedNonEmpty(opt.label, opt.value),
    description: toTrimmedNonEmpty(opt.description ?? opt.label, opt.value),
    value: opt.value,
  }));
  return {
    id: toTrimmedNonEmpty(field.key, "field"),
    header,
    question,
    options,
    ...(field.type === "multiselect" ? { multiSelect: true } : {}),
    ...(field.custom !== undefined ? { allowCustomAnswer: field.custom } : {}),
    ...(typeof field.default === "string" ? { initialAnswer: field.default } : {}),
    ...(field.required !== undefined ? { required: field.required } : {}),
  };
}

export function mapVonFormToTurnItem(
  form: VonFormInfo,
  ctx: TurnItemMapContext,
  timestamp?: number | string,
): {
  readonly turnItem: OrchestrationV2TurnItem;
  readonly runtimeRequest: OrchestrationV2RuntimeRequest;
} {
  const createdAt = parseVonDateTimeUtcOrEpoch(timestamp);
  const requestId = toVonRuntimeRequestId(form.id);
  const nodeId = ctx.nodeId ?? toVonNodeId(`form_${form.id}`);
  const questions = form.fields
    .map(mapFormFieldToQuestion)
    .filter((q): q is OrchestrationV2UserInputQuestion => q !== null);

  const turnItem: OrchestrationV2TurnItem = {
    ...makeItemBase(`form:${form.id}`, "waiting", form.title, createdAt, null, createdAt, {
      ...ctx,
      nodeId,
    }),
    type: "user_input_request",
    requestId,
    questions,
  };

  const runtimeRequest: OrchestrationV2RuntimeRequest = {
    id: requestId,
    nodeId,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "user_input",
    status: "pending",
    responseCapability: {
      type: "live",
      providerSessionId:
        ctx.threadId as unknown as OrchestrationV2RuntimeRequest["responseCapability"] extends {
          readonly type: "live";
          readonly providerSessionId: infer P;
        }
          ? P
          : never,
    },
    createdAt,
    resolvedAt: null,
  };

  return { turnItem, runtimeRequest };
}

export function mapVonJobToSubagent(
  job: VonJobInfo,
  threadId: ThreadId,
  runId: RunId | null,
): OrchestrationV2Subagent | null {
  if (job.kind !== "subagent") return null;
  const startedAt = parseVonDateTimeUtcOrEpoch(job.time.started);
  const completedAt = parseVonDateTimeUtc(job.time.completed);
  const status: OrchestrationV2Subagent["status"] =
    job.status === "running"
      ? "running"
      : job.status === "completed"
        ? "completed"
        : job.status === "cancelled"
          ? "cancelled"
          : "failed";
  return {
    id: toVonNodeId(job.id),
    threadId,
    runId,
    parentNodeId: toVonNodeId(`session_${threadId}`),
    origin: "app_owned",
    createdBy: "agent",
    driver: VON_PROVIDER_DRIVER_KIND,
    providerInstanceId: VON_PROVIDER_INSTANCE_ID,
    providerThreadId: job.childSessionID ? toVonProviderThreadId(job.childSessionID) : null,
    childThreadId: job.childSessionID ? toVonThreadId(job.childSessionID) : null,
    nativeTaskRef: null,
    prompt: job.description ?? job.title ?? "",
    title: job.title ?? job.agent ?? null,
    model: job.model ?? null,
    status,
    ...(job.progress?.message !== undefined ? { progress: job.progress.message } : {}),
    result: null,
    startedAt,
    completedAt,
    updatedAt: completedAt ?? startedAt,
  };
}

function mapShellMessageToTurnItem(
  msg: VonShellMessage,
  ctx: TurnItemMapContext,
): OrchestrationV2TurnItem {
  const startedAt = parseVonDateTimeUtcOrEpoch(msg.time.created);
  const completedAt = parseVonDateTimeUtc(msg.time.completed);
  const status: OrchestrationV2TurnItemStatus =
    msg.status === "running"
      ? "running"
      : msg.status === "error" || (msg.exit !== undefined && msg.exit !== 0)
        ? "failed"
        : "completed";
  const outputText = msg.output?.text ?? msg.output?.data;
  return {
    ...makeItemBase(
      msg.id,
      status,
      msg.command,
      startedAt,
      completedAt,
      completedAt ?? startedAt,
      ctx,
    ),
    type: "command_execution",
    input: msg.command,
    ...(outputText !== undefined ? { output: outputText } : {}),
    ...(status === "failed" ? { outputIndicatesFailure: true } : {}),
    ...(msg.exit !== undefined ? { exitCode: Math.trunc(msg.exit) } : {}),
  };
}

function mapCompactionMessageToTurnItems(
  msg: VonCompactionMessage,
  ctx: TurnItemMapContext,
): ReadonlyArray<OrchestrationV2TurnItem> {
  const createdAt = parseVonDateTimeUtcOrEpoch(msg.time.created);
  if (msg.status === "failed") {
    return [
      {
        ...makeItemBase(
          msg.id,
          "failed",
          "Compaction failed",
          createdAt,
          createdAt,
          createdAt,
          ctx,
        ),
        type: "error",
        failure: mapStructuredError(msg.error),
      },
    ];
  }
  return [
    {
      ...makeItemBase(
        msg.id,
        msg.status === "running" ? "running" : "completed",
        msg.reason === "manual" ? "Manual compaction" : "Context compacted",
        createdAt,
        msg.status === "completed" ? createdAt : null,
        createdAt,
        ctx,
      ),
      type: "compaction",
      driver: VON_PROVIDER_DRIVER_KIND,
      ...(msg.summary.length > 0 ? { summary: msg.summary } : {}),
    },
  ];
}

function mapAssistantContentPart(
  part: VonAssistantContentPart,
  index: number,
  msg: VonAssistantMessage,
  ctx: TurnItemMapContext,
): OrchestrationV2TurnItem | null {
  const createdAt = parseVonDateTimeUtcOrEpoch(msg.time.created);
  const completedAt = parseVonDateTimeUtc(msg.time.completed);
  const streaming = completedAt === null && msg.error === undefined;
  const status: OrchestrationV2TurnItemStatus = streaming
    ? "running"
    : msg.error !== undefined
      ? "failed"
      : "completed";

  switch (part.type) {
    case "text": {
      if (typeof part.text !== "string") return null;
      return {
        ...makeItemBase(
          `${msg.id}:text:${index}`,
          status,
          null,
          createdAt,
          completedAt,
          completedAt ?? createdAt,
          ctx,
        ),
        type: "assistant_message",
        messageId: toVonMessageId(msg.id),
        text: part.text,
        streaming,
      };
    }
    case "reasoning": {
      if (typeof part.text !== "string") return null;
      const rPart = part as {
        readonly time?: {
          readonly created?: number | string;
          readonly completed?: number | string;
        };
      };
      const rStart = parseVonDateTimeUtc(rPart.time?.created) ?? createdAt;
      const rEnd = parseVonDateTimeUtc(rPart.time?.completed) ?? completedAt;
      const rStreaming = rEnd === null && streaming;
      return {
        ...makeItemBase(
          `${msg.id}:reasoning:${index}`,
          rStreaming ? "running" : "completed",
          "Thinking",
          rStart,
          rEnd,
          rEnd ?? rStart,
          ctx,
        ),
        type: "reasoning",
        text: part.text,
        streaming: rStreaming,
      };
    }
    case "tool": {
      const toolPart = part as VonAssistantToolPart;
      if (typeof toolPart.id !== "string" || typeof toolPart.name !== "string" || !toolPart.state) {
        return null;
      }
      return mapVonToolToTurnItem(toolPart, msg.id, ctx);
    }
    default:
      // Unknown part types stay opaque and are skipped rather than coerced.
      return null;
  }
}

export interface MappedMessageResult {
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
}

/**
 * Pure mapper from one Von `Session.Message` into zero or more desktop
 * conversation messages and turn items. Unknown message types and unknown
 * assistant content parts are skipped without fabricating history.
 */
export function mapVonMessageToTurnItems(
  message: VonSessionMessage,
  ctx: TurnItemMapContext,
): MappedMessageResult {
  const createdAt = parseVonDateTimeUtcOrEpoch(message.time.created);
  const messageId = toVonMessageId(message.id);

  switch (message.type) {
    case "user": {
      const userMsg = message as Extract<VonSessionMessage, { readonly type: "user" }>;
      const conv: OrchestrationV2ConversationMessage = {
        createdBy: "user",
        creationSource: "web",
        id: messageId,
        threadId: ctx.threadId,
        runId: ctx.runId,
        nodeId: ctx.nodeId,
        role: "user",
        text: userMsg.text,
        attachments: [],
        streaming: false,
        createdAt,
        updatedAt: createdAt,
      };
      const item: OrchestrationV2TurnItem = {
        ...makeItemBase(message.id, "completed", null, createdAt, createdAt, createdAt, ctx),
        createdBy: "user",
        creationSource: "web",
        type: "user_message",
        messageId,
        inputIntent: "turn_start",
        text: userMsg.text,
        attachments: [],
      };
      return { messages: [conv], turnItems: [item] };
    }

    case "assistant": {
      const assistantMsg = message as VonAssistantMessage;
      const completedAt = parseVonDateTimeUtc(assistantMsg.time.completed);
      const streaming = completedAt === null && assistantMsg.error === undefined;
      const items: Array<OrchestrationV2TurnItem> = [];
      let textOrdinal = 0;
      let reasoningOrdinal = 0;
      let localOrdinal = ctx.ordinal;

      for (const part of assistantMsg.content) {
        let partIndex = 0;
        if (part.type === "text") {
          partIndex = textOrdinal;
          textOrdinal += 1;
        } else if (part.type === "reasoning") {
          partIndex = reasoningOrdinal;
          reasoningOrdinal += 1;
        }
        const mapped = mapAssistantContentPart(part, partIndex, assistantMsg, {
          ...ctx,
          ordinal: localOrdinal,
        });
        if (mapped !== null) {
          items.push(mapped);
          localOrdinal += 1;
        }
      }

      if (assistantMsg.error !== undefined) {
        items.push({
          ...makeItemBase(
            `${assistantMsg.id}:error`,
            "failed",
            assistantMsg.error.type || "Error",
            createdAt,
            completedAt ?? createdAt,
            completedAt ?? createdAt,
            { ...ctx, ordinal: localOrdinal },
          ),
          type: "error",
          failure: mapStructuredError(assistantMsg.error),
        });
      }

      const combinedText = assistantMsg.content
        .filter(
          (p): p is { readonly type: "text"; readonly text: string } =>
            p.type === "text" && typeof p.text === "string",
        )
        .map((p) => p.text)
        .join("");
      const conv: OrchestrationV2ConversationMessage = {
        createdBy: "agent",
        creationSource: "web",
        id: messageId,
        threadId: ctx.threadId,
        runId: ctx.runId,
        nodeId: ctx.nodeId,
        role: "assistant",
        text: combinedText,
        attachments: [],
        streaming,
        createdAt,
        updatedAt: completedAt ?? createdAt,
      };
      return { messages: [conv], turnItems: items };
    }

    case "shell": {
      const shellMsg = message as VonShellMessage;
      return { messages: [], turnItems: [mapShellMessageToTurnItem(shellMsg, ctx)] };
    }

    case "compaction": {
      const compactionMsg = message as VonCompactionMessage;
      return { messages: [], turnItems: mapCompactionMessageToTurnItems(compactionMsg, ctx) };
    }

    case "synthetic": {
      const syn = message as Extract<VonSessionMessage, { readonly type: "synthetic" }>;
      return {
        messages: [],
        turnItems: [
          {
            ...makeItemBase(
              message.id,
              "completed",
              syn.description ?? null,
              createdAt,
              createdAt,
              createdAt,
              ctx,
            ),
            type: "system_notice",
            message: syn.description ?? syn.text,
            level: "info",
          },
        ],
      };
    }

    case "system": {
      const sys = message as Extract<VonSessionMessage, { readonly type: "system" }>;
      return {
        messages: [],
        turnItems: [
          {
            ...makeItemBase(
              message.id,
              "completed",
              sys.description ?? null,
              createdAt,
              createdAt,
              createdAt,
              ctx,
            ),
            type: "system_notice",
            message: sys.description ?? sys.text,
            level: "info",
          },
        ],
      };
    }

    case "skill": {
      const skill = message as Extract<VonSessionMessage, { readonly type: "skill" }>;
      return {
        messages: [],
        turnItems: [
          {
            ...makeItemBase(
              message.id,
              "completed",
              `Skill: ${skill.name}`,
              createdAt,
              createdAt,
              createdAt,
              ctx,
            ),
            type: "system_notice",
            message: mFallback(msg("Activated skill {name}", { name: skill.name })),
            level: "info",
          },
        ],
      };
    }

    case "idle": {
      const idle = message as Extract<VonSessionMessage, { readonly type: "idle" }>;
      if (idle.outcome === "failed" && idle.error !== undefined) {
        return {
          messages: [],
          turnItems: [
            {
              ...makeItemBase(
                `${message.id}:error`,
                "failed",
                idle.error.type || "Error",
                createdAt,
                createdAt,
                createdAt,
                ctx,
              ),
              type: "error",
              failure: mapStructuredError(idle.error),
            },
          ],
        };
      }
      return { messages: [], turnItems: [] };
    }

    case "agent-switched":
    case "model-switched":
    case "location-switched":
      // Switch markers carry metadata only; never synthesize fake history items.
      return { messages: [], turnItems: [] };

    default:
      // Unknown future message types are skipped safely.
      return { messages: [], turnItems: [] };
  }
}

export interface BuildThreadProjectionInput {
  readonly session: VonSessionInfo;
  readonly messages: ReadonlyArray<VonSessionMessage>;
  readonly inbox?: ReadonlyArray<VonInboxItem>;
  readonly permissions?: ReadonlyArray<VonPermissionRequest>;
  readonly forms?: ReadonlyArray<VonFormInfo>;
  readonly jobs?: ReadonlyArray<VonJobInfo>;
  readonly isRunning: boolean;
}

export function buildThreadProjectionSnapshot(
  input: BuildThreadProjectionInput,
): OrchestrationV2ThreadProjection {
  const threadId = toVonThreadId(input.session.id);
  const thread = mapSessionInfoToAppThread(input.session, input.isRunning);
  const messages: Array<OrchestrationV2ConversationMessage> = [];
  const turnItems: Array<OrchestrationV2TurnItem> = [];
  const runs: Array<OrchestrationV2Run> = [];
  const nodes: Array<OrchestrationV2ExecutionNode> = [];
  const runtimeRequests: Array<OrchestrationV2RuntimeRequest> = [];
  const subagents: Array<OrchestrationV2Subagent> = [];

  let currentRun: OrchestrationV2Run | null = null;
  let runOrdinal = 0;
  let itemOrdinal = 0;

  const startRun = (userMessageId: MessageId, requestedAt: DateTime.Utc): OrchestrationV2Run => {
    runOrdinal += 1;
    const runId = toVonRunId(`run_${input.session.id}_${runOrdinal}`);
    const rootNodeId = toVonNodeId(`node_${runId}`);
    const run: OrchestrationV2Run = {
      id: runId,
      threadId,
      ordinal: toPositiveInt(runOrdinal),
      providerInstanceId: VON_PROVIDER_INSTANCE_ID,
      modelSelection: thread.modelSelection,
      providerThreadId: toVonProviderThreadId(input.session.id),
      userMessageId,
      rootNodeId,
      activeAttemptId: null,
      status: "completed",
      requestedAt,
      startedAt: requestedAt,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    };
    runs.push(run);
    nodes.push({
      id: rootNodeId,
      threadId,
      runId,
      parentNodeId: null,
      rootNodeId,
      kind: "root_turn",
      status: "completed",
      countsForRun: true,
      providerThreadId: toVonProviderThreadId(input.session.id),
      providerTurnId: null,
      nativeItemRef: null,
      runtimeRequestId: null,
      checkpointScopeId: null,
      startedAt: requestedAt,
      completedAt: null,
    });
    return run;
  };

  for (const msg of input.messages) {
    const msgCreatedAt = parseVonDateTimeUtcOrEpoch(msg.time.created);
    if (msg.type === "user") {
      if (currentRun !== null && currentRun.completedAt === null) {
        const idx = runs.length - 1;
        runs[idx] = { ...currentRun, completedAt: msgCreatedAt, status: "completed" };
      }
      currentRun = startRun(toVonMessageId(msg.id), msgCreatedAt);
    }

    const mapped = mapVonMessageToTurnItems(msg, {
      threadId,
      runId: currentRun?.id ?? null,
      nodeId: currentRun?.rootNodeId ?? null,
      ordinal: itemOrdinal,
    });
    messages.push(...mapped.messages);
    turnItems.push(...mapped.turnItems);
    itemOrdinal += mapped.turnItems.length;

    if (msg.type === "idle" && currentRun !== null) {
      const idle = msg as Extract<VonSessionMessage, { readonly type: "idle" }>;
      const status: OrchestrationV2Run["status"] =
        idle.outcome === "failed"
          ? "failed"
          : idle.outcome === "interrupted"
            ? "interrupted"
            : "completed";
      const idx = runs.length - 1;
      runs[idx] = { ...currentRun, status, completedAt: msgCreatedAt };
      currentRun = { ...runs[idx]! };
    }
  }

  // If the session is currently running, mark the latest run as running (or open one).
  if (input.isRunning) {
    if (runs.length > 0) {
      const idx = runs.length - 1;
      runs[idx] = {
        ...runs[idx]!,
        status: "running",
        completedAt: null,
      };
      currentRun = runs[idx]!;
    } else {
      currentRun = startRun(
        toVonMessageId(`msg_${input.session.id}_active`),
        parseVonDateTimeUtcOrEpoch(input.session.time.busy ?? input.session.time.updated),
      );
      runs[runs.length - 1] = { ...currentRun, status: "running", completedAt: null };
      currentRun = runs[runs.length - 1]!;
    }
  }

  // Render pending inbox items as queued/pending user messages or notices.
  for (const inboxItem of input.inbox ?? []) {
    if (inboxItem.type !== "user") continue;
    const createdAt = parseVonDateTimeUtcOrEpoch(inboxItem.time.created);
    const messageId = toVonMessageId(inboxItem.id);
    turnItems.push({
      ...makeItemBase(inboxItem.id, "pending", null, createdAt, null, createdAt, {
        threadId,
        runId: currentRun?.id ?? null,
        nodeId: currentRun?.rootNodeId ?? null,
        ordinal: itemOrdinal,
      }),
      createdBy: "user",
      creationSource: "web",
      type: "user_message",
      messageId,
      inputIntent: inboxItem.delivery === "queue" ? "queued_turn" : "steer",
      text: inboxItem.payload.text,
      attachments: [],
    });
    itemOrdinal += 1;
  }

  // Pending permission requests.
  for (const perm of input.permissions ?? []) {
    const mapped = mapVonPermissionToTurnItem(
      perm,
      {
        threadId,
        runId: currentRun?.id ?? null,
        nodeId: currentRun?.rootNodeId ?? null,
        ordinal: itemOrdinal,
      },
      input.session.time.updated,
    );
    turnItems.push(mapped.turnItem);
    runtimeRequests.push(mapped.runtimeRequest);
    itemOrdinal += 1;
  }

  // Pending forms (user input requests).
  for (const form of input.forms ?? []) {
    const mapped = mapVonFormToTurnItem(
      form,
      {
        threadId,
        runId: currentRun?.id ?? null,
        nodeId: currentRun?.rootNodeId ?? null,
        ordinal: itemOrdinal,
      },
      input.session.time.updated,
    );
    turnItems.push(mapped.turnItem);
    runtimeRequests.push(mapped.runtimeRequest);
    itemOrdinal += 1;
  }

  // Subagent background jobs.
  for (const job of input.jobs ?? []) {
    const mapped = mapVonJobToSubagent(job, threadId, currentRun?.id ?? null);
    if (mapped !== null) {
      subagents.push(mapped);
    }
  }

  const visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem> = turnItems.map(
    (item, position) => ({
      position: toNonNegativeInt(position),
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    }),
  );

  return {
    thread,
    runs,
    attempts: [],
    nodes,
    subagents,
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests,
    messages,
    plans: [],
    turnItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt: parseVonDateTimeUtcOrEpoch(input.session.time.updated),
  };
}

export interface VonThreadStreamState {
  readonly session: VonSessionInfo;
  readonly isRunning: boolean;
  readonly nextSequence: number;
  readonly nextOrdinal: number;
  readonly nextRunOrdinal: number;
  readonly currentRunId: RunId | null;
  readonly currentNodeId: NodeId | null;
  readonly textBuffers: ReadonlyMap<string, string>;
  readonly reasoningBuffers: ReadonlyMap<string, string>;
  readonly toolParts: ReadonlyMap<string, VonAssistantToolPart>;
  readonly childSessionIds: ReadonlySet<string>;
}

export function createInitialThreadStreamState(
  projection: OrchestrationV2ThreadProjection,
  session: VonSessionInfo,
  isRunning: boolean,
  initialSequence = 0,
): VonThreadStreamState {
  const lastRun = projection.runs[projection.runs.length - 1];
  const childSessionIds = new Set<string>();
  for (const sub of projection.subagents) {
    if (sub.childThreadId !== null) childSessionIds.add(sub.childThreadId);
  }
  const textBuffers = new Map<string, string>();
  const reasoningBuffers = new Map<string, string>();
  for (const item of projection.turnItems) {
    if (item.type === "assistant_message") {
      textBuffers.set(item.id, item.text);
    } else if (item.type === "reasoning") {
      reasoningBuffers.set(item.id, item.text);
    }
  }
  return {
    session,
    isRunning,
    nextSequence: initialSequence,
    nextOrdinal: projection.turnItems.length,
    nextRunOrdinal: projection.runs.length + 1,
    currentRunId: lastRun?.id ?? null,
    currentNodeId: lastRun?.rootNodeId ?? null,
    textBuffers,
    reasoningBuffers,
    toolParts: new Map(),
    childSessionIds,
  };
}

export interface TranslatedEventBatch {
  readonly items: ReadonlyArray<{
    readonly sequence: NonNegativeInt;
    readonly event: OrchestrationV2DomainEvent;
  }>;
  readonly state: VonThreadStreamState;
}

function eventOccurredAt(event: VonSseEvent): DateTime.Utc {
  return parseVonDateTimeUtcOrEpoch(event.created ?? DateTime.toEpochMillis(DateTime.nowUnsafe()));
}

/**
 * Translate one Von SSE event into sequenced `OrchestrationV2DomainEvent` items.
 * Uses `session.execution.*` for run lifecycle and skips unknown events cleanly.
 */
export function translateVonEventToDomainEvents(
  event: VonSseEvent,
  state: VonThreadStreamState,
): TranslatedEventBatch {
  const threadId = toVonThreadId(state.session.id);
  const occurredAt = eventOccurredAt(event);
  const data = event.data;

  let nextSequence = state.nextSequence;
  let nextOrdinal = state.nextOrdinal;
  let nextRunOrdinal = state.nextRunOrdinal;
  let currentRunId = state.currentRunId;
  let currentNodeId = state.currentNodeId;
  let session = state.session;
  let isRunning = state.isRunning;
  const textBuffers = new Map(state.textBuffers);
  const reasoningBuffers = new Map(state.reasoningBuffers);
  const toolParts = new Map(state.toolParts);
  const childSessionIds = new Set(state.childSessionIds);
  const items: Array<{
    readonly sequence: NonNegativeInt;
    readonly event: OrchestrationV2DomainEvent;
  }> = [];

  const push = (domainEvent: OrchestrationV2DomainEvent) => {
    nextSequence += 1;
    items.push({
      sequence: toNonNegativeInt(nextSequence),
      event: domainEvent,
    });
  };

  const baseEvent = (suffix = "") => ({
    id: toVonEventId(suffix.length > 0 ? `${event.id}_${suffix}` : event.id),
    threadId,
    ...(currentRunId !== null ? { runId: currentRunId } : {}),
    ...(currentNodeId !== null ? { nodeId: currentNodeId } : {}),
    driver: VON_PROVIDER_DRIVER_KIND,
    providerInstanceId: VON_PROVIDER_INSTANCE_ID,
    occurredAt,
  });

  const makeActiveCtx = (): TurnItemMapContext => {
    const ordinal = nextOrdinal;
    nextOrdinal += 1;
    return { threadId, runId: currentRunId, nodeId: currentNodeId, ordinal };
  };

  const eventSessionID =
    typeof data.sessionID === "string"
      ? data.sessionID
      : event.type === "form.created" &&
          typeof data.form === "object" &&
          data.form !== null &&
          "sessionID" in data.form &&
          typeof data.form.sessionID === "string"
        ? data.form.sessionID
        : event.type === "experimental.job.updated" &&
            typeof data.info === "object" &&
            data.info !== null &&
            "sessionID" in data.info &&
            typeof data.info.sessionID === "string"
          ? data.info.sessionID
          : undefined;

  if (eventSessionID !== undefined && eventSessionID !== state.session.id) {
    // Allow job updates for known child sessions to flow through as subagent updates.
    if (!(event.type === "experimental.job.updated" && childSessionIds.has(eventSessionID))) {
      return { items: [], state };
    }
  }

  switch (event.type) {
    case "session.renamed": {
      if (typeof data.title === "string") {
        session = {
          ...session,
          title: data.title,
          time: { ...session.time, updated: DateTime.toEpochMillis(occurredAt) },
        };
        push({
          ...baseEvent(),
          type: "thread.metadata-updated",
          payload: mapSessionInfoToAppThread(session, isRunning),
        });
      }
      break;
    }

    case "session.archived": {
      session = {
        ...session,
        time: {
          ...session.time,
          archived: DateTime.toEpochMillis(occurredAt),
          updated: DateTime.toEpochMillis(occurredAt),
        },
      };
      push({
        ...baseEvent(),
        type: "thread.archived",
        payload: mapSessionInfoToAppThread(session, isRunning),
      });
      break;
    }

    case "session.unarchived": {
      const { archived: _archived, ...restTime } = session.time;
      session = {
        ...session,
        time: { ...restTime, updated: DateTime.toEpochMillis(occurredAt) },
      };
      push({
        ...baseEvent(),
        type: "thread.unarchived",
        payload: mapSessionInfoToAppThread(session, isRunning),
      });
      break;
    }

    case "session.deleted": {
      const deletedThread = {
        ...mapSessionInfoToAppThread(session, false),
        deletedAt: occurredAt,
      };
      isRunning = false;
      push({
        ...baseEvent(),
        type: "thread.deleted",
        payload: deletedThread,
      });
      break;
    }

    case "session.viewed": {
      const idle = typeof data.idle === "number" ? data.idle : DateTime.toEpochMillis(occurredAt);
      const viewedAt = parseVonDateTimeUtcOrEpoch(idle);
      session = { ...session, time: { ...session.time, viewed: idle } };
      push({
        ...baseEvent(),
        type: "thread.visit-recorded",
        payload: { lastVisitedAt: viewedAt },
      });
      break;
    }

    case "session.model.selected": {
      const model = data.model as VonModelRef | undefined;
      if (model) {
        session = {
          ...session,
          model,
          time: { ...session.time, updated: DateTime.toEpochMillis(occurredAt) },
        };
        push({
          ...baseEvent(),
          type: "thread.model-selection-updated",
          payload: mapSessionInfoToAppThread(session, isRunning),
        });
      }
      break;
    }

    case "session.agent.selected": {
      if (typeof data.agent === "string") {
        session = {
          ...session,
          agent: data.agent,
          time: { ...session.time, updated: DateTime.toEpochMillis(occurredAt) },
        };
        push({
          ...baseEvent(),
          type: "thread.interaction-mode-updated",
          payload: mapSessionInfoToAppThread(session, isRunning),
        });
      }
      break;
    }

    case "session.execution.started": {
      isRunning = true;
      const runId = toVonRunId(`run_${session.id}_${nextRunOrdinal}`);
      const nodeId = toVonNodeId(`node_${runId}`);
      currentRunId = runId;
      currentNodeId = nodeId;
      nextRunOrdinal += 1;
      session = {
        ...session,
        time: {
          ...session.time,
          busy: DateTime.toEpochMillis(occurredAt),
          updated: DateTime.toEpochMillis(occurredAt),
        },
      };
      push({
        ...baseEvent(),
        type: "run.created",
        payload: {
          id: runId,
          threadId,
          ordinal: toPositiveInt(nextRunOrdinal - 1),
          providerInstanceId: VON_PROVIDER_INSTANCE_ID,
          modelSelection: mapVonModelSelection(session.model),
          providerThreadId: toVonProviderThreadId(session.id),
          userMessageId: toVonMessageId(`msg_${runId}`),
          rootNodeId: nodeId,
          activeAttemptId: null,
          status: "running",
          requestedAt: occurredAt,
          startedAt: occurredAt,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      });
      break;
    }

    case "session.execution.succeeded":
    case "session.execution.failed":
    case "session.execution.interrupted": {
      isRunning = false;
      const outcome: NonNullable<VonSessionInfo["outcome"]> =
        event.type === "session.execution.succeeded"
          ? "succeeded"
          : event.type === "session.execution.failed"
            ? "failed"
            : "interrupted";
      const runStatus: OrchestrationV2Run["status"] =
        outcome === "succeeded" ? "completed" : outcome === "failed" ? "failed" : "interrupted";
      session = {
        ...session,
        outcome,
        time: {
          ...session.time,
          idle: DateTime.toEpochMillis(occurredAt),
          updated: DateTime.toEpochMillis(occurredAt),
        },
      };
      if (currentRunId !== null) {
        push({
          ...baseEvent("run"),
          type: "run.updated",
          payload: {
            id: currentRunId,
            threadId,
            ordinal: toPositiveInt(Math.max(1, nextRunOrdinal - 1)),
            providerInstanceId: VON_PROVIDER_INSTANCE_ID,
            modelSelection: mapVonModelSelection(session.model),
            providerThreadId: toVonProviderThreadId(session.id),
            userMessageId: toVonMessageId(`msg_${currentRunId}`),
            rootNodeId: currentNodeId,
            activeAttemptId: null,
            status: runStatus,
            requestedAt: parseVonDateTimeUtcOrEpoch(
              session.time.busy ?? DateTime.toEpochMillis(occurredAt),
            ),
            startedAt: parseVonDateTimeUtcOrEpoch(
              session.time.busy ?? DateTime.toEpochMillis(occurredAt),
            ),
            completedAt: occurredAt,
            checkpointId: null,
            contextHandoffId: null,
          },
        });
      }
      if (
        event.type === "session.execution.failed" &&
        data.error &&
        typeof data.error === "object"
      ) {
        const err = data.error as VonStructuredError;
        push({
          ...baseEvent("err"),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              `${event.id}:error`,
              "failed",
              err.type || "Error",
              occurredAt,
              occurredAt,
              occurredAt,
              makeActiveCtx(),
            ),
            type: "error",
            failure: mapStructuredError(err),
          },
        });
      }
      break;
    }

    case "session.retry.scheduled": {
      if (data.error && typeof data.error === "object") {
        const err = data.error as VonStructuredError;
        const attempt =
          typeof data.attempt === "number" ? toPositiveInt(data.attempt) : toPositiveInt(1);
        const at = typeof data.at === "number" ? data.at : DateTime.toEpochMillis(occurredAt);
        push({
          ...baseEvent(),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              `${String(data.assistantMessageID ?? event.id)}:retry`,
              "waiting",
              "Retrying",
              occurredAt,
              null,
              occurredAt,
              makeActiveCtx(),
            ),
            type: "error",
            failure: mapStructuredError(err),
            retry: {
              attempt,
              maxAttempts: null,
              retryDelayMs: toNonNegativeInt(Math.max(0, at - DateTime.toEpochMillis(occurredAt))),
            },
          },
        });
      }
      break;
    }

    case "session.inbox.enqueued": {
      const inboxID = typeof data.inboxID === "string" ? data.inboxID : undefined;
      const item = data.item as
        | {
            readonly type?: string;
            readonly delivery?: string;
            readonly payload?: { readonly text?: string };
          }
        | undefined;
      if (inboxID && item?.type === "user" && typeof item.payload?.text === "string") {
        push({
          ...baseEvent(),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              inboxID,
              "pending",
              null,
              occurredAt,
              null,
              occurredAt,
              makeActiveCtx(),
            ),
            createdBy: "user",
            creationSource: "web",
            type: "user_message",
            messageId: toVonMessageId(inboxID),
            inputIntent: item.delivery === "queue" ? "queued_turn" : "steer",
            text: item.payload.text,
            attachments: [],
          },
        });
      }
      break;
    }

    case "session.inbox.delivered": {
      const inboxID = typeof data.inboxID === "string" ? data.inboxID : undefined;
      if (inboxID) {
        push({
          ...baseEvent(),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              inboxID,
              "completed",
              null,
              occurredAt,
              occurredAt,
              occurredAt,
              makeActiveCtx(),
            ),
            createdBy: "user",
            creationSource: "web",
            type: "user_message",
            messageId: toVonMessageId(inboxID),
            inputIntent: "turn_start",
            text: "",
            attachments: [],
          },
        });
      }
      break;
    }

    case "session.text.started":
    case "session.text.delta":
    case "session.text.ended": {
      const assistantMessageID =
        typeof data.assistantMessageID === "string" ? data.assistantMessageID : undefined;
      const ordinal = typeof data.ordinal === "number" ? data.ordinal : 0;
      if (!assistantMessageID) break;
      const itemId = `${assistantMessageID}:text:${ordinal}`;
      const prevText = textBuffers.get(itemId) ?? "";
      const nextText =
        event.type === "session.text.ended" && typeof data.text === "string"
          ? data.text
          : event.type === "session.text.delta" && typeof data.delta === "string"
            ? prevText + data.delta
            : prevText;
      textBuffers.set(itemId, nextText);
      const streaming = event.type !== "session.text.ended";
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: {
          ...makeItemBase(
            itemId,
            streaming ? "running" : "completed",
            null,
            occurredAt,
            streaming ? null : occurredAt,
            occurredAt,
            makeActiveCtx(),
          ),
          type: "assistant_message",
          messageId: toVonMessageId(assistantMessageID),
          text: nextText,
          streaming,
        },
      });
      break;
    }

    case "session.reasoning.started":
    case "session.reasoning.delta":
    case "session.reasoning.ended": {
      const assistantMessageID =
        typeof data.assistantMessageID === "string" ? data.assistantMessageID : undefined;
      const ordinal = typeof data.ordinal === "number" ? data.ordinal : 0;
      if (!assistantMessageID) break;
      const itemId = `${assistantMessageID}:reasoning:${ordinal}`;
      const prevText = reasoningBuffers.get(itemId) ?? "";
      const nextText =
        event.type === "session.reasoning.ended" && typeof data.text === "string"
          ? data.text
          : event.type === "session.reasoning.delta" && typeof data.delta === "string"
            ? prevText + data.delta
            : prevText;
      reasoningBuffers.set(itemId, nextText);
      const streaming = event.type !== "session.reasoning.ended";
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: {
          ...makeItemBase(
            itemId,
            streaming ? "running" : "completed",
            "Thinking",
            occurredAt,
            streaming ? null : occurredAt,
            occurredAt,
            makeActiveCtx(),
          ),
          type: "reasoning",
          text: nextText,
          streaming,
        },
      });
      break;
    }

    case "session.tool.input.started":
    case "session.tool.input.delta":
    case "session.tool.input.ended":
    case "session.tool.called":
    case "session.tool.progress":
    case "session.tool.success":
    case "session.tool.failed": {
      const assistantMessageID =
        typeof data.assistantMessageID === "string" ? data.assistantMessageID : undefined;
      const toolId = typeof data.id === "string" ? data.id : undefined;
      if (!assistantMessageID || !toolId) break;
      const key = `${assistantMessageID}:tool:${toolId}`;
      const existing = toolParts.get(key);
      const nowMs = DateTime.toEpochMillis(occurredAt);
      let updated: VonAssistantToolPart;

      if (event.type === "session.tool.input.started") {
        updated = {
          type: "tool",
          id: toolId,
          name: typeof data.name === "string" ? data.name : (existing?.name ?? "tool"),
          state: { status: "streaming", input: "" },
          time: { created: existing?.time.created ?? nowMs },
        };
      } else if (event.type === "session.tool.input.delta") {
        const prevInput = existing?.state.status === "streaming" ? existing.state.input : "";
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: {
            status: "streaming",
            input: prevInput + (typeof data.delta === "string" ? data.delta : ""),
          },
          time: { created: existing?.time.created ?? nowMs },
        };
      } else if (event.type === "session.tool.input.ended") {
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: { status: "streaming", input: typeof data.text === "string" ? data.text : "" },
          time: { created: existing?.time.created ?? nowMs },
        };
      } else if (event.type === "session.tool.called") {
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: {
            status: "running",
            input: (typeof data.input === "object" && data.input !== null
              ? data.input
              : {}) as Record<string, unknown>,
            metadata: existing?.state.status === "running" ? existing.state.metadata : {},
          },
          time: { created: existing?.time.created ?? nowMs, ran: nowMs },
        };
      } else if (event.type === "session.tool.progress") {
        const prevInput =
          existing && existing.state.status !== "streaming" ? existing.state.input : {};
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: {
            status: "running",
            input: prevInput,
            metadata: (typeof data.metadata === "object" && data.metadata !== null
              ? data.metadata
              : {}) as Record<string, unknown>,
          },
          time: { created: existing?.time.created ?? nowMs, ran: existing?.time.ran ?? nowMs },
        };
      } else if (event.type === "session.tool.success") {
        const prevInput =
          existing && existing.state.status !== "streaming" ? existing.state.input : {};
        const metadata =
          typeof data.metadata === "object" && data.metadata !== null
            ? (data.metadata as Record<string, unknown>)
            : undefined;
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: {
            status: "completed",
            input: prevInput,
            content: Array.isArray(data.content)
              ? (data.content as ReadonlyArray<VonToolContentPart>)
              : [],
            ...(metadata !== undefined ? { metadata } : {}),
          },
          time: {
            created: existing?.time.created ?? nowMs,
            ran: existing?.time.ran ?? nowMs,
            completed: nowMs,
          },
        };
      } else {
        const prevInput =
          existing && existing.state.status !== "streaming" ? existing.state.input : {};
        const content = Array.isArray(data.content)
          ? (data.content as ReadonlyArray<VonToolContentPart>)
          : undefined;
        const metadata =
          typeof data.metadata === "object" && data.metadata !== null
            ? (data.metadata as Record<string, unknown>)
            : undefined;
        updated = {
          type: "tool",
          id: toolId,
          name: existing?.name ?? "tool",
          state: {
            status: "error",
            input: prevInput,
            error: (data.error as VonStructuredError | undefined) ?? {
              type: "error",
              message: mFallback(msg("Tool failed")),
            },
            ...(content !== undefined ? { content } : {}),
            ...(metadata !== undefined ? { metadata } : {}),
          },
          time: {
            created: existing?.time.created ?? nowMs,
            ran: existing?.time.ran ?? nowMs,
            completed: nowMs,
          },
        };
      }

      toolParts.set(key, updated);
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: mapVonToolToTurnItem(updated, assistantMessageID, makeActiveCtx()),
      });
      break;
    }

    case "session.shell.started":
    case "session.shell.ended": {
      const shell = data.shell as
        | {
            readonly id?: string;
            readonly command?: string;
            readonly status?: string;
            readonly exit?: number;
          }
        | undefined;
      if (!shell?.id) break;
      const output = data.output as { readonly text?: string; readonly data?: string } | undefined;
      const status: OrchestrationV2TurnItemStatus =
        event.type === "session.shell.started"
          ? "running"
          : shell.exit !== undefined && shell.exit !== 0
            ? "failed"
            : "completed";
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: {
          ...makeItemBase(
            `shell:${shell.id}`,
            status,
            shell.command ?? "shell",
            occurredAt,
            event.type === "session.shell.ended" ? occurredAt : null,
            occurredAt,
            makeActiveCtx(),
          ),
          type: "command_execution",
          input: shell.command ?? "",
          ...(output?.text !== undefined
            ? { output: output.text }
            : output?.data !== undefined
              ? { output: output.data }
              : {}),
          ...(status === "failed" ? { outputIndicatesFailure: true } : {}),
          ...(shell.exit !== undefined ? { exitCode: Math.trunc(shell.exit) } : {}),
        },
      });
      break;
    }

    case "session.compaction.started": {
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: {
          ...makeItemBase(
            event.id,
            "running",
            "Compacting context",
            occurredAt,
            null,
            occurredAt,
            makeActiveCtx(),
          ),
          type: "compaction",
          driver: VON_PROVIDER_DRIVER_KIND,
        },
      });
      break;
    }

    case "session.compaction.ended": {
      push({
        ...baseEvent(),
        type: "turn-item.updated",
        payload: {
          ...makeItemBase(
            event.id,
            "completed",
            "Context compacted",
            occurredAt,
            occurredAt,
            occurredAt,
            makeActiveCtx(),
          ),
          type: "compaction",
          driver: VON_PROVIDER_DRIVER_KIND,
          ...(typeof data.text === "string" && data.text.length > 0 ? { summary: data.text } : {}),
        },
      });
      break;
    }

    case "session.compaction.failed": {
      if (data.error && typeof data.error === "object") {
        push({
          ...baseEvent(),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              event.id,
              "failed",
              "Compaction failed",
              occurredAt,
              occurredAt,
              occurredAt,
              makeActiveCtx(),
            ),
            type: "error",
            failure: mapStructuredError(data.error as VonStructuredError),
          },
        });
      }
      break;
    }

    case "session.synthetic": {
      if (typeof data.text === "string") {
        push({
          ...baseEvent(),
          type: "turn-item.updated",
          payload: {
            ...makeItemBase(
              event.id,
              "completed",
              typeof data.description === "string" ? data.description : null,
              occurredAt,
              occurredAt,
              occurredAt,
              makeActiveCtx(),
            ),
            type: "system_notice",
            message: typeof data.description === "string" ? data.description : data.text,
            level: "info",
          },
        });
      }
      break;
    }

    case "permission.asked": {
      const req = data as unknown as VonPermissionRequest;
      if (typeof req.id === "string" && typeof req.action === "string") {
        const mapped = mapVonPermissionToTurnItem(
          req,
          makeActiveCtx(),
          DateTime.toEpochMillis(occurredAt),
        );
        push({
          ...baseEvent("req"),
          type: "runtime-request.updated",
          payload: mapped.runtimeRequest,
        });
        push({
          ...baseEvent("item"),
          type: "turn-item.updated",
          payload: mapped.turnItem,
        });
      }
      break;
    }

    case "permission.replied": {
      if (typeof data.requestID === "string") {
        const reply = data.reply;
        const decision =
          reply === "once" ? "accept" : reply === "always" ? "acceptAlways" : "decline";
        push({
          ...baseEvent(),
          type: "runtime-request.updated",
          payload: {
            id: toVonRuntimeRequestId(data.requestID),
            nodeId: currentNodeId ?? toVonNodeId(`perm_${data.requestID}`),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "permission",
            status: "resolved",
            responseCapability: { type: "message" },
            createdAt: occurredAt,
            resolvedAt: occurredAt,
            decision,
          },
        });
      }
      break;
    }

    case "form.created": {
      const form = data.form as VonFormInfo | undefined;
      if (form && typeof form.id === "string" && Array.isArray(form.fields)) {
        const mapped = mapVonFormToTurnItem(
          form,
          makeActiveCtx(),
          DateTime.toEpochMillis(occurredAt),
        );
        push({
          ...baseEvent("req"),
          type: "runtime-request.updated",
          payload: mapped.runtimeRequest,
        });
        push({
          ...baseEvent("item"),
          type: "turn-item.updated",
          payload: mapped.turnItem,
        });
      }
      break;
    }

    case "form.replied":
    case "form.cancelled": {
      if (typeof data.id === "string") {
        push({
          ...baseEvent(),
          type: "runtime-request.updated",
          payload: {
            id: toVonRuntimeRequestId(data.id),
            nodeId: currentNodeId ?? toVonNodeId(`form_${data.id}`),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input",
            status: event.type === "form.replied" ? "resolved" : "cancelled",
            responseCapability: { type: "message" },
            createdAt: occurredAt,
            resolvedAt: occurredAt,
          },
        });
      }
      break;
    }

    case "experimental.job.updated": {
      const info = data.info as VonJobInfo | undefined;
      if (info && info.kind === "subagent") {
        if (info.childSessionID) childSessionIds.add(info.childSessionID);
        const mapped = mapVonJobToSubagent(info, threadId, currentRunId);
        if (mapped !== null) {
          push({
            ...baseEvent(),
            type: "subagent.updated",
            payload: mapped,
          });
        }
      }
      break;
    }

    default:
      // Unknown events and deprecated session.status/session.idle are ignored.
      break;
  }

  return {
    items,
    state: {
      session,
      isRunning,
      nextSequence,
      nextOrdinal,
      nextRunOrdinal,
      currentRunId,
      currentNodeId,
      textBuffers,
      reasoningBuffers,
      toolParts,
      childSessionIds,
    },
  };
}
