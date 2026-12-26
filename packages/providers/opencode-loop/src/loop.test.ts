/* oxlint-disable deckcode/no-manual-effect-runtime-in-tests deckcode/no-real-time-wait-in-tests deckcode/no-wall-clock-in-tests deckcode/no-polling-loop-in-tests eslint/no-unmodified-loop-condition -- runs real mock HTTP/stdio MCP and subagent integration tests */
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off globalTimers:off
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { AgentRegistry } from "./agents/registry.ts";
import {
  buildFallbackSummary,
  estimateTokens,
  generateCompactionSummary,
  needsAutoCompaction,
} from "./compaction.ts";
import { discoverCommands, resolveSlashCommand } from "./config/commands.ts";
import { discoverInstructions, formatInstructionsBlock } from "./config/instructions.ts";
import { resolveFileReferences } from "./config/references.ts";
import { runTurn } from "./llm.ts";
import { McpClientPool } from "./mcp/client.ts";
import {
  evaluatePermission,
  extractPermissionResource,
  mergePermissionRules,
  rulesForRuntimeMode,
} from "./permission.ts";
import { loadWorkspacePlugins } from "./plugins/loader.ts";
import { buildSystemPrompt } from "./runtime/system-prompt.ts";
import { TurnSnapshotManager } from "./session/snapshot.ts";
import { LoopSessionStore } from "./session/store.ts";
import { discoverSkills, loadSkillContent } from "./skills/discovery.ts";
import { classifyHttpError, completeText, streamLLM } from "./stream-client.ts";
import { SubagentRuntime } from "./subagents/runtime.ts";
import { extractPatchTargetPaths } from "./tools/patch.ts";
import { buildToolRegistry, CORE_TOOLS, ToolRegistry } from "./tools/registry.ts";
import type { LoopMessage, ModelEndpointConfig, TodoItem } from "./types.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "von-loop-test-"));
  try {
    await fn(dir);
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function startMockOpenAiServer(
  handler: (
    body: Record<string, unknown>,
    res: NodeHttp.ServerResponse,
    req: NodeHttp.IncomingMessage,
    callIndex: number,
  ) => void,
): Promise<{
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
  readonly calls: Array<Record<string, unknown>>;
}> {
  const calls: Array<Record<string, unknown>> = [];
  const server = NodeHttp.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      calls.push(parsed);
      handler(parsed, res, req, calls.length - 1);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind mock server");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function writeSse(res: NodeHttp.ServerResponse, events: ReadonlyArray<unknown>): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const ev of events) {
    res.write(`data: ${typeof ev === "string" ? ev : JSON.stringify(ev)}\n\n`);
  }
  res.end();
}

describe("OpenCode loop built-in tools", () => {
  it("supports read, write, edit, patch, glob, grep, bash, todo, and question", async () => {
    await withTempDir(async (dir) => {
      const snapshots = new TurnSnapshotManager();
      snapshots.beginTurn("turn_1");
      const changes: Array<{ path: string; operation: string }> = [];
      let todos: ReadonlyArray<TodoItem> = [];

      const registry = new ToolRegistry(CORE_TOOLS);
      const ctx = {
        cwd: dir,
        formatOnWrite: false,
        recordSnapshot: (fp: string) => snapshots.recordBeforeChange(fp),
        onFileChanged: (c: { path: string; operation: string }) => changes.push(c),
        getTodos: () => todos,
        setTodos: (next: ReadonlyArray<TodoItem>) => {
          todos = next;
        },
        onAskQuestions: async () => [["Option A"]],
      };

      // write
      const wRes = await registry.execute(
        "write",
        { file_path: "src/app.ts", content: "const a = 1;\nconst b = 2;\n" },
        ctx,
      );
      expect(wRes).toContain("Wrote");
      expect(changes.some((c) => c.operation === "write")).toBe(true);

      // read file + dir + binary
      const rRes = await registry.execute(
        "read",
        { file_path: "src/app.ts", offset: 1, limit: 1 },
        ctx,
      );
      expect(rRes).toContain("1: const a = 1;");
      expect(rRes).toContain("showing lines 1-1 of 3");
      const dRes = await registry.execute("read", { file_path: "src" }, ctx);
      expect(dRes).toContain("app.ts");
      await NodeFSP.writeFile(NodePath.join(dir, "bin.dat"), Buffer.from([0, 1, 2, 3]));
      expect(await registry.execute("read", { file_path: "bin.dat" }, ctx)).toContain(
        "Binary file",
      );

      // edit unique + ambiguous + replace_all
      await expect(
        registry.execute(
          "edit",
          { file_path: "src/app.ts", old_string: "const ", new_string: "let " },
          ctx,
        ),
      ).rejects.toThrow("matched 2 times");
      await registry.execute(
        "edit",
        { file_path: "src/app.ts", old_string: "const ", new_string: "let ", replace_all: true },
        ctx,
      );
      expect(await NodeFSP.readFile(NodePath.join(dir, "src/app.ts"), "utf8")).toBe(
        "let a = 1;\nlet b = 2;\n",
      );

      // patch (add, update + move, delete)
      const patchText = [
        "*** Begin Patch",
        "*** Add File: src/extra.ts",
        "+export const extra = 42;",
        "*** Update File: src/app.ts",
        "*** Move to: src/main.ts",
        "@@",
        " let a = 1;",
        "-let b = 2;",
        "+let b = 99;",
        "*** Delete File: bin.dat",
        "*** End Patch",
      ].join("\n");
      const pRes = await registry.execute("patch", { patch: patchText }, ctx);
      expect(pRes).toContain("A ");
      expect(pRes).toContain("R ");
      expect(pRes).toContain("D ");
      expect(await NodeFSP.readFile(NodePath.join(dir, "src/main.ts"), "utf8")).toContain(
        "let b = 99;",
      );
      await expect(NodeFSP.access(NodePath.join(dir, "bin.dat"))).rejects.toThrow();

      // glob skips node_modules
      await NodeFSP.mkdir(NodePath.join(dir, "node_modules/pkg"), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(dir, "node_modules/pkg/ignored.ts"), "x");
      const gRes = await registry.execute("glob", { pattern: "*.ts" }, ctx);
      expect(gRes).toContain("main.ts");
      expect(gRes).toContain("extra.ts");
      expect(gRes).not.toContain("ignored.ts");

      // grep regex + context
      const grRes = await registry.execute(
        "grep",
        { pattern: "let b = \\d+", include: "*.ts", context: 1 },
        ctx,
      );
      expect(grRes).toContain("let b = 99;");
      expect(grRes).toContain("let a = 1;");

      // bash success + non-zero exit
      const shOk = await registry.execute("bash", { command: 'node -e "console.log(123)"' }, ctx);
      expect(shOk.trim()).toBe("123");
      const shErr = await registry.execute("bash", { command: 'node -e "process.exit(7)"' }, ctx);
      expect(shErr).toContain("exited with code 7");

      // todos
      await registry.execute(
        "todowrite",
        { todos: [{ id: "t1", content: "Ship it", status: "in_progress" }] },
        ctx,
      );
      expect(await registry.execute("todoread", {}, ctx)).toContain("[in_progress] t1: Ship it");

      // question
      const qRes = await registry.execute(
        "question",
        {
          questions: [
            {
              id: "q1",
              header: "Choice",
              question: "Which?",
              options: [{ label: "Option A", description: "First" }],
            },
          ],
        },
        ctx,
      );
      expect(qRes).toContain("Choice: Option A");

      // snapshot revert restores deleted file and removes added files
      snapshots.endTurn();
      snapshots.revertTo({ turnId: "turn_1" });
      await expect(NodeFSP.access(NodePath.join(dir, "src/extra.ts"))).rejects.toThrow();
      await expect(NodeFSP.access(NodePath.join(dir, "src/main.ts"))).rejects.toThrow();
      const restoredBin = await NodeFSP.readFile(NodePath.join(dir, "bin.dat"));
      expect(restoredBin.length).toBe(4);
    });
  });

  it("handles bulletproof edit matching, CRLF preservation, atomic edits[], and miss hints", async () => {
    await withTempDir(async (dir) => {
      const registry = new ToolRegistry(CORE_TOOLS);
      const ctx = { cwd: dir, formatOnWrite: false };

      // 1. CRLF preservation + mixed EOL preservation
      const crlfPath = NodePath.join(dir, "crlf.txt");
      await NodeFSP.writeFile(crlfPath, "alpha\r\nbeta\r\ngamma\r\n", "utf8");
      await registry.execute(
        "edit",
        {
          filePath: "crlf.txt",
          oldString: "alpha\nbeta",
          newString: "ALPHA\nBETA",
        },
        ctx,
      );
      expect(await NodeFSP.readFile(crlfPath, "utf8")).toBe("ALPHA\r\nBETA\r\ngamma\r\n");

      const mixedPath = NodePath.join(dir, "mixed.txt");
      await NodeFSP.writeFile(mixedPath, "one\r\ntwo\nthree\r\n", "utf8");
      await registry.execute(
        "edit",
        {
          file_path: "mixed.txt",
          old_string: "one\ntwo\nthree",
          new_string: "one\nTWO\nthree",
        },
        ctx,
      );
      expect(await NodeFSP.readFile(mixedPath, "utf8")).toBe("one\r\nTWO\nthree\r\n");

      // 2. Unicode typography normalization (smart quotes, en/em dash, NBSP)
      const uniPath = NodePath.join(dir, "uni.txt");
      await NodeFSP.writeFile(
        uniPath,
        "const msg = \u201CHello \u2014 world\u00A0!\u201D;\n",
        "utf8",
      );
      const uniRes = await registry.execute(
        "edit",
        {
          file_path: "uni.txt",
          old_string: 'const msg = "Hello - world !";',
          new_string: 'const msg = "Hi world!";',
        },
        ctx,
      );
      expect(uniRes).toContain("unicode-normalized");
      expect(await NodeFSP.readFile(uniPath, "utf8")).toBe('const msg = "Hi world!";\n');

      // 3. Trailing-whitespace-trimmed line match
      const wsPath = NodePath.join(dir, "ws.txt");
      await NodeFSP.writeFile(wsPath, "line1   \nline2\t\nline3\n", "utf8");
      const wsRes = await registry.execute(
        "edit",
        {
          file_path: "ws.txt",
          old_string: "line1\nline2",
          new_string: "LINE1\nLINE2",
        },
        ctx,
      );
      expect(wsRes).toContain("line-trimmed-end");
      expect(await NodeFSP.readFile(wsPath, "utf8")).toBe("LINE1\nLINE2\nline3\n");

      // 4. Indentation-flexible block match preserving nested indentation
      const indPath = NodePath.join(dir, "ind.js");
      await NodeFSP.writeFile(
        indPath,
        "function demo() {\n    if (ok) {\n        return 1;\n    }\n}\n",
        "utf8",
      );
      const indRes = await registry.execute(
        "edit",
        {
          file_path: "ind.js",
          old_string: "if (ok) {\n  return 1;\n}",
          new_string: "if (ok) {\n  return 2;\n}",
        },
        ctx,
      );
      expect(indRes).toContain("indent-flexible");
      expect(await NodeFSP.readFile(indPath, "utf8")).toBe(
        "function demo() {\n    if (ok) {\n      return 2;\n    }\n}\n",
      );

      // 5. Actionable missHint() cases
      await NodeFSP.writeFile(
        NodePath.join(dir, "hints.txt"),
        "const title = 'Hearth & Hollow Coffee Shop';\nconst city = 'Portland';\n",
        "utf8",
      );
      await expect(
        registry.execute(
          "edit",
          {
            file_path: "hints.txt",
            old_string: "missing old line here",
            new_string: "const title = 'Hearth & Hollow Coffee Shop';",
          },
          ctx,
        ),
      ).rejects.toThrow("already present");
      await expect(
        registry.execute(
          "edit",
          {
            file_path: "hints.txt",
            old_string: "1: const title = 'Nope';",
            new_string: "const title = 'Yes';",
          },
          ctx,
        ),
      ).rejects.toThrow("line-number prefixes");
      await expect(
        registry.execute(
          "edit",
          {
            file_path: "hints.txt",
            old_string: "const title = 'Hearth & Hollow Coffee Shop';\nconst city = 'Seattle';",
            new_string: "const title = 'X';",
          },
          ctx,
        ),
      ).rejects.toThrow("Closest matching lines");

      // 6. Atomic edits: [...] array (all succeed, and partial failure writes nothing)
      const batchPath = NodePath.join(dir, "batch.txt");
      await NodeFSP.writeFile(batchPath, "A=1\nB=2\nC=3\n", "utf8");
      const batchRes = await registry.execute(
        "edit",
        {
          file_path: "batch.txt",
          edits: [
            { old_string: "A=1", new_string: "A=10" },
            { old_string: "B=2", new_string: "B=20" },
            { old_string: "C=3", new_string: "C=30" },
          ],
        },
        ctx,
      );
      expect(batchRes).toContain("3 edit(s)");
      expect(await NodeFSP.readFile(batchPath, "utf8")).toBe("A=10\nB=20\nC=30\n");

      await expect(
        registry.execute(
          "edit",
          {
            file_path: "batch.txt",
            edits: [
              { old_string: "A=10", new_string: "A=999" },
              { old_string: "DOES_NOT_EXIST", new_string: "X" },
            ],
          },
          ctx,
        ),
      ).rejects.toThrow("edits[1] failed (no changes written)");
      expect(await NodeFSP.readFile(batchPath, "utf8")).toBe("A=10\nB=20\nC=30\n");
    });
  });

  it("supports write mode='append' with snapshot revert and CRLF/trimmed patch matching", async () => {
    await withTempDir(async (dir) => {
      const snapshots = new TurnSnapshotManager();
      snapshots.beginTurn("turn_append");
      const registry = new ToolRegistry(CORE_TOOLS);
      const ctx = {
        cwd: dir,
        formatOnWrite: false,
        recordSnapshot: (fp: string) => snapshots.recordBeforeChange(fp),
      };

      const bigPath = NodePath.join(dir, "chunked.html");
      await registry.execute("write", { file_path: "chunked.html", content: "<main>" }, ctx);
      await registry.execute(
        "write",
        { filePath: "chunked.html", mode: "append", content: "<h1>Hi</h1>" },
        ctx,
      );
      const appendRes = await registry.execute(
        "write",
        { path: "chunked.html", mode: "append", content: "</main>" },
        ctx,
      );
      expect(appendRes).toContain("Appended");
      expect(await NodeFSP.readFile(bigPath, "utf8")).toBe("<main><h1>Hi</h1></main>");

      // Snapshot reverts back to non-existent state
      snapshots.endTurn();
      snapshots.revertTo({ turnId: "turn_append" });
      await expect(NodeFSP.access(bigPath)).rejects.toThrow();

      // Patch target extraction includes Move to
      const patchMove = [
        "*** Begin Patch",
        "*** Update File: src/old.ts",
        "*** Move to: src/new.ts",
        "@@",
        " const x = 1;",
        "-const y = 2;",
        "+const y = 3;",
        "*** Add File: src/added.ts",
        "+export const z = 1;",
        "*** End Patch",
      ].join("\n");
      expect(extractPatchTargetPaths(patchMove)).toEqual([
        "src/old.ts",
        "src/new.ts",
        "src/added.ts",
      ]);

      // Patch preserves CRLF and matches trailing-whitespace-trimmed context
      await NodeFSP.mkdir(NodePath.join(dir, "src"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dir, "src/old.ts"),
        "const x = 1;   \r\nconst y = 2;\r\n",
        "utf8",
      );
      await registry.execute("patch", { patch: patchMove }, ctx);
      expect(await NodeFSP.readFile(NodePath.join(dir, "src/new.ts"), "utf8")).toBe(
        "const x = 1;\r\nconst y = 3;\r\n",
      );

      // Patch mismatch gives closest lines hint
      const badPatch = [
        "*** Begin Patch",
        "*** Update File: src/new.ts",
        "@@",
        " const x = 1;",
        "-const y = 999;",
        "+const y = 4;",
        "*** End Patch",
      ].join("\n");
      await expect(registry.execute("patch", { patch: badPatch }, ctx)).rejects.toThrow(
        "Closest lines in file:",
      );
    });
  });
});

describe("Permission lattice & runtime modes", () => {
  it("enforces deny > ask > allow with glob patterns and session approvals", () => {
    const rules = mergePermissionRules(rulesForRuntimeMode("auto-accept-edits"), [
      { tool: "bash", pattern: "git status*", decision: "allow" },
      { tool: "bash", pattern: "rm -rf *", decision: "deny" },
    ]);
    expect(evaluatePermission("read", rules, new Set(), "a.ts")).toBe("allow");
    expect(evaluatePermission("edit", rules, new Set(), "a.ts")).toBe("allow");
    expect(evaluatePermission("bash", rules, new Set(), "git status -s")).toBe("allow");
    expect(evaluatePermission("bash", rules, new Set(), "rm -rf /")).toBe("deny");
    expect(evaluatePermission("bash", rules, new Set(), "npm test")).toBe("ask");
    expect(evaluatePermission("bash", rules, new Set(["bash:npm test"]), "npm test")).toBe("allow");
    expect(extractPermissionResource("bash", { command: "git diff" })).toBe("git diff");
    expect(evaluatePermission("write", rulesForRuntimeMode("plan"), new Set(), "a.ts")).toBe(
      "deny",
    );
    expect(
      evaluatePermission("bash", rulesForRuntimeMode("full-access"), new Set(), "anything"),
    ).toBe("allow");
  });
});

describe("Session store, instructions, commands, references, agents, skills, plugins", () => {
  it("persists root + child sessions and deletes cleanly", async () => {
    await withTempDir(async (dir) => {
      const store1 = new LoopSessionStore(dir);
      const root = store1.loadOrCreate({ sessionId: "root_1", cwd: dir });
      root.history.push({ role: "user", id: "m1", text: "Hello" });
      root.todos.push({ id: "t1", content: "Task", status: "pending" });
      root.children["sub_1"] = {
        sessionId: "sub_1",
        parentSessionId: "root_1",
        agent: "general",
        description: "helper",
        depth: 1,
        status: "completed",
        result: "done",
        usage: { inputTokens: 10, outputTokens: 5 },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store1.save(root);
      store1.loadOrCreate({ sessionId: "sub_1", cwd: dir, parentSessionId: "root_1", depth: 1 });

      // Simulate restart with fresh store instance.
      const store2 = new LoopSessionStore(dir);
      const loaded = store2.load("root_1");
      expect(loaded?.history[0]?.role).toBe("user");
      expect(loaded?.todos[0]?.id).toBe("t1");
      expect(store2.listChildren("root_1")).toHaveLength(1);

      store2.delete("root_1");
      expect(store2.load("root_1")).toBeNull();
      expect(store2.load("sub_1")).toBeNull();
    });
  });

  it("discovers AGENTS.md, commands, @references, custom agents, skills, and isolated plugins", async () => {
    await withTempDir(async (dir) => {
      await NodeFSP.writeFile(NodePath.join(dir, "AGENTS.md"), "# Rules\nUse strict types.\n");
      await NodeFSP.writeFile(NodePath.join(dir, "notes.txt"), "Important context line.");

      await NodeFSP.mkdir(NodePath.join(dir, ".opencode/commands"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dir, ".opencode/commands/review.md"),
        "---\ndescription: Code review\nagent: plan\n---\nReview $1 for $ARGUMENTS",
      );

      await NodeFSP.mkdir(NodePath.join(dir, ".opencode/agents"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dir, ".opencode/agents/reviewer.md"),
        "---\ndescription: Strict reviewer\nmode: subagent\nmaxSteps: 12\n---\nReview thoroughly.",
      );

      await NodeFSP.mkdir(NodePath.join(dir, ".opencode/skills/demo-skill"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dir, ".opencode/skills/demo-skill/SKILL.md"),
        "---\nname: demo-skill\ndescription: Demo workflow\n---\nFollow these steps.",
      );
      await NodeFSP.writeFile(NodePath.join(dir, ".opencode/skills/demo-skill/extra.txt"), "bonus");

      await NodeFSP.mkdir(NodePath.join(dir, ".opencode/tools"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dir, ".opencode/tools/ok.mjs"),
        'export default { name: "echo_custom", description: "Echo", parameters: { type: "object", properties: { msg: { type: "string" } } }, execute: async (args) => "custom:" + args.msg };',
      );
      await NodeFSP.writeFile(
        NodePath.join(dir, ".opencode/tools/broken.mjs"),
        'throw new Error("boom plugin");',
      );

      const instructions = discoverInstructions(dir);
      expect(formatInstructionsBlock(instructions)).toContain("Use strict types.");

      expect(discoverCommands(dir).map((c) => c.name)).toContain("review");
      const slash = resolveSlashCommand(dir, "/review foo.ts bugs");
      expect(slash?.command.agent).toBe("plan");
      expect(slash?.prompt).toBe("Review foo.ts for foo.ts bugs");

      const refs = resolveFileReferences(dir, "Check @notes.txt please.");
      expect(refs.contextBlock).toContain("Important context line.");

      const agents = new AgentRegistry(dir);
      expect(agents.get("reviewer")?.maxSteps).toBe(12);
      expect(
        agents
          .get("plan")
          ?.permissionOverrides?.some((r) => r.tool === "write" && r.decision === "deny"),
      ).toBe(true);

      const skills = discoverSkills(dir);
      const demo = skills.find((s) => s.name === "demo-skill");
      expect(demo).toBeDefined();
      expect(loadSkillContent(demo!)).toContain("Follow these steps.");
      expect(loadSkillContent(demo!, "extra.txt")).toBe("bonus");
      expect(() => loadSkillContent(demo!, "../../etc/passwd")).toThrow("escapes");

      const plugins = await loadWorkspacePlugins(dir);
      expect(plugins.tools.some((t) => t.definition.name === "echo_custom")).toBe(true);
      expect(plugins.errors.length).toBeGreaterThanOrEqual(1);

      const registry = buildToolRegistry({ cwd: dir, plugins: plugins.tools });
      expect(await registry.execute("echo_custom", { msg: "hi" }, { cwd: dir })).toBe("custom:hi");
      expect(await registry.execute("skill", { name: "demo-skill" }, { cwd: dir })).toContain(
        "Follow these steps.",
      );

      const sysPrompt = buildSystemPrompt({
        agentPrompt: "Base prompt",
        cwd: dir,
        mode: "primary",
        planMode: true,
        skills: skills.map((s) => ({ name: s.name, description: s.description })),
        subagents: agents.listSubagents().map((a) => ({ id: a.id, description: a.description })),
      });
      expect(sysPrompt).toContain("<plan_mode>");
      expect(sysPrompt).toContain("demo-skill");
      expect(sysPrompt).toContain("reviewer");
    });
  });
});

describe("Stream client, errors, compaction, and multi-step runTurn", () => {
  it("classifies HTTP errors cleanly", () => {
    expect(classifyHttpError(401, {}, '{"error":"bad key"}').reason._tag).toBe("Auth");
    expect(classifyHttpError(402, {}, '{"error":"insufficient_quota"}').reason._tag).toBe(
      "QuotaExceeded",
    );
    expect(
      classifyHttpError(429, { "retry-after": "2" }, '{"error":"rate limit"}').reason._tag,
    ).toBe("RateLimit");
    expect(classifyHttpError(400, {}, '{"error":"context_length_exceeded"}').reason._tag).toBe(
      "ContextOverflow",
    );
    expect(
      classifyHttpError(404, {}, '{"error":"No active credentials for provider"}').reason._tag,
    ).toBe("NotConnected");
  });

  it("streams text, reasoning aliases, parallel tool calls, usage, and model-driven compaction", async () => {
    const server = await startMockOpenAiServer((body, res, _req, idx) => {
      const msgs = (body["messages"] as Array<{ role: string; content?: string }>) ?? [];
      if (msgs.some((m) => String(m.content ?? "").includes("<conversation>"))) {
        writeSse(res, [
          {
            choices: [
              {
                delta: { content: "## Goal\n- Test compaction summary successfully completed." },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10 },
          },
          "[DONE]",
        ]);
        return;
      }
      if (idx === 0) {
        writeSse(res, [
          { choices: [{ delta: { reasoning_content: "Thinking step 1. " } }] },
          { choices: [{ delta: { reasoning_details: [{ text: "Step 2." }] } }] },
          { choices: [{ delta: { content: "Checking " } }] },
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "call_dup", function: { name: "todoread", arguments: "{}" } },
                    {
                      index: 1,
                      id: "call_dup",
                      function: { name: "glob", arguments: '{"pattern":"*"}' },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: {
              prompt_tokens: 50,
              completion_tokens: 20,
              prompt_tokens_details: { cached_tokens: 12 },
              completion_tokens_details: { reasoning_tokens: 7 },
            },
          },
          "[DONE]",
        ]);
        return;
      }
      writeSse(res, [
        {
          choices: [{ delta: { content: "All done!" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 60, completion_tokens: 5 },
        },
        "[DONE]",
      ]);
    });

    try {
      const endpoint: ModelEndpointConfig = {
        protocol: "openai-chat",
        baseUrl: server.baseUrl,
        apiKey: "test-token",
        model: "mock/model",
      };

      const chunks = [];
      for await (const ch of streamLLM({
        endpoint,
        system: "sys",
        messages: [{ role: "user", id: "u1", text: "go" }],
        tools: [],
        maxTokens: 100,
      })) {
        chunks.push(ch);
      }
      const toolChunks = chunks.filter((c) => c.type === "tool-call");
      expect(toolChunks).toHaveLength(2);
      expect(toolChunks[0]!.id).not.toBe(toolChunks[1]!.id);
      const reasoningText = chunks
        .filter((c) => c.type === "reasoning-delta")
        .map((c) => c.text)
        .join("");
      expect(reasoningText).toBe("Thinking step 1. Step 2.");

      const compText = await completeText({
        endpoint,
        system: "sum",
        prompt: "<conversation>USER: hi</conversation>",
      });
      expect(compText).toContain("## Goal");

      const compResult = await generateCompactionSummary({
        endpoint,
        messages: [{ role: "user", id: "u1", text: "Fix bug" }],
      });
      expect(compResult.usedModel).toBe(true);
      expect(
        estimateTokens("sys", [{ role: "user", id: "u1", text: "a".repeat(400) }]),
      ).toBeGreaterThan(90);
      expect(needsAutoCompaction(120_000, 128_000, 8_192)).toBe(true);
      expect(buildFallbackSummary([{ role: "user", id: "u1", text: "Goal A" }])).toContain(
        "Goal A",
      );
    } finally {
      await server.close();
    }
  });

  it("runs multi-step loop with approval card and steer message injection", async () => {
    await withTempDir(async (dir) => {
      const server = await startMockOpenAiServer((body, res, _req, idx) => {
        if (idx === 0) {
          writeSse(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "c1",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({ file_path: "hello.txt", content: "world" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
              usage: { prompt_tokens: 25, completion_tokens: 10 },
            },
            "[DONE]",
          ]);
          return;
        }
        const sawSteer = JSON.stringify(body["messages"]).includes("STEER_NOTE");
        writeSse(res, [
          {
            choices: [
              {
                delta: { content: sawSteer ? "Completed with steer." : "No steer." },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 8 },
          },
          "[DONE]",
        ]);
      });

      try {
        let approvalCalls = 0;
        let steerQueued = true;
        const history: LoopMessage[] = [{ role: "user", id: "u1", text: "Create hello.txt" }];
        const res = await Effect.runPromise(
          runTurn({
            endpoint: { protocol: "openai-chat", baseUrl: server.baseUrl, model: "m" },
            cwd: dir,
            history,
            permissionRules: rulesForRuntimeMode("approval-required"),
            sessionApprovedTools: new Set(),
            formatOnWrite: false,
            drainSteerMessages: () => {
              if (!steerQueued) return [];
              steerQueued = false;
              return [{ role: "user", id: "s1", text: "STEER_NOTE" }];
            },
            callbacks: {
              onRequestApproval: async () => {
                approvalCalls++;
                return "allow-session";
              },
            },
          }),
        );
        expect(approvalCalls).toBe(1);
        expect(res.steps).toBe(2);
        expect(res.usage.inputTokens).toBe(65);
        expect(await NodeFSP.readFile(NodePath.join(dir, "hello.txt"), "utf8")).toBe("world");
      } finally {
        await server.close();
      }
    });
  });

  it("serializes 4 parallel same-file edits in numeric index order, defers formatting, handles malformed JSON, and emits synthetic results for unsettled tool calls", async () => {
    await withTempDir(async (dir) => {
      const target = NodePath.join(dir, "multi.txt");
      await NodeFSP.writeFile(target, "STATE=0\n", "utf8");
      const other = NodePath.join(dir, "other.txt");
      await NodeFSP.writeFile(other, "OTHER=init\n", "utf8");

      const observedDeferFlags: boolean[] = [];
      const customRegistry = new ToolRegistry([
        ...CORE_TOOLS.filter((t) => t.definition.name !== "edit"),
        {
          ...CORE_TOOLS.find((t) => t.definition.name === "edit")!,
          execute: async (input, ctx) => {
            observedDeferFlags.push(ctx.deferFormat === true);
            return CORE_TOOLS.find((t) => t.definition.name === "edit")!.execute(input, ctx);
          },
        },
      ]);

      const server = await startMockOpenAiServer((body, res, _req, idx) => {
        if (idx === 0) {
          // Deliberately stream index 2, 0, 3, 1 out of order plus index 4 (other file)
          // and index 5 (truncated/malformed JSON arguments).
          // Each edit chains onto the previous state so any out-of-order execution or race fails!
          writeSse(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 2,
                        id: "e2",
                        function: {
                          name: "edit",
                          arguments: JSON.stringify({
                            file_path: "multi.txt",
                            old_string: "STATE=2",
                            new_string: "STATE=3",
                          }),
                        },
                      },
                      {
                        index: 0,
                        id: "e0",
                        function: {
                          name: "edit",
                          arguments: JSON.stringify({
                            file_path: "multi.txt",
                            old_string: "STATE=0",
                            new_string: "STATE=1",
                          }),
                        },
                      },
                      {
                        index: 3,
                        id: "e3",
                        function: {
                          name: "edit",
                          arguments: JSON.stringify({
                            file_path: "multi.txt",
                            old_string: "STATE=3",
                            new_string: "STATE=4",
                          }),
                        },
                      },
                      {
                        index: 1,
                        id: "e1",
                        function: {
                          name: "edit",
                          arguments: JSON.stringify({
                            file_path: "multi.txt",
                            old_string: "STATE=1",
                            new_string: "STATE=2",
                          }),
                        },
                      },
                      {
                        index: 4,
                        id: "o0",
                        function: {
                          name: "edit",
                          arguments: JSON.stringify({
                            file_path: "other.txt",
                            old_string: "OTHER=init",
                            new_string: "OTHER=done",
                          }),
                        },
                      },
                      {
                        index: 5,
                        id: "bad_json",
                        function: {
                          name: "edit",
                          arguments: '{"file_path":"multi.txt","old_string":"unterminated',
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
              usage: { prompt_tokens: 30, completion_tokens: 20 },
            },
            "[DONE]",
          ]);
          return;
        }
        const messagesJson = JSON.stringify(body["messages"]);
        expect(messagesJson).toContain("malformed or truncated");
        expect(messagesJson).toContain("did not complete");
        writeSse(res, [
          {
            choices: [
              { delta: { content: "All sequential edits landed." }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 6 },
          },
          "[DONE]",
        ]);
      });

      try {
        // Seed history with an unsettled tool call from a previously aborted turn
        const history: LoopMessage[] = [
          { role: "user", id: "u0", text: "prior" },
          {
            role: "assistant",
            id: "a0",
            content: [
              {
                type: "tool",
                id: "stale_call",
                name: "read",
                input: { file_path: "multi.txt" },
                status: "running",
              },
            ],
          },
          { role: "user", id: "u1", text: "Run 4 chained edits on multi.txt" },
        ];
        const res = await Effect.runPromise(
          runTurn({
            endpoint: { protocol: "openai-chat", baseUrl: server.baseUrl, model: "m" },
            cwd: dir,
            history,
            toolRegistry: customRegistry,
            permissionRules: rulesForRuntimeMode("full-access"),
            sessionApprovedTools: new Set(),
            formatOnWrite: false,
          }),
        );
        expect(res.steps).toBe(2);
        expect(await NodeFSP.readFile(target, "utf8")).toBe("STATE=4\n");
        expect(await NodeFSP.readFile(other, "utf8")).toBe("OTHER=done\n");
        expect(observedDeferFlags).toHaveLength(5);
        expect(observedDeferFlags.every(Boolean)).toBe(true);
      } finally {
        await server.close();
      }
    });
  });

  it("groups streamed tool call deltas without explicit index by id transitions", async () => {
    const server = await startMockOpenAiServer((_body, res) => {
      writeSse(res, [
        {
          choices: [
            {
              delta: {
                tool_calls: [{ id: "tc_a", function: { name: "read", arguments: '{"path":' } }],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ function: { arguments: '"a.txt"}' } }],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { id: "tc_b", function: { name: "read", arguments: '{"path":"b.txt"}' } },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        },
        "[DONE]",
      ]);
    });
    try {
      const calls = [];
      for await (const ch of streamLLM({
        endpoint: { protocol: "openai-chat", baseUrl: server.baseUrl, model: "m" },
        system: "",
        messages: [{ role: "user", id: "u1", text: "go" }],
        tools: [],
        maxTokens: 100,
      })) {
        if (ch.type === "tool-call") calls.push(ch);
      }
      expect(calls).toHaveLength(2);
      expect(calls[0]!.id).toBe("tc_a");
      expect(calls[0]!.input).toEqual({ path: "a.txt" });
      expect(calls[1]!.id).toBe("tc_b");
      expect(calls[1]!.input).toEqual({ path: "b.txt" });
    } finally {
      await server.close();
    }
  });
});

describe("MCP pool (stdio & HTTP) and subagents", () => {
  it("connects to mock stdio & HTTP MCP servers for tools, resources, and auth errors", async () => {
    await withTempDir(async (dir) => {
      const stdioScript = NodePath.join(dir, "mock-mcp.mjs");
      await NodeFSP.writeFile(
        stdioScript,
        `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object", properties: { v: { type: "string" } } } }] } }) + "\\n");
  } else if (msg.method === "tools/call") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong:" + (msg.params.arguments.v ?? "") }] } }) + "\\n");
  } else if (msg.method === "resources/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { resources: [{ uri: "memo://a", name: "Memo A" }] } }) + "\\n");
  } else if (msg.method === "resources/read") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { contents: [{ uri: msg.params.uri, text: "resource-body" }] } }) + "\\n");
  }
});`,
      );

      const httpServer = NodeHttp.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          if (req.headers["authorization"] !== "Bearer ok") {
            res.writeHead(401, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "unauthorized" }));
            return;
          }
          const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            id: number;
            method: string;
          };
          const result =
            msg.method === "initialize"
              ? { protocolVersion: "2024-11-05", capabilities: {} }
              : msg.method === "tools/list"
                ? {
                    tools: [
                      {
                        name: "http_echo",
                        description: "HTTP Echo",
                        inputSchema: { type: "object", properties: {} },
                      },
                    ],
                  }
                : msg.method === "tools/call"
                  ? { content: [{ type: "text", text: "http-ok" }] }
                  : {};
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
        });
      });
      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const addr = httpServer.address();
      if (!addr || typeof addr === "string") throw new Error("bind failed");

      const pool = new McpClientPool();
      try {
        pool.configure([
          {
            id: "local",
            name: "Local",
            type: "stdio",
            enabled: true,
            command: process.execPath,
            args: [stdioScript],
          },
          {
            id: "remote",
            name: "Remote",
            type: "http",
            enabled: true,
            url: `http://127.0.0.1:${addr.port}/mcp`,
            headers: { Authorization: "Bearer ok" },
          },
        ]);
        await pool.refreshAll();
        expect(pool.getTools().map((t) => t.namespacedName)).toEqual(
          expect.arrayContaining(["mcp_local_ping", "mcp_remote_http_echo"]),
        );
        expect(await pool.callTool("mcp_local_ping", { v: "42" })).toBe("pong:42");
        expect(await pool.callTool("mcp_remote_http_echo", {})).toBe("http-ok");
        expect(pool.getResources().map((r) => r.uri)).toContain("memo://a");
        expect(await pool.readResource("local", "memo://a")).toBe("resource-body");
      } finally {
        pool.closeAll();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });
  });

  it("spawns subagents (sync, background, follow-up, depth limit, usage rollup)", async () => {
    await withTempDir(async (dir) => {
      const server = await startMockOpenAiServer((body, res) => {
        const text = JSON.stringify(body["messages"]);
        const reply = text.includes("FOLLOW_UP") ? "continued child" : "child result";
        writeSse(res, [
          {
            choices: [{ delta: { content: reply }, finish_reason: "stop" }],
            usage: { prompt_tokens: 15, completion_tokens: 5 },
          },
          "[DONE]",
        ]);
      });

      try {
        const store = new LoopSessionStore(dir);
        const agents = new AgentRegistry(dir);
        let rolledUpTokens = 0;
        let bgNotified: string | undefined;

        const runtime = new SubagentRuntime({
          parentSessionId: "parent_1",
          cwd: dir,
          currentDepth: 0,
          maxDepth: 1,
          store,
          agents,
          basePermissionRules: rulesForRuntimeMode("full-access"),
          sessionApprovedTools: new Set(),
          resolveEndpoint: async () => ({
            protocol: "openai-chat",
            baseUrl: server.baseUrl,
            model: "mock/model",
          }),
          onUsageRollup: (u) => {
            rolledUpTokens += u.inputTokens + u.outputTokens;
          },
          onBackgroundComplete: (n) => {
            bgNotified = n.result;
          },
        });

        const first = await runtime.spawn({
          prompt: "Do work",
          description: "task1",
          agentId: "general",
        });
        expect(first.status).toBe("completed");
        expect(first.result).toBe("child result");

        const followUp = await runtime.spawn({
          prompt: "FOLLOW_UP",
          description: "task1 follow-up",
          agentId: "general",
          sessionId: first.sessionId,
        });
        expect(followUp.result).toBe("continued child");

        const bg = await runtime.spawn({
          prompt: "Bg task",
          description: "bg",
          agentId: "general",
          background: true,
        });
        expect(bg.background).toBe(true);
        for (let i = 0; i < 40 && !bgNotified; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(bgNotified).toBe("child result");
        expect(rolledUpTokens).toBe(60);

        const deep = new SubagentRuntime({
          parentSessionId: "sub_deep",
          cwd: dir,
          currentDepth: 1,
          maxDepth: 1,
          store,
          agents,
          basePermissionRules: rulesForRuntimeMode("full-access"),
          sessionApprovedTools: new Set(),
          resolveEndpoint: async () => ({
            protocol: "openai-chat",
            baseUrl: server.baseUrl,
            model: "mock/model",
          }),
        });
        await expect(
          deep.spawn({ prompt: "x", description: "x", agentId: "general" }),
        ).rejects.toThrow("depth limit");
      } finally {
        await server.close();
      }
    });
  });

  it("forwards reasoningEffort as reasoning_effort only when set", async () => {
    const server = await startMockOpenAiServer((_body, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    try {
      const base: ModelEndpointConfig = {
        protocol: "openai-chat",
        baseUrl: server.baseUrl,
        model: "openai/o3-mini",
      };
      for await (const _chunk of streamLLM({
        endpoint: { ...base, reasoningEffort: "high" },
        system: "sys",
        messages: [{ role: "user", id: "u1", text: "hi" }],
        tools: [],
        maxTokens: 64,
      })) {
        /* drain */
      }
      for await (const _chunk of streamLLM({
        endpoint: base,
        system: "sys",
        messages: [{ role: "user", id: "u2", text: "hi" }],
        tools: [],
        maxTokens: 64,
      })) {
        /* drain */
      }
      expect(server.calls[0]?.["reasoning_effort"]).toBe("high");
      expect(server.calls[1]?.["reasoning_effort"]).toBeUndefined();
    } finally {
      await server.close();
    }
  });
});
