import type { HostServices } from "../runtime/host-services.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makeWebTools(host?: HostServices): ReadonlyArray<ToolRegistration> {
  const tools: ToolRegistration[] = [];

  if (host?.webSearch) {
    tools.push({
      definition: {
        name: "websearch",
        description:
          "Search the web using a search provider connected in Settings → Providers (routed through 9Router).",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query." },
            max_results: { type: "number", description: "Maximum number of results (default 8)." },
          },
          required: ["query"],
        },
      },
      execute: async (input, ctx) => {
        const query = typeof input["query"] === "string" ? input["query"].trim() : "";
        if (!query) throw new ToolError("websearch requires a non-empty query");
        const maxResults =
          typeof input["max_results"] === "number" && input["max_results"] > 0
            ? Math.min(20, Math.floor(input["max_results"]))
            : 8;
        try {
          return truncateToolOutput(
            await host.webSearch!({ query, maxResults, signal: ctx.signal }),
          );
        } catch (err) {
          throw new ToolError(err instanceof Error ? err.message : String(err));
        }
      },
    });
  }

  if (host?.webFetch) {
    tools.push({
      definition: {
        name: "webfetch",
        description: "Fetch and extract readable content from an HTTP or HTTPS URL.",
        parameters: {
          type: "object",
          properties: {
            url: { type: "string", description: "HTTP(S) URL to fetch." },
            format: {
              type: "string",
              enum: ["markdown", "text", "html"],
              description: "Output format (default 'markdown').",
            },
          },
          required: ["url"],
        },
      },
      execute: async (input, ctx) => {
        const url = typeof input["url"] === "string" ? input["url"].trim() : "";
        if (!/^https?:\/\//i.test(url)) {
          throw new ToolError("webfetch requires a valid http:// or https:// URL");
        }
        const fmt = input["format"];
        const format = fmt === "text" || fmt === "html" ? fmt : "markdown";
        try {
          return truncateToolOutput(await host.webFetch!({ url, format, signal: ctx.signal }));
        } catch (err) {
          throw new ToolError(err instanceof Error ? err.message : String(err));
        }
      },
    });
  }

  return tools;
}
