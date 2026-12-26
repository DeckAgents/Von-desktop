// @effect-diagnostics nodeBuiltinImport:off
// Agent definitions mirroring D:\Opencode\packages\core\src\agent.ts

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { PermissionRule } from "../permission.ts";

export type AgentMode = "primary" | "subagent" | "all";

export interface AgentDefinition {
  readonly id: string;
  readonly description: string;
  readonly mode: AgentMode;
  readonly prompt: string;
  readonly model?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxSteps?: number | undefined;
  readonly allowedTools?: ReadonlyArray<string> | undefined;
  readonly deniedTools?: ReadonlyArray<string> | undefined;
  readonly permissionOverrides?: ReadonlyArray<PermissionRule> | undefined;
  readonly hidden?: boolean | undefined;
}

export const BUILT_IN_AGENTS: ReadonlyArray<AgentDefinition> = [
  {
    id: "build",
    description: "Primary software engineering agent with full workspace tools.",
    mode: "primary",
    prompt: [
      "You are a skilled software engineering agent running inside Von's built-in OpenCode AI loop.",
      "Use the provided tools to inspect the workspace, edit files, run commands, manage todos, and verify your work directly.",
      "Keep changes clean, minimal, and well-tested. Reply concisely with what you did.",
    ].join("\n"),
    maxSteps: 60,
  },
  {
    id: "plan",
    description:
      "Read-only planning agent that inspects the codebase and produces an implementation plan.",
    mode: "primary",
    prompt: [
      "You are a read-only planning architect running inside Von's built-in OpenCode AI loop.",
      "Inspect the codebase using read, glob, grep, and search tools. Never modify files or run mutating commands.",
      "Produce a thorough, concrete Markdown implementation plan with file paths, steps, risks, and verification criteria.",
    ].join("\n"),
    maxSteps: 30,
    permissionOverrides: [
      { tool: "write", decision: "deny" },
      { tool: "edit", decision: "deny" },
      { tool: "patch", decision: "deny" },
      { tool: "bash", decision: "deny" },
      { tool: "image_generate", decision: "deny" },
      { tool: "video_generate", decision: "deny" },
      { tool: "mcp_*", decision: "deny" },
    ],
  },
  {
    id: "general",
    description:
      "General-purpose subagent for focused research, exploration, or delegated implementation tasks.",
    mode: "subagent",
    prompt: [
      "You are a focused subagent delegated by a parent agent inside Von.",
      "Complete the assigned task thoroughly using the available tools, verify your output, and return a clear, concise summary of findings or changes.",
    ].join("\n"),
    maxSteps: 30,
  },
];

function parseAgentMarkdown(id: string, raw: string): AgentDefinition | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    const body = raw.trim();
    if (!body) return null;
    return { id, description: `Custom agent ${id}`, mode: "all", prompt: body };
  }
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
  const body = (match[2] ?? "").trim();
  if (!body) return null;
  const rawMode = meta["mode"];
  const mode: AgentMode =
    rawMode === "primary" || rawMode === "subagent" || rawMode === "all" ? rawMode : "all";
  const maxSteps = meta["maxsteps"] ? Number.parseInt(meta["maxsteps"], 10) : undefined;
  const temperature = meta["temperature"] ? Number.parseFloat(meta["temperature"]) : undefined;
  const allowedTools = meta["tools"]
    ? meta["tools"]
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : undefined;

  return {
    id,
    description: meta["description"] ?? `Custom agent ${id}`,
    mode,
    prompt: body,
    ...(meta["model"] ? { model: meta["model"] } : {}),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isFinite(maxSteps) && (maxSteps ?? 0) > 0 ? { maxSteps } : {}),
    ...(allowedTools && allowedTools.length > 0 ? { allowedTools } : {}),
    hidden: meta["hidden"] === "true",
  };
}

export class AgentRegistry {
  private readonly agents = new Map<string, AgentDefinition>();

  constructor(cwd?: string) {
    for (const def of BUILT_IN_AGENTS) {
      this.agents.set(def.id, def);
    }
    if (cwd) this.loadCustomAgents(cwd);
  }

  private loadCustomAgents(cwd: string): void {
    const home = NodeOS.homedir();
    const dirs = [
      NodePath.join(home, ".config", "opencode", "agents"),
      NodePath.join(home, ".opencode", "agents"),
      NodePath.join(NodePath.resolve(cwd), ".opencode", "agents"),
      NodePath.join(NodePath.resolve(cwd), ".von", "agents"),
    ];
    for (const dir of dirs) {
      if (!NodeFS.existsSync(dir)) continue;
      let entries;
      try {
        entries = NodeFS.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        const id = entry.name.slice(0, -3).trim();
        if (!id) continue;
        try {
          const parsed = parseAgentMarkdown(
            id,
            NodeFS.readFileSync(NodePath.join(dir, entry.name), "utf8"),
          );
          if (parsed) this.agents.set(id, parsed);
        } catch {
          /* ignore invalid agent file */
        }
      }
    }
  }

  get(id: string): AgentDefinition | undefined {
    return this.agents.get(id);
  }

  resolve(id?: string): AgentDefinition {
    if (id && this.agents.has(id)) return this.agents.get(id)!;
    return this.agents.get("build")!;
  }

  list(): ReadonlyArray<AgentDefinition> {
    return [...this.agents.values()];
  }

  listSubagents(): ReadonlyArray<AgentDefinition> {
    return [...this.agents.values()].filter((a) => a.mode !== "primary" && !a.hidden);
  }
}
