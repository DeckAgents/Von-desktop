import type { McpClientPool } from "../mcp/client.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makeMcpTools(
  pool: McpClientPool,
  agentId?: string,
): ReadonlyArray<ToolRegistration> {
  const registrations: ToolRegistration[] = pool.getTools(agentId).map((entry) => ({
    definition: entry.definition,
    execute: async (input) => {
      try {
        return truncateToolOutput(await pool.callTool(entry.namespacedName, input));
      } catch (err) {
        throw new ToolError(err instanceof Error ? err.message : String(err));
      }
    },
  }));

  if (pool.getResources().length > 0 || pool.getTools(agentId).length > 0) {
    registrations.push(
      {
        definition: {
          name: "list_mcp_resources",
          description: "List available resources exposed by connected MCP servers.",
          parameters: { type: "object", properties: {} },
        },
        execute: async () => {
          const resources = pool.getResources();
          if (resources.length === 0) return "(no MCP resources available)";
          return resources
            .map(
              (r) =>
                `- [${r.serverId}] ${r.uri} (${r.name})${r.description ? `: ${r.description}` : ""}`,
            )
            .join("\n");
        },
      },
      {
        definition: {
          name: "read_mcp_resource",
          description: "Read a resource URI from a connected MCP server.",
          parameters: {
            type: "object",
            properties: {
              server_id: { type: "string", description: "Configured MCP server id." },
              uri: { type: "string", description: "Resource URI to read." },
            },
            required: ["server_id", "uri"],
          },
        },
        execute: async (input) => {
          const serverId = typeof input["server_id"] === "string" ? input["server_id"].trim() : "";
          const uri = typeof input["uri"] === "string" ? input["uri"].trim() : "";
          if (!serverId || !uri) {
            throw new ToolError("read_mcp_resource requires server_id and uri");
          }
          try {
            return truncateToolOutput(await pool.readResource(serverId, uri));
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : String(err));
          }
        },
      },
      {
        definition: {
          name: "list_mcp_events",
          description: "Inspect recent MCP server notification events (e.g. list_changed).",
          parameters: { type: "object", properties: {} },
        },
        execute: async () => {
          const events = pool.getEvents();
          if (events.length === 0) return "(no MCP events recorded)";
          return events.map((e) => `${e.at} [${e.serverId}] ${e.event}`).join("\n");
        },
      },
    );
  }

  return registrations;
}
