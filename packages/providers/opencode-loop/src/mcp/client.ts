// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off globalDate:off
// Pooled MCP client supporting stdio, SSE, and Streamable HTTP transports.
// Handles initialization, tool/resource/event discovery, namespaced invocation, and reconnect.

import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

import type { LoopMcpServerConfig } from "@von/contracts";
import type { ToolDefinition } from "../types.ts";

export interface McpToolEntry {
  readonly serverId: string;
  readonly serverName: string;
  readonly originalName: string;
  readonly namespacedName: string;
  readonly definition: ToolDefinition;
}

export interface McpResourceEntry {
  readonly serverId: string;
  readonly uri: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly mimeType?: string | undefined;
}

interface JsonRpcResponse {
  readonly id?: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code?: number; readonly message?: string };
  readonly method?: string;
}

function sanitizeToolSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "tool";
}

class StdioMcpConnection {
  private proc: NodeChildProcess.ChildProcess | null = null;
  private rl: NodeReadline.Interface | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (v: Record<string, unknown>) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly config: LoopMcpServerConfig;
  private onNotification?: (() => void) | undefined;

  constructor(config: LoopMcpServerConfig, onNotification?: () => void) {
    this.config = config;
    this.onNotification = onNotification;
  }

  async connect(): Promise<void> {
    if (this.proc && this.proc.exitCode === null) return;
    if (!this.config.command) throw new Error(`MCP server "${this.config.id}" is missing command.`);

    const proc = NodeChildProcess.spawn(this.config.command, [...(this.config.args ?? [])], {
      env: { ...process.env, ...this.config.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = proc;

    proc.once("exit", () => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`MCP server "${this.config.id}" exited.`));
      }
      this.pending.clear();
      this.proc = null;
    });

    if (proc.stdout) {
      this.rl = NodeReadline.createInterface({ input: proc.stdout });
      this.rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: JsonRpcResponse;
        try {
          msg = JSON.parse(trimmed) as JsonRpcResponse;
        } catch {
          return;
        }
        if (typeof msg.id === "number" && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(new Error(msg.error.message ?? "MCP error"));
          else entry.resolve(msg.result ?? {});
        } else if (
          msg.method === "notifications/tools/list_changed" ||
          msg.method === "notifications/resources/list_changed"
        ) {
          this.onNotification?.();
        }
      });
    }

    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "von-opencode-loop", version: "1.0.0" },
    });
    this.notify("notifications/initialized", {});
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.proc?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.connect();
    const proc = this.proc;
    if (!proc?.stdin) throw new Error(`MCP server "${this.config.id}" stdin unavailable.`);
    const id = this.nextId++;
    const timeoutMs = this.config.timeoutMs ?? 20_000;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  close(): void {
    this.rl?.close();
    this.rl = null;
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
    this.proc = null;
  }
}

class HttpMcpConnection {
  private nextId = 1;
  private initialized = false;
  private sessionId: string | null = null;
  private readonly config: LoopMcpServerConfig;

  constructor(config: LoopMcpServerConfig) {
    this.config = config;
  }

  async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.config.url) throw new Error(`MCP server "${this.config.id}" is missing url.`);
    if (!this.initialized && method !== "initialize") {
      this.initialized = true;
      try {
        await this.request("initialize", {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "von-opencode-loop", version: "1.0.0" },
        });
      } catch (err) {
        this.initialized = false;
        throw err;
      }
    }
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...this.config.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const res = await fetch(this.config.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 20_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `MCP server "${this.config.name}" requires authentication (HTTP ${res.status}). Configure headers or sign in.`,
      );
    }
    const nextSession = res.headers.get("mcp-session-id");
    if (nextSession) this.sessionId = nextSession;
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `MCP server "${this.config.name}" returned HTTP ${res.status}: ${text.slice(0, 300)}`,
      );
    }
    let payload: JsonRpcResponse = {};
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      const dataLine = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith("data:"));
      if (dataLine) payload = JSON.parse(dataLine.slice(5).trim()) as JsonRpcResponse;
    } else if (text.trim()) {
      payload = JSON.parse(text) as JsonRpcResponse;
    }
    if (payload.error) {
      throw new Error(payload.error.message ?? `MCP error from ${this.config.name}`);
    }
    return payload.result ?? {};
  }

  close(): void {
    this.initialized = false;
    this.sessionId = null;
  }
}

export class McpClientPool {
  private readonly connections = new Map<string, StdioMcpConnection | HttpMcpConnection>();
  private readonly configs = new Map<string, LoopMcpServerConfig>();
  private toolsCache: ReadonlyArray<McpToolEntry> = [];
  private resourcesCache: ReadonlyArray<McpResourceEntry> = [];
  private readonly eventsLog: Array<{
    readonly serverId: string;
    readonly event: string;
    readonly at: string;
  }> = [];

  configure(servers: ReadonlyArray<LoopMcpServerConfig>): void {
    const activeIds = new Set<string>();
    for (const srv of servers) {
      if (!srv.enabled) continue;
      activeIds.add(srv.id);
      this.configs.set(srv.id, srv);
      if (!this.connections.has(srv.id)) {
        const conn =
          srv.type === "stdio"
            ? new StdioMcpConnection(srv, () => {
                this.eventsLog.push({
                  serverId: srv.id,
                  event: "list_changed",
                  at: new Date().toISOString(),
                });
                void this.refreshAll().catch(() => {});
              })
            : new HttpMcpConnection(srv);
        this.connections.set(srv.id, conn);
      }
    }
    for (const [id, conn] of this.connections.entries()) {
      if (!activeIds.has(id)) {
        conn.close();
        this.connections.delete(id);
        this.configs.delete(id);
      }
    }
  }

  async refreshAll(): Promise<void> {
    const tools: McpToolEntry[] = [];
    const resources: McpResourceEntry[] = [];

    for (const [serverId, conn] of this.connections.entries()) {
      const cfg = this.configs.get(serverId);
      if (!cfg) continue;
      try {
        const toolRes = await conn.request("tools/list", {});
        const rawTools = Array.isArray(toolRes["tools"]) ? toolRes["tools"] : [];
        for (const t of rawTools) {
          if (!t || typeof t !== "object") continue;
          const rec = t as Record<string, unknown>;
          const origName = typeof rec["name"] === "string" ? rec["name"] : "";
          if (!origName) continue;
          const namespacedName = `mcp_${sanitizeToolSegment(serverId)}_${sanitizeToolSegment(origName)}`;
          tools.push({
            serverId,
            serverName: cfg.name,
            originalName: origName,
            namespacedName,
            definition: {
              name: namespacedName,
              description: `[MCP:${cfg.name}] ${typeof rec["description"] === "string" ? rec["description"] : origName}`,
              parameters:
                rec["inputSchema"] && typeof rec["inputSchema"] === "object"
                  ? (rec["inputSchema"] as Record<string, unknown>)
                  : { type: "object", properties: {} },
            },
          });
        }
      } catch {
        /* isolate single server failure */
      }

      try {
        const resResult = await conn.request("resources/list", {});
        const rawResources = Array.isArray(resResult["resources"]) ? resResult["resources"] : [];
        for (const r of rawResources) {
          if (!r || typeof r !== "object") continue;
          const rec = r as Record<string, unknown>;
          const uri = typeof rec["uri"] === "string" ? rec["uri"] : "";
          if (!uri) continue;
          resources.push({
            serverId,
            uri,
            name: typeof rec["name"] === "string" ? rec["name"] : uri,
            ...(typeof rec["description"] === "string" ? { description: rec["description"] } : {}),
            ...(typeof rec["mimeType"] === "string" ? { mimeType: rec["mimeType"] } : {}),
          });
        }
      } catch {
        /* resources optional */
      }
    }

    this.toolsCache = tools;
    this.resourcesCache = resources;
  }

  getTools(agentId?: string): ReadonlyArray<McpToolEntry> {
    if (!agentId) return this.toolsCache;
    return this.toolsCache.filter((t) => {
      const cfg = this.configs.get(t.serverId);
      return (
        !cfg?.allowedAgents || cfg.allowedAgents.length === 0 || cfg.allowedAgents.includes(agentId)
      );
    });
  }

  getResources(): ReadonlyArray<McpResourceEntry> {
    return this.resourcesCache;
  }

  getEvents(): ReadonlyArray<{
    readonly serverId: string;
    readonly event: string;
    readonly at: string;
  }> {
    return this.eventsLog.slice(-50);
  }

  async callTool(namespacedName: string, args: Record<string, unknown>): Promise<string> {
    const entry = this.toolsCache.find((t) => t.namespacedName === namespacedName);
    if (!entry) throw new Error(`Unknown MCP tool: ${namespacedName}`);
    const conn = this.connections.get(entry.serverId);
    if (!conn) throw new Error(`MCP server "${entry.serverId}" is disconnected.`);
    const res = await conn.request("tools/call", {
      name: entry.originalName,
      arguments: args,
    });
    const content = res["content"];
    if (Array.isArray(content)) {
      const text = content
        .map((item) => {
          if (!item || typeof item !== "object") return "";
          const rec = item as Record<string, unknown>;
          if (typeof rec["text"] === "string") return rec["text"];
          return JSON.stringify(rec);
        })
        .filter(Boolean)
        .join("\n");
      if (res["isError"]) throw new Error(text || "MCP tool returned error");
      return text || "(empty MCP result)";
    }
    return JSON.stringify(res);
  }

  async readResource(serverId: string, uri: string): Promise<string> {
    const conn = this.connections.get(serverId);
    if (!conn) throw new Error(`MCP server "${serverId}" is not connected.`);
    const res = await conn.request("resources/read", { uri });
    const contents = res["contents"];
    if (Array.isArray(contents)) {
      return contents
        .map((item) => {
          if (!item || typeof item !== "object") return "";
          const rec = item as Record<string, unknown>;
          return typeof rec["text"] === "string" ? rec["text"] : JSON.stringify(rec);
        })
        .join("\n");
    }
    return JSON.stringify(res);
  }

  closeAll(): void {
    for (const conn of this.connections.values()) conn.close();
    this.connections.clear();
    this.toolsCache = [];
    this.resourcesCache = [];
  }
}
