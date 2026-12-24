import type { ImportedMessage } from "@von/contracts";

import {
  buildThread,
  normalizeText,
  nowIso,
  parseJsonl,
  readJsonFile,
  readTextFile,
  toIso,
  pathExists,
} from "../normalize.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";

const SOURCE = "grok-build" as const;

async function grokHome(): Promise<string> {
  const path = await import("node:path");
  const os = await import("node:os");
  const env = process.env.GROK_HOME;
  if (env && env.trim() !== "") return env;
  return path.join(os.homedir(), ".grok");
}

function mapRole(role: unknown): ImportedMessage["role"] | null {
  switch (role) {
    case "user":
    case "human":
      return "user";
    case "assistant":
    case "agent":
    case "bot":
      return "assistant";
    case "system":
      return "system";
    case "tool":
    case "tool_use":
    case "tool_result":
      return "tool";
    default:
      return null;
  }
}

function recordText(rec: Record<string, unknown>): string {
  if (typeof rec.content === "string") return rec.content;
  if (typeof rec.text === "string") return rec.text;
  if (typeof rec.message === "string") return rec.message;
  if (Array.isArray(rec.content)) {
    return (rec.content as unknown[])
      .map((p) => (typeof p === "string" ? p : ((p as Record<string, unknown>)?.text ?? "")))
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  // Grok ACP session/update style
  const update = rec.update as Record<string, unknown> | undefined;
  if (update != null) {
    if (typeof update.content === "string") return update.content;
    const content = update.content as Record<string, unknown> | undefined;
    if (content && typeof content.text === "string") return content.text;
  }
  return "";
}

function recordRole(rec: Record<string, unknown>): ImportedMessage["role"] | null {
  const r = mapRole(
    rec.role ??
      rec.type ??
      rec.sender ??
      (rec.update as Record<string, unknown> | undefined)?.sessionUpdate,
  );
  return r;
}

async function findSessionDirs(root: string): Promise<string[]> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const found: string[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 4) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
    }
    // a session dir has chat_history.jsonl or summary.json + updates.jsonl
    const hasChat = await pathExists(path.join(dir, "chat_history.jsonl"));
    const hasSummary = await pathExists(path.join(dir, "summary.json"));
    const hasUpdates = await pathExists(path.join(dir, "updates.jsonl"));
    if (hasChat || (hasSummary && hasUpdates)) found.push(dir);
  }
  await walk(root, 0);
  return [...new Set(found)];
}

function cwdFromEncoded(name: string): string | undefined {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export const grokBuildAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    const path = await import("node:path");
    const home = await grokHome();
    const sessionsRoot = path.join(home, "sessions");
    if (!(await pathExists(sessionsRoot))) return { available: false };
    const dirs = await findSessionDirs(sessionsRoot);
    return { available: dirs.length > 0, location: sessionsRoot };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    const path = await import("node:path");
    const home = await grokHome();
    const root = location ?? path.join(home, "sessions");
    const sessionDirs = await findSessionDirs(root);
    const threads = [];
    for (const dir of sessionDirs) {
      const chatPath = path.join(dir, "chat_history.jsonl");
      const updatesPath = path.join(dir, "updates.jsonl");
      const summary = (await readJsonFile(path.join(dir, "summary.json"))) as
        | Record<string, unknown>
        | undefined;
      const rawText = (await readTextFile(chatPath)) ?? (await readTextFile(updatesPath)) ?? "";
      const records = parseJsonl(rawText) as Record<string, unknown>[];
      const messages: ImportedMessage[] = records.flatMap((rec): ImportedMessage[] => {
        const role = recordRole(rec);
        if (role == null) return [];
        const text = normalizeText(recordText(rec));
        if (text === "") return [];
        const at = toIso(rec.timestamp ?? rec.created_at ?? rec.at, undefined);
        return [{ role, text, at }];
      });
      if (messages.length === 0) continue;
      const sessionId = String(
        summary?.sessionId ?? summary?.session_id ?? summary?.id ?? path.basename(dir),
      );
      const cwd = typeof summary?.cwd === "string" ? summary.cwd : undefined;
      const title =
        normalizeText(summary?.title ?? summary?.name ?? summary?.prompt ?? sessionId) || sessionId;
      threads.push(
        buildThread({
          source: SOURCE,
          externalId: sessionId,
          externalProjectId: cwd,
          title,
          createdAt: summary?.createdAt ?? summary?.created_at ?? messages[0]?.at,
          updatedAt: summary?.updatedAt ?? summary?.updated_at ?? messages[messages.length - 1]?.at,
          messages,
        }),
      );
    }
    // projects keyed by cwd
    const projMap = new Map<string, number>();
    for (const t of threads) {
      const key = t.externalProjectId ?? "unknown";
      projMap.set(key, (projMap.get(key) ?? 0) + 1);
    }
    const now = nowIso();
    const projects = [...projMap.entries()].map(([cwd, count]) => ({
      source: SOURCE,
      externalId: cwd,
      name: cwd === "unknown" ? "Grok Build" : path.basename(cwd) || cwd,
      workspaceRoot: cwd === "unknown" ? undefined : cwd,
      createdAt: now,
      updatedAt: now,
      threadCount: count,
    }));
    return { source: SOURCE, projects, threads };
  },
};

export function _grokCwdFromEncoded(name: string): string | undefined {
  return cwdFromEncoded(name);
}
