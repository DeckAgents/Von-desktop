// @effect-diagnostics nodeBuiltinImport:off
// Workspace & user plugin/custom-tool loader with per-plugin error isolation.
// Mirrors the custom tool contract from D:\Opencode\packages\plugin.

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { ToolDefinition } from "../types.ts";

export interface PluginToolRegistration {
  readonly definition: ToolDefinition;
  readonly execute: (
    args: Record<string, unknown>,
    ctx: { readonly cwd: string; readonly signal?: AbortSignal | undefined },
  ) => Promise<string>;
}

export interface LoadedPlugins {
  readonly tools: ReadonlyArray<PluginToolRegistration>;
  readonly errors: ReadonlyArray<{ readonly file: string; readonly error: string }>;
}

// Loads workspace/user JS/MJS/TS tool plugins with per-plugin error isolation.
export async function loadWorkspacePlugins(cwd: string): Promise<LoadedPlugins> {
  const home = NodeOS.homedir();
  const dirs = [
    NodePath.join(home, ".config", "opencode", "tools"),
    NodePath.join(NodePath.resolve(cwd), ".opencode", "tools"),
    NodePath.join(NodePath.resolve(cwd), ".opencode", "plugins"),
    NodePath.join(NodePath.resolve(cwd), ".von", "tools"),
  ];

  const tools: PluginToolRegistration[] = [];
  const errors: Array<{ readonly file: string; readonly error: string }> = [];

  const normalizeEntry = (raw: unknown, file: string) => {
    if (!raw || typeof raw !== "object") return;
    const rec = raw as Record<string, unknown>;
    const name = typeof rec["name"] === "string" ? rec["name"].trim() : "";
    const execute = rec["execute"];
    if (!name || typeof execute !== "function") return;
    const description =
      typeof rec["description"] === "string" ? rec["description"] : `Custom tool ${name}`;
    const parameters =
      rec["parameters"] && typeof rec["parameters"] === "object"
        ? (rec["parameters"] as Record<string, unknown>)
        : { type: "object", properties: {} };
    tools.push({
      definition: { name, description, parameters },
      execute: async (args, ctx) => {
        try {
          const result = await (execute as (a: unknown, c: unknown) => unknown)(args, ctx);
          return typeof result === "string" ? result : JSON.stringify(result, null, 2);
        } catch (err) {
          throw new Error(
            `Custom tool "${name}" (${NodePath.basename(file)}) failed: ${err instanceof Error ? err.message : String(err)}`,
            { cause: err },
          );
        }
      },
    });
  };

  for (const dir of dirs) {
    if (!NodeFS.existsSync(dir)) continue;
    let entries;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(mjs|js|ts|cjs)$/.test(entry.name)) continue;
      const fullPath = NodePath.join(dir, entry.name);
      try {
        const mod = (await import(NodeURL.pathToFileURL(fullPath).href)) as Record<string, unknown>;
        if (Array.isArray(mod["tools"])) {
          for (const t of mod["tools"]) normalizeEntry(t, fullPath);
        } else if (Array.isArray(mod["default"])) {
          for (const t of mod["default"]) normalizeEntry(t, fullPath);
        } else if (mod["default"]) {
          const def = mod["default"] as Record<string, unknown>;
          if (Array.isArray(def["tools"])) {
            for (const t of def["tools"]) normalizeEntry(t, fullPath);
          } else {
            normalizeEntry(def, fullPath);
          }
        } else {
          normalizeEntry(mod, fullPath);
        }
      } catch (err) {
        errors.push({
          file: fullPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return { tools, errors };
}
