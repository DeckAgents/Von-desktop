import type { ImportedMessage } from "@deckcode/contracts";

import { buildThread, normalizeText, nowIso, toIso, pathExists } from "../normalize.ts";
import { readSqliteRows, sqliteTables } from "../sqliteRead.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";

const SOURCE = "antigravity" as const;

async function conversationsDirs(): Promise<string[]> {
  const os = await import("node:os");
  const path = await import("node:path");
  const home = os.homedir();
  const gemini = process.env.GEMINI_HOME ?? path.join(home, ".gemini");
  return [
    path.join(gemini, "antigravity-ide", "conversations"),
    path.join(gemini, "antigravity", "conversations"),
    path.join(home, ".gemini", "antigravity-ide", "conversations"),
  ];
}

function mapRole(value: unknown): ImportedMessage["role"] | null {
  const v = String(value ?? "").toLowerCase();
  if (v.includes("user") || v === "human" || v === "1") return "user";
  if (v.includes("assistant") || v.includes("model") || v.includes("agent") || v === "2")
    return "assistant";
  if (v.includes("tool") || v.includes("function")) return "tool";
  if (v.includes("system")) return "system";
  return null;
}

function rowText(row: Record<string, unknown>): string {
  for (const key of ["content", "text", "message", "body", "value", "data"]) {
    const v = row[key];
    if (typeof v === "string" && v.trim() !== "") {
      // try nested JSON
      try {
        const parsed = JSON.parse(v);
        if (typeof parsed === "string") return parsed;
        if (parsed && typeof parsed === "object") {
          const inner =
            (parsed as Record<string, unknown>).text ?? (parsed as Record<string, unknown>).content;
          if (typeof inner === "string") return inner;
        }
      } catch {
        // plain string
      }
      return v;
    }
  }
  return "";
}

async function readAntigravityDb(dbPath: string): Promise<{
  messages: ImportedMessage[];
  title?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  cwd?: string;
}> {
  const tables = await sqliteTables(dbPath);
  let title: string | undefined;
  let cwd: string | undefined;

  // metadata table
  for (const metaTable of tables.filter((t) => /meta/i.test(t))) {
    const rows = await readSqliteRows(dbPath, `SELECT * FROM "${metaTable}"`);
    for (const r of rows as Record<string, unknown>[]) {
      for (const [k, v] of Object.entries(r)) {
        if (typeof v !== "string" || v.trim() === "") continue;
        if (/title|name/i.test(k) && !title) title = v;
        if (/cwd|directory|workspace|root/i.test(k) && !cwd) cwd = v;
      }
    }
  }

  // message-ish tables
  const messages: ImportedMessage[] = [];
  const messageTables = tables.filter((t) => !/meta/i.test(t));
  for (const table of messageTables) {
    const rows = await readSqliteRows(dbPath, `SELECT * FROM "${table}" ORDER BY rowid`);
    for (const r of rows as Record<string, unknown>[]) {
      const role = mapRole(r.role ?? r.type ?? r.sender ?? r.author ?? r.kind);
      if (role == null) continue;
      const text = normalizeText(rowText(r));
      if (text === "") continue;
      messages.push({
        role,
        text,
        at: toIso(r.timestamp ?? r.time ?? r.created_at ?? r.createdAt, undefined),
      });
    }
  }
  messages.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const result: {
    messages: ImportedMessage[];
    title?: string;
    createdAt?: unknown;
    updatedAt?: unknown;
    cwd?: string;
  } = { messages };
  if (title !== undefined) result.title = title;
  if (cwd !== undefined) result.cwd = cwd;
  return result;
}

export const antigravityAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    for (const dir of await conversationsDirs()) {
      if (await pathExists(dir)) return { available: true, location: dir };
    }
    return { available: false };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    let root = location;
    if (root === undefined) {
      for (const dir of await conversationsDirs())
        if (await pathExists(dir)) {
          root = dir;
          break;
        }
    }
    if (root === undefined) return { source: SOURCE, projects: [], threads: [] };

    const stat = await fs.stat(root).catch(() => undefined);
    const dbFiles: string[] = [];
    if (stat?.isDirectory()) {
      let entries: string[] = [];
      try {
        entries = await fs.readdir(root);
      } catch {
        entries = [];
      }
      for (const name of entries) if (name.endsWith(".db")) dbFiles.push(path.join(root, name));
    } else if (stat?.isFile() && root.endsWith(".db")) {
      dbFiles.push(root);
    }

    const threads = [];
    for (const db of dbFiles) {
      try {
        const { messages, title, createdAt, updatedAt, cwd } = await readAntigravityDb(db);
        const id = path.basename(db, ".db");
        if (messages.length === 0) continue; // transcript unavailable; skip
        threads.push(
          buildThread({
            source: SOURCE,
            externalId: id,
            externalProjectId: cwd,
            title: normalizeText(title) || id,
            createdAt: createdAt ?? messages[0]?.at,
            updatedAt: updatedAt ?? messages[messages.length - 1]?.at,
            messages,
          }),
        );
      } catch {
        // skip unreadable db
      }
    }
    const projMap = new Map<string, number>();
    for (const t of threads) {
      const key = t.externalProjectId ?? "antigravity";
      projMap.set(key, (projMap.get(key) ?? 0) + 1);
    }
    const now = nowIso();
    const projects = [...projMap.entries()].map(([key, count]) => ({
      source: SOURCE,
      externalId: key,
      name: key === "antigravity" ? "Antigravity" : key.split(/[\\/]/).filter(Boolean).pop() || key,
      workspaceRoot: key === "antigravity" ? undefined : key,
      createdAt: now,
      updatedAt: now,
      threadCount: count,
    }));
    return { source: SOURCE, projects, threads };
  },
};
