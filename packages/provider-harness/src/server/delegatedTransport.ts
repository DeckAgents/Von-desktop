import {
  MessageId,
  NodeId,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type ProviderDriverKind,
} from "@deckcode/contracts";
import {
  AIError,
  ContentBlockID,
  StreamEvent,
  ToolCallID,
  type LLMRequest,
  type ToolEntry,
} from "@deckcode/harness-ai/effect";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import type {
  ProviderAdapterV2,
  ProviderAdapterV2Event,
} from "@deckcode/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { HarnessModelTransport } from "./HarnessRuntime.ts";

interface FlattenedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
}

export interface ParsedDelegatedToolCall {
  readonly id: ToolCallID;
  readonly name: string;
  readonly input: Record<string, unknown>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flattenRequestTools(entries: ReadonlyArray<ToolEntry>, prefix = ""): Array<FlattenedTool> {
  const out: Array<FlattenedTool> = [];
  for (const entry of entries) {
    if (entry.type === "namespace") {
      const nextPrefix = prefix ? `${prefix}_${entry.name}` : entry.name;
      out.push(...flattenRequestTools(entry.tools, nextPrefix));
      continue;
    }
    const name = prefix ? `${prefix}_${entry.name}` : entry.name;
    out.push({
      name,
      description: entry.description,
      inputSchema: entry.inputSchema,
    });
  }
  return out;
}

function formatMessagePart(part: LLMRequest["messages"][number]["content"][number]): string {
  switch (part.type) {
    case "text":
      return part.text;
    case "reasoning":
      return `[Reasoning]\n${part.text}`;
    case "media":
      return `[Attachment: ${part.filename ?? part.media.mediaType}]`;
    case "tool-call": {
      const payload = JSON.stringify({
        name: part.name,
        arguments: isPlainRecord(part.input) ? part.input : {},
      });
      return `\`\`\`deck_tool_call\n${payload}\n\`\`\``;
    }
    case "tool-result": {
      let body: string;
      if (part.result.type === "content") {
        body = part.result.value
          .map((item) => (item.type === "text" ? item.text : `[File: ${item.name ?? item.mime}]`))
          .join("\n");
      } else if (typeof part.result.value === "string") {
        body = part.result.value;
      } else {
        body = JSON.stringify(part.result.value);
      }
      return `[Tool Result: ${part.name} (${part.id})]\n${body}`;
    }
    case "compaction":
      return part.text ? `[Compaction Summary]\n${part.text}` : "[Compaction Checkpoint]";
    case "effort":
      return "";
  }
}

export function formatDelegatedPrompt(request: LLMRequest): string {
  const sections: Array<string> = [];

  const systemText = request.system
    .map((part) => part.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
  if (systemText.length > 0) {
    sections.push(`# System Instructions\n${systemText}`);
  }

  const tools = flattenRequestTools(request.tools);
  if (tools.length > 0) {
    const toolSpecs = tools
      .map(
        (tool) =>
          `## ${tool.name}\n${tool.description}\nInput JSON Schema: ${JSON.stringify(tool.inputSchema)}`,
      )
      .join("\n\n");
    sections.push(
      [
        "# Available Harness Tools",
        "You are operating as a single stateless reasoning step inside Deck Code's harness.",
        "DO NOT execute shell commands, edit files, or invoke any built-in/CLI/MCP tools directly.",
        "Whenever you need to invoke a tool from the list below, emit one or more fenced blocks in this exact format and stop so the harness can execute them and return the tool results:",
        "```deck_tool_call",
        '{"name":"<exact_tool_name>","arguments":{...}}',
        "```",
        "",
        toolSpecs,
      ].join("\n"),
    );
  } else {
    sections.push(
      [
        "# Output Instructions",
        "Reply directly with your final plain-text answer. Do not call any tools or emit deck_tool_call blocks.",
      ].join("\n"),
    );
  }

  const transcript = request.messages
    .map((message) => {
      const body = message.content
        .map(formatMessagePart)
        .filter((part) => part.length > 0)
        .join("\n");
      if (!body) return "";
      return `[${message.role.toUpperCase()}]\n${body}`;
    })
    .filter((entry) => entry.length > 0)
    .join("\n\n");

  if (transcript.length > 0) {
    sections.push(`# Conversation Transcript\n${transcript}`);
  }

  return sections.join("\n\n");
}

const DECK_TOOL_CALL_PATTERN = /```deck_tool_call[ \t]*\r?\n([\s\S]*?)```/gu;
let nextDelegatedStepSeq = 0;

export function parseDelegatedToolCalls(
  rawText: string,
  allowedToolNames: ReadonlySet<string>,
  callIdPrefix = "delegated",
): {
  readonly text: string;
  readonly toolCalls: ReadonlyArray<ParsedDelegatedToolCall>;
} {
  const toolCalls: Array<ParsedDelegatedToolCall> = [];
  let callIndex = 0;

  const stripped = rawText.replace(DECK_TOOL_CALL_PATTERN, (fullMatch, inner: string) => {
    try {
      const parsed = JSON.parse(inner.trim()) as unknown;
      if (!isPlainRecord(parsed) || typeof parsed.name !== "string") {
        return fullMatch;
      }
      const name = parsed.name.trim();
      if (!allowedToolNames.has(name)) {
        return fullMatch;
      }
      const rawArgs = parsed.arguments ?? parsed.input;
      const input = isPlainRecord(rawArgs) ? rawArgs : {};
      toolCalls.push({
        id: ToolCallID.make(`${callIdPrefix}_${++callIndex}`),
        name,
        input,
      });
      return "";
    } catch {
      return fullMatch;
    }
  });

  return {
    text: stripped.replace(/\n{3,}/gu, "\n\n").trim(),
    toolCalls,
  };
}

function makeSyntheticAppThread(input: {
  readonly threadId: ThreadId;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly now: DateTime.Utc;
}): OrchestrationV2AppThread {
  return {
    id: input.threadId,
    title: "Harness delegated step",
    archivedAt: null,
    settledAt: null,
    settledOverride: null,
    pinnedAt: null,
    pinOrderKey: null,
    snoozedAt: null,
    snoozedUntil: null,
    autoSettleDisabledAt: null,
    createdAt: input.now,
    updatedAt: input.now,
    createdBy: "user",
    creationSource: "server",
    providerInstanceId: input.instanceId,
    modelSelection: {
      instanceId: input.instanceId,
      model: input.model,
    },
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: "root",
      rootThreadId: input.threadId,
    },
    forkedFrom: null,
    linkedPullRequest: null,
    pullRequests: [],
    titleRegeneration: null,
    titleRenamed: false,
  } as unknown as OrchestrationV2AppThread;
}

export function makeDelegatedModelTransport(input: {
  readonly adapter: ProviderAdapterV2["Service"];
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly defaultModel: string;
  readonly resolveCwd: () => string;
}): HarnessModelTransport {
  return (ctx) =>
    Stream.unwrap(
      Effect.scoped(
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          const now = yield* DateTime.now;
          const stepId = `${DateTime.toEpochMillis(now).toString(36)}_${++nextDelegatedStepSeq}`;
          const threadId = ThreadId.make(`delegated-thread-${stepId}`);
          const providerSessionId = ProviderSessionId.make(`delegated-ps-${stepId}`);
          const modelSlug = ctx.modelId.trim() || input.defaultModel;
          const modelSelection = {
            instanceId: input.instanceId,
            model: modelSlug,
          };
          const runtimePolicy = {
            runtimeMode: "approval-required" as const,
            interactionMode: "default" as const,
            cwd: input.resolveCwd(),
          };

          const session = yield* input.adapter
            .openSession({
              threadId,
              providerSessionId,
              modelSelection,
              runtimePolicy,
            })
            .pipe(
              Effect.provideService(Scope.Scope, scope),
              Effect.mapError(
                (cause) =>
                  new AIError({
                    reason: new AIError.Provider({
                      problem: "unknown",
                      message: `Failed to open ${input.driverKind} delegated session: ${cause.message}`,
                      cause,
                    }),
                  }),
              ),
            );

          const providerThread = yield* session
            .ensureThread({
              threadId,
              modelSelection,
              runtimePolicy,
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new AIError({
                    reason: new AIError.Provider({
                      problem: "unknown",
                      message: `Failed to initialize ${input.driverKind} delegated thread: ${cause.message}`,
                      cause,
                    }),
                  }),
              ),
            );

          const assistantTexts = new Map<string, string>();
          let turnSettled = false;
          let activeTurnId: ProviderTurnId = IdAllocator.derive.providerTurn({
            driver: input.driverKind,
            nativeTurnId: `delegated-${stepId}`,
          });
          const terminalDeferred = yield* Deferred.make<
            Extract<ProviderAdapterV2Event, { type: "turn.terminal" }>,
            AIError
          >();

          const subscription = session.subscribeEvents
            ? yield* session.subscribeEvents
            : { events: session.events, close: Effect.void };

          yield* Scope.addFinalizer(scope, subscription.close.pipe(Effect.ignore));

          const consumerFiber = yield* subscription.events.pipe(
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                if (event.type === "provider_turn.updated") {
                  activeTurnId = event.providerTurn.id;
                  return;
                }
                if (event.type === "message.updated" && event.message.role === "assistant") {
                  assistantTexts.set(String(event.message.id), event.message.text);
                  return;
                }
                if (
                  event.type === "runtime_request.updated" &&
                  event.runtimeRequest.status === "pending"
                ) {
                  yield* session
                    .respondToRuntimeRequest({
                      requestId: event.runtimeRequest.id,
                      decision: event.runtimeRequest.kind === "user_input" ? "cancel" : "decline",
                    })
                    .pipe(Effect.ignore);
                  return;
                }
                if (event.type === "turn.terminal") {
                  turnSettled = true;
                  if (event.status === "failed") {
                    yield* Deferred.fail(
                      terminalDeferred,
                      new AIError({
                        reason: new AIError.Provider({
                          problem: "unknown",
                          message: event.failure.message,
                        }),
                      }),
                    );
                  } else if (event.status === "interrupted" || event.status === "cancelled") {
                    yield* Deferred.fail(
                      terminalDeferred,
                      new AIError({
                        reason: new AIError.Provider({
                          problem: "unknown",
                          message: `${input.driverKind} delegated turn ended with status ${event.status}`,
                        }),
                      }),
                    );
                  } else {
                    yield* Deferred.succeed(terminalDeferred, event);
                  }
                }
              }),
            ),
            Effect.andThen(
              Deferred.fail(
                terminalDeferred,
                new AIError({
                  reason: new AIError.Incomplete({
                    message: `${input.driverKind} delegated stream ended without turn.terminal`,
                    finish: { reason: "unknown" },
                  }),
                }),
              ).pipe(Effect.asVoid),
            ),
            Effect.catchCause((cause) =>
              Deferred.fail(
                terminalDeferred,
                new AIError({
                  reason: new AIError.Provider({
                    problem: "unknown",
                    message: `${input.driverKind} delegated stream failed`,
                    cause,
                  }),
                }),
              ).pipe(Effect.asVoid),
            ),
            Effect.forkIn(scope, { startImmediately: true }),
          );

          yield* Scope.addFinalizer(scope, Fiber.interrupt(consumerFiber).pipe(Effect.ignore));

          const prompt = formatDelegatedPrompt(ctx.request);
          const runId = RunId.make(`delegated-run-${stepId}`);
          const attemptId = RunAttemptId.make(`delegated-att-${stepId}`);
          const rootNodeId = NodeId.make(`delegated-node-${stepId}`);
          const messageId = MessageId.make(`delegated-msg-${stepId}`);

          yield* Scope.addFinalizer(
            scope,
            Effect.suspend(() =>
              turnSettled
                ? Effect.void
                : session
                    .interruptTurn({
                      providerThread,
                      providerTurnId: activeTurnId,
                    })
                    .pipe(Effect.ignore),
            ),
          );

          yield* session
            .startTurn({
              appThread: makeSyntheticAppThread({
                threadId,
                instanceId: input.instanceId,
                model: modelSlug,
                now,
              }),
              threadId,
              runId,
              runOrdinal: 1,
              providerTurnOrdinal: 1,
              attemptId,
              rootNodeId,
              providerThread,
              message: {
                messageId,
                text: prompt,
                attachments: [],
                createdBy: "user",
                creationSource: "server",
              },
              modelSelection,
              runtimePolicy,
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new AIError({
                    reason: new AIError.Provider({
                      problem: "unknown",
                      message: `Failed to start ${input.driverKind} delegated turn: ${cause.message}`,
                      cause,
                    }),
                  }),
              ),
            );

          yield* Deferred.await(terminalDeferred);
          turnSettled = true;

          const rawText = Array.from(assistantTexts.values()).join("\n\n");
          const allowedToolNames = new Set(
            flattenRequestTools(ctx.request.tools).map((tool) => tool.name),
          );
          const parsed =
            allowedToolNames.size > 0
              ? parseDelegatedToolCalls(rawText, allowedToolNames, `delegated_${stepId}`)
              : { text: rawText, toolCalls: [] };

          const events: Array<StreamEvent> = [StreamEvent.stepStart({ index: 0 })];
          if (parsed.text.length > 0) {
            const blockId = ContentBlockID.make(`delegated-text-${stepId}`);
            events.push(StreamEvent.textStart({ id: blockId }));
            events.push(StreamEvent.textDelta({ id: blockId, text: parsed.text }));
            events.push(StreamEvent.textEnd({ id: blockId, text: parsed.text }));
          }
          for (const toolCall of parsed.toolCalls) {
            events.push(
              StreamEvent.toolCall({
                id: toolCall.id,
                name: toolCall.name,
                input: toolCall.input,
              }),
            );
          }
          events.push(
            StreamEvent.finish({
              reason: parsed.toolCalls.length > 0 ? "tool-calls" : "stop",
            }),
          );

          return Stream.fromIterable(events);
        }),
      ),
    );
}
