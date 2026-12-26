// @effect-diagnostics nodeBuiltinImport:off
// AGENTS.md / project instruction discovery with hierarchy, caching, and size caps.
// Mirrors D:\Opencode\packages\core\src\instruction-discovery.ts

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const INSTRUCTION_FILENAMES = ["AGENTS.md", "CLAUDE.md", ".opencode/instructions.md"] as const;
const MAX_SINGLE_FILE_BYTES = 32 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024;

export interface InstructionEntry {
  readonly path: string;
  readonly content: string;
}

const cache = new Map<
  string,
  { readonly mtimeSum: number; readonly entries: ReadonlyArray<InstructionEntry> }
>();

function collectCandidatePaths(cwd: string): ReadonlyArray<string> {
  const paths: string[] = [];
  const home = NodeOS.homedir();
  const userCandidates = [
    NodePath.join(home, ".config", "opencode", "AGENTS.md"),
    NodePath.join(home, ".opencode", "AGENTS.md"),
  ];
  for (const p of userCandidates) {
    if (NodeFS.existsSync(p)) paths.push(p);
  }

  // Walk from workspace root up to git root (or drive root) so outer instructions precede local ones.
  const lineage: string[] = [];
  let current = NodePath.resolve(cwd);
  for (let i = 0; i < 16; i++) {
    lineage.push(current);
    if (NodeFS.existsSync(NodePath.join(current, ".git"))) break;
    const parent = NodePath.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  lineage.reverse();

  for (const dir of lineage) {
    for (const filename of INSTRUCTION_FILENAMES) {
      const candidate = NodePath.join(dir, filename);
      if (NodeFS.existsSync(candidate) && !paths.includes(candidate)) {
        paths.push(candidate);
      }
    }
  }
  return paths;
}

export function discoverInstructions(cwd: string): ReadonlyArray<InstructionEntry> {
  const candidates = collectCandidatePaths(cwd);
  let mtimeSum = 0;
  for (const p of candidates) {
    try {
      mtimeSum += NodeFS.statSync(p).mtimeMs;
    } catch {
      /* ignore */
    }
  }

  const key = NodePath.resolve(cwd);
  const cached = cache.get(key);
  if (cached && cached.mtimeSum === mtimeSum && cached.entries.length === candidates.length) {
    return cached.entries;
  }

  const entries: InstructionEntry[] = [];
  let total = 0;
  for (const p of candidates) {
    if (total >= MAX_TOTAL_BYTES) break;
    try {
      const stat = NodeFS.statSync(p);
      if (!stat.isFile()) continue;
      let raw = NodeFS.readFileSync(p, "utf8").trim();
      if (!raw) continue;
      if (raw.length > MAX_SINGLE_FILE_BYTES) {
        raw = `${raw.slice(0, MAX_SINGLE_FILE_BYTES)}\n... [truncated]`;
      }
      if (total + raw.length > MAX_TOTAL_BYTES) {
        raw = `${raw.slice(0, MAX_TOTAL_BYTES - total)}\n... [truncated]`;
      }
      total += raw.length;
      entries.push({ path: p, content: raw });
    } catch {
      /* skip unreadable */
    }
  }

  cache.set(key, { mtimeSum, entries });
  return entries;
}

export function formatInstructionsBlock(entries: ReadonlyArray<InstructionEntry>): string {
  if (entries.length === 0) return "";
  return entries
    .map((entry) => `<instructions path="${entry.path}">\n${entry.content}\n</instructions>`)
    .join("\n\n");
}

export function clearInstructionCache(cwd?: string): void {
  if (cwd) cache.delete(NodePath.resolve(cwd));
  else cache.clear();
}
