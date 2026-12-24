import type { ImportedMessage } from "@von/contracts";

import {
  buildThread,
  normalizeText,
  nowIso,
  readJsonFile,
  readTextFile,
  pathExists,
} from "../normalize.ts";
import type {
  AdapterDetection,
  ImportSourceAdapter,
  SourceSnapshot,
} from "./ImportSourceAdapter.ts";
import { parseClaudeCodeJsonl } from "./claudeJsonl.ts";

const SOURCE = "claude-cowork" as const;

async function claudeAppRoots(): Promise<string[]> {
  const os = await import("node:os");
  const path = await import("node:path");
  const home = os.homedir();
  return [
    path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Claude"),
    path.join(home, "Library", "Application Support", "Claude"),
    path.join(home, ".config", "Claude"),
  ];
}

const SESSION_ROOT_NAMES = ["local-agent-mode-sessions", "claude-code-sessions"];

async function findSessionRoots(appRoots: string[]): Promise<string[]> {
  const path = await import("node:path");
  const roots: string[] = [];
  for (const app of appRoots) {
    for (const name of SESSION_ROOT_NAMES) {
      const candidate = path.join(app, name);
      if (await pathExists(candidate)) roots.push(candidate);
    }
  }
  return roots;
}

async function claudeProjectsRoot(): Promise<string> {
  const os = await import("node:os");
  const path = await import("node:path");
  return path.join(os.homedir(), ".claude", "projects");
}

async function findManifests(root: string): Promise<string[]> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const found: string[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 5) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && e.name.startsWith("local_") && e.name.endsWith(".json"))
        found.push(full);
    }
  }
  await walk(root, 0);
  return found;
}

async function findSpaces(
  root: string,
): Promise<Map<string, { name?: string; instructions?: string }>> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const map = new Map<string, { name?: string; instructions?: string }>();
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 5) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.name === "spaces.json") {
        const raw = await readJsonFile(full);
        const list = Array.isArray(raw)
          ? raw
          : (raw as Record<string, unknown> | undefined)?.spaces;
        if (Array.isArray(list)) {
          for (const s of list as Record<string, unknown>[]) {
            const id = String(s.id ?? s.spaceId ?? s.uuid ?? "");
            if (id === "") continue;
            const name =
              typeof s.name === "string"
                ? s.name
                : typeof s.title === "string"
                  ? s.title
                  : undefined;
            const instructions =
              typeof s.instructions === "string"
                ? s.instructions
                : typeof s.memory === "string"
                  ? s.memory
                  : undefined;
            const entry: { name?: string; instructions?: string } = {};
            if (name !== undefined) entry.name = name;
            if (instructions !== undefined) entry.instructions = instructions;
            map.set(id, entry);
          }
        }
      }
    }
  }
  await walk(root, 0);
  return map;
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return undefined;
}

async function locateTranscript(
  manifest: Record<string, unknown>,
  manifestDir: string,
  projectsRoot: string,
): Promise<string | undefined> {
  const path = await import("node:path");
  const fs = await import("node:fs/promises");

  // 1) explicit transcript fields in the manifest
  const explicit = firstString(manifest, [
    "transcriptPath",
    "transcript",
    "jsonlPath",
    "historyPath",
    "sessionPath",
    "auditPath",
  ]);
  if (explicit) {
    const resolved = path.isAbsolute(explicit) ? explicit : path.resolve(manifestDir, explicit);
    if (await pathExists(resolved)) return resolved;
  }
  // 2) sibling audit.jsonl
  const audit = path.join(manifestDir, "audit.jsonl");
  if (await pathExists(audit)) return audit;

  // 3) ~/.claude/projects/<cwd>/<uuid>.jsonl join
  const uuid = firstString(manifest, [
    "sessionUuid",
    "uuid",
    "claudeSessionId",
    "sessionId",
    "id",
  ])?.replace(/^local_/, "");
  const cwd = firstString(manifest, [
    "cwd",
    "projectPath",
    "workspace",
    "folder",
    "workingDirectory",
  ]);
  if (uuid != null) {
    if (cwd != null) {
      const encoded = cwd.replace(/[\\/:.]/g, "-");
      const candidate = path.join(projectsRoot, encoded, `${uuid}.jsonl`);
      if (await pathExists(candidate)) return candidate;
    }
    // scan projects root for <uuid>.jsonl
    try {
      const projects = await fs.readdir(projectsRoot);
      for (const proj of projects) {
        const candidate = path.join(projectsRoot, proj, `${uuid}.jsonl`);
        if (await pathExists(candidate)) return candidate;
      }
    } catch {
      // no projects root
    }
  }
  return undefined;
}

export const claudeCoworkAdapter: ImportSourceAdapter = {
  id: SOURCE,
  async detect(): Promise<AdapterDetection> {
    const roots = await findSessionRoots(await claudeAppRoots());
    if (roots.length === 0) return { available: false };
    const manifests = (await Promise.all(roots.map(findManifests))).flat();
    return {
      available: true,
      location: roots[0],
      threadCountHint: manifests.length,
    } as AdapterDetection & { threadCountHint?: number };
  },
  async open(location: string | undefined): Promise<SourceSnapshot> {
    const roots =
      location !== undefined ? [location] : await findSessionRoots(await claudeAppRoots());
    const projectsRoot = await claudeProjectsRoot();
    const threads = [];

    for (const root of roots) {
      const manifests = await findManifests(root);
      for (const manifestPath of manifests) {
        const path = await import("node:path");
        const manifest = (await readJsonFile(manifestPath)) as Record<string, unknown> | undefined;
        if (manifest == null) continue;
        const manifestDir = path.dirname(manifestPath);
        const transcriptPath = await locateTranscript(manifest, manifestDir, projectsRoot);
        let messages: ImportedMessage[] = [];
        if (transcriptPath !== undefined) {
          const raw = await readTextFile(transcriptPath);
          if (raw != null) messages = parseClaudeCodeJsonl(raw);
        }
        // fall back to any inline messages in the manifest
        if (messages.length === 0 && Array.isArray(manifest.messages)) {
          messages = parseClaudeCodeJsonl(
            (manifest.messages as unknown[]).map((m) => JSON.stringify(m)).join("\n"),
          );
        }
        if (messages.length === 0) continue; // transcript unavailable; skip

        const sessionId =
          firstString(manifest, ["sessionUuid", "uuid", "id"])?.replace(/^local_/, "") ??
          path.basename(manifestPath, ".json");
        const spaceId = firstString(manifest, ["spaceId", "projectId", "spaceUuid"]);
        const title =
          normalizeText(firstString(manifest, ["title", "name", "summary"])) ||
          messages
            .find((m) => m.role === "user")
            ?.text.split("\n")[0]
            ?.slice(0, 80) ||
          sessionId;
        threads.push(
          buildThread({
            source: SOURCE,
            externalId: sessionId,
            externalProjectId: spaceId ?? "cowork",
            title,
            createdAt: manifest.createdAt ?? manifest.created_at ?? messages[0]?.at,
            updatedAt:
              manifest.updatedAt ??
              manifest.updated_at ??
              manifest.lastModified ??
              messages[messages.length - 1]?.at,
            messages,
          }),
        );
      }
    }

    // projects from spaces
    const spaces = new Map<string, { name?: string; instructions?: string }>();
    for (const root of roots) for (const [k, v] of await findSpaces(root)) spaces.set(k, v);
    const counts = new Map<string, number>();
    for (const t of threads) {
      const key = t.externalProjectId ?? "cowork";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const now = nowIso();
    const projects = [...counts.entries()].map(([key, count]) => ({
      source: SOURCE,
      externalId: key,
      name: spaces.get(key)?.name ?? (key === "cowork" ? "Cowork" : key),
      ...(spaces.get(key)?.instructions !== undefined
        ? { instructions: spaces.get(key)!.instructions! }
        : {}),
      createdAt: now,
      updatedAt: now,
      threadCount: count,
    }));
    return { source: SOURCE, projects, threads };
  },
};
