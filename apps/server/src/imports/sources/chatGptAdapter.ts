import type { ImportedMessage, ImportedProject } from "@von/contracts";

import { buildThread, normalizeText, nowIso, toIso, type ThreadBuildInput } from "../normalize.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";
import { isZip, readZipEntriesJson, readZipEntryJson } from "./zip.ts";

const SOURCE = "chatgpt" as const;

// ChatGPT content parts can be strings or structured objects.
function partToText(part: unknown): string {
  if (typeof part === "string") return part;
  if (part == null) return "";
  if (typeof part === "object") {
    const obj = part as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.content === "string") return obj.content;
    if (obj.asset_pointer || obj.type === "image_asset_pointer") return "[attachment]";
  }
  return "";
}

function messageText(message: Record<string, unknown>): string {
  const content = message.content;
  if (content == null) return typeof message.text === "string" ? message.text : "";
  if (typeof content === "string") return content;
  if (typeof content === "object") {
    const obj = content as Record<string, unknown>;
    if (Array.isArray(obj.parts))
      return obj.parts.map(partToText).filter(Boolean).join("\n").trim();
    if (typeof obj.text === "string") return obj.text;
    if (Array.isArray(content))
      return (content as unknown[]).map(partToText).filter(Boolean).join("\n").trim();
  }
  return "";
}

function mapRole(role: unknown): ImportedMessage["role"] | null {
  switch (role) {
    case "user":
      return "user";
    case "assistant":
    case "tool":
      return role === "assistant" ? "assistant" : "tool";
    case "system":
      return "system";
    default:
      return null;
  }
}

/** Flatten ChatGPT's `mapping` tree along `current_node` → root (displayed branch). */
function flattenMapping(conv: Record<string, unknown>): ImportedMessage[] {
  const mapping = conv.mapping as
    | Record<string, { message?: unknown; parent?: unknown }>
    | undefined;
  if (mapping == null) return [];

  const orderedIds: string[] = [];
  let cursor: string | undefined = (conv.current_node as string | undefined) ?? undefined;
  const guard = new Set<string>();
  while (cursor != null && mapping[cursor] != null && !guard.has(cursor)) {
    guard.add(cursor);
    orderedIds.push(cursor);
    cursor = (mapping[cursor]!.parent as string | undefined) ?? undefined;
  }
  orderedIds.reverse();

  // Fall back to insertion order if we couldn't walk from current_node.
  if (orderedIds.length === 0) orderedIds.push(...Object.keys(mapping));

  const messages: ImportedMessage[] = [];
  for (const id of orderedIds) {
    const node = mapping[id];
    const msg = node?.message as Record<string, unknown> | null | undefined;
    if (msg == null) continue;
    if (
      (msg.metadata as Record<string, unknown> | undefined)
        ?.is_visually_hidden_from_conversation === true
    )
      continue;
    const role = mapRole((msg.author as Record<string, unknown> | undefined)?.role);
    if (role == null) continue;
    const text = normalizeText(messageText(msg));
    if (text === "") continue;
    const at = toIso(msg.create_time, undefined);
    messages.push({ role, text, ...(at !== "" ? { at } : {}) });
  }
  return messages;
}

function conversationToThread(conv: Record<string, unknown>): ThreadBuildInput | null {
  const id = String(conv.id ?? conv.conversation_id ?? "");
  if (id === "") return null;
  const messages = flattenMapping(conv);
  if (messages.length === 0) return null;
  const projectId = typeof conv.project_id === "string" ? conv.project_id : undefined;
  const title = normalizeText(conv.title) || "Untitled";
  return {
    source: SOURCE,
    externalId: id,
    externalProjectId: projectId,
    title,
    createdAt: conv.create_time,
    updatedAt: conv.update_time,
    messages,
  };
}

async function readConversations(location: string): Promise<Record<string, unknown>[]> {
  if (await isZip(location)) {
    const entries = await readZipEntriesJson(location, (n) =>
      n.toLowerCase().endsWith("conversations.json"),
    );
    const flat: Record<string, unknown>[] = [];
    for (const e of entries) if (Array.isArray(e)) flat.push(...(e as Record<string, unknown>[]));
    return flat;
  }
  const { readFile } = await import("node:fs/promises");
  try {
    const raw = JSON.parse(await readFile(location, "utf8")) as unknown;
    if (Array.isArray(raw)) return raw as Record<string, unknown>[];
    return [];
  } catch {
    return [];
  }
}

async function readProjects(location: string): Promise<ImportedProject[]> {
  let raw: unknown;
  if (await isZip(location)) {
    raw = await readZipEntryJson(location, (n) => n.toLowerCase().endsWith("projects.json"));
  } else {
    const { readFile } = await import("node:fs/promises");
    const { join, dirname } = await import("node:path");
    raw = undefined;
    try {
      raw = JSON.parse(await readFile(join(dirname(location), "projects.json"), "utf8")) as unknown;
    } catch {
      raw = undefined;
    }
  }
  if (!Array.isArray(raw)) return [];
  const now = nowIso();
  return (raw as Record<string, unknown>[]).flatMap((p): ImportedProject[] => {
    const id = String(p.id ?? p.project_id ?? p.uuid ?? "");
    if (id === "") return [];
    const name = normalizeText(p.name ?? p.title) || "Project";
    return [
      {
        source: SOURCE,
        externalId: id,
        name,
        ...(typeof p.instructions === "string" ? { instructions: p.instructions } : {}),
        ...(typeof p.description === "string" ? { instructions: p.description } : {}),
        createdAt: toIso(p.created_at, now),
        updatedAt: toIso(p.updated_at, now),
        threadCount: 0,
      },
    ];
  });
}

export const chatGptAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    // ChatGPT consumer data isn't reliably on disk; require a user-picked export.
    return { available: false };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    if (location === undefined) return { source: SOURCE, projects: [], threads: [] };
    const [conversations, projects] = await Promise.all([
      readConversations(location),
      readProjects(location),
    ]);
    const threads = conversations.flatMap((c): ReturnType<typeof buildThread>[] => {
      const input = conversationToThread(c);
      return input ? [buildThread(input)] : [];
    });
    // Fill project thread counts.
    const counts = new Map<string, number>();
    for (const t of threads) {
      if (t.externalProjectId !== undefined)
        counts.set(t.externalProjectId, (counts.get(t.externalProjectId) ?? 0) + 1);
    }
    const finalProjects = projects.map((p) => ({
      ...p,
      threadCount: counts.get(p.externalId) ?? 0,
    }));
    return { source: SOURCE, projects: finalProjects, threads };
  },
};
