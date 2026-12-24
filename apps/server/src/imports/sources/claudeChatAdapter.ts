import type { ImportedMessage, ImportedProject } from "@von/contracts";

import { buildThread, normalizeText, nowIso, toIso } from "../normalize.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";
import { isZip, readZipEntriesJson, readZipEntryJson } from "./zip.ts";

const SOURCE = "claude-chat" as const;

function contentToText(msg: Record<string, unknown>): string {
  // Newer exports carry `content` blocks; older carry `text`.
  if (Array.isArray(msg.content)) {
    const parts = (msg.content as Record<string, unknown>[]).map((block) => {
      if (typeof block === "string") return block;
      if (block?.type === "text" && typeof block.text === "string") return block.text;
      if (block?.type === "tool_use" || block?.type === "tool_result") return ""; // collapsed
      return "";
    });
    const joined = parts.filter(Boolean).join("\n").trim();
    if (joined !== "") return joined;
  }
  return typeof msg.text === "string" ? msg.text : "";
}

function mapSender(sender: unknown): ImportedMessage["role"] {
  return sender === "human" || sender === "user" ? "user" : "assistant";
}

async function readJsonArray(location: string, suffix: string): Promise<Record<string, unknown>[]> {
  if (await isZip(location)) {
    const entries = await readZipEntriesJson(location, (n) => n.toLowerCase().endsWith(suffix));
    const flat: Record<string, unknown>[] = [];
    for (const e of entries) if (Array.isArray(e)) flat.push(...(e as Record<string, unknown>[]));
    return flat;
  }
  const { readFile } = await import("node:fs/promises");
  try {
    const parsed = JSON.parse(await readFile(location, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as Record<string, unknown>[]) : [];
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
    try {
      raw = JSON.parse(await readFile(join(dirname(location), "projects.json"), "utf8")) as unknown;
    } catch {
      raw = undefined;
    }
  }
  if (!Array.isArray(raw)) return [];
  const now = nowIso();
  return (raw as Record<string, unknown>[]).flatMap((p): ImportedProject[] => {
    const id = String(p.uuid ?? p.id ?? "");
    if (id === "") return [];
    return [
      {
        source: SOURCE,
        externalId: id,
        name: normalizeText(p.name ?? p.title) || "Project",
        ...(typeof p.description === "string" ? { instructions: p.description } : {}),
        createdAt: toIso(p.created_at, now),
        updatedAt: toIso(p.updated_at, now),
        threadCount: 0,
      },
    ];
  });
}

export const claudeChatAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    return { available: false }; // claude.ai data isn't reliably on disk; require export ZIP
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    if (location === undefined) return { source: SOURCE, projects: [], threads: [] };
    // A user may point directly at conversations.json inside an extracted folder.
    const convPath = location.toLowerCase().endsWith("conversations.json") ? location : location;
    const conversations = await readJsonArray(convPath, "conversations.json");
    const projects = await readProjects(location);
    const threads = conversations.flatMap((c) => {
      const id = String(c.uuid ?? c.id ?? "");
      if (id === "") return [];
      const chatMessages = Array.isArray(c.chat_messages)
        ? (c.chat_messages as Record<string, unknown>[])
        : [];
      const messages: ImportedMessage[] = chatMessages.flatMap((m): ImportedMessage[] => {
        const text = normalizeText(contentToText(m));
        if (text === "") return [];
        const at = toIso(m.created_at, undefined);
        return [{ role: mapSender(m.sender ?? m.role), text, at }];
      });
      if (messages.length === 0) return [];
      const projectId =
        typeof c.project_uuid === "string"
          ? c.project_uuid
          : typeof c.project_id === "string"
            ? c.project_id
            : undefined;
      return [
        buildThread({
          source: SOURCE,
          externalId: id,
          externalProjectId: projectId,
          title: normalizeText(c.name ?? c.title) || "Untitled",
          createdAt: c.created_at,
          updatedAt: c.updated_at,
          messages,
        }),
      ];
    });
    const counts = new Map<string, number>();
    for (const t of threads)
      if (t.externalProjectId !== undefined)
        counts.set(t.externalProjectId, (counts.get(t.externalProjectId) ?? 0) + 1);
    return {
      source: SOURCE,
      projects: projects.map((p) => ({ ...p, threadCount: counts.get(p.externalId) ?? 0 })),
      threads,
    };
  },
};
