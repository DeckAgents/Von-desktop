// @effect-diagnostics extendsNativeError:off
// Core types mirroring D:\Opencode\packages\ai & packages\core\src\session\

export type AIErrorReason =
  | {
      readonly _tag: "RateLimit";
      readonly message: string;
      readonly retryAfterMs?: number | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "QuotaExceeded";
      readonly message: string;
      readonly retryAfterMs?: number | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "Provider";
      readonly message: string;
      readonly problem?: "incomplete-stream" | "other" | undefined;
      readonly retryAfterMs?: number | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "Network";
      readonly message: string;
      readonly code?: string | undefined;
      readonly operation?: "connect" | "read" | undefined;
      readonly delivery?: "not-sent" | "unknown" | undefined;
      readonly recovery?: "retry-full" | "rotate-and-retry-full" | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "Timeout";
      readonly message: string;
      readonly operation?: "connect" | "read" | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "ContextOverflow";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "PayloadTooLarge";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "MediaLimit";
      readonly message: string;
      readonly body?: string | undefined;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "InvalidReasoning";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "ContentFilter";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "Auth";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    }
  | {
      readonly _tag: "NotConnected";
      readonly message: string;
      readonly http?:
        | { readonly status: number; readonly headers: Record<string, string> }
        | undefined;
    };

export class AIError extends Error {
  readonly _tag = "AIError" as const;
  readonly reason: AIErrorReason;

  constructor(input: { readonly reason: AIErrorReason }) {
    super(input.reason.message);
    this.name = "AIError";
    this.reason = input.reason;
  }

  get isRetryable(): boolean {
    if (
      this.reason._tag === "ContentFilter" ||
      this.reason._tag === "Auth" ||
      this.reason._tag === "NotConnected" ||
      this.reason._tag === "QuotaExceeded" ||
      this.reason._tag === "ContextOverflow" ||
      this.reason._tag === "PayloadTooLarge" ||
      this.reason._tag === "MediaLimit" ||
      this.reason._tag === "InvalidReasoning"
    ) {
      return false;
    }
    const hint = this.reason.http?.headers["x-should-retry"];
    if (hint === "true") return true;
    if (hint === "false") return false;
    if (
      this.reason._tag === "RateLimit" ||
      this.reason._tag === "Timeout" ||
      this.reason._tag === "Network"
    ) {
      return true;
    }
    const status = this.reason.http?.status;
    if (status !== undefined) {
      return status === 408 || status === 409 || status === 429 || status >= 500;
    }
    return this.reason.problem === "incomplete-stream";
  }
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens?: number | undefined;
  readonly cacheReadInputTokens?: number | undefined;
  readonly cacheWriteInputTokens?: number | undefined;
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    ...(a.reasoningTokens !== undefined || b.reasoningTokens !== undefined
      ? { reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0) }
      : {}),
    ...(a.cacheReadInputTokens !== undefined || b.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: (a.cacheReadInputTokens ?? 0) + (b.cacheReadInputTokens ?? 0) }
      : {}),
    ...(a.cacheWriteInputTokens !== undefined || b.cacheWriteInputTokens !== undefined
      ? { cacheWriteInputTokens: (a.cacheWriteInputTokens ?? 0) + (b.cacheWriteInputTokens ?? 0) }
      : {}),
  };
}

export type FinishReason = "stop" | "tool-calls" | "length" | "content-filter" | "unknown";

export interface LoopAttachment {
  readonly type: "image" | "pdf" | "text";
  readonly name: string;
  readonly mimeType: string;
  readonly dataUrl?: string | undefined;
  readonly textContent?: string | undefined;
  readonly filePath?: string | undefined;
}

export interface TodoItem {
  readonly id: string;
  readonly content: string;
  readonly status: "pending" | "in_progress" | "completed" | "cancelled";
}

export interface QuestionOption {
  readonly label: string;
  readonly description: string;
}

export interface QuestionPrompt {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: ReadonlyArray<QuestionOption>;
  readonly multiSelect?: boolean | undefined;
  readonly allowCustomAnswer?: boolean | undefined;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly rawInput?: string | undefined;
  readonly providerExecuted?: boolean | undefined;
}

export type MessagePart =
  | { readonly type: "text"; text: string }
  | { readonly type: "reasoning"; text: string; readonly signature?: string | undefined }
  | {
      readonly type: "tool";
      readonly id: string;
      readonly name: string;
      readonly input: Record<string, unknown>;
      output?: string | undefined;
      error?: string | undefined;
      metadata?: Record<string, unknown> | undefined;
      status: "streaming" | "running" | "success" | "failed";
    };

export type LoopMessage =
  | {
      readonly role: "user";
      readonly id: string;
      readonly text: string;
      readonly attachments?: ReadonlyArray<LoopAttachment> | undefined;
    }
  | {
      readonly role: "assistant";
      readonly id: string;
      readonly content: Array<MessagePart>;
      readonly finish?: FinishReason | undefined;
      readonly usage?: Usage | undefined;
    }
  | {
      readonly role: "synthetic";
      readonly id: string;
      readonly text: string;
      readonly description?: string | undefined;
    };

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export type StreamChunk =
  | { readonly type: "text-delta"; readonly text: string }
  | {
      readonly type: "reasoning-delta";
      readonly text: string;
      readonly signature?: string | undefined;
    }
  | {
      readonly type: "tool-call";
      readonly id: string;
      readonly name: string;
      readonly input: Record<string, unknown>;
      readonly rawInput?: string | undefined;
      readonly providerExecuted?: boolean | undefined;
    }
  | {
      readonly type: "finish";
      readonly finish: FinishReason;
      readonly rawFinish?: string | undefined;
      readonly usage: Usage;
    }
  | { readonly type: "error"; readonly error: AIError };

export interface SessionError {
  readonly type: string;
  readonly message: string;
}

export type ProviderProtocol = "openai-chat" | "anthropic-messages" | "google-gemini";

export interface ModelEndpointConfig {
  readonly protocol: ProviderProtocol;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly model: string;
  readonly headers?: Record<string, string> | undefined;
  readonly contextWindow?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly reasoningEffort?: string | undefined;
}

export interface LLMRequest {
  readonly endpoint: ModelEndpointConfig;
  readonly system: string;
  readonly messages: ReadonlyArray<LoopMessage>;
  readonly tools: ReadonlyArray<ToolDefinition>;
  readonly maxTokens: number;
  readonly signal?: AbortSignal | undefined;
}

export interface LoopCallbacks {
  readonly onTextStart?: (messageId: string) => void;
  readonly onTextDelta?: (messageId: string, delta: string, fullText: string) => void;
  readonly onTextEnd?: (messageId: string, fullText: string) => void;
  readonly onReasoningStart?: (messageId: string) => void;
  readonly onReasoningDelta?: (messageId: string, delta: string, fullText: string) => void;
  readonly onReasoningEnd?: (messageId: string, fullText: string) => void;
  readonly onToolCalled?: (messageId: string, call: ToolCall) => void;
  readonly onToolProgress?: (messageId: string, callId: string, message: string) => void;
  readonly onToolSuccess?: (
    messageId: string,
    callId: string,
    name: string,
    output: string,
    metadata?: Record<string, unknown>,
  ) => void;
  readonly onToolFailed?: (
    messageId: string,
    callId: string,
    name: string,
    error: SessionError,
  ) => void;
  readonly onFileChanged?: (change: {
    readonly path: string;
    readonly operation: "write" | "edit" | "delete" | "move";
    readonly before: string;
    readonly after: string;
    readonly diff: string;
  }) => void;
  readonly onTodosUpdated?: (todos: ReadonlyArray<TodoItem>) => void;
  readonly onPlanUpdated?: (markdown: string) => void;
  readonly onRetryScheduled?: (
    messageId: string,
    attempt: number,
    delayMs: number,
    error: SessionError,
  ) => void;
  readonly onCompactionStarted?: (reason: "auto" | "overflow" | "manual" | "idle") => void;
  readonly onCompactionEnded?: (
    reason: "auto" | "overflow" | "manual" | "idle",
    summary: string,
  ) => void;
  readonly onStepStarted?: (messageId: string, step: number) => void;
  readonly onStepEnded?: (messageId: string, finish: FinishReason, usage: Usage) => void;
  readonly onStepFailed?: (messageId: string, error: SessionError) => void;
  readonly onRequestApproval?: (input: {
    readonly toolName: string;
    readonly resource: string;
    readonly summary: string;
    readonly detail: string;
    readonly pattern?: string | undefined;
  }) => Promise<"allow" | "allow-session" | "decline">;
  readonly onAskQuestions?: (
    questions: ReadonlyArray<QuestionPrompt>,
  ) => Promise<ReadonlyArray<ReadonlyArray<string>> | null>;
}

export const hasVisibleAssistantOutput = (
  message: Extract<LoopMessage, { role: "assistant" }>,
): boolean =>
  message.content.some(
    (part) => part.type === "tool" || (part.type === "text" && part.text.trim() !== ""),
  );
