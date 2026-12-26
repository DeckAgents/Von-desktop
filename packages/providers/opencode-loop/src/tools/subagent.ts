import type { SubagentRuntime } from "../subagents/runtime.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makeSubagentTool(runtime: SubagentRuntime): ToolRegistration {
  return {
    definition: {
      name: "subagent",
      description:
        "Delegate a focused task to a subagent (runs in its own persisted child session). Supports synchronous wait, background execution, follow-up by session_id, and listing/cancelling child jobs.",
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Clear task instructions for the subagent." },
          description: { type: "string", description: "Short label describing the task." },
          agent: {
            type: "string",
            description:
              "Subagent id (e.g. 'general' or a custom agent name). Defaults to 'general'.",
          },
          model: {
            type: "string",
            description: "Optional model override from the connected 9Router catalog.",
          },
          background: {
            type: "boolean",
            description: "If true, launch asynchronously and inject <background-result> when done.",
          },
          session_id: {
            type: "string",
            description: "Existing child session id to continue with a follow-up prompt.",
          },
          action: {
            type: "string",
            enum: ["run", "list", "cancel"],
            description: "Operation mode (default 'run').",
          },
        },
      },
    },
    execute: async (input, ctx) => {
      const action = typeof input["action"] === "string" ? input["action"] : "run";
      if (action === "list") {
        const list = runtime.listChildren();
        if (list.length === 0) return "(no subagents spawned in this session)";
        return list
          .map(
            (c) =>
              `- ${c.sessionId} [${c.status}] agent=${c.agent} depth=${c.depth} desc=${c.description}`,
          )
          .join("\n");
      }
      if (action === "cancel") {
        const targetId = typeof input["session_id"] === "string" ? input["session_id"].trim() : "";
        if (!targetId) throw new ToolError("subagent cancel requires session_id");
        const ok = await runtime.cancel(targetId);
        return ok
          ? `Cancelled subagent ${targetId}`
          : `Subagent ${targetId} is not currently running.`;
      }

      const prompt = typeof input["prompt"] === "string" ? input["prompt"].trim() : "";
      if (!prompt) throw new ToolError("subagent requires a non-empty prompt");
      const description =
        typeof input["description"] === "string" && input["description"].trim()
          ? input["description"].trim()
          : prompt.slice(0, 60);
      const agent =
        typeof input["agent"] === "string" && input["agent"].trim()
          ? input["agent"].trim()
          : "general";
      const model =
        typeof input["model"] === "string" && input["model"].trim()
          ? input["model"].trim()
          : undefined;
      const sessionId =
        typeof input["session_id"] === "string" && input["session_id"].trim()
          ? input["session_id"].trim()
          : undefined;
      const background = input["background"] === true;

      try {
        const outcome = await runtime.spawn({
          prompt,
          description,
          agentId: agent,
          model,
          sessionId,
          background,
          signal: ctx.signal,
        });
        if (outcome.background) {
          return `Started background subagent ${outcome.sessionId} (${agent}). You will receive a <background-result> notification when it finishes.`;
        }
        return truncateToolOutput(
          `[subagent ${outcome.sessionId} | ${outcome.status}]\n${outcome.result}`,
        );
      } catch (err) {
        throw new ToolError(err instanceof Error ? err.message : String(err));
      }
    },
  };
}
