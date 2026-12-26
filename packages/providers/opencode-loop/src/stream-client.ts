// @effect-diagnostics globalFetch:off globalDate:off
// Unified streaming LLM client for the OpenCode AI loop.
// Loop-on traffic always sends OpenAI-compatible Chat Completions requests to Von's
// managed local 9Router endpoint; 9Router handles protocol translation and token refresh.

import {
  AIError,
  type FinishReason,
  type LLMRequest,
  type LoopAttachment,
  type LoopMessage,
  type StreamChunk,
  type Usage,
} from "./types.ts";

function normalizeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function parseRetryAfterMs(headers: Record<string, string>): number | undefined {
  const raw = headers["retry-after"];
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}

function extractReadableError(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed["error"] === "string") return parsed["error"];
    if (parsed["error"] && typeof parsed["error"] === "object") {
      const errObj = parsed["error"] as Record<string, unknown>;
      if (typeof errObj["message"] === "string") return errObj["message"];
    }
    if (typeof parsed["message"] === "string") return parsed["message"];
  } catch {
    /* raw text */
  }
  return trimmed.slice(0, 600);
}

/**
 * Classifies 9Router and upstream HTTP errors into friendly, actionable AIError reasons.
 */
export function classifyHttpError(
  status: number,
  headers: Record<string, string>,
  bodyText: string,
): AIError {
  const detail = extractReadableError(bodyText) || `HTTP ${status}`;
  const lower = detail.toLowerCase();
  const retryAfterMs = parseRetryAfterMs(headers);
  const http = { status, headers };

  if (lower.includes("no active credentials for provider") || lower.includes("not connected")) {
    return new AIError({
      reason: {
        _tag: "NotConnected",
        message: `Provider is not connected. Open Settings → Providers to connect or sign in. (${detail})`,
        http,
      },
    });
  }
  if (
    status === 401 ||
    status === 403 ||
    lower.includes("invalid api key") ||
    lower.includes("unauthorized") ||
    lower.includes("token expired")
  ) {
    return new AIError({
      reason: {
        _tag: "Auth",
        message: `Authentication failed for this provider. Check your API key or sign in again in Settings → Providers. (${detail})`,
        http,
      },
    });
  }
  if (
    status === 402 ||
    lower.includes("insufficient_quota") ||
    lower.includes("quota exceeded") ||
    lower.includes("billing") ||
    lower.includes("credit balance")
  ) {
    return new AIError({
      reason: {
        _tag: "QuotaExceeded",
        message: `Provider quota or billing limit reached. (${detail})`,
        retryAfterMs,
        http,
      },
    });
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("too many requests")) {
    return new AIError({
      reason: {
        _tag: "RateLimit",
        message: `Rate limit reached for this provider. (${detail})`,
        retryAfterMs,
        http,
      },
    });
  }
  if (
    status === 413 ||
    lower.includes("payload too large") ||
    lower.includes("request entity too large")
  ) {
    return new AIError({ reason: { _tag: "PayloadTooLarge", message: detail, http } });
  }
  if (
    lower.includes("context length") ||
    lower.includes("context window") ||
    lower.includes("context_length_exceeded") ||
    lower.includes("prompt is too long") ||
    lower.includes("maximum context") ||
    lower.includes("too many tokens")
  ) {
    return new AIError({ reason: { _tag: "ContextOverflow", message: detail, http } });
  }
  if (
    (lower.includes("image") || lower.includes("media") || lower.includes("pdf")) &&
    (lower.includes("limit") || lower.includes("too many") || lower.includes("unsupported"))
  ) {
    return new AIError({ reason: { _tag: "MediaLimit", message: detail, body: bodyText, http } });
  }
  if (lower.includes("signature") && lower.includes("thinking")) {
    return new AIError({ reason: { _tag: "InvalidReasoning", message: detail, http } });
  }
  if (lower.includes("content_filter") || lower.includes("safety")) {
    return new AIError({ reason: { _tag: "ContentFilter", message: detail, http } });
  }
  if (status === 408 || status === 504) {
    return new AIError({
      reason: {
        _tag: "Timeout",
        message: `Provider request timed out. (${detail})`,
        operation: "connect",
        http,
      },
    });
  }
  if (status === 502 || status === 503) {
    return new AIError({
      reason: {
        _tag: "Provider",
        message: `Provider is temporarily unavailable. (${detail})`,
        retryAfterMs,
        http,
      },
    });
  }
  return new AIError({ reason: { _tag: "Provider", message: detail, retryAfterMs, http } });
}

function classifyNetworkError(error: unknown, operation: "connect" | "read"): AIError {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : error &&
          typeof error === "object" &&
          "cause" in error &&
          error.cause &&
          typeof error.cause === "object" &&
          "code" in error.cause &&
          typeof error.cause.code === "string"
        ? error.cause.code
        : undefined;
  return new AIError({
    reason: {
      _tag: "Network",
      message,
      code,
      operation,
      delivery: operation === "connect" ? "not-sent" : "unknown",
    },
  });
}

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch (err) {
    return {
      _raw: raw,
      _jsonParseError: err instanceof Error ? err.message : String(err),
    };
  }
}

async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data.length > 0) yield data;
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const data = tail.slice(5).trim();
      if (data.length > 0) yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

function mapOpenAIFinish(raw: string | null | undefined): FinishReason {
  if (raw === "stop" || raw === "end_turn") return "stop";
  if (raw === "tool_calls" || raw === "function_call" || raw === "tool_use") return "tool-calls";
  if (raw === "length" || raw === "max_tokens") return "length";
  if (raw === "content_filter" || raw === "safety") return "content-filter";
  return "unknown";
}

function formatUserContent(
  text: string,
  attachments?: ReadonlyArray<LoopAttachment>,
): string | Array<Record<string, unknown>> {
  if (!attachments || attachments.length === 0) return text;
  const parts: Array<Record<string, unknown>> = [];
  if (text.trim().length > 0) {
    parts.push({ type: "text", text });
  }
  for (const att of attachments) {
    if (att.type === "image" && att.dataUrl) {
      parts.push({ type: "image_url", image_url: { url: att.dataUrl } });
    } else if (att.type === "pdf" && att.dataUrl) {
      parts.push({
        type: "file",
        file: { filename: att.name, file_data: att.dataUrl },
      });
    } else if (att.textContent !== undefined) {
      parts.push({
        type: "text",
        text: `\n<attachment name="${att.name}">\n${att.textContent}\n</attachment>`,
      });
    }
  }
  return parts.length === 0 ? text : parts;
}

function buildOpenAIMessages(
  system: string,
  messages: ReadonlyArray<LoopMessage>,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (system.trim()) {
    out.push({ role: "system", content: system });
  }
  for (const msg of messages) {
    if (msg.role === "user") {
      out.push({ role: "user", content: formatUserContent(msg.text, msg.attachments) });
    } else if (msg.role === "synthetic") {
      out.push({ role: "user", content: msg.text });
    } else {
      const text = msg.content
        .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
        .map((p) => p.text)
        .join("");
      const reasoning = msg.content
        .filter((p): p is Extract<typeof p, { type: "reasoning" }> => p.type === "reasoning")
        .map((p) => p.text)
        .join("");
      const toolCalls = msg.content.filter(
        (p): p is Extract<typeof p, { type: "tool" }> => p.type === "tool",
      );
      const assistantMsg: Record<string, unknown> = {
        role: "assistant",
        content: text || (toolCalls.length > 0 ? null : ""),
      };
      if (reasoning) {
        assistantMsg["reasoning_content"] = reasoning;
      }
      if (toolCalls.length > 0) {
        assistantMsg["tool_calls"] = toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.input) },
        }));
      }
      out.push(assistantMsg);
      for (const tc of toolCalls) {
        if (tc.status === "success" || tc.status === "failed") {
          out.push({
            role: "tool",
            tool_call_id: tc.id,
            content:
              tc.status === "success" ? (tc.output ?? "") : `Error: ${tc.error ?? "Tool failed"}`,
          });
        } else {
          out.push({
            role: "tool",
            tool_call_id: tc.id,
            content: "Error: Tool execution did not complete.",
          });
        }
      }
    }
  }
  return out;
}

function extractReasoningText(delta: Record<string, unknown>): {
  readonly text: string;
  readonly signature?: string | undefined;
} {
  if (typeof delta["reasoning_content"] === "string" && delta["reasoning_content"].length > 0) {
    return {
      text: delta["reasoning_content"],
      signature: typeof delta["signature"] === "string" ? delta["signature"] : undefined,
    };
  }
  if (typeof delta["reasoning"] === "string" && delta["reasoning"].length > 0) {
    return { text: delta["reasoning"] };
  }
  const details = delta["reasoning_details"];
  if (Array.isArray(details)) {
    let combined = "";
    let sig: string | undefined;
    for (const item of details) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec["text"] === "string") combined += rec["text"];
      if (typeof rec["signature"] === "string") sig = rec["signature"];
    }
    if (combined) return { text: combined, signature: sig };
  }
  return { text: "" };
}

async function* streamOpenAIChat(request: LLMRequest): AsyncGenerator<StreamChunk> {
  const base = request.endpoint.baseUrl.replace(/\/+$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...request.endpoint.headers,
  };
  if (request.endpoint.apiKey) {
    headers["authorization"] = `Bearer ${request.endpoint.apiKey}`;
  }
  const body: Record<string, unknown> = {
    model: request.endpoint.model,
    messages: buildOpenAIMessages(request.system, request.messages),
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: request.maxTokens,
  };
  if (request.endpoint.temperature !== undefined) {
    body["temperature"] = request.endpoint.temperature;
  }
  if (request.endpoint.reasoningEffort && request.endpoint.reasoningEffort.trim().length > 0) {
    body["reasoning_effort"] = request.endpoint.reasoningEffort.trim().toLowerCase();
  }
  if (request.tools.length > 0) {
    body["tools"] = request.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(request.signal ? { signal: request.signal } : {}),
    });
  } catch (err) {
    if (request.signal?.aborted) {
      yield {
        type: "error",
        error: new AIError({
          reason: { _tag: "Network", message: "Request aborted", operation: "connect" },
        }),
      };
      return;
    }
    yield { type: "error", error: classifyNetworkError(err, "connect") };
    return;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    yield {
      type: "error",
      error: classifyHttpError(response.status, normalizeHeaders(response.headers), text),
    };
    return;
  }
  if (!response.body) {
    yield {
      type: "error",
      error: new AIError({
        reason: { _tag: "Provider", message: "Empty response body", problem: "incomplete-stream" },
      }),
    };
    return;
  }

  const pendingCalls = new Map<number, { id: string; name: string; args: string }>();
  const usedIds = new Set<string>();
  let lastToolIndex = -1;
  let finish: FinishReason = "unknown";
  let rawFinish: string | undefined;
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };

  try {
    for await (const data of readSseData(response.body)) {
      if (data === "[DONE]") break;
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(data) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (chunk["error"] && typeof chunk["error"] === "object") {
        const errText = JSON.stringify(chunk["error"]);
        yield { type: "error", error: classifyHttpError(500, {}, errText) };
        return;
      }

      const rawUsage = chunk["usage"] as Record<string, unknown> | undefined;
      if (rawUsage) {
        const promptDetails = rawUsage["prompt_tokens_details"] as
          | Record<string, unknown>
          | undefined;
        const completionDetails = rawUsage["completion_tokens_details"] as
          | Record<string, unknown>
          | undefined;
        usage = {
          inputTokens:
            typeof rawUsage["prompt_tokens"] === "number"
              ? rawUsage["prompt_tokens"]
              : usage.inputTokens,
          outputTokens:
            typeof rawUsage["completion_tokens"] === "number"
              ? rawUsage["completion_tokens"]
              : usage.outputTokens,
          ...(typeof promptDetails?.["cached_tokens"] === "number"
            ? { cacheReadInputTokens: promptDetails["cached_tokens"] }
            : typeof rawUsage["cache_read_input_tokens"] === "number"
              ? { cacheReadInputTokens: rawUsage["cache_read_input_tokens"] }
              : {}),
          ...(typeof rawUsage["cache_creation_input_tokens"] === "number"
            ? { cacheWriteInputTokens: rawUsage["cache_creation_input_tokens"] }
            : {}),
          ...(typeof completionDetails?.["reasoning_tokens"] === "number"
            ? { reasoningTokens: completionDetails["reasoning_tokens"] }
            : {}),
        };
      }

      const choices = chunk["choices"];
      const choice = Array.isArray(choices)
        ? (choices[0] as Record<string, unknown> | undefined)
        : undefined;
      if (!choice) continue;

      const delta = choice["delta"] as Record<string, unknown> | undefined;
      if (delta) {
        const reasoning = extractReasoningText(delta);
        if (reasoning.text) {
          yield {
            type: "reasoning-delta",
            text: reasoning.text,
            ...(reasoning.signature ? { signature: reasoning.signature } : {}),
          };
        }
        if (typeof delta["content"] === "string" && delta["content"].length > 0) {
          yield { type: "text-delta", text: delta["content"] };
        }
        const toolCalls = delta["tool_calls"];
        if (Array.isArray(toolCalls)) {
          for (const rawTc of toolCalls) {
            if (!rawTc || typeof rawTc !== "object") continue;
            const tc = rawTc as {
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            };
            let idx: number;
            if (typeof tc.index === "number") {
              idx = tc.index;
              lastToolIndex = idx;
            } else if (
              tc.id &&
              tc.id.trim().length > 0 &&
              lastToolIndex >= 0 &&
              pendingCalls.get(lastToolIndex)?.id &&
              pendingCalls.get(lastToolIndex)?.id !== tc.id.trim()
            ) {
              lastToolIndex += 1;
              idx = lastToolIndex;
            } else {
              if (lastToolIndex < 0) lastToolIndex = 0;
              idx = lastToolIndex;
            }
            const existing = pendingCalls.get(idx) ?? {
              id: tc.id || `call_${idx}_${Date.now()}`,
              name: "",
              args: "",
            };
            if (tc.id && tc.id.trim().length > 0) existing.id = tc.id.trim();
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.args += tc.function.arguments;
            pendingCalls.set(idx, existing);
          }
        }
      }

      if (typeof choice["finish_reason"] === "string" && choice["finish_reason"].length > 0) {
        rawFinish = choice["finish_reason"];
        finish = mapOpenAIFinish(rawFinish);
      }
    }
  } catch (err) {
    yield { type: "error", error: classifyNetworkError(err, "read") };
    return;
  }

  const orderedCalls = Array.from(pendingCalls.entries()).sort((a, b) => a[0] - b[0]);
  for (const [idx, tc] of orderedCalls) {
    if (!tc.name.trim()) continue;
    let id = tc.id.trim() || `call_${idx}`;
    if (usedIds.has(id)) id = `${id}_${idx}`;
    usedIds.add(id);
    yield {
      type: "tool-call",
      id,
      name: tc.name.trim(),
      input: safeJsonParse(tc.args),
      rawInput: tc.args,
    };
  }
  if (finish === "unknown" && pendingCalls.size > 0) finish = "tool-calls";
  if (finish === "unknown") finish = "stop";
  yield { type: "finish", finish, rawFinish, usage };
}

/**
 * Generates a single non-streaming completion (used by model-driven compaction and titles).
 */
export async function completeText(input: {
  readonly endpoint: LLMRequest["endpoint"];
  readonly system: string;
  readonly prompt: string;
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
}): Promise<string> {
  let out = "";
  for await (const chunk of streamLLM({
    endpoint: input.endpoint,
    system: input.system,
    messages: [{ role: "user", id: "compact_req", text: input.prompt }],
    tools: [],
    maxTokens: input.maxTokens ?? 2048,
    signal: input.signal,
  })) {
    if (chunk.type === "text-delta") out += chunk.text;
    if (chunk.type === "error") throw chunk.error;
  }
  return out.trim();
}

export function streamLLM(request: LLMRequest): AsyncGenerator<StreamChunk> {
  return streamOpenAIChat(request);
}
