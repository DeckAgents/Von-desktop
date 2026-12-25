// @effect-diagnostics effectFnOpportunity:off
// @effect-diagnostics schemaClassMissingBrand:off
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";

export const OPENAI_COMPATIBLE_DRIVER_KIND = "openaiCompatible" as const;

export interface OpenAICompatibleConnection {
  readonly baseUrl: string;
  readonly apiKey: string;
}

export class OpenAICompatibleHttpError extends Schema.TaggedError<
  OpenAICompatibleHttpError,
  { readonly brand: unique symbol }
>()("OpenAICompatibleHttpError", {
  detail: Schema.String,
  status: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const DiscoveredOpenAIModel = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  context_length: Schema.optional(Schema.Number),
  max_completion_tokens: Schema.optional(Schema.Number),
});
export type DiscoveredOpenAIModel = typeof DiscoveredOpenAIModel.Type;

const ModelListResponse = Schema.Struct({
  data: Schema.Array(DiscoveredOpenAIModel),
});

const ChatCompletionResponse = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
      message: Schema.Struct({
        content: Schema.optional(Schema.NullOr(Schema.String)),
        reasoning_content: Schema.optional(Schema.NullOr(Schema.String)),
        reasoning: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    }),
  ),
  usage: Schema.optional(
    Schema.Struct({
      prompt_tokens: Schema.optional(Schema.Number),
      completion_tokens: Schema.optional(Schema.Number),
    }),
  ),
});

const ChatCompletionChunk = Schema.Struct({
  choices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
        delta: Schema.optional(
          Schema.Struct({
            content: Schema.optional(Schema.NullOr(Schema.String)),
            reasoning_content: Schema.optional(Schema.NullOr(Schema.String)),
            reasoning: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      }),
    ),
  ),
  usage: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        prompt_tokens: Schema.optional(Schema.Number),
        completion_tokens: Schema.optional(Schema.Number),
      }),
    ),
  ),
});
const decodeChunk = Schema.decodeUnknownOption(Schema.fromJsonString(ChatCompletionChunk));

const ApiErrorBody = Schema.Struct({
  error: Schema.Struct({ message: Schema.String }),
});
const decodeApiErrorBody = Schema.decodeUnknownOption(ApiErrorBody);

export function normalizeBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return trimmed.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function resolveApiKey(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function describeStatus(status: number, message: string | undefined): string {
  const reason =
    status === 401 || status === 403
      ? "rejected the API key"
      : status === 404
        ? "could not find that model or endpoint"
        : status === 429
          ? "is rate-limiting requests"
          : `returned HTTP ${status}`;
  const detail = message?.trim().slice(0, 300);
  return `OpenAI-compatible endpoint ${reason}${detail ? `: ${detail}` : "."}`;
}

const decodeModelListResponse = Schema.decodeUnknownEffect(ModelListResponse);
const decodeChatCompletionResponse = Schema.decodeUnknownEffect(ChatCompletionResponse);

const executeRequest = Effect.fn("OpenAICompatible.executeRequest")(function* (
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Could not reach the OpenAI-compatible endpoint. Check the Base URL.",
          cause,
        }),
    ),
  );
});

function readErrorResponse(response: HttpClientResponse.HttpClientResponse) {
  return response.json.pipe(
    Effect.orElseSucceed((): unknown => undefined),
    Effect.flatMap((body) => {
      const parsed = decodeApiErrorBody(body);
      const message = parsed._tag === "Some" ? parsed.value.error.message : undefined;
      return Effect.fail(
        new OpenAICompatibleHttpError({
          detail: describeStatus(response.status, message),
          status: response.status,
        }),
      );
    }),
  );
}

export const listOpenAICompatibleModels = Effect.fn("OpenAICompatible.listModels")(function* (
  connection: OpenAICompatibleConnection,
) {
  const baseUrl = normalizeBaseUrl(connection.baseUrl);
  if (!baseUrl) {
    return yield* new OpenAICompatibleHttpError({
      detail: "Invalid Base URL. Use an http:// or https:// URL without query parameters.",
    });
  }
  let request = HttpClientRequest.get(`${baseUrl}/models`);
  if (connection.apiKey) request = HttpClientRequest.bearerToken(request, connection.apiKey);

  const response = yield* executeRequest(request);
  if (response.status < 200 || response.status >= 300) {
    return yield* readErrorResponse(response);
  }
  const body = yield* response.json.pipe(
    Effect.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Endpoint returned unreadable JSON from /models.",
          cause,
        }),
    ),
  );
  const decoded = yield* decodeModelListResponse(body).pipe(
    Effect.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Endpoint returned an unexpected /models payload.",
          cause,
        }),
    ),
  );
  const seen = new Set<string>();
  const models: DiscoveredOpenAIModel[] = [];
  for (const entry of decoded.data) {
    const id = entry.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ ...entry, id, name: entry.name?.trim() || id });
  }
  return models;
});

export interface OpenAIChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export const createChatCompletion = Effect.fn("OpenAICompatible.createChatCompletion")(function* (
  connection: OpenAICompatibleConnection,
  input: {
    readonly model: string;
    readonly messages: ReadonlyArray<OpenAIChatMessage>;
  },
) {
  const baseUrl = normalizeBaseUrl(connection.baseUrl);
  if (!baseUrl) {
    return yield* new OpenAICompatibleHttpError({
      detail: "Invalid Base URL.",
    });
  }
  let request = HttpClientRequest.post(`${baseUrl}/chat/completions`).pipe(
    HttpClientRequest.bodyJsonUnsafe({
      model: input.model,
      messages: input.messages,
      stream: false,
    }),
  );
  if (connection.apiKey) request = HttpClientRequest.bearerToken(request, connection.apiKey);

  const response = yield* executeRequest(request);
  if (response.status < 200 || response.status >= 300) {
    return yield* readErrorResponse(response);
  }
  const body = yield* response.json.pipe(
    Effect.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Endpoint returned unreadable JSON from /chat/completions.",
          cause,
        }),
    ),
  );
  const decoded = yield* decodeChatCompletionResponse(body).pipe(
    Effect.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Endpoint returned an unexpected /chat/completions payload.",
          cause,
        }),
    ),
  );
  const choice = decoded.choices[0];
  const content = choice?.message.content ?? "";
  if (choice?.finish_reason === "length" && !content.trim()) {
    return yield* new OpenAICompatibleHttpError({
      detail: "Endpoint reached its output token limit.",
    });
  }
  return {
    content,
    reasoning: choice?.message.reasoning_content ?? choice?.message.reasoning ?? undefined,
    usage: decoded.usage,
  };
});

export interface ChatStreamDelta {
  readonly content?: string;
  readonly reasoning?: string;
  readonly usage?: { readonly promptTokens?: number; readonly completionTokens?: number };
}

export const streamChatCompletion = Effect.fn("OpenAICompatible.streamChatCompletion")(function* (
  connection: OpenAICompatibleConnection,
  input: {
    readonly model: string;
    readonly messages: ReadonlyArray<OpenAIChatMessage>;
    readonly onDelta: (delta: ChatStreamDelta) => Effect.Effect<void>;
  },
) {
  const baseUrl = normalizeBaseUrl(connection.baseUrl);
  if (!baseUrl) {
    return yield* new OpenAICompatibleHttpError({ detail: "Invalid Base URL." });
  }
  let request = HttpClientRequest.post(`${baseUrl}/chat/completions`).pipe(
    HttpClientRequest.setHeader("accept", "text/event-stream, application/json"),
    HttpClientRequest.bodyJsonUnsafe({
      model: input.model,
      messages: input.messages,
      stream: true,
    }),
  );
  if (connection.apiKey) request = HttpClientRequest.bearerToken(request, connection.apiKey);

  const response = yield* executeRequest(request);
  if (response.status < 200 || response.status >= 300) {
    return yield* readErrorResponse(response);
  }

  const contentType = (response.headers["content-type"] ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    const body = yield* response.json.pipe(
      Effect.mapError(
        (cause) =>
          new OpenAICompatibleHttpError({
            detail: "Endpoint returned unreadable JSON from /chat/completions.",
            cause,
          }),
      ),
    );
    const decoded = yield* decodeChatCompletionResponse(body).pipe(
      Effect.mapError(
        (cause) =>
          new OpenAICompatibleHttpError({
            detail: "Endpoint returned an unexpected /chat/completions payload.",
            cause,
          }),
      ),
    );
    const choice = decoded.choices[0];
    yield* input.onDelta({
      ...(choice?.message.content ? { content: choice.message.content } : {}),
      ...(choice?.message.reasoning_content || choice?.message.reasoning
        ? { reasoning: (choice.message.reasoning_content ?? choice.message.reasoning) as string }
        : {}),
      ...(decoded.usage
        ? {
            usage: {
              ...(decoded.usage.prompt_tokens !== undefined
                ? { promptTokens: decoded.usage.prompt_tokens }
                : {}),
              ...(decoded.usage.completion_tokens !== undefined
                ? { completionTokens: decoded.usage.completion_tokens }
                : {}),
            },
          }
        : {}),
    });
    return;
  }

  yield* response.stream.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.mapError(
      (cause) =>
        new OpenAICompatibleHttpError({
          detail: "Stream interrupted while reading /chat/completions.",
          cause,
        }),
    ),
    Stream.runForEach((rawLine) =>
      Effect.gen(function* () {
        const line = rawLine.trim();
        if (!line || line.startsWith(":") || !line.startsWith("data:")) return;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") return;
        const parsed = decodeChunk(payload);
        if (parsed._tag === "None") return;
        const chunk = parsed.value;
        const delta = chunk.choices?.[0]?.delta;
        const content = delta?.content ?? undefined;
        const reasoning = delta?.reasoning_content ?? delta?.reasoning ?? undefined;
        const usage = chunk.usage
          ? {
              ...(chunk.usage.prompt_tokens !== undefined
                ? { promptTokens: chunk.usage.prompt_tokens }
                : {}),
              ...(chunk.usage.completion_tokens !== undefined
                ? { completionTokens: chunk.usage.completion_tokens }
                : {}),
            }
          : undefined;
        if (content || reasoning || usage) {
          yield* input.onDelta({
            ...(content ? { content } : {}),
            ...(reasoning ? { reasoning } : {}),
            ...(usage ? { usage } : {}),
          });
        }
      }),
    ),
  );
});
