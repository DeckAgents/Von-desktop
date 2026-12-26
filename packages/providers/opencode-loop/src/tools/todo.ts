import type { TodoItem } from "../types.ts";
import { ToolError, type ToolRegistration } from "./common.ts";

function formatTodos(todos: ReadonlyArray<TodoItem>): string {
  if (todos.length === 0) return "(todo list is empty)";
  return todos.map((t) => `[${t.status}] ${t.id}: ${t.content}`).join("\n");
}

export const todoWriteTool: ToolRegistration = {
  definition: {
    name: "todowrite",
    description:
      "Replace the current task todo list to track multi-step progress. Items have id, content, and status (pending, in_progress, completed, cancelled).",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              content: { type: "string" },
              status: {
                type: "string",
                enum: ["pending", "in_progress", "completed", "cancelled"],
              },
            },
            required: ["id", "content", "status"],
          },
        },
      },
      required: ["todos"],
    },
  },
  execute: async (input, ctx) => {
    const raw = input["todos"];
    if (!Array.isArray(raw)) {
      throw new ToolError("todowrite requires a todos array");
    }
    const valid: TodoItem[] = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const content = typeof rec["content"] === "string" ? rec["content"].trim() : "";
      if (!content) continue;
      const id =
        typeof rec["id"] === "string" && rec["id"].trim() ? rec["id"].trim() : `todo_${i + 1}`;
      const statusRaw = rec["status"];
      const status: TodoItem["status"] =
        statusRaw === "in_progress" || statusRaw === "completed" || statusRaw === "cancelled"
          ? statusRaw
          : "pending";
      valid.push({ id, content, status });
    }
    ctx.setTodos?.(valid);
    return `Updated todo list (${valid.length} items):\n${formatTodos(valid)}`;
  },
};

export const todoReadTool: ToolRegistration = {
  definition: {
    name: "todoread",
    description: "Read the current task todo list.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  execute: async (_input, ctx) => {
    const todos = ctx.getTodos?.() ?? [];
    return formatTodos(todos);
  },
};
