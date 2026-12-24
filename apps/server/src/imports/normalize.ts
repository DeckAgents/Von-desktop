// @effect-diagnostics-next-line nodeBuiltinImport:off -- SHA-256 hashing for deterministic import deduplication.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { ImportedMessage, ImportedThread, ImportSourceId } from "@von/contracts";

/** Stable SHA-256 over normalized content, for re-import convergence. */
export function hashContent(
  parts: ReadonlyArray<string | number | boolean | null | undefined>,
): string {
  const hash = NodeCrypto.createHash("sha256");
  for (const part of parts) {
    hash.update(String(part ?? ""));
    hash.update("\u0000");
  }
  return hash.digest("hex");
}

export function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  // Collapse trailing whitespace per line and normalize CRLF; keep content intact otherwise.
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

const FALLBACK_ISO = "1970-01-01T00:00:00.000Z";

/** Current UTC timestamp formatted as ISO-8601 via Effect DateTime. */
export function nowIso(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

/** Best-effort ISO-8601. Accepts ISO strings, epoch seconds/ms, or Date. */
export function toIso(value: unknown, fallback?: string): string {
  if (value == null || value === "") return fallback ?? nowIso();
  try {
    if (typeof value === "number") {
      const ms = value < 1e12 ? value * 1000 : value; // seconds vs ms
      const parsed = DateTime.make(ms);
      if (Option.isSome(parsed)) return DateTime.formatIso(parsed.value);
    }
    if (typeof value === "string") {
      // numeric strings may be epoch
      if (/^\d+(\.\d+)?$/.test(value)) {
        const num = Number(value);
        const ms = num < 1e12 ? num * 1000 : num;
        const parsed = DateTime.make(ms);
        if (Option.isSome(parsed)) return DateTime.formatIso(parsed.value);
      }
      const parsed = DateTime.make(value);
      if (Option.isSome(parsed)) return DateTime.formatIso(parsed.value);
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  } catch {
    // fall through
  }
  return fallback ?? FALLBACK_ISO;
}

/** Read a UTF-8 file, returning undefined instead of throwing. */
export async function readJsonFile(path: string): Promise<unknown | undefined> {
  try {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(path, "utf8");
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function readTextFile(path: string): Promise<string | undefined> {
  try {
    const { readFile } = await import("node:fs/promises");
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    const { access } = await import("node:fs/promises");
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Parse JSONL, skipping blank/invalid lines. */
export function parseJsonl(text: string): unknown[] {
  const out: unknown[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/** Cap message count/size; report omitted. Keeps the first user message + recent tail. */
export const MAX_MESSAGES_PER_THREAD = 5_000;
export const MAX_THREAD_TEXT_BYTES = 2 * 1024 * 1024;

export interface ThreadBuildInput {
  readonly source: ImportSourceId;
  readonly externalId: string;
  readonly externalProjectId?: string | undefined;
  readonly title: string;
  readonly createdAt?: unknown;
  readonly updatedAt?: unknown;
  readonly messages: ReadonlyArray<ImportedMessage>;
}

const trimMessages = (
  messages: ReadonlyArray<ImportedMessage>,
): { messages: ImportedMessage[]; omitted: number } => {
  // Drop empties first.
  const cleaned = messages.filter(
    (m) => normalizeText(m.text) !== "" || (m.attachments?.length ?? 0) > 0,
  );
  let bytes = 0;
  const kept: ImportedMessage[] = [];
  // Keep a leading first-user anchor + the most recent tail.
  const maxCount = MAX_MESSAGES_PER_THREAD;
  let start = 0;
  if (cleaned.length > maxCount) start = cleaned.length - maxCount + 1; // +1 leaves room for anchor
  for (let i = 0; i < cleaned.length; i++) {
    const msg = cleaned[i]!;
    const inAnchor = i === 0 && cleaned[0]?.role === "user";
    const inTail = i >= start;
    if (!inAnchor && !inTail && i < cleaned.length - 1) continue;
    const text = normalizeText(msg.text);
    bytes += text.length;
    kept.push({ ...msg, text });
  }
  // Enforce byte cap from the tail.
  let out = kept;
  if (bytes > MAX_THREAD_TEXT_BYTES) {
    const reversed: ImportedMessage[] = [];
    let b = 0;
    for (let i = kept.length - 1; i >= 0; i--) {
      const m = kept[i]!;
      b += m.text.length;
      if (b > MAX_THREAD_TEXT_BYTES && reversed.length > 0) break;
      reversed.push(m);
    }
    out = reversed.reverse();
  }
  const omitted = cleaned.length - out.length;
  return { messages: out, omitted: omitted > 0 ? omitted : 0 };
};

/** Build a normalized thread with truncation + stable hash. */
export function buildThread(input: ThreadBuildInput): ImportedThread {
  const { messages, omitted } = trimMessages(input.messages);
  const createdAt = toIso(input.createdAt, messages[0]?.at ?? nowIso());
  const updatedAt = toIso(input.updatedAt, messages[messages.length - 1]?.at ?? createdAt);
  const title = normalizeText(input.title) || "Untitled";
  const contentHash = hashContent([
    input.source,
    input.externalId,
    title,
    ...messages.flatMap((m) => [m.role, m.text]),
  ]);
  return {
    source: input.source,
    externalId: input.externalId,
    ...(input.externalProjectId !== undefined
      ? { externalProjectId: input.externalProjectId }
      : {}),
    title,
    createdAt,
    updatedAt,
    messages,
    omittedMessageCount: omitted,
    contentHash,
  };
}
