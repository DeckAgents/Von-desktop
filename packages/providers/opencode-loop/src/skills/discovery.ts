// @effect-diagnostics nodeBuiltinImport:off
// SKILL.md discovery & resource loading mirroring D:\Opencode\packages\core\src\skill\discovery.ts

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface DiscoveredSkill {
  readonly name: string;
  readonly description: string;
  readonly dir: string;
  readonly skillFile: string;
  readonly scope: "user" | "project";
}

function parseSkillFrontMatter(raw: string): {
  readonly name?: string;
  readonly description?: string;
  readonly body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { body: raw.trim() };
  let name: string | undefined;
  let description: string | undefined;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key === "name" && val) name = val;
    if (key === "description" && val) description = val;
  }
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    body: (match[2] ?? "").trim(),
  };
}

function scanSkillsRoot(
  root: string,
  scope: "user" | "project",
  out: Map<string, DiscoveredSkill>,
): void {
  if (!NodeFS.existsSync(root)) return;
  let entries;
  try {
    entries = NodeFS.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = NodePath.join(root, entry.name);
    const skillFile = NodePath.join(dir, "SKILL.md");
    if (!NodeFS.existsSync(skillFile)) continue;
    try {
      const raw = NodeFS.readFileSync(skillFile, "utf8");
      const parsed = parseSkillFrontMatter(raw);
      const name = parsed.name || entry.name;
      const description = parsed.description || `Skill from ${entry.name}`;
      if (!parsed.body) continue;
      out.set(name, { name, description, dir, skillFile, scope });
    } catch {
      /* skip invalid skill */
    }
  }
}

export function discoverSkills(cwd: string): ReadonlyArray<DiscoveredSkill> {
  const map = new Map<string, DiscoveredSkill>();
  const home = NodeOS.homedir();
  const userRoots = [
    NodePath.join(home, ".config", "opencode", "skills"),
    NodePath.join(home, ".opencode", "skills"),
    NodePath.join(home, ".agents", "skills"),
  ];
  for (const root of userRoots) {
    scanSkillsRoot(root, "user", map);
  }
  // Project skills override user skills of the same name.
  const projectRoots = [
    NodePath.join(NodePath.resolve(cwd), ".opencode", "skills"),
    NodePath.join(NodePath.resolve(cwd), ".von", "skills"),
    NodePath.join(NodePath.resolve(cwd), ".agents", "skills"),
  ];
  for (const root of projectRoots) {
    scanSkillsRoot(root, "project", map);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function listSupportingFiles(dir: string, baseDir: string, out: string[], limit = 40): void {
  if (out.length >= limit) return;
  let entries;
  try {
    entries = NodeFS.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= limit) return;
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      listSupportingFiles(full, baseDir, out, limit);
    } else if (entry.isFile() && full !== NodePath.join(baseDir, "SKILL.md")) {
      out.push(NodePath.relative(baseDir, full));
    }
  }
}

export function loadSkillContent(skill: DiscoveredSkill, resource?: string): string {
  if (resource && resource.trim().length > 0) {
    const resolved = NodePath.resolve(skill.dir, resource.trim());
    const rel = NodePath.relative(skill.dir, resolved);
    if (rel.startsWith("..") || NodePath.isAbsolute(rel)) {
      throw new Error(`Resource path escapes skill directory: ${resource}`);
    }
    if (!NodeFS.existsSync(resolved)) {
      throw new Error(`Skill resource not found: ${resource}`);
    }
    return NodeFS.readFileSync(resolved, "utf8");
  }

  const raw = NodeFS.readFileSync(skill.skillFile, "utf8");
  const parsed = parseSkillFrontMatter(raw);
  const files: string[] = [];
  listSupportingFiles(skill.dir, skill.dir, files);
  const header = `<skill name="${skill.name}" dir="${skill.dir}">`;
  const filesNote =
    files.length > 0 ? `\n\nSupporting files:\n${files.map((f) => `- ${f}`).join("\n")}` : "";
  return `${header}\n${parsed.body}${filesNote}\n</skill>`;
}
