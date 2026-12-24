import type { ImportedMessage } from "@von/contracts";

import {
  buildThread,
  normalizeText,
  nowIso,
  readJsonFile,
  toIso,
  pathExists,
} from "../normalize.ts";
import { readSqliteRows, sqliteTables } from "../sqliteRead.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";

const SOURCE = "opencode" as const;

function openCodeDataDir(): Promise<string> {
  return import("node:path").then(async (path) => {
    const os = await import("node:os");
    const xdg = process.env.XDG_DATA_HOME;
    if (xdg && xdg.trim() !== "") return path.join(xdg, "opencode");
    return path.join(os.homedir(), ".local", "share", "opencode");
  });
}

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return (value as Record<string, unknown>) ?? {};
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function partText(
  part: Record<string, unknown>,
): { role: ImportedMessage["role"]; text: string } | null {
  const type = part.type;
  if (type === "text" || type === "reasoning") {
    const text = normalizeText(part.text);
    if (text === "") return null;
    return { role: type === "reasoning" ? "assistant" : "assistant", text };
  }
  if (type === "tool") {
    // collapsed tool card
    const tool = String(part.tool ?? part.name ?? "tool");
    return { role: "tool", text: `[tool: ${tool}]` };
  }
  return null;
}

async function readSqliteSource(dbPath: string): Promise<SourceSnapshot> {
  const tables = await sqliteTables(dbPath);
  const hasPart = tables.includes("part") || tables.includes("session_message");
  const sessions = await readSqliteRows(
    dbPath,
    "SELECT id, project_id, directory, title, time_created, time_updated FROM session",
  );
  const projects = await readSqliteRows(dbPath, "SELECT id, worktree, name FROM project");
  const threads = [];

  for (const session of sessions) {
    const sessionId = String((session as Record<string, unknown>).id ?? "");
    if (sessionId === "") continue;
    const messages = await readSqliteRows(
      dbPath,
      "SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id",
      [sessionId],
    );
    const orderedMessages = [...messages].sort((a, b) => {
      const ta = Number((a as Record<string, unknown>).time_created ?? 0);
      const tb = Number((b as Record<string, unknown>).time_created ?? 0);
      return ta - tb;
    });

    const imported: ImportedMessage[] = [];
    for (const msg of orderedMessages) {
      const m = msg as Record<string, unknown>;
      const data = parseJson(m.data);
      const role = data.role === "user" ? "user" : data.role === "assistant" ? "assistant" : null;
      if (role == null) continue;
      const at = toIso(m.time_created, undefined);
      if (hasPart) {
        const parts = await readSqliteRows(
          dbPath,
          "SELECT data FROM part WHERE message_id = ? ORDER BY id",
          [String(m.id ?? "")],
        );
        const texts = parts.flatMap((p): ImportedMessage[] => {
          const parsed = partText(parseJson((p as Record<string, unknown>).data));
          return parsed ? [{ role: parsed.role, text: parsed.text, at }] : [];
        });
        if (texts.length > 0) {
          // ensure the user/assistant wrapper carries role
          imported.push({
            role,
            text: texts
              .filter((t) => t.role !== "tool")
              .map((t) => t.text)
              .join("\n")
              .trim(),
            at,
          });
          for (const t of texts.filter((t) => t.role === "tool")) imported.push(t);
        } else {
          // fallback: text inside message data
          const text = normalizeText(typeof data.text === "string" ? data.text : "");
          if (text !== "") imported.push({ role, text, at });
        }
      } else {
        const text = normalizeText(typeof data.text === "string" ? data.text : "");
        if (text !== "") imported.push({ role, text, at });
      }
    }
    if (imported.length === 0) continue;
    const s = session as Record<string, unknown>;
    const cwd = typeof s.directory === "string" ? s.directory : undefined;
    threads.push(
      buildThread({
        source: SOURCE,
        externalId: sessionId,
        externalProjectId: typeof s.project_id === "string" ? s.project_id : cwd,
        title: normalizeText(s.title) || sessionId,
        createdAt: s.time_created,
        updatedAt: s.time_updated,
        messages: imported,
      }),
    );
  }

  const projMap = new Map<string, number>();
  for (const t of threads) {
    const key = t.externalProjectId ?? "unknown";
    projMap.set(key, (projMap.get(key) ?? 0) + 1);
  }
  // workspace roots from session.directory
  const dirMap = new Map<string, number>();
  for (const s of sessions) {
    const dir = String((s as Record<string, unknown>).directory ?? "");
    if (dir !== "") dirMap.set(dir, (dirMap.get(dir) ?? 0) + 1);
  }
  const now = nowIso();
  const projRows = projects as Record<string, unknown>[];
  const projectsOut = [...dirMap.entries()].map(([dir, count]) => {
    const proj = projRows.find((p) => String(p.worktree ?? "") === dir);
    return {
      source: SOURCE,
      externalId: String(proj?.id ?? dir),
      name: String(proj?.name ?? "") || dir.split(/[\\/]/).filter(Boolean).pop() || dir,
      workspaceRoot: dir,
      createdAt: now,
      updatedAt: now,
      threadCount: count,
    };
  });
  return { source: SOURCE, projects: projectsOut, threads };
}

async function readJsonStore(storageRoot: string): Promise<SourceSnapshot> {
  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  const sessionDir = path.join(storageRoot, "session");
  const messageDir = path.join(storageRoot, "message");
  const partDir = path.join(storageRoot, "part");
  const threads = [];
  let sessionFiles: string[] = [];
  try {
    const projects = await fs.readdir(sessionDir);
    for (const proj of projects) {
      const inner = await fs.readdir(path.join(sessionDir, proj)).catch(() => []);
      for (const f of inner)
        if (f.endsWith(".json")) sessionFiles.push(path.join(sessionDir, proj, f));
    }
  } catch {
    sessionFiles = [];
  }
  for (const file of sessionFiles) {
    const session = (await readJsonFile(file)) as Record<string, unknown> | undefined;
    if (session == null) continue;
    const sessionId = String(session.id ?? path.basename(file, ".json"));
    let msgFiles: string[] = [];
    try {
      msgFiles = (await fs.readdir(path.join(messageDir, sessionId))).filter((f) =>
        f.endsWith(".json"),
      );
    } catch {
      msgFiles = [];
    }
    const imported: ImportedMessage[] = [];
    const ordered: { id: string; at: number; rec: Record<string, unknown> }[] = [];
    for (const mf of msgFiles) {
      const rec = (await readJsonFile(path.join(messageDir, sessionId, mf))) as
        | Record<string, unknown>
        | undefined;
      if (rec == null) continue;
      ordered.push({ id: mf, at: Number(rec.time_created ?? rec.timeCreated ?? 0), rec });
    }
    ordered.sort((a, b) => a.at - b.at);
    for (const { rec } of ordered) {
      const role = rec.role === "user" ? "user" : rec.role === "assistant" ? "assistant" : null;
      if (role == null) continue;
      const msgId = String(rec.id ?? "");
      let partFiles: string[] = [];
      try {
        partFiles = (await fs.readdir(path.join(partDir, msgId))).filter((f) =>
          f.endsWith(".json"),
        );
      } catch {
        partFiles = [];
      }
      const texts: string[] = [];
      for (const pf of partFiles) {
        const part = (await readJsonFile(path.join(partDir, msgId, pf))) as
          | Record<string, unknown>
          | undefined;
        if (part == null) continue;
        const parsed = partText(part);
        if (parsed && parsed.role !== "tool") texts.push(parsed.text);
      }
      const text = normalizeText(
        texts.join("\n") || (typeof rec.text === "string" ? rec.text : ""),
      );
      if (text === "") continue;
      imported.push({ role, text, at: toIso(rec.time_created ?? rec.timeCreated, undefined) });
    }
    if (imported.length === 0) continue;
    const cwd = typeof session.directory === "string" ? session.directory : undefined;
    threads.push(
      buildThread({
        source: SOURCE,
        externalId: sessionId,
        externalProjectId: typeof session.projectID === "string" ? session.projectID : cwd,
        title: normalizeText(session.title) || sessionId,
        createdAt:
          (session.time as { created?: unknown; updated?: unknown } | undefined)?.created ??
          session.time_created,
        updatedAt:
          (session.time as { created?: unknown; updated?: unknown } | undefined)?.updated ??
          session.time_updated,
        messages: imported,
      }),
    );
  }
  return { source: SOURCE, projects: [], threads };
}

export const openCodeAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    const path = await import("node:path");
    const dataDir = await openCodeDataDir();
    const dbPath = path.join(dataDir, "opencode.db");
    if (await pathExists(dbPath)) return { available: true, location: dbPath };
    const storage = path.join(dataDir, "storage");
    if (await pathExists(path.join(storage, "session")))
      return { available: true, location: storage };
    return { available: false };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    const path = await import("node:path");
    const dataDir = await openCodeDataDir();
    let target = location ?? path.join(dataDir, "opencode.db");
    if (!(await pathExists(target))) {
      const storage = path.join(dataDir, "storage");
      target = (await pathExists(storage)) ? storage : target;
    }
    // user-picked folder
    const stat = await import("node:fs/promises").then((fs) =>
      fs.stat(target).catch(() => undefined),
    );
    if (stat?.isDirectory()) {
      const db = path.join(target, "opencode.db");
      if (await pathExists(db)) return readSqliteSource(db);
      return readJsonStore(
        path.join(target, "storage").length > 0 && (await pathExists(path.join(target, "storage")))
          ? path.join(target, "storage")
          : target,
      );
    }
    if (target.endsWith(".db") || target.endsWith(".sqlite")) return readSqliteSource(target);
    return readJsonStore(target);
  },
};
