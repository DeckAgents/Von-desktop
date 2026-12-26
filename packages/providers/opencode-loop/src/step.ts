// @effect-diagnostics extendsNativeError:off abortControllerInEffect:off effectFnOpportunity:off globalJsonInEffect:off
// 1:1 port of D:\Opencode\packages\core\src\session\runner\step.ts upgraded with ToolRegistry,
// pattern-aware permissions, snapshots, formatters, todos, questions, and live progress hooks.

import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import { runFormatterForFile } from "./config/formatter.ts";
import {
  PermissionCancelledError,
  PermissionDeclinedError,
  evaluatePermission,
  extractPermissionResource,
  type InteractionError,
  type PermissionRule,
} from "./permission.ts";
import { streamLLM } from "./stream-client.ts";
import { normalizePathKey, ToolError, truncateToolOutput } from "./tools/common.ts";
import { extractPatchTargetPaths } from "./tools/patch.ts";
import { CORE_TOOLS, ToolRegistry } from "./tools/registry.ts";
import {
  AIError,
  hasVisibleAssistantOutput,
  type FinishReason,
  type LLMRequest,
  type LoopCallbacks,
  type LoopMessage,
  type MessagePart,
  type SessionError,
  type TodoItem,
  type ToolCall,
  type Usage,
} from "./types.ts";

export type StepRetryDecision = {
  readonly retry: true;
  readonly attempt: number;
  readonly delay: number;
};

export type StepOutcome = Data.TaggedEnum<{
  Completed: {
    readonly needsContinuation: boolean;
    readonly message: Extract<LoopMessage, { role: "assistant" }>;
  };
  Retry: {
    readonly error: SessionError;
    readonly decision: StepRetryDecision;
    readonly freshAssistant?: boolean;
  };
  RecoverFull: {};
  Compacted: {};
  TrimMedia: {};
  RequireSignature: {};
  OutputLimit: {
    readonly needsContinuation: boolean;
    readonly message: Extract<LoopMessage, { role: "assistant" }>;
  };
  EmptyResponse: { readonly message: Extract<LoopMessage, { role: "assistant" }> };
}>;
export const StepOutcome = Data.taggedEnum<StepOutcome>();

export class StepFailedError extends Error {
  readonly _tag = "StepFailedError" as const;
  readonly error: SessionError;
  constructor(error: SessionError) {
    super(error.message);
    this.name = "StepFailedError";
    this.error = error;
  }
}

const COOPERATIVE_STOP = "5 seconds";
const TOOLS_INTERRUPTED: SessionError = { type: "aborted", message: "Tool execution interrupted" };
const RESULT_MISSING: SessionError = {
  type: "tool.result-missing",
  message: "Provider did not return a tool result",
};
const fallbackRegistry = new ToolRegistry(CORE_TOOLS);

export const isInterruptedStream = (failure: AIError): boolean => {
  if (failure.reason._tag === "Provider") return failure.reason.problem === "incomplete-stream";
  if (failure.reason._tag === "Network" || failure.reason._tag === "Timeout") {
    return failure.reason.operation === "read";
  }
  return false;
};

export const makeCancel = () => {
  let listeners = 0;
  let cancelled = false;
  const gate = Deferred.makeUnsafe<void>();
  return {
    effect: Effect.suspend(() => {
      if (cancelled) return Effect.void;
      listeners++;
      return Deferred.await(gate).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            listeners--;
          }),
        ),
      );
    }),
    trigger: () => {
      cancelled = true;
      if (listeners === 0) return false;
      Deferred.doneUnsafe(gate, Exit.void);
      return true;
    },
  };
};

export interface StepAttemptInput {
  readonly assistantMessageID: string;
  readonly step: number;
  readonly request: LLMRequest;
  readonly cwd: string;
  readonly threadId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly toolRegistry?: ToolRegistry | undefined;
  readonly permissionRules: ReadonlyArray<PermissionRule>;
  readonly sessionApprovedTools: Set<string>;
  readonly formatOnWrite?: boolean | undefined;
  readonly recordSnapshot?: ((filePath: string) => void) | undefined;
  readonly getTodos?: (() => ReadonlyArray<TodoItem>) | undefined;
  readonly setTodos?: ((todos: ReadonlyArray<TodoItem>) => void) | undefined;
  readonly lastStep?: boolean | undefined;
  readonly endsTurnTool?: string | undefined;
  readonly recoverContinuation: boolean;
  readonly retry: (
    cause: AIError,
    error: SessionError,
    proposed: boolean,
  ) => Effect.Effect<{ readonly retry: false } | StepRetryDecision>;
  readonly recoverOverflow: Effect.Effect<boolean>;
  readonly recoverMedia?: ((failure: AIError) => Effect.Effect<boolean>) | undefined;
  readonly recoverSignature: Effect.Effect<boolean>;
  readonly callbacks?: LoopCallbacks | undefined;
  readonly interruption?: (() => "user" | "shutdown" | undefined) | undefined;
}

const extractMutatedFilePaths = (cwd: string, call: ToolCall): ReadonlyArray<string> => {
  const keys = new Set<string>();
  if (call.name === "write" || call.name === "edit") {
    const raw = call.input["file_path"] ?? call.input["path"] ?? call.input["filePath"];
    if (typeof raw === "string" && raw.trim().length > 0) {
      keys.add(normalizePathKey(cwd, raw.trim()));
    }
  } else if (call.name === "patch") {
    const rawPatch = call.input["patch"] ?? call.input["patchText"];
    if (typeof rawPatch === "string" && rawPatch.trim().length > 0) {
      for (const target of extractPatchTargetPaths(rawPatch)) {
        if (target.trim().length > 0) {
          keys.add(normalizePathKey(cwd, target.trim()));
        }
      }
    }
  }
  return Array.from(keys).sort();
};

const awaitLocksInterruptibly = (
  prevLocks: ReadonlyArray<Promise<void>>,
  signal: AbortSignal,
): Promise<boolean> => {
  if (prevLocks.length === 0) return Promise.resolve(!signal.aborted);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (acquired: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(acquired);
    };
    const onAbort = () => finish(false);
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.all(prevLocks).then(
      () => finish(!signal.aborted),
      () => finish(!signal.aborted),
    );
  });
};

const toSessionError = (err: unknown): SessionError => {
  if (err instanceof AIError) {
    return { type: err.reason._tag.toLowerCase(), message: err.message };
  }
  if (err instanceof ToolError) {
    return { type: "tool.error", message: err.message };
  }
  if (err instanceof Error) {
    return { type: "error", message: err.message };
  }
  return { type: "error", message: String(err) };
};

export const attemptStep = Effect.fn("SessionStep.attempt")(function* (input: StepAttemptInput) {
  const callbacks = input.callbacks;
  const registry = input.toolRegistry ?? fallbackRegistry;
  const parts: Array<MessagePart> = [];
  let textPartIndex: number | undefined;
  let reasoningPartIndex: number | undefined;
  let fullText = "";
  let fullReasoning = "";
  let outputStarted = false;
  let endsTurn = false;
  let finish: { finish: FinishReason; rawFinish?: string | undefined; usage: Usage } | undefined;
  let streamError: AIError | undefined;
  const toolParts = new Map<string, Extract<MessagePart, { type: "tool" }>>();
  const fileLocks = new Map<string, Promise<void>>();
  const mutatedFiles = new Map<string, string>();

  const toolRuns: Array<{
    readonly call: ToolCall;
    readonly abortController: AbortController;
    readonly cancel: ReturnType<typeof makeCancel>;
    readonly fiber: Fiber.Fiber<void, InteractionError>;
  }> = [];

  const interruptTools = Effect.suspend(() => {
    for (const run of toolRuns) run.abortController.abort();
    return Fiber.interruptAll(toolRuns.map((run) => run.fiber));
  });

  const stopTools = Effect.suspend(() => {
    const user = input.interruption?.() === "user";
    const immediate = toolRuns.flatMap((run) => {
      if (user && run.cancel.trigger()) {
        run.abortController.abort();
        return [];
      }
      run.abortController.abort();
      return [run.fiber];
    });
    return Fiber.interruptAll(immediate).pipe(
      Effect.andThen(
        Fiber.awaitAll(toolRuns.map((run) => run.fiber)).pipe(
          Effect.timeoutOption(COOPERATIVE_STOP),
        ),
      ),
      Effect.flatMap((settled) => (Option.isSome(settled) ? Effect.void : interruptTools)),
    );
  });

  const executeToolCall = Effect.fnUntraced(function* (
    call: ToolCall,
    abortController: AbortController,
  ) {
    const jsonParseError = call.input["_jsonParseError"];
    if (typeof jsonParseError === "string" && jsonParseError.length > 0) {
      return yield* Effect.fail(
        new ToolError(
          `Tool call JSON arguments were malformed or truncated (${jsonParseError}). Retry with valid JSON (for large files, use write with mode='append' or edit with edits[]).`,
        ),
      );
    }
    if (input.lastStep && call.name !== input.endsTurnTool) {
      return yield* Effect.fail(new ToolError("Tools are disabled on the last step."));
    }
    const resource = extractPermissionResource(call.name, call.input);
    const decision = evaluatePermission(
      call.name,
      input.permissionRules,
      input.sessionApprovedTools,
      resource,
    );
    if (decision === "deny") {
      return yield* Effect.fail(
        new ToolError(`Permission denied for tool "${call.name}" (${resource}).`),
      );
    }
    if (decision === "ask") {
      if (!callbacks?.onRequestApproval) {
        return yield* Effect.fail(
          new PermissionDeclinedError(`Approval required for tool ${call.name}`),
        );
      }
      const answer = yield* Effect.tryPromise({
        try: () =>
          callbacks.onRequestApproval!({
            toolName: call.name,
            resource,
            summary:
              resource && resource !== "*"
                ? `Run ${call.name}: ${resource.slice(0, 120)}`
                : `Run ${call.name}`,
            detail: JSON.stringify(call.input, null, 2).slice(0, 2000),
            pattern: resource !== "*" ? resource : undefined,
          }),
        catch: () => new PermissionCancelledError(),
      });
      if (answer === "decline") {
        return yield* Effect.fail(new PermissionDeclinedError("The user declined this tool call"));
      }
      if (answer === "allow-session") {
        input.sessionApprovedTools.add(call.name);
        if (resource !== "*") {
          input.sessionApprovedTools.add(`${call.name}:${resource}`);
        }
      }
    }

    const toolReg = registry.get(call.name);
    if (toolReg?.endsTurn) endsTurn = true;

    return yield* Effect.tryPromise({
      try: () =>
        registry.execute(call.name, call.input, {
          cwd: input.cwd,
          threadId: input.threadId,
          sessionId: input.sessionId,
          signal: abortController.signal,
          formatOnWrite: input.formatOnWrite,
          deferFormat: true,
          recordSnapshot: input.recordSnapshot,
          onFileChanged: (change) => {
            if (change.operation !== "delete") {
              mutatedFiles.set(normalizePathKey(input.cwd, change.path), change.path);
            }
            callbacks?.onFileChanged?.(change);
          },
          getTodos: input.getTodos,
          setTodos: (todos) => {
            input.setTodos?.(todos);
            callbacks?.onTodosUpdated?.(todos);
          },
          onAskQuestions: callbacks?.onAskQuestions,
          onProgress: (msg) => callbacks?.onToolProgress?.(input.assistantMessageID, call.id, msg),
        }),
      catch: (err) =>
        err instanceof ToolError
          ? err
          : new ToolError(err instanceof Error ? err.message : String(err)),
    });
  });

  callbacks?.onStepStarted?.(input.assistantMessageID, input.step);

  const runStream = Effect.tryPromise({
    try: async () => {
      for await (const chunk of streamLLM(input.request)) {
        if (chunk.type === "error") {
          streamError = chunk.error;
          return;
        }
        if (chunk.type === "text-delta") {
          outputStarted = true;
          if (textPartIndex === undefined) {
            textPartIndex = parts.length;
            parts.push({ type: "text", text: "" });
            callbacks?.onTextStart?.(input.assistantMessageID);
          }
          fullText += chunk.text;
          (parts[textPartIndex] as { type: "text"; text: string }).text = fullText;
          callbacks?.onTextDelta?.(input.assistantMessageID, chunk.text, fullText);
        } else if (chunk.type === "reasoning-delta") {
          outputStarted = true;
          if (reasoningPartIndex === undefined) {
            reasoningPartIndex = parts.length;
            parts.push({ type: "reasoning", text: "" });
            callbacks?.onReasoningStart?.(input.assistantMessageID);
          }
          fullReasoning += chunk.text;
          (parts[reasoningPartIndex] as { type: "reasoning"; text: string }).text = fullReasoning;
          callbacks?.onReasoningDelta?.(input.assistantMessageID, chunk.text, fullReasoning);
        } else if (chunk.type === "tool-call") {
          outputStarted = true;
          const toolPart: Extract<MessagePart, { type: "tool" }> = {
            type: "tool",
            id: chunk.id,
            name: chunk.name,
            input: chunk.input,
            status: "running",
          };
          parts.push(toolPart);
          toolParts.set(chunk.id, toolPart);
          callbacks?.onToolCalled?.(input.assistantMessageID, chunk);
        } else if (chunk.type === "finish") {
          finish = { finish: chunk.finish, rawFinish: chunk.rawFinish, usage: chunk.usage };
        }
      }
    },
    catch: (err) =>
      err instanceof AIError
        ? err
        : new AIError({
            reason: {
              _tag: "Network",
              message: err instanceof Error ? err.message : String(err),
              operation: "read",
            },
          }),
  });

  const streamExit = yield* Effect.exit(runStream);
  if (textPartIndex !== undefined) callbacks?.onTextEnd?.(input.assistantMessageID, fullText);
  if (reasoningPartIndex !== undefined) {
    callbacks?.onReasoningEnd?.(input.assistantMessageID, fullReasoning);
  }

  const streamFailure =
    streamError ??
    (Exit.isFailure(streamExit)
      ? Option.getOrUndefined(Exit.findErrorOption(streamExit))
      : undefined);

  for (const toolPart of toolParts.values()) {
    const call: ToolCall = { id: toolPart.id, name: toolPart.name, input: toolPart.input };
    const abortController = new AbortController();
    const cancel = makeCancel();
    const lockKeys = extractMutatedFilePaths(input.cwd, call);
    const prevLocks: Array<Promise<void>> = [];
    const releaseFns: Array<() => void> = [];
    for (const key of lockKeys) {
      const prev = fileLocks.get(key);
      if (prev) prevLocks.push(prev);
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      fileLocks.set(key, next);
      releaseFns.push(release);
    }
    const releaseAll = () => {
      for (const release of releaseFns) release();
    };
    const runLocked =
      prevLocks.length === 0
        ? executeToolCall(call, abortController)
        : Effect.promise(() => awaitLocksInterruptibly(prevLocks, abortController.signal)).pipe(
            Effect.flatMap((acquired) =>
              acquired
                ? executeToolCall(call, abortController)
                : Effect.fail(
                    new ToolError("Tool execution cancelled while waiting for file lock."),
                  ),
            ),
          );
    const fiber = yield* Effect.uninterruptibleMask((restore) =>
      restore(runLocked).pipe(
        Effect.ensuring(Effect.sync(releaseAll)),
        Effect.map((output) => truncateToolOutput(output)),
        Effect.tap((output) =>
          Effect.sync(() => {
            if (input.endsTurnTool !== undefined && call.name === input.endsTurnTool)
              endsTurn = true;
            toolPart.status = "success";
            toolPart.output = output;
            callbacks?.onToolSuccess?.(input.assistantMessageID, call.id, call.name, output);
          }),
        ),
        Effect.asVoid,
        Effect.catchIf(
          (e): e is ToolError => e instanceof ToolError,
          (error) =>
            Effect.sync(() => {
              const failure = toSessionError(error);
              const message = truncateToolOutput(failure.message);
              toolPart.status = "failed";
              toolPart.error = message;
              callbacks?.onToolFailed?.(input.assistantMessageID, call.id, call.name, {
                ...failure,
                message,
              });
            }),
        ),
      ),
    ).pipe(Effect.forkScoped);
    toolRuns.push({ call, abortController, cancel, fiber });
  }

  const fibers = toolRuns.map((r) => r.fiber);
  let joinedExit: Exit.Exit<Array<Exit.Exit<void, InteractionError>>, never>;
  if (fibers.length === 0) {
    joinedExit = Exit.succeed([]);
  } else {
    const raced = yield* Effect.raceAll([
      Fiber.awaitAll(fibers),
      Effect.raceAll(
        fibers.map((f) =>
          Fiber.await(f).pipe(
            Effect.flatMap((exit) => (Exit.isFailure(exit) ? Effect.void : Effect.never)),
          ),
        ),
      ).pipe(Effect.andThen(stopTools), Effect.andThen(Fiber.awaitAll(fibers))),
    ]).pipe(Effect.exit);
    joinedExit = raced as Exit.Exit<Array<Exit.Exit<void, InteractionError>>, never>;
  }
  const exits =
    fibers.length === 0
      ? []
      : Exit.isSuccess(joinedExit)
        ? joinedExit.value
        : yield* Fiber.awaitAll(fibers);

  if (input.formatOnWrite !== false && mutatedFiles.size > 0) {
    yield* Effect.promise(async () => {
      for (const filePath of mutatedFiles.values()) {
        await runFormatterForFile(input.cwd, filePath, true).catch(() => {});
      }
    });
  }

  const interactions: Array<{ call: ToolCall; user: boolean; message: string }> = [];
  for (let i = 0; i < exits.length; i++) {
    const exit = exits[i]!;
    if (Exit.isFailure(exit)) {
      for (const reason of exit.cause.reasons) {
        if (Cause.isFailReason(reason)) {
          const err = reason.error;
          const user = err._tag === "Permission.DeclinedError";
          interactions.push({ call: toolRuns[i]!.call, user, message: err.message });
        }
      }
    }
  }

  if (
    !outputStarted &&
    streamFailure &&
    (streamFailure.reason._tag === "MediaLimit" ||
      streamFailure.reason._tag === "PayloadTooLarge") &&
    input.recoverMedia !== undefined &&
    (yield* input.recoverMedia(streamFailure))
  ) {
    return StepOutcome.TrimMedia();
  }

  if (
    !outputStarted &&
    streamFailure &&
    (streamFailure.reason._tag === "ContextOverflow" ||
      streamFailure.reason._tag === "PayloadTooLarge") &&
    (yield* input.recoverOverflow)
  ) {
    return StepOutcome.Compacted();
  }

  if (
    !outputStarted &&
    streamFailure &&
    streamFailure.reason._tag === "InvalidReasoning" &&
    (yield* input.recoverSignature)
  ) {
    return StepOutcome.RequireSignature();
  }

  if (
    input.recoverContinuation &&
    streamFailure?.reason._tag === "Network" &&
    (streamFailure.reason.recovery === "retry-full" ||
      streamFailure.reason.recovery === "rotate-and-retry-full") &&
    !outputStarted
  ) {
    return StepOutcome.RecoverFull();
  }

  const llmError = streamFailure ? toSessionError(streamFailure) : undefined;
  const retryDecision =
    streamFailure &&
    llmError &&
    streamFailure.reason._tag !== "ContextOverflow" &&
    streamFailure.reason._tag !== "PayloadTooLarge" &&
    streamFailure.reason._tag !== "MediaLimit"
      ? yield* input.retry(
          streamFailure,
          llmError,
          streamFailure.isRetryable || (outputStarted && isInterruptedStream(streamFailure)),
        )
      : undefined;

  if (llmError && retryDecision?.retry && !outputStarted) {
    return StepOutcome.Retry({ error: llmError, decision: retryDecision });
  }

  for (const interaction of interactions) {
    const tp = toolParts.get(interaction.call.id);
    if (tp && tp.status === "running") {
      tp.status = "failed";
      tp.error = interaction.message;
      callbacks?.onToolFailed?.(
        input.assistantMessageID,
        interaction.call.id,
        interaction.call.name,
        {
          type: "aborted",
          message: interaction.message,
        },
      );
    }
  }
  for (const tp of toolParts.values()) {
    if (tp.status === "running") {
      const err = interactions.length > 0 ? TOOLS_INTERRUPTED : RESULT_MISSING;
      tp.status = "failed";
      tp.error = err.message;
      callbacks?.onToolFailed?.(input.assistantMessageID, tp.id, tp.name, err);
    }
  }

  const assistantMessage: Extract<LoopMessage, { role: "assistant" }> = {
    role: "assistant",
    id: input.assistantMessageID,
    content: parts,
    finish: finish?.finish,
    usage: finish?.usage,
  };

  if (finish) {
    callbacks?.onStepEnded?.(input.assistantMessageID, finish.finish, finish.usage);
  } else if (llmError) {
    callbacks?.onStepFailed?.(input.assistantMessageID, llmError);
  }

  if (llmError && retryDecision?.retry && interactions.length === 0) {
    return StepOutcome.Retry({ error: llmError, decision: retryDecision, freshAssistant: true });
  }

  if (interactions.some((i) => i.user)) {
    return yield* Effect.fail(
      new StepFailedError({ type: "aborted", message: "The user declined this tool call" }),
    );
  }

  if (llmError) {
    return yield* Effect.fail(new StepFailedError(llmError));
  }

  const ranTools = toolParts.size > 0;
  const needsContinuation = !endsTurn && !input.lastStep && ranTools;
  if (finish?.finish === "length") {
    return StepOutcome.OutputLimit({ needsContinuation, message: assistantMessage });
  }
  if (
    (finish?.finish === "stop" || finish?.finish === "tool-calls") &&
    !hasVisibleAssistantOutput(assistantMessage)
  ) {
    return StepOutcome.EmptyResponse({ message: assistantMessage });
  }
  return StepOutcome.Completed({ needsContinuation, message: assistantMessage });
}, Effect.scoped);
