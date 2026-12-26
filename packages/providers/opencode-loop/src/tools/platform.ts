import type { HostServices } from "../runtime/host-services.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makePlatformTools(host?: HostServices): ReadonlyArray<ToolRegistration> {
  const tools: ToolRegistration[] = [];

  if (host?.listModels) {
    tools.push({
      definition: {
        name: "models",
        description: "List currently available models from connected providers in 9Router.",
        parameters: {
          type: "object",
          properties: {
            kind: {
              type: "string",
              description: "Optional model kind filter (e.g. 'llm', 'image', 'video').",
            },
            refresh: { type: "boolean", description: "Refresh catalog from providers." },
          },
        },
      },
      execute: async (input) => {
        const list = await host.listModels!({
          kind: typeof input["kind"] === "string" ? input["kind"].trim() || undefined : undefined,
          refresh: input["refresh"] === true,
        });
        return list.length > 0 ? truncateToolOutput(list.join("\n")) : "(no models available)";
      },
    });
  }

  if (host?.worktreeStatus) {
    tools.push({
      definition: {
        name: "worktree_status",
        description: "Inspect the current thread's Git worktree branch and path via Von.",
        parameters: { type: "object", properties: {} },
      },
      execute: async (_input, ctx) => {
        const status = await host.worktreeStatus!({
          threadId: ctx.threadId ?? "",
          cwd: ctx.cwd,
        });
        return JSON.stringify(status, null, 2);
      },
    });
  }

  if (host?.worktreeListRefs) {
    tools.push({
      definition: {
        name: "worktree_list_refs",
        description: "List Git branch/ref names in the active repository via Von.",
        parameters: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Maximum refs to return (default 50)." },
          },
        },
      },
      execute: async (input, ctx) => {
        const limit =
          typeof input["limit"] === "number" && input["limit"] > 0
            ? Math.min(200, Math.floor(input["limit"]))
            : 50;
        const refs = await host.worktreeListRefs!({ cwd: ctx.cwd, limit });
        return refs.length > 0 ? refs.join("\n") : "(no refs found)";
      },
    });
  }

  if (host?.listAutomations) {
    tools.push({
      definition: {
        name: "automation_list",
        description: "List Von scheduled tasks / automations.",
        parameters: { type: "object", properties: {} },
      },
      execute: async () => {
        const tasks = await host.listAutomations!();
        if (tasks.length === 0) return "(no scheduled automations)";
        return tasks
          .map(
            (t) =>
              `- ${t.id} [${t.enabled ? "enabled" : "disabled"}] ${t.name}${t.schedule ? ` (${t.schedule})` : ""}`,
          )
          .join("\n");
      },
    });
  }

  if (host?.runAutomationNow) {
    tools.push({
      definition: {
        name: "automation_run",
        description: "Trigger an existing Von scheduled task immediately by id.",
        parameters: {
          type: "object",
          properties: { id: { type: "string", description: "Scheduled task id." } },
          required: ["id"],
        },
      },
      execute: async (input) => {
        const id = typeof input["id"] === "string" ? input["id"].trim() : "";
        if (!id) throw new ToolError("automation_run requires id");
        return await host.runAutomationNow!(id);
      },
    });
  }

  if (host?.setAutomationEnabled) {
    tools.push({
      definition: {
        name: "automation_toggle",
        description: "Enable or disable a Von scheduled task by id.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "Scheduled task id." },
            enabled: { type: "boolean", description: "Desired enabled state." },
          },
          required: ["id", "enabled"],
        },
      },
      execute: async (input) => {
        const id = typeof input["id"] === "string" ? input["id"].trim() : "";
        if (!id || typeof input["enabled"] !== "boolean") {
          throw new ToolError("automation_toggle requires id and boolean enabled");
        }
        return await host.setAutomationEnabled!(id, input["enabled"]);
      },
    });
  }

  if (host?.searchThreads) {
    tools.push({
      definition: {
        name: "thread_search",
        description: "Search prior Von conversation threads by keyword.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query." },
            limit: { type: "number", description: "Max hits (default 10)." },
          },
          required: ["query"],
        },
      },
      execute: async (input) => {
        const query = typeof input["query"] === "string" ? input["query"].trim() : "";
        if (!query) throw new ToolError("thread_search requires a non-empty query");
        const limit =
          typeof input["limit"] === "number" && input["limit"] > 0
            ? Math.min(30, Math.floor(input["limit"]))
            : 10;
        const hits = await host.searchThreads!(query, limit);
        if (hits.length === 0) return "(no matching threads)";
        return hits
          .map((h) => `- ${h.threadId}: ${h.title}${h.snippet ? `: ${h.snippet}` : ""}`)
          .join("\n");
      },
    });
  }

  return tools;
}
