import type { ImportedMessage } from "@von/contracts";

import { normalizeText, toIso } from "../normalize.ts";

/** Parse Claude Code-style JSONL transcript lines into normalized messages. */
export function parseClaudeCodeJsonl(text: string): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = rec.type;
    if (
      type === "summary" ||
      type === "system" ||
      type === "file-history-snapshot" ||
      type === "queue-operation"
    )
      continue;
    const message = (rec.message as Record<string, unknown> | undefined) ?? rec;
    const role = message.role ?? type;
    const at = toIso(rec.timestamp ?? rec.createdAt ?? message.createdAt, undefined);

    const normalizedRole: ImportedMessage["role"] | null =
      role === "user" || type === "user"
        ? "user"
        : role === "assistant" || type === "assistant"
          ? "assistant"
          : null;
    if (normalizedRole == null) continue;

    const content = message.content;
    let text = "";
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      const parts: string[] = [];
      for (const block of content as Record<string, unknown>[]) {
        if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
        // tool_use / tool_result / image: collapsed, not replayed
      }
      text = parts.join("\n").trim();
    } else if (typeof message.text === "string") {
      text = message.text;
    }
    text = normalizeText(text);
    if (text === "") continue;
    messages.push({ role: normalizedRole, text, at });
  }
  return messages;
}
