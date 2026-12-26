// @effect-diagnostics nodeBuiltinImport:off globalDate:off abortControllerInEffect:off
// Subagent runtime: child sessions, background jobs, follow-ups, depth limits,
// cancellation tree propagation, usage roll-up, and completion notifications.

import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

import type { AgentRegistry } from "../agents/registry.ts";
import { runTurn } from "../llm.ts";
import type { McpClientPool } from "../mcp/client.ts";
import { mergePermissionRules, type PermissionRule } from "../permission.ts";
import type { PluginToolRegistration } from "../plugins/loader.ts";
import type { HostServices } from "../runtime/host-services.ts";
import { buildSystemPrompt } from "../runtime/system-prompt.ts";
import type { LoopSessionStore, PersistedSubagentMeta } from "../session/store.ts";
import { discoverSkills } from "../skills/discovery.ts";
import { buildToolRegistry } from "../tools/registry.ts";
import {
  addUsage,
  type LoopCallbacks,
  type LoopMessage,
  type ModelEndpointConfig,
  type Usage,
} from "../types.ts";

export interface SubagentLifecycleEvent {
  readonly sessionId: string;
  readonly parentSessionId: string;
  readonly agent: string;
  readonly description: string;
  readonly prompt: string;
  readonly model?: string | undefined;
  readonly depth: number;
  readonly status: "pending" | "running" | "completed" | "failed" | "cancelled";
  readonly progress?: string | undefined;
  readonly result?: string | undefined;
  readonly usage: Usage;
}

export interface SubagentRuntimeOptions {
  readonly parentSessionId: string;
  readonly cwd: string;
  readonly currentDepth: number;
  readonly maxDepth?: number | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly store: LoopSessionStore;
  readonly agents: AgentRegistry;
  readonly basePermissionRules: ReadonlyArray<PermissionRule>;
  readonly sessionApprovedTools: Set<string>;
  readonly resolveEndpoint: (model?: string) => Promise<ModelEndpointConfig>;
  readonly host?: HostServices | undefined;
  readonly mcpPool?: McpClientPool | undefined;
  readonly plugins?: ReadonlyArray<PluginToolRegistration> | undefined;
  readonly formatOnWrite?: boolean | undefined;
  readonly onEvent?: ((event: SubagentLifecycleEvent) => void) | undefined;
  readonly onBackgroundComplete?:
    | ((notification: {
        readonly sessionId: string;
        readonly agent: string;
        readonly status: "completed" | "failed" | "cancelled";
        readonly result: string;
        readonly usage: Usage;
      }) => void)
    | undefined;
  readonly onUsageRollup?: ((delta: Usage) => void) | undefined;
  readonly onRequestApproval?: LoopCallbacks["onRequestApproval"] | undefined;
}

interface RunningJob {
  readonly sessionId: string;
  readonly abort: AbortController;
  readonly childRuntime: SubagentRuntime;
  fiber?: Fiber.Fiber<void, never> | undefined;
}

export class SubagentRuntime {
  private readonly opts: SubagentRuntimeOptions;
  private readonly maxDepth: number;
  private readonly maxConcurrent: number;
  private readonly jobs = new Map<string, RunningJob>();
  private activeCount = 0;

  constructor(options: SubagentRuntimeOptions) {
    this.opts = options;
    this.maxDepth = options.maxDepth ?? 3;
    this.maxConcurrent = options.maxConcurrent ?? 4;
  }

  listChildren(): ReadonlyArray<PersistedSubagentMeta> {
    return this.opts.store.listChildren(this.opts.parentSessionId);
  }

  hasPending(): boolean {
    return this.jobs.size > 0;
  }

  private updateParentMeta(meta: PersistedSubagentMeta): void {
    const parent = this.opts.store.loadOrCreate({
      sessionId: this.opts.parentSessionId,
      cwd: this.opts.cwd,
      depth: this.opts.currentDepth,
    });
    parent.children[meta.sessionId] = meta;
    this.opts.store.save(parent);
  }

  async cancel(sessionId: string): Promise<boolean> {
    const job = this.jobs.get(sessionId);
    if (!job) return false;
    job.abort.abort();
    await job.childRuntime.cancelAll();
    if (job.fiber) {
      await Effect.runPromise(Fiber.interrupt(job.fiber).pipe(Effect.ignore));
    }
    this.jobs.delete(sessionId);
    return true;
  }

  async cancelAll(): Promise<void> {
    const ids = [...this.jobs.keys()];
    await Promise.allSettled(ids.map((id) => this.cancel(id)));
  }

  async spawn(input: {
    readonly prompt: string;
    readonly description: string;
    readonly agentId: string;
    readonly model?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly background?: boolean | undefined;
    readonly signal?: AbortSignal | undefined;
  }): Promise<{
    readonly sessionId: string;
    readonly status: "running" | "completed" | "failed" | "cancelled";
    readonly result: string;
    readonly background: boolean;
    readonly usage: Usage;
  }> {
    if (this.opts.currentDepth >= this.maxDepth) {
      throw new Error(
        `Subagent nesting depth limit (${this.maxDepth}) reached. Complete the task directly instead of spawning another subagent.`,
      );
    }
    if (this.activeCount >= this.maxConcurrent) {
      throw new Error(
        `Maximum concurrent subagents (${this.maxConcurrent}) reached. Wait for a running subagent to finish.`,
      );
    }

    const agent = this.opts.agents.resolve(input.agentId);
    const requestedModel = input.model ?? agent.model;
    if (input.model && this.opts.host?.listModels) {
      const available: ReadonlyArray<string> = await this.opts.host
        .listModels()
        .catch(() => [] as ReadonlyArray<string>);
      if (available.length > 0 && !available.includes(input.model)) {
        throw new Error(
          `Requested subagent model "${input.model}" is not in the connected 9Router catalog.`,
        );
      }
    }

    const sessionId = input.sessionId || `sub_${NodeCrypto.randomUUID()}`;
    const childSession = this.opts.store.loadOrCreate({
      sessionId,
      cwd: this.opts.cwd,
      agentId: agent.id,
      parentSessionId: this.opts.parentSessionId,
      depth: this.opts.currentDepth + 1,
    });

    const now = new Date().toISOString();
    let childUsage: Usage = { inputTokens: 0, outputTokens: 0 };

    const metaBase: PersistedSubagentMeta = {
      sessionId,
      parentSessionId: this.opts.parentSessionId,
      agent: agent.id,
      description: input.description,
      model: requestedModel,
      depth: childSession.depth,
      status: "running",
      usage: childSession.usage,
      createdAt: childSession.createdAt || now,
      updatedAt: now,
    };
    this.updateParentMeta(metaBase);
    this.opts.onEvent?.({
      sessionId,
      parentSessionId: this.opts.parentSessionId,
      agent: agent.id,
      description: input.description,
      prompt: input.prompt,
      model: requestedModel,
      depth: childSession.depth,
      status: "running",
      usage: childSession.usage,
    });

    const abort = new AbortController();
    const linkParentAbort = () => abort.abort();
    if (!input.background && input.signal) {
      if (input.signal.aborted) abort.abort();
      else input.signal.addEventListener("abort", linkParentAbort, { once: true });
    }

    const childRuntime = new SubagentRuntime({
      ...this.opts,
      parentSessionId: sessionId,
      currentDepth: childSession.depth,
      onBackgroundComplete: (childDone) => {
        childSession.history.push({
          role: "synthetic",
          id: `bg_${NodeCrypto.randomUUID()}`,
          text: `<background-result kind="subagent" session_id="${childDone.sessionId}" status="${childDone.status}">\n${childDone.result}\n</background-result>`,
        });
        this.opts.store.save(childSession);
      },
      onUsageRollup: (delta) => {
        childUsage = addUsage(childUsage, delta);
        this.opts.onUsageRollup?.(delta);
      },
    });

    const job: RunningJob = { sessionId, abort, childRuntime };
    this.jobs.set(sessionId, job);
    this.activeCount++;

    const executeChild = async (): Promise<{
      readonly status: "completed" | "failed" | "cancelled";
      readonly result: string;
    }> => {
      try {
        const endpoint = await this.opts.resolveEndpoint(requestedModel);
        const effectiveEndpoint: ModelEndpointConfig =
          agent.temperature !== undefined
            ? { ...endpoint, temperature: agent.temperature }
            : endpoint;

        childSession.history.push({
          role: "user",
          id: `usr_${NodeCrypto.randomUUID()}`,
          text: input.prompt,
        });

        const registry = buildToolRegistry({
          cwd: this.opts.cwd,
          agent,
          host: this.opts.host,
          subagentRuntime: childRuntime,
          mcpPool: this.opts.mcpPool,
          plugins: this.opts.plugins,
          includeSubagentTool: childSession.depth < this.maxDepth,
        });

        const skills = discoverSkills(this.opts.cwd);
        const system = buildSystemPrompt({
          agentPrompt: agent.prompt,
          cwd: this.opts.cwd,
          mode: "subagent",
          planMode: agent.id === "plan",
          skills: skills.map((s) => ({ name: s.name, description: s.description })),
          subagents:
            childSession.depth < this.maxDepth
              ? this.opts.agents
                  .listSubagents()
                  .map((a) => ({ id: a.id, description: a.description }))
              : [],
        });

        const turnResult = await Effect.runPromise(
          runTurn({
            endpoint: effectiveEndpoint,
            cwd: this.opts.cwd,
            system,
            history: childSession.history,
            toolRegistry: registry,
            maxSteps: agent.maxSteps ?? 30,
            permissionRules: mergePermissionRules(
              this.opts.basePermissionRules,
              agent.permissionOverrides,
            ),
            sessionApprovedTools: this.opts.sessionApprovedTools,
            signal: abort.signal,
            formatOnWrite: this.opts.formatOnWrite,
            sessionId,
            getTodos: () => childSession.todos,
            setTodos: (todos) => {
              childSession.todos = [...todos];
              this.opts.store.save(childSession);
            },
            callbacks: {
              ...(this.opts.onRequestApproval
                ? { onRequestApproval: this.opts.onRequestApproval }
                : {}),
              onStepEnded: (_msgId, _finish, stepUsage) => {
                childUsage = addUsage(childUsage, stepUsage);
                childSession.usage = addUsage(childSession.usage, stepUsage);
                this.opts.onUsageRollup?.(stepUsage);
                this.opts.store.save(childSession);
              },
              onToolCalled: (_msgId, call) => {
                this.opts.onEvent?.({
                  sessionId,
                  parentSessionId: this.opts.parentSessionId,
                  agent: agent.id,
                  description: input.description,
                  prompt: input.prompt,
                  model: requestedModel,
                  depth: childSession.depth,
                  status: "running",
                  progress: `Running ${call.name}...`,
                  usage: childSession.usage,
                });
              },
            },
          }),
        );

        const lastText = extractAssistantText(turnResult.lastAssistantMessage);
        const finalText = lastText || "(subagent completed with no text output)";
        this.opts.store.save(childSession);
        return { status: "completed", result: finalText };
      } catch (err) {
        if (abort.signal.aborted) {
          return { status: "cancelled", result: "Subagent was cancelled." };
        }
        return {
          status: "failed",
          result: err instanceof Error ? err.message : String(err),
        };
      } finally {
        await childRuntime.cancelAll().catch(() => {});
        this.jobs.delete(sessionId);
        this.activeCount = Math.max(0, this.activeCount - 1);
        input.signal?.removeEventListener("abort", linkParentAbort);
      }
    };

    const finalize = (outcome: {
      readonly status: "completed" | "failed" | "cancelled";
      readonly result: string;
    }) => {
      const doneMeta: PersistedSubagentMeta = {
        ...metaBase,
        status: outcome.status,
        result: outcome.result,
        usage: childSession.usage,
        updatedAt: new Date().toISOString(),
      };
      this.updateParentMeta(doneMeta);
      this.opts.onEvent?.({
        sessionId,
        parentSessionId: this.opts.parentSessionId,
        agent: agent.id,
        description: input.description,
        prompt: input.prompt,
        model: requestedModel,
        depth: childSession.depth,
        status: outcome.status,
        result: outcome.result,
        usage: childSession.usage,
      });
      if (input.background) {
        this.opts.onBackgroundComplete?.({
          sessionId,
          agent: agent.id,
          status: outcome.status,
          result: outcome.result,
          usage: childUsage,
        });
      }
    };

    if (input.background) {
      const bgEffect = Effect.promise(async () => {
        const res = await executeChild();
        finalize(res);
      });
      const exitFiber = await Effect.runPromise(Effect.forkDetach(bgEffect));
      job.fiber = exitFiber;
      void Effect.runPromise(Fiber.await(exitFiber)).then((exit) => {
        if (Exit.isFailure(exit) && this.jobs.has(sessionId)) {
          finalize({ status: "cancelled", result: "Subagent cancelled." });
        }
      });
      return {
        sessionId,
        status: "running",
        result: "",
        background: true,
        usage: childUsage,
      };
    }

    const res = await executeChild();
    finalize(res);
    return {
      sessionId,
      status: res.status,
      result: res.result,
      background: false,
      usage: childUsage,
    };
  }
}

function extractAssistantText(
  message: Extract<LoopMessage, { role: "assistant" }> | undefined,
): string {
  if (!message) return "";
  return message.content
    .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("")
    .trim();
}
