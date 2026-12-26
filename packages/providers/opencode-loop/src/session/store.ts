// @effect-diagnostics nodeBuiltinImport:off globalDate:off
// Persistent session store for root + child sessions under <stateDir>/opencode-loop/sessions.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { LoopMessage, TodoItem, Usage } from "../types.ts";

export interface PersistedSubagentMeta {
  readonly sessionId: string;
  readonly parentSessionId: string;
  readonly agent: string;
  readonly description: string;
  readonly model?: string | undefined;
  readonly depth: number;
  readonly status: "running" | "completed" | "failed" | "cancelled";
  readonly result?: string | undefined;
  readonly usage: Usage;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PersistedLoopSession {
  readonly sessionId: string;
  readonly parentSessionId?: string | undefined;
  readonly agentId: string;
  readonly cwd: string;
  history: Array<LoopMessage>;
  todos: Array<TodoItem>;
  sessionApprovedTools: Array<string>;
  compactionCount: number;
  lastCompactionSummary?: string | undefined;
  usage: Usage;
  children: Record<string, PersistedSubagentMeta>;
  readonly depth: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function safeSessionFileName(sessionId: string): string {
  return `${sessionId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 140)}.json`;
}

export class LoopSessionStore {
  private readonly dir: string | null;
  private readonly memory = new Map<string, PersistedLoopSession>();

  constructor(stateDir?: string) {
    this.dir = stateDir ? NodePath.join(stateDir, "opencode-loop", "sessions") : null;
  }

  private filePath(sessionId: string): string | null {
    return this.dir ? NodePath.join(this.dir, safeSessionFileName(sessionId)) : null;
  }

  load(sessionId: string): PersistedLoopSession | null {
    const cached = this.memory.get(sessionId);
    if (cached) return cached;
    const fp = this.filePath(sessionId);
    if (!fp || !NodeFS.existsSync(fp)) return null;
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(fp, "utf8")) as PersistedLoopSession;
      this.memory.set(sessionId, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  loadOrCreate(input: {
    readonly sessionId: string;
    readonly cwd: string;
    readonly agentId?: string;
    readonly parentSessionId?: string;
    readonly depth?: number;
  }): PersistedLoopSession {
    const existing = this.load(input.sessionId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const fresh: PersistedLoopSession = {
      sessionId: input.sessionId,
      ...(input.parentSessionId ? { parentSessionId: input.parentSessionId } : {}),
      agentId: input.agentId ?? "build",
      cwd: input.cwd,
      history: [],
      todos: [],
      sessionApprovedTools: [],
      compactionCount: 0,
      usage: { inputTokens: 0, outputTokens: 0 },
      children: {},
      depth: input.depth ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    this.save(fresh);
    return fresh;
  }

  save(session: PersistedLoopSession): void {
    const updated: PersistedLoopSession = {
      ...session,
      updatedAt: new Date().toISOString(),
    };
    this.memory.set(session.sessionId, updated);
    const fp = this.filePath(session.sessionId);
    if (!fp || !this.dir) return;
    try {
      NodeFS.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${fp}.tmp`;
      NodeFS.writeFileSync(tmp, JSON.stringify(updated, null, 2), "utf8");
      NodeFS.renameSync(tmp, fp);
    } catch {
      /* best effort persistence */
    }
  }

  delete(sessionId: string): void {
    const existing = this.load(sessionId);
    if (existing) {
      for (const childId of Object.keys(existing.children)) {
        this.delete(childId);
      }
    }
    this.memory.delete(sessionId);
    const fp = this.filePath(sessionId);
    if (fp) {
      try {
        NodeFS.rmSync(fp, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  listChildren(parentSessionId: string): ReadonlyArray<PersistedSubagentMeta> {
    const parent = this.load(parentSessionId);
    return parent ? Object.values(parent.children) : [];
  }
}
