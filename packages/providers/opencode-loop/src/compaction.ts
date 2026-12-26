// Core logic mirroring D:\Opencode\packages\core\src\session\compaction.ts
// Supports model-driven summarization via 9Router with deterministic fallback.

import { completeText } from "./stream-client.ts";
import type { LoopMessage, ModelEndpointConfig } from "./types.ts";

export const RESERVE_SHARE = 0.15;
export const RESERVE_MIN = 16_000;
export const SHRINK_STEPS = [0.85, 0.7, 0.5, 0.35] as const;

export const COMPACTION_SYSTEM =
  "You summarize software engineering conversations precisely so another agent can seamlessly continue the work.";

export const COMPACTION_PROMPT = [
  "Summarize the conversation so far so another agent can seamlessly continue the work.",
  "Use these Markdown sections:",
  "## Goal",
  "## Completed Work",
  "## Current State & Modified Files",
  "## Key Decisions & Constraints",
  "## Next Steps",
  "Be concise, exact about file paths, and preserve important error messages or requirements.",
].join("\n");

export function estimateTokens(system: string, messages: ReadonlyArray<LoopMessage>): number {
  let chars = system.length;
  for (const message of messages) {
    if (message.role === "user" || message.role === "synthetic") {
      chars += message.text.length + 16;
      continue;
    }
    for (const part of message.content) {
      if (part.type === "text" || part.type === "reasoning") {
        chars += part.text.length + 8;
      } else {
        chars +=
          part.name.length +
          JSON.stringify(part.input).length +
          (part.output?.length ?? 0) +
          (part.error?.length ?? 0) +
          32;
      }
    }
  }
  return Math.ceil(chars / 4);
}

export function contextReserve(contextWindow: number): number {
  return Math.max(RESERVE_MIN, Math.floor(contextWindow * RESERVE_SHARE));
}

export function needsAutoCompaction(
  estimatedTokens: number,
  contextWindow: number,
  maxOutputTokens: number,
): boolean {
  const usable = Math.max(
    0,
    contextWindow - Math.max(contextReserve(contextWindow), maxOutputTokens),
  );
  return usable > 0 && estimatedTokens >= usable;
}

function serializeForCompaction(messages: ReadonlyArray<LoopMessage>): string {
  const lines: string[] = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      lines.push(`USER: ${msg.text.slice(0, 2000)}`);
    } else if (msg.role === "synthetic") {
      lines.push(`NOTE: ${msg.text.slice(0, 1500)}`);
    } else {
      for (const part of msg.content) {
        if (part.type === "text" && part.text.trim()) {
          lines.push(`ASSISTANT: ${part.text.slice(0, 2000)}`);
        } else if (part.type === "tool") {
          lines.push(
            `TOOL ${part.name} (${part.status}): ${JSON.stringify(part.input).slice(0, 400)} => ${(part.output ?? part.error ?? "").slice(0, 600)}`,
          );
        }
      }
    }
  }
  const combined = lines.join("\n");
  return combined.length > 48_000 ? combined.slice(-48_000) : combined;
}

export function buildFallbackSummary(messages: ReadonlyArray<LoopMessage>): string {
  const goals: string[] = [];
  const files = new Set<string>();
  const toolSummary: string[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      const trimmed = message.text.trim();
      if (trimmed.length > 0 && goals.length < 4) {
        goals.push(trimmed.slice(0, 300));
      }
    } else if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "tool") {
          const pathArg = part.input["file_path"] ?? part.input["path"];
          if (typeof pathArg === "string") files.add(pathArg);
          toolSummary.push(`- ${part.name} (${part.status})`);
        }
      }
    }
  }

  return [
    "## Goal",
    goals.length > 0 ? goals.map((g) => `- ${g}`).join("\n") : "- Continue the active task.",
    "",
    "## Completed Work",
    toolSummary.length > 0
      ? toolSummary.slice(-20).join("\n")
      : "- Prior conversation turns compacted.",
    "",
    "## Current State & Modified Files",
    files.size > 0 ? [...files].map((f) => `- ${f}`).join("\n") : "- No tracked file paths.",
    "",
    "## Key Decisions & Constraints",
    "- Preserve workspace state and user instructions from prior turns.",
    "",
    "## Next Steps",
    "- Continue from the latest user request using the workspace state on disk.",
  ].join("\n");
}

/**
 * Generates a model-driven compaction summary via the active 9Router endpoint,
 * falling back cleanly to a deterministic structured summary on error.
 */
export async function generateCompactionSummary(input: {
  readonly endpoint: ModelEndpointConfig;
  readonly messages: ReadonlyArray<LoopMessage>;
  readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly summary: string; readonly usedModel: boolean }> {
  try {
    const transcript = serializeForCompaction(input.messages);
    const summary = await completeText({
      endpoint: input.endpoint,
      system: COMPACTION_SYSTEM,
      prompt: `${COMPACTION_PROMPT}\n\n<conversation>\n${transcript}\n</conversation>`,
      maxTokens: Math.min(2048, input.endpoint.maxOutputTokens ?? 2048),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (summary.length >= 30) {
      return { summary, usedModel: true };
    }
  } catch {
    /* fall through to deterministic summary */
  }
  return { summary: buildFallbackSummary(input.messages), usedModel: false };
}
