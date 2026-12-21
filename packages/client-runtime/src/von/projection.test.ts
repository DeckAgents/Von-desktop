import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadProjectionSnapshot,
  createInitialThreadStreamState,
  mapVonFormToTurnItem,
  mapVonMessageToTurnItems,
  mapVonPermissionToTurnItem,
  toVonThreadId,
  translateVonEventToDomainEvents,
} from "./projection.ts";
import type { VonSessionInfo, VonSessionMessage, VonSseEvent } from "./types.ts";

const baseSession: VonSessionInfo = {
  id: "ses_test_01",
  projectID: "prj_test_01",
  title: "Fix SSE reconnect",
  agent: "build",
  model: { providerID: "anthropic", id: "claude-sonnet-4", variant: "high" },
  time: {
    created: 1_700_000_000_000,
    updated: 1_700_000_010_000,
    busy: 1_700_000_001_000,
  },
  location: { directory: "/repo/von" },
};

describe("von/projection", () => {
  it("maps user, assistant text/reasoning/tools, shell, compaction, synthetic, skill, and skips switch/unknown parts", () => {
    const messages: ReadonlyArray<VonSessionMessage> = [
      {
        id: "msg_01",
        type: "user",
        text: "Run tests and fix the bug",
        time: { created: 1_700_000_001_000 },
      },
      {
        id: "msg_02",
        type: "agent-switched",
        agent: "build",
        time: { created: 1_700_000_001_100 },
      },
      {
        id: "msg_03",
        type: "model-switched",
        model: { providerID: "anthropic", id: "claude-sonnet-4" },
        time: { created: 1_700_000_001_200 },
      },
      {
        id: "msg_04",
        type: "assistant",
        agent: "build",
        model: { providerID: "anthropic", id: "claude-sonnet-4" },
        time: { created: 1_700_000_002_000, completed: 1_700_000_005_000 },
        content: [
          { type: "reasoning", text: "Let me inspect the failure first." },
          { type: "text", text: "Checking the files now." },
          {
            type: "tool",
            id: "tool_bash",
            name: "bash",
            state: {
              status: "completed",
              input: { command: "pnpm test" },
              content: [{ type: "text", text: "12 passed" }],
              metadata: { exit: 0 },
            },
            time: { created: 1_700_000_002_500, completed: 1_700_000_003_000 },
          },
          {
            type: "tool",
            id: "tool_edit",
            name: "edit",
            state: {
              status: "completed",
              input: { filePath: "src/app.ts", oldString: "a", newString: "b" },
              content: [{ type: "text", text: "edited" }],
              metadata: { additions: 2, deletions: 1, diff: "@@ -1 +1 @@\n-a\n+b" },
            },
            time: { created: 1_700_000_003_100, completed: 1_700_000_003_200 },
          },
          {
            type: "tool",
            id: "tool_grep",
            name: "grep",
            state: {
              status: "completed",
              input: { pattern: "reconnect" },
              content: [{ type: "text", text: "src/events.ts" }],
            },
            time: { created: 1_700_000_003_300, completed: 1_700_000_003_400 },
          },
          {
            type: "tool",
            id: "tool_web",
            name: "websearch",
            state: {
              status: "completed",
              input: { query: "SSE EventSource spec" },
              content: [{ type: "text", text: "results" }],
              metadata: {
                results: [{ url: "https://example.com/sse", title: "SSE spec" }],
              },
            },
            time: { created: 1_700_000_003_500, completed: 1_700_000_003_600 },
          },
          {
            type: "tool",
            id: "tool_todo",
            name: "todowrite",
            state: {
              status: "completed",
              input: {
                todos: [
                  { id: "t1", content: "Reproduce bug", status: "completed" },
                  { id: "t2", content: "Fix parser", status: "in_progress" },
                ],
              },
              content: [{ type: "text", text: "updated" }],
            },
            time: { created: 1_700_000_003_700, completed: 1_700_000_003_800 },
          },
          {
            type: "tool",
            id: "tool_sub",
            name: "task",
            state: {
              status: "completed",
              input: { description: "Search docs", prompt: "Find SSE rules" },
              content: [{ type: "text", text: "Done researching" }],
              metadata: { sessionID: "ses_child_01" },
            },
            time: { created: 1_700_000_003_900, completed: 1_700_000_004_000 },
          },
          {
            type: "tool",
            id: "tool_custom",
            name: "mcp_custom_lookup",
            state: {
              status: "completed",
              input: { key: "abc" },
              content: [{ type: "text", text: "val" }],
            },
            time: { created: 1_700_000_004_100, completed: 1_700_000_004_200 },
          },
          {
            type: "future_unknown_part",
            mystery: 42,
          },
        ],
      },
      {
        id: "msg_05",
        type: "shell",
        shellID: "sh_01",
        command: "git status",
        status: "completed",
        exit: 0,
        output: { text: "clean" },
        time: { created: 1_700_000_005_500, completed: 1_700_000_005_700 },
      },
      {
        id: "msg_06",
        type: "compaction",
        status: "completed",
        reason: "auto",
        summary: "Earlier context summarized.",
        time: { created: 1_700_000_006_000 },
      },
      {
        id: "msg_07",
        type: "synthetic",
        text: "Subagent finished",
        description: "Research complete",
        time: { created: 1_700_000_006_500 },
      },
      {
        id: "msg_08",
        type: "skill",
        skill: "sk_tdd",
        name: "tdd",
        text: "body",
        time: { created: 1_700_000_006_800 },
      },
      {
        id: "msg_09",
        type: "future_unknown_message",
        time: { created: 1_700_000_007_000 },
      },
      {
        id: "msg_10",
        type: "idle",
        outcome: "failed",
        error: { type: "rate_limit", message: "Too many requests", status: 429 },
        time: { created: 1_700_000_007_500 },
      },
    ];

    const projection = buildThreadProjectionSnapshot({
      session: baseSession,
      messages,
      permissions: [
        {
          id: "per_01",
          sessionID: baseSession.id,
          action: "bash",
          resources: ["rm -rf dist"],
          message: "Allow deleting dist?",
        },
      ],
      forms: [
        {
          id: "frm_01",
          sessionID: baseSession.id,
          title: "Pick environment",
          fields: [
            {
              key: "env",
              type: "string",
              title: "Environment",
              options: [{ value: "staging", label: "Staging" }],
            },
          ],
        },
      ],
      jobs: [
        {
          id: "job_01",
          sessionID: baseSession.id,
          kind: "subagent",
          status: "running",
          childSessionID: "ses_child_01",
          agent: "research",
          description: "Inspect docs",
          time: { started: 1_700_000_003_900 },
        },
      ],
      isRunning: true,
    });

    const types = projection.turnItems.map((item) => item.type);
    expect(types).toEqual([
      "user_message",
      "reasoning",
      "assistant_message",
      "command_execution",
      "file_change",
      "file_search",
      "web_search",
      "todo_list",
      "subagent",
      "dynamic_tool",
      "command_execution",
      "compaction",
      "system_notice",
      "system_notice",
      "error",
      "approval_request",
      "user_input_request",
    ]);

    expect(projection.runs).toHaveLength(1);
    expect(projection.runs[0]?.status).toBe("running");
    expect(projection.runtimeRequests).toHaveLength(2);
    expect(projection.subagents).toHaveLength(1);
    expect(projection.subagents[0]?.childThreadId).toBe("ses_child_01");
  });

  it("maps unknown messages and switch markers to empty results without fabricating history", () => {
    const result = mapVonMessageToTurnItems(
      { id: "msg_sw", type: "location-switched", time: { created: 1_700_000_000_000 } },
      { threadId: toVonThreadId("ses_1"), runId: null, nodeId: null, ordinal: 0 },
    );
    expect(result.messages).toHaveLength(0);
    expect(result.turnItems).toHaveLength(0);
  });

  it("maps permission and form items accurately", () => {
    const perm = mapVonPermissionToTurnItem(
      { id: "per_9", sessionID: "ses_1", action: "edit", resources: ["src/a.ts"] },
      { threadId: toVonThreadId("ses_1"), runId: null, nodeId: null, ordinal: 0 },
    );
    expect(perm.turnItem.type).toBe("approval_request");
    expect(perm.runtimeRequest.status).toBe("pending");

    const form = mapVonFormToTurnItem(
      {
        id: "frm_9",
        sessionID: "ses_1",
        title: "Confirm",
        fields: [
          { key: "hidden_token", type: "string", hidden: true },
          {
            key: "choice",
            type: "multiselect",
            title: "Pick",
            options: [{ value: "a", label: "A" }],
          },
        ],
      },
      { threadId: toVonThreadId("ses_1"), runId: null, nodeId: null, ordinal: 1 },
    );
    expect(form.turnItem.type).toBe("user_input_request");
    if (form.turnItem.type === "user_input_request") {
      expect(form.turnItem.questions).toHaveLength(1);
      expect(form.turnItem.questions[0]?.multiSelect).toBe(true);
    }
  });

  it("translates live execution, delta, tool, permission, form events and ignores deprecated session.status/session.idle", () => {
    const initialProjection = buildThreadProjectionSnapshot({
      session: baseSession,
      messages: [],
      isRunning: false,
    });
    let state = createInitialThreadStreamState(initialProjection, baseSession, false, 1);

    const events: ReadonlyArray<VonSseEvent> = [
      // Deprecated events must be ignored completely.
      {
        id: "evt_00",
        type: "session.status",
        data: { sessionID: baseSession.id, status: { type: "busy" } },
      },
      { id: "evt_00b", type: "session.idle", data: { sessionID: baseSession.id } },
      // Real execution lifecycle + streaming deltas.
      {
        id: "evt_01",
        type: "session.execution.started",
        created: 1000,
        data: { sessionID: baseSession.id },
      },
      {
        id: "evt_02",
        type: "session.reasoning.delta",
        created: 1100,
        data: {
          sessionID: baseSession.id,
          assistantMessageID: "msg_a1",
          ordinal: 0,
          delta: "Think ",
        },
      },
      {
        id: "evt_03",
        type: "session.reasoning.ended",
        created: 1200,
        data: {
          sessionID: baseSession.id,
          assistantMessageID: "msg_a1",
          ordinal: 0,
          text: "Think done",
        },
      },
      {
        id: "evt_04",
        type: "session.text.delta",
        created: 1300,
        data: { sessionID: baseSession.id, assistantMessageID: "msg_a1", ordinal: 0, delta: "Hel" },
      },
      {
        id: "evt_05",
        type: "session.text.delta",
        created: 1400,
        data: { sessionID: baseSession.id, assistantMessageID: "msg_a1", ordinal: 0, delta: "lo!" },
      },
      {
        id: "evt_06",
        type: "session.text.ended",
        created: 1500,
        data: {
          sessionID: baseSession.id,
          assistantMessageID: "msg_a1",
          ordinal: 0,
          text: "Hello!",
        },
      },
      {
        id: "evt_07",
        type: "session.tool.input.started",
        created: 1600,
        data: { sessionID: baseSession.id, assistantMessageID: "msg_a1", id: "t1", name: "bash" },
      },
      {
        id: "evt_08",
        type: "session.tool.called",
        created: 1700,
        data: {
          sessionID: baseSession.id,
          assistantMessageID: "msg_a1",
          id: "t1",
          input: { command: "ls" },
          executed: true,
        },
      },
      {
        id: "evt_09",
        type: "session.tool.success",
        created: 1800,
        data: {
          sessionID: baseSession.id,
          assistantMessageID: "msg_a1",
          id: "t1",
          content: [{ type: "text", text: "README.md" }],
          executed: true,
        },
      },
      {
        id: "evt_10",
        type: "session.execution.succeeded",
        created: 1900,
        data: { sessionID: baseSession.id },
      },
      // Event for another session is filtered out.
      {
        id: "evt_other",
        type: "session.execution.started",
        created: 2000,
        data: { sessionID: "ses_other" },
      },
    ];

    const emitted = [];
    for (const evt of events) {
      const batch = translateVonEventToDomainEvents(evt, state);
      state = batch.state;
      emitted.push(...batch.items);
    }

    expect(emitted).toHaveLength(10);
    // Monotonic sequence numbers.
    const seqs = emitted.map((entry) => entry.sequence);
    expect(seqs).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    expect(emitted[0]?.event.type).toBe("run.created");
    expect(emitted[3]?.event.type).toBe("turn-item.updated");
    if (
      emitted[4]?.event.type === "turn-item.updated" &&
      emitted[4].event.payload.type === "assistant_message"
    ) {
      expect(emitted[4].event.payload.text).toBe("Hello!");
      expect(emitted[4].event.payload.streaming).toBe(true);
    }
    if (
      emitted[5]?.event.type === "turn-item.updated" &&
      emitted[5].event.payload.type === "assistant_message"
    ) {
      expect(emitted[5].event.payload.streaming).toBe(false);
    }
    expect(emitted[9]?.event.type).toBe("run.updated");
    expect(state.isRunning).toBe(false);
  });

  it("handles execution failed and interrupted outcomes", () => {
    const initialProjection = buildThreadProjectionSnapshot({
      session: baseSession,
      messages: [],
      isRunning: false,
    });
    let state = createInitialThreadStreamState(initialProjection, baseSession, false, 0);

    let batch = translateVonEventToDomainEvents(
      {
        id: "e1",
        type: "session.execution.started",
        created: 100,
        data: { sessionID: baseSession.id },
      },
      state,
    );
    state = batch.state;

    batch = translateVonEventToDomainEvents(
      {
        id: "e2",
        type: "session.execution.failed",
        created: 200,
        data: { sessionID: baseSession.id, error: { type: "network", message: "Reset" } },
      },
      state,
    );
    state = batch.state;
    expect(batch.items.map((i) => i.event.type)).toEqual(["run.updated", "turn-item.updated"]);
    expect(state.isRunning).toBe(false);

    batch = translateVonEventToDomainEvents(
      {
        id: "e3",
        type: "session.execution.started",
        created: 300,
        data: { sessionID: baseSession.id },
      },
      state,
    );
    state = batch.state;
    batch = translateVonEventToDomainEvents(
      {
        id: "e4",
        type: "session.execution.interrupted",
        created: 400,
        data: { sessionID: baseSession.id, reason: "user" },
      },
      state,
    );
    expect(batch.items).toHaveLength(1);
    if (batch.items[0]?.event.type === "run.updated") {
      expect(batch.items[0].event.payload.status).toBe("interrupted");
    }
  });
});
