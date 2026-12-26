// @effect-diagnostics nodeBuiltinImport:off
// Markdown slash command discovery & expansion mirroring D:\Opencode\packages\core\src\command.ts

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface CustomCommand {
  readonly name: string;
  readonly description?: string | undefined;
  readonly agent?: string | undefined;
  readonly model?: string | undefined;
  readonly template: string;
  readonly path: string;
}

function parseFrontMatter(raw: string): {
  readonly meta: Record<string, string>;
  readonly body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw.trim() };
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key && val) meta[key] = val;
  }
  return { meta, body: (match[2] ?? "").trim() };
}

function scanCommandDir(dir: string, out: Map<string, CustomCommand>, prefix = ""): void {
  if (!NodeFS.existsSync(dir)) return;
  let entries;
  try {
    entries = NodeFS.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanCommandDir(full, out, prefix ? `${prefix}:${entry.name}` : entry.name);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const base = entry.name.slice(0, -3);
      const name = prefix ? `${prefix}:${base}` : base;
      try {
        const raw = NodeFS.readFileSync(full, "utf8");
        const { meta, body } = parseFrontMatter(raw);
        if (!body) continue;
        out.set(name, {
          name,
          ...(meta["description"] ? { description: meta["description"] } : {}),
          ...(meta["agent"] ? { agent: meta["agent"] } : {}),
          ...(meta["model"] ? { model: meta["model"] } : {}),
          template: body,
          path: full,
        });
      } catch {
        /* ignore invalid command file */
      }
    }
  }
}

export function discoverCommands(cwd: string): ReadonlyArray<CustomCommand> {
  const map = new Map<string, CustomCommand>();
  const home = NodeOS.homedir();
  const dirs = [
    NodePath.join(home, ".config", "opencode", "commands"),
    NodePath.join(home, ".opencode", "commands"),
    NodePath.join(NodePath.resolve(cwd), ".opencode", "commands"),
    NodePath.join(NodePath.resolve(cwd), ".von", "commands"),
  ];
  for (const dir of dirs) {
    scanCommandDir(dir, map);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function expandCommandTemplate(template: string, rawArgs: string): string {
  const trimmed = rawArgs.trim();
  const tokens = trimmed ? (trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []) : [];
  const cleaned = tokens.map((t) => t.replace(/^["']|["']$/g, ""));
  let out = template.replace(/\$ARGUMENTS/g, trimmed);
  out = out.replace(/\$(\d+)/g, (_, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    return idx >= 0 && idx < cleaned.length ? cleaned[idx]! : "";
  });
  return out;
}

/**
 * If user message begins with `/commandName [args]`, expands it using discovered markdown commands.
 */
export function resolveSlashCommand(
  cwd: string,
  text: string,
): { readonly command: CustomCommand; readonly prompt: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-zA-Z0-9_:-]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const cmdName = match[1]!;
  const args = match[2] ?? "";
  const commands = discoverCommands(cwd);
  const cmd = commands.find((c) => c.name === cmdName);
  if (!cmd) return null;
  return { command: cmd, prompt: expandCommandTemplate(cmd.template, args) };
}
