import type { AgentDefinition } from "../agents/registry.ts";
import type { McpClientPool } from "../mcp/client.ts";
import type { PluginToolRegistration } from "../plugins/loader.ts";
import type { HostServices } from "../runtime/host-services.ts";
import type { SubagentRuntime } from "../subagents/runtime.ts";
import type { ToolDefinition } from "../types.ts";
import type { ToolExecutionContext, ToolRegistration } from "./common.ts";
import { ToolError } from "./common.ts";
import { editTool } from "./edit.ts";
import { globTool } from "./glob.ts";
import { grepTool } from "./grep.ts";
import { makeMcpTools } from "./mcp.ts";
import { makeMediaTools } from "./media.ts";
import { patchTool } from "./patch.ts";
import { makePlatformTools } from "./platform.ts";
import { questionTool } from "./question.ts";
import { readTool } from "./read.ts";
import { shellTool } from "./shell.ts";
import { makeSkillTool } from "./skill.ts";
import { makeSubagentTool } from "./subagent.ts";
import { todoReadTool, todoWriteTool } from "./todo.ts";
import { makeWebTools } from "./web.ts";
import { writeTool } from "./write.ts";

export const CORE_TOOLS: ReadonlyArray<ToolRegistration> = [
  readTool,
  writeTool,
  editTool,
  patchTool,
  globTool,
  grepTool,
  shellTool,
  todoWriteTool,
  todoReadTool,
  questionTool,
];

export const BUILT_IN_TOOL_DEFINITIONS: ReadonlyArray<ToolDefinition> = CORE_TOOLS.map(
  (t) => t.definition,
);

function matchesToolFilter(name: string, pattern: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return name.startsWith(pattern.slice(0, -1));
  return name === pattern;
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolRegistration>();

  constructor(entries: ReadonlyArray<ToolRegistration>) {
    for (const entry of entries) {
      this.tools.set(entry.definition.name, entry);
    }
  }

  getDefinitions(): ReadonlyArray<ToolDefinition> {
    return [...this.tools.values()].map((t) => t.definition);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): ToolRegistration | undefined {
    return this.tools.get(name);
  }

  async execute(
    name: string,
    input: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) throw new ToolError(`Unknown tool: ${name}`);
    return await tool.execute(input, ctx);
  }
}

export interface BuildToolRegistryInput {
  readonly cwd: string;
  readonly agent?: AgentDefinition | undefined;
  readonly host?: HostServices | undefined;
  readonly subagentRuntime?: SubagentRuntime | undefined;
  readonly mcpPool?: McpClientPool | undefined;
  readonly plugins?: ReadonlyArray<PluginToolRegistration> | undefined;
  readonly includeSubagentTool?: boolean | undefined;
}

export function buildToolRegistry(input: BuildToolRegistryInput): ToolRegistry {
  const entries: ToolRegistration[] = [
    ...CORE_TOOLS,
    makeSkillTool(input.cwd),
    ...makeWebTools(input.host),
    ...makeMediaTools(input.host),
    ...makePlatformTools(input.host),
  ];

  if (input.subagentRuntime && input.includeSubagentTool !== false) {
    entries.push(makeSubagentTool(input.subagentRuntime));
  }
  if (input.mcpPool) {
    entries.push(...makeMcpTools(input.mcpPool, input.agent?.id));
  }
  if (input.plugins) {
    for (const plugin of input.plugins) {
      entries.push({
        definition: plugin.definition,
        execute: async (args, ctx) => plugin.execute(args, { cwd: ctx.cwd, signal: ctx.signal }),
      });
    }
  }

  const filtered = entries.filter((entry) => {
    const name = entry.definition.name;
    if (input.agent?.allowedTools && input.agent.allowedTools.length > 0) {
      const ok = input.agent.allowedTools.some((p) => matchesToolFilter(name, p));
      if (!ok) return false;
    }
    if (input.agent?.deniedTools && input.agent.deniedTools.length > 0) {
      if (input.agent.deniedTools.some((p) => matchesToolFilter(name, p))) return false;
    }
    return true;
  });

  return new ToolRegistry(filtered);
}
