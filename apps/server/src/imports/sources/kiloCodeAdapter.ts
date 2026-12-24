import type { ImportedMessage } from "@von/contracts";

import {
  buildThread,
  normalizeText,
  readJsonFile,
  readTextFile,
  toIso,
  pathExists,
} from "../normalize.ts";
import { readSqliteRows, sqliteTables } from "../sqliteRead.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";

const SOURCE = "kilo-code" as const;

async function vscodeGlobalStorageRoots(): Promise<string[]> {
  const os = await import("node:os");
  const path = await import("node:path");
  const home = os.homedir();
  const appName = "kilocode.kilo-code";
  const roots = [
    path.join(
      process.env.APPDATA ?? path.join(home, "AppData", "Roaming"),
      "Code",
      "User",
      "globalStorage",
      appName,
    ),
    path.join(home, ".config", "Code", "User", "globalStorage", appName),
    path.join(home, "Library", "Application Support", "Code", "User", "globalStorage", appName),
    // Cursor / other VS Code forks also host Kilo
    path.join(
      process.env.APPDATA ?? path.join(home, "AppData", "Roaming"),
      "Cursor",
      "User",
      "globalStorage",
      appName,
    ),
  ];
  return roots;
}

async function kiloRoot(): Promise<string | undefined> {
  const roots = await vscodeGlobalStorageRoots();
  for (const r of roots) if (await pathExists(r)) return r;
  return undefined;
}

function clineMessageToImported(m: Record<string, unknown>): ImportedMessage | null {
  const at = toIso(m.ts, undefined);
  const text = normalizeText(m.text);
  // Cline/Kilo say/ask taxonomy -> normalized roles.
  if (m.type === "say") {
    if (m.say === "user_feedback") return { role: "user", text, at };
    if (m.say === "text" || m.say === "completion_result")
      return text === "" ? null : { role: "assistant", text, at };
    if (m.say === "api_req_started") return null;
    if (typeof m.say === "string" && m.say.includes("tool"))
      return { role: "tool", text: text || `[tool]`, at };
    return text === "" ? null : { role: "assistant", text, at };
  }
  if (m.type === "ask") {
    // asks prompt the user; keep the question text as assistant
    return text === "" ? null : { role: "assistant", text, at };
  }
  return null;
}

async function readLegacyTasks(root: string): Promise<SourceSnapshot> {
  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  const tasksDir = path.join(root, "tasks");
  const threads = [];
  let taskIds: string[] = [];
  try {
    taskIds = (await fs.readdir(tasksDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    taskIds = [];
  }
  for (const taskId of taskIds) {
    const dir = path.join(tasksDir, taskId);
    const raw = await readTextFile(path.join(dir, "ui_messages.json"));
    const parsed = raw ? safeJsonArray(raw) : [];
    const messages = parsed.flatMap((m): ImportedMessage[] => {
      const mapped = clineMessageToImported(m as Record<string, unknown>);
      return mapped ? [mapped] : [];
    });
    if (messages.length === 0) continue;
    const meta = (await readJsonFile(path.join(dir, "task_metadata.json"))) as
      | Record<string, unknown>
      | undefined;
    const cwd = typeof meta?.cwd === "string" ? meta.cwd : undefined;
    threads.push(
      buildThread({
        source: SOURCE,
        externalId: taskId,
        externalProjectId: cwd,
        title: normalizeText(meta?.title) || firstUserTitle(messages) || taskId,
        createdAt: meta?.createdAt ?? meta?.created_at ?? messages[0]?.at,
        updatedAt: meta?.updatedAt ?? meta?.updated_at ?? messages[messages.length - 1]?.at,
        messages,
      }),
    );
  }
  return { source: SOURCE, projects: [], threads };
}

function firstUserTitle(messages: ReadonlyArray<ImportedMessage>): string | undefined {
  const first = messages.find((m) => m.role === "user");
  if (!first) return undefined;
  return first.text.split("\n")[0]?.slice(0, 80);
}

function safeJsonArray(text: string): unknown[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

async function readSqliteKilo(dbPath: string): Promise<SourceSnapshot> {
  const tables = await sqliteTables(dbPath);
  // Best-effort: find a session-ish table + message table.
  const sessionTable = tables.find((t) => /session/i.test(t));
  const messageTable =
    tables.find((t) => /message/i.test(t)) ?? tables.find((t) => /task/i.test(t));
  if (sessionTable == null || messageTable == null)
    return { source: SOURCE, projects: [], threads: [] };

  const sessions = await readSqliteRows(dbPath, `SELECT * FROM "${sessionTable}"`);
  const threads = [];
  for (const s of sessions) {
    const rec = s as Record<string, unknown>;
    const id = String(rec.id ?? rec.session_id ?? rec.sessionId ?? "");
    if (id === "") continue;
    const msgRows = await readSqliteRows(
      dbPath,
      `SELECT * FROM "${messageTable}" WHERE session_id = ? OR sessionId = ? ORDER BY rowid`,
      [id, id],
    );
    const messages = msgRows.flatMap((m): ImportedMessage[] => {
      const data =
        typeof (m as Record<string, unknown>).data === "string"
          ? safeParse((m as Record<string, unknown>).data as string)
          : (m as Record<string, unknown>);
      const role = data.role === "user" ? "user" : data.role === "assistant" ? "assistant" : null;
      if (role == null) return [];
      const text = normalizeText(
        typeof data.text === "string"
          ? data.text
          : typeof data.content === "string"
            ? data.content
            : "",
      );
      if (text === "") return [];
      return [
        {
          role,
          text,
          at: toIso(data.time_created ?? data.created_at ?? data.timestamp, undefined),
        },
      ];
    });
    if (messages.length === 0) continue;
    threads.push(
      buildThread({
        source: SOURCE,
        externalId: id,
        externalProjectId: typeof rec.directory === "string" ? rec.directory : undefined,
        title: normalizeText(rec.title) || id,
        createdAt: rec.time_created ?? rec.created_at,
        updatedAt: rec.time_updated ?? rec.updated_at,
        messages,
      }),
    );
  }
  return { source: SOURCE, projects: [], threads };
}

function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export const kiloCodeAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    const root = await kiloRoot();
    if (root === undefined) return { available: false };
    return { available: true, location: root };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    const root = location ?? (await kiloRoot());
    if (root === undefined) return { source: SOURCE, projects: [], threads: [] };

    // If pointed at a SQLite db directly:
    if (root.endsWith(".db") || root.endsWith(".sqlite")) return readSqliteKilo(root);

    // Legacy tasks layout first.
    const legacy = await readLegacyTasks(root);
    if (legacy.threads.length > 0) return legacy;

    // Fall back to a nested SQLite store.
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const candidates: string[] = [];
    async function findDbs(dir: string, depth: number): Promise<void> {
      if (depth > 3) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await findDbs(full, depth + 1);
        else if (e.name.endsWith(".db") || e.name.endsWith(".sqlite")) candidates.push(full);
      }
    }
    await findDbs(root, 0);
    for (const db of candidates) {
      const snap = await readSqliteKilo(db);
      if (snap.threads.length > 0) return snap;
    }
    return { source: SOURCE, projects: [], threads: [] };
  },
};
