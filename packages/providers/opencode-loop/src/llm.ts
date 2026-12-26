// @effect-diagnostics nodeBuiltinImport:off effectFnOpportunity:off
// 1:1 port of D:\Opencode\packages\core\src\session\runner\llm.ts with async model-driven
// compaction, ToolRegistry, steer inbox queue draining, usage rollup, and plan-mode output.

import * as NodeCrypto from "node:crypto";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { estimateTokens, generateCompactionSummary, needsAutoCompaction } from "./compaction.ts";
import * as ModelRetry from "./model-retry.ts";
import type { PermissionRule } from "./permission.ts";
import { StepFailedError, StepOutcome, attemptStep } from "./step.ts";
import { CORE_TOOLS, ToolRegistry } from "./tools/registry.ts";
import {
  addUsage,
  hasVisibleAssistantOutput,
  type LoopCallbacks,
  type LoopMessage,
  type ModelEndpointConfig,
  type TodoItem,
  type ToolDefinition,
  type Usage,
} from "./types.ts";

export const MAX_MEDIA_RECOVERIES = 4;

export const MAX_STEPS_PROMPT =
  "This is your last step: tools won't run. Reply with what you did, what's left, and what to do next.";

export const CONTINUE_AFTER_OUTPUT_LIMIT =
  "Your last response hit the output token limit (stop reason: length). Do not apologize, recap, repeat yourself, or over-think. Immediately write the next concrete tool call (one focused file or step at a time) or a concise answer.";

export const CONTINUE_AFTER_EMPTY_RESPONSE =
  "Your previous response had no visible output. Continue and produce a visible response.";

export const DEFAULT_SYSTEM_PROMPT = [
  "You are a skilled software engineering agent running inside Von's built-in OpenCode AI loop.",
  "Use the provided tools to inspect the workspace and make changes directly.",
  "Keep changes clean, minimal, and well-verified. Reply concisely with what you did.",
].join("\n");

export interface RunTurnInput {
  readonly endpoint: ModelEndpointConfig;
  readonly cwd: string;
  readonly threadId?: string | undefined;
  readonly system?: string | undefined;
  readonly history: Array<LoopMessage>;
  readonly tools?: ReadonlyArray<ToolDefinition> | undefined;
  readonly toolRegistry?: ToolRegistry | undefined;
  readonly maxSteps?: number | undefined;
  readonly autoCompact?: boolean | undefined;
  readonly permissionRules: ReadonlyArray<PermissionRule>;
  readonly sessionApprovedTools: Set<string>;
  readonly formatOnWrite?: boolean | undefined;
  readonly sessionId?: string | undefined;
  readonly recordSnapshot?: ((filePath: string) => void) | undefined;
  readonly getTodos?: (() => ReadonlyArray<TodoItem>) | undefined;
  readonly setTodos?: ((todos: ReadonlyArray<TodoItem>) => void) | undefined;
  readonly drainSteerMessages?: (() => ReadonlyArray<LoopMessage>) | undefined;
  readonly callbacks?: LoopCallbacks | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly interruption?: (() => "user" | "shutdown" | undefined) | undefined;
  readonly onCompacted?:
    | ((summary: string, beforeTokens: number, afterTokens: number) => void)
    | undefined;
}

export interface RunTurnResult {
  readonly messages: Array<LoopMessage>;
  readonly steps: number;
  readonly usage: Usage;
  readonly lastAssistantMessage?: Extract<LoopMessage, { role: "assistant" }> | undefined;
}

const createId = (prefix: string) => `${prefix}_${NodeCrypto.randomUUID()}`;
const defaultRegistry = new ToolRegistry(CORE_TOOLS);

/**
 * Compacts conversation history using the active 9Router model with deterministic fallback.
 */
export async function compactLoopHistory(input: {
  readonly endpoint: ModelEndpointConfig;
  readonly system: string;
  readonly history: Array<LoopMessage>;
  readonly reason: "auto" | "overflow" | "manual" | "idle";
  readonly keepLast?: number | undefined;
  readonly callbacks?: LoopCallbacks | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onCompacted?:
    | ((summary: string, beforeTokens: number, afterTokens: number) => void)
    | undefined;
}): Promise<boolean> {
  if (input.history.length < 3 && input.reason !== "manual") return false;
  if (input.history.length === 0) return false;
  const beforeTokens = estimateTokens(input.system, input.history);
  input.callbacks?.onCompactionStarted?.(input.reason);
  const { summary } = await generateCompactionSummary({
    endpoint: input.endpoint,
    messages: input.history,
    signal: input.signal,
  });
  const keepCount = input.keepLast ?? Math.min(2, input.history.length);
  const tail = keepCount > 0 ? input.history.slice(-keepCount) : [];
  input.history.length = 0;
  input.history.push({
    role: "synthetic",
    id: createId("cmp"),
    text: `Previous conversation summary:\n\n${summary}`,
    description: `Compacted (${input.reason})`,
  });
  input.history.push(...tail);
  const afterTokens = estimateTokens(input.system, input.history);
  input.callbacks?.onCompactionEnded?.(input.reason, summary);
  input.onCompacted?.(summary, beforeTokens, afterTokens);
  return true;
}

export const runTurn = Effect.fn("SessionRunnerLLM.runTurn")(function* (input: RunTurnInput) {
  const system =
    input.system ?? `${DEFAULT_SYSTEM_PROMPT}\n\n<env>\nWorking directory: ${input.cwd}\n</env>`;
  const registry = input.toolRegistry ?? defaultRegistry;
  const tools = input.tools ?? registry.getDefinitions();
  const messages = input.history;
  const contextWindow = input.endpoint.contextWindow ?? 128_000;
  // Reasoning models share output tokens between thinking and visible output; 8k truncates large files.
  const maxOutputTokens = input.endpoint.maxOutputTokens ?? 32_768;
  let totalUsage: Usage = { inputTokens: 0, outputTokens: 0 };

  const wrappedCallbacks: LoopCallbacks = {
    ...input.callbacks,
    onStepEnded: (msgId, finish, stepUsage) => {
      totalUsage = addUsage(totalUsage, stepUsage);
      input.callbacks?.onStepEnded?.(msgId, finish, stepUsage);
    },
  };

  const compactHistory = (reason: "auto" | "overflow" | "manual") =>
    Effect.promise(() =>
      compactLoopHistory({
        endpoint: input.endpoint,
        system,
        history: messages,
        reason,
        callbacks: wrappedCallbacks,
        signal: input.signal,
        onCompacted: input.onCompacted,
      }),
    );

  let step = 1;
  let lastAssistantMessage: Extract<LoopMessage, { role: "assistant" }> | undefined;

  while (true) {
    if (input.signal?.aborted || input.interruption?.()) {
      return yield* Effect.fail(
        new StepFailedError({ type: "aborted", message: "Turn interrupted" }),
      );
    }

    // Drain any queued steer messages at each step boundary.
    const steered = input.drainSteerMessages?.() ?? [];
    if (steered.length > 0) {
      messages.push(...steered);
    }

    let assistantMessageID = createId("asst");
    const retryPolicy = yield* ModelRetry.policy;
    let recoverOverflow = true;
    let mediaRecoveries = MAX_MEDIA_RECOVERIES;
    let recoverSignature = true;
    let recoverContinuation = true;

    let stepNeedsContinuation: boolean | undefined;

    while (stepNeedsContinuation === undefined) {
      const estimate = estimateTokens(system, messages);
      if (
        input.autoCompact !== false &&
        needsAutoCompaction(estimate, contextWindow, maxOutputTokens)
      ) {
        const compacted = yield* compactHistory("auto");
        if (compacted) {
          assistantMessageID = createId("asst");
          continue;
        }
      }

      const stepLimitReached = input.maxSteps !== undefined && step >= input.maxSteps;
      const requestMessages: Array<LoopMessage> = stepLimitReached
        ? [
            ...messages,
            {
              role: "synthetic",
              id: createId("syn"),
              text: MAX_STEPS_PROMPT,
            },
          ]
        : [...messages];

      const outcome = yield* attemptStep({
        assistantMessageID,
        step,
        cwd: input.cwd,
        threadId: input.threadId,
        sessionId: input.sessionId,
        toolRegistry: registry,
        permissionRules: input.permissionRules,
        sessionApprovedTools: input.sessionApprovedTools,
        formatOnWrite: input.formatOnWrite,
        recordSnapshot: input.recordSnapshot,
        getTodos: input.getTodos,
        setTodos: input.setTodos,
        lastStep: stepLimitReached,
        recoverContinuation,
        callbacks: wrappedCallbacks,
        interruption: input.interruption,
        request: {
          endpoint: input.endpoint,
          system,
          messages: requestMessages,
          tools: stepLimitReached ? [] : tools,
          maxTokens: Math.min(maxOutputTokens, Math.max(1024, contextWindow - estimate)),
          signal: input.signal,
        },
        retry: (cause, _error, proposed) =>
          retryPolicy({ cause, retry: proposed }).pipe(
            Effect.map((decision) =>
              decision?.retry
                ? { retry: true as const, attempt: decision.attempt, delay: decision.delay }
                : { retry: false as const },
            ),
          ),
        recoverOverflow: Effect.suspend(() =>
          recoverOverflow ? compactHistory("overflow") : Effect.succeed(false),
        ),
        recoverMedia: () => Effect.succeed(mediaRecoveries > 0),
        recoverSignature: Effect.sync(() => {
          if (!recoverSignature) return false;
          recoverSignature = false;
          return true;
        }),
      });

      const resolved = yield* StepOutcome.$match(outcome, {
        Completed: (o) =>
          Effect.sync(() => {
            messages.push(o.message);
            lastAssistantMessage = o.message;
            return o.needsContinuation;
          }),
        // oxlint-disable-next-line deckcode/prefer-effect-fn -- inline StepOutcome match arm
        Retry: (o) =>
          Effect.gen(function* () {
            wrappedCallbacks.onRetryScheduled?.(
              assistantMessageID,
              o.decision.attempt,
              o.decision.delay,
              o.error,
            );
            yield* Effect.sleep(Duration.millis(o.decision.delay));
            if (o.freshAssistant) assistantMessageID = createId("asst");
            return undefined;
          }),
        // oxlint-disable-next-line deckcode/prefer-effect-fn -- inline StepOutcome match arm
        OutputLimit: (o) =>
          Effect.gen(function* () {
            messages.push(o.message);
            lastAssistantMessage = o.message;
            const recent = messages
              .filter(
                (m): m is Extract<LoopMessage, { role: "user" | "assistant" }> =>
                  m.role === "user" || m.role === "assistant",
              )
              .slice(-3);
            const exhausted =
              recent.length === 3 &&
              recent.every((m) => m.role === "assistant" && m.finish === "length");
            if (exhausted) {
              return yield* Effect.fail(
                new StepFailedError({
                  type: "output-limit",
                  message: "Response still truncated after two output token limit continuations",
                }),
              );
            }
            if (o.needsContinuation) return true;
            messages.push({
              role: "synthetic",
              id: createId("syn"),
              text: CONTINUE_AFTER_OUTPUT_LIMIT,
            });
            assistantMessageID = createId("asst");
            return undefined;
          }),
        // oxlint-disable-next-line deckcode/prefer-effect-fn -- inline StepOutcome match arm
        EmptyResponse: (o) =>
          Effect.gen(function* () {
            messages.push(o.message);
            lastAssistantMessage = o.message;
            const recent = messages
              .filter(
                (m): m is Extract<LoopMessage, { role: "user" | "assistant" }> =>
                  m.role === "user" || m.role === "assistant",
              )
              .slice(-3);
            const exhausted =
              recent.length === 3 &&
              recent.every(
                (m) =>
                  m.role === "assistant" &&
                  (m.finish === "stop" || m.finish === "tool-calls") &&
                  !hasVisibleAssistantOutput(m),
              );
            if (exhausted) {
              return yield* Effect.fail(
                new StepFailedError({
                  type: "empty-response",
                  message: "Response remained empty after two continuations",
                }),
              );
            }
            messages.push({
              role: "synthetic",
              id: createId("syn"),
              text: CONTINUE_AFTER_EMPTY_RESPONSE,
            });
            assistantMessageID = createId("asst");
            return undefined;
          }),
        Compacted: () =>
          Effect.sync(() => {
            recoverOverflow = false;
            assistantMessageID = createId("asst");
            return undefined;
          }),
        TrimMedia: () =>
          Effect.sync(() => {
            mediaRecoveries--;
            return undefined;
          }),
        RequireSignature: () =>
          Effect.sync(() => {
            recoverSignature = false;
            return undefined;
          }),
        RecoverFull: () =>
          Effect.sync(() => {
            recoverContinuation = false;
            return undefined;
          }),
      });

      if (resolved !== undefined) {
        stepNeedsContinuation = resolved;
      }
    }

    if (!stepNeedsContinuation) {
      return {
        messages,
        steps: step,
        usage: totalUsage,
        lastAssistantMessage,
      } satisfies RunTurnResult;
    }
    step++;
  }
});
