import type {
  CommandId,
  MessageId,
  ModelSelection,
  OrchestrationV2Command,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@deckcode/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import { createVonRpcClient } from "./client.ts";
import {
  clearVonRevert,
  commitVonRevert,
  compactVonSession,
  createVonCommandDispatcher,
  forkVonSession,
  mapInteractionModeToVonAgent,
  parseVonModelRef,
  runVonShellCommand,
  runVonSlashCommand,
  stageVonRevert,
} from "./commands.ts";
import { isVonUnsupportedError } from "./errors.ts";
import { createVonEventBus } from "./events.ts";
import { cancelVonForm, normalizeVonFormAnswer, replyVonForm } from "./forms.ts";
import { createVonHttpClient } from "./http.ts";
import { mapApprovalDecisionToVonReply, replyVonPermission } from "./permissions.ts";
import { createVonProjectCache } from "./shell.ts";
import type { VonSessionInfo } from "./types.ts";

interface RecordedRequest {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

const EXPECTED_AUTH = `Basic ${btoa("von:secret-pass")}`;

const SESSION_FIXTURE: VonSessionInfo = {
  id: "ses_client_01",
  projectID: "prj_01",
  title: "Client session",
  time: { created: 1_700_000_000_000, updated: 1_700_000_000_000 },
  location: { directory: "/repo" },
};

const MODEL_SELECTION: ModelSelection = {
  instanceId: "von" as ProviderInstanceId,
  model: "anthropic/claude-sonnet-4" as typeof TrimmedNonEmptyString.Type,
  options: [{ id: "variant", value: "high" }],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createRecorder(handler?: (req: RecordedRequest) => Response | undefined): {
  readonly requests: Array<RecordedRequest>;
  readonly http: ReturnType<typeof createVonHttpClient>;
} {
  const requests: Array<RecordedRequest> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    const recorded: RecordedRequest = {
      method: (init?.method ?? "GET").toUpperCase(),
      pathname: url.pathname,
      search: url.search,
      authorization: headers.get("Authorization"),
      body: rawBody !== undefined ? JSON.parse(rawBody) : undefined,
    };
    requests.push(recorded);
    const custom = handler?.(recorded);
    if (custom !== undefined) return custom;

    if (recorded.method === "POST" && recorded.pathname === "/api/worktree") {
      return jsonResponse({ directory: "/repo-wt/feature-branch" });
    }
    if (recorded.method === "POST" && recorded.pathname === "/api/session") {
      const id =
        typeof recorded.body === "object" &&
        recorded.body !== null &&
        "id" in recorded.body &&
        typeof recorded.body.id === "string"
          ? recorded.body.id
          : SESSION_FIXTURE.id;
      return jsonResponse({ data: { ...SESSION_FIXTURE, id } });
    }
    if (recorded.method === "GET" && recorded.pathname.startsWith("/api/session/ses_")) {
      if (recorded.pathname.endsWith("/message")) return jsonResponse({ data: [], cursor: {} });
      if (recorded.pathname.endsWith("/inbox")) return jsonResponse({ data: [] });
      if (recorded.pathname.endsWith("/permission")) return jsonResponse({ data: [] });
      if (recorded.pathname.endsWith("/form")) return jsonResponse({ data: [] });
      const id = recorded.pathname.slice("/api/session/".length);
      return jsonResponse({ data: { ...SESSION_FIXTURE, id } });
    }
    if (recorded.method === "GET" && recorded.pathname === "/api/session/active") {
      return jsonResponse({ data: {} });
    }
    if (recorded.method === "GET" && recorded.pathname === "/api/experimental/job") {
      return jsonResponse({ data: [] });
    }
    if (recorded.method === "POST" && recorded.pathname.endsWith("/interrupt")) {
      return jsonResponse({ interrupted: true });
    }
    if (recorded.method === "POST" && recorded.pathname.endsWith("/prompt")) {
      return jsonResponse({
        data: {
          id: "msg_echo",
          sessionID: "ses_client_01",
          type: "user",
          delivery: "steer",
          time: { created: 1_700_000_000_000 },
          payload: { text: "ok" },
        },
      });
    }
    if (recorded.method === "POST" && recorded.pathname.endsWith("/fork")) {
      return jsonResponse({ data: { ...SESSION_FIXTURE, id: "ses_fork_01" } });
    }
    if (recorded.method === "POST" && recorded.pathname.endsWith("/compact")) {
      return jsonResponse({
        data: {
          id: "msg_compact_01",
          sessionID: "ses_client_01",
          type: "compaction",
          delivery: "steer",
          time: { created: 1_700_000_000_000 },
          payload: {},
        },
      });
    }
    if (recorded.method === "POST" && recorded.pathname.endsWith("/revert/stage")) {
      return jsonResponse({ data: { messageID: "msg_target_01" } });
    }
    return new Response(null, { status: 204 });
  };

  const http = createVonHttpClient({
    baseUrl: "http://127.0.0.1:4096",
    credential: "secret-pass",
    fetchImpl,
  });
  return { requests, http };
}

function asUnsupportedError(exit: Exit.Exit<unknown, unknown>) {
  expect(exit._tag).toBe("Failure");
  if (exit._tag === "Failure") {
    const err = exit.cause.reasons[0] as {
      readonly error?: { readonly reason?: { readonly cause?: unknown } };
    };
    return isVonUnsupportedError(err.error?.reason?.cause);
  }
  return false;
}

describe("von/permissions", () => {
  it("maps desktop approval decisions onto Von Permission.Reply enum", () => {
    expect(mapApprovalDecisionToVonReply("accept")).toBe("once");
    expect(mapApprovalDecisionToVonReply("acceptForSession")).toBe("once");
    expect(mapApprovalDecisionToVonReply("acceptAlways")).toBe("always");
    expect(mapApprovalDecisionToVonReply("decline")).toBe("reject");
    expect(mapApprovalDecisionToVonReply("cancel")).toBe("reject");
    expect(mapApprovalDecisionToVonReply("once")).toBe("once");
    expect(mapApprovalDecisionToVonReply("always")).toBe("always");
    expect(mapApprovalDecisionToVonReply("reject")).toBe("reject");
  });

  it("posts exact permission reply endpoint, auth header, forwarded IDs, and body", async () => {
    const { requests, http } = createRecorder();
    await replyVonPermission(http, {
      sessionID: "ses_01",
      requestID: "per_abc_123",
      decision: "acceptAlways",
      message: "Trusted command",
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      method: "POST",
      pathname: "/api/session/ses_01/permission/per_abc_123/reply",
      search: "",
      authorization: EXPECTED_AUTH,
      body: { decision: "always", message: "Trusted command" },
    });
  });
});

describe("von/forms", () => {
  it("normalizes Form.Answer values and rejects invalid types", () => {
    expect(
      normalizeVonFormAnswer({
        env: "staging",
        retries: 3,
        confirm: true,
        scopes: ["read", "write"],
        skipped: undefined,
      }),
    ).toEqual({
      env: "staging",
      retries: 3,
      confirm: true,
      scopes: ["read", "write"],
    });
    expect(() => normalizeVonFormAnswer({ bad: { nested: true } })).toThrow(TypeError);
    expect(() => normalizeVonFormAnswer({ nan: Number.NaN })).toThrow(TypeError);
  });

  it("posts form reply and deletes form cancel with forwarded IDs and auth header", async () => {
    const { requests, http } = createRecorder();
    await replyVonForm(http, {
      sessionID: "ses_01",
      formID: "frm_abc_123",
      answers: { env: "prod", dryRun: false },
    });
    await cancelVonForm(http, {
      sessionID: "ses_01",
      formID: "frm_abc_123",
      message: "dismissed by user",
    });

    expect(requests).toEqual([
      {
        method: "POST",
        pathname: "/api/session/ses_01/form/frm_abc_123/reply",
        search: "",
        authorization: EXPECTED_AUTH,
        body: { answer: { env: "prod", dryRun: false } },
      },
      {
        method: "DELETE",
        pathname: "/api/session/ses_01/form/frm_abc_123",
        search: "?message=dismissed+by+user",
        authorization: EXPECTED_AUTH,
        body: undefined,
      },
    ]);
  });
});

describe("von/commands helpers", () => {
  it("parses ModelSelection to Von Model.Ref ({ id, providerID, variant })", () => {
    expect(parseVonModelRef(MODEL_SELECTION)).toEqual({
      providerID: "anthropic",
      id: "claude-sonnet-4",
      variant: "high",
    });
    expect(
      parseVonModelRef({
        instanceId: "openai" as ProviderInstanceId,
        model: "gpt-5" as typeof TrimmedNonEmptyString.Type,
      }),
    ).toEqual({
      providerID: "openai",
      id: "gpt-5",
    });
    expect(
      parseVonModelRef({
        instanceId: "von" as ProviderInstanceId,
        model: "default" as typeof TrimmedNonEmptyString.Type,
      }),
    ).toBeUndefined();
    expect(mapInteractionModeToVonAgent("plan")).toBe("plan");
    expect(mapInteractionModeToVonAgent("default")).toBe("build");
  });

  it("covers direct revert, fork, compact, shell, and slash command endpoints", async () => {
    const { requests, http } = createRecorder();
    await stageVonRevert(http, "ses_01", { messageID: "msg_target_01", files: true });
    await commitVonRevert(http, "ses_01");
    await clearVonRevert(http, "ses_01");
    await forkVonSession(http, "ses_01", { before: "msg_02" });
    await compactVonSession(http, "ses_01", { id: "msg_cmp_01", delivery: "steer" });
    await runVonShellCommand(http, "ses_01", { id: "msg_sh_01", command: "git status" });
    await runVonSlashCommand(http, "ses_01", {
      name: "review",
      text: "HEAD~1",
      delivery: "steer",
    });

    expect(requests.map((r) => [r.method, r.pathname, r.body])).toEqual([
      ["POST", "/api/session/ses_01/revert/stage", { messageID: "msg_target_01", files: true }],
      ["POST", "/api/session/ses_01/revert/commit", undefined],
      ["DELETE", "/api/session/ses_01/revert", undefined],
      ["POST", "/api/session/ses_01/fork", { before: "msg_02" }],
      ["POST", "/api/session/ses_01/compact", { id: "msg_cmp_01", delivery: "steer" }],
      ["POST", "/api/session/ses_01/shell", { id: "msg_sh_01", command: "git status" }],
      [
        "POST",
        "/api/session/ses_01/command",
        { name: "review", text: "HEAD~1", delivery: "steer" },
      ],
    ]);
    expect(requests.every((r) => r.authorization === EXPECTED_AUTH)).toBe(true);
  });
});

describe("von/commands dispatcher", () => {
  it.effect("dispatches all mapped chat-critical commands forwarding client IDs unchanged", () =>
    Effect.gen(function* () {
      const { requests, http } = createRecorder();
      const projectCache = createVonProjectCache();
      projectCache.upsertProject({
        id: "prj_01",
        canonical: "/repo",
        time: { created: 1, updated: 1, active: 1 },
        sandboxes: [],
      });
      const dispatcher = createVonCommandDispatcher({ http, projectCache });

      const commands: ReadonlyArray<OrchestrationV2Command> = [
        {
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: "cmd_01" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          projectId: "prj_01" as ProjectId,
          title: "New chat" as typeof TrimmedNonEmptyString.Type,
          modelSelection: MODEL_SELECTION,
          runtimeMode: "approval-required",
          interactionMode: "plan",
          branch: null,
          worktreePath: "/repo" as typeof TrimmedNonEmptyString.Type,
          initialMessage: {
            messageId: "msg_init_01" as MessageId,
            text: "First prompt",
            attachments: [],
          },
        },
        {
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: "cmd_02" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          messageId: "msg_steer_01" as MessageId,
          text: "Steer now",
          attachments: [],
          dispatchMode: { type: "steer_active", targetRunId: "run_1" as RunId },
        },
        {
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: "cmd_03" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          messageId: "msg_queue_01" as MessageId,
          text: "Queue later",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        },
        {
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: "cmd_04" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          messageId: "msg_defer_01" as MessageId,
          text: "Admit only",
          attachments: [],
          dispatchMode: { type: "defer_start" },
        },
        {
          type: "thread.stop",
          commandId: "cmd_05" as CommandId,
          threadId: "ses_client_01" as ThreadId,
        },
        {
          type: "thread.archive",
          commandId: "cmd_06" as CommandId,
          threadId: "ses_client_01" as ThreadId,
        },
        {
          type: "thread.unarchive",
          commandId: "cmd_07" as CommandId,
          threadId: "ses_client_01" as ThreadId,
        },
        {
          type: "thread.metadata.update",
          commandId: "cmd_08" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          title: "Renamed title" as typeof TrimmedNonEmptyString.Type,
        },
        {
          type: "thread.metadata.update",
          commandId: "cmd_09" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          regenerateTitle: true,
        },
        {
          type: "thread.model-selection.set",
          commandId: "cmd_10" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          modelSelection: MODEL_SELECTION,
        },
        {
          type: "thread.interaction-mode.set",
          commandId: "cmd_11" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          interactionMode: "default",
        },
        {
          type: "queued-message.promote-to-steer",
          commandId: "cmd_12" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          queuedRunId: "msg_queue_01" as RunId,
          targetRunId: "run_1" as RunId,
        },
        {
          type: "queued-run.cancel",
          commandId: "cmd_13" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          runId: "msg_queue_01" as RunId,
        },
        {
          type: "runtime-request.respond",
          commandId: "cmd_14" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          requestId: "per_req_01" as RuntimeRequestId,
          decision: "accept",
          feedback: "Looks safe",
        },
        {
          type: "runtime-request.respond",
          commandId: "cmd_15" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          requestId: "frm_req_01" as RuntimeRequestId,
          answers: { choice: "yes" },
        },
        {
          type: "thread.user-input.dismiss",
          commandId: "cmd_16" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          requestId: "frm_req_02" as RuntimeRequestId,
        },
        {
          type: "thread.fork",
          createdBy: "user",
          creationSource: "web",
          commandId: "cmd_17" as CommandId,
          sourceThreadId: "ses_client_01" as ThreadId,
          targetThreadId: "ses_ignored" as ThreadId,
          sourcePoint: { type: "run", runId: "msg_init_01" as RunId },
        },
        {
          type: "thread.visit",
          commandId: "cmd_18" as CommandId,
          threadId: "ses_client_01" as ThreadId,
          visitedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          type: "thread.delete",
          commandId: "cmd_19" as CommandId,
          threadId: "ses_client_01" as ThreadId,
        },
      ];

      let lastSeq = 0;
      for (const command of commands) {
        const result = yield* dispatcher.dispatchCommand(command);
        expect(result.sequence).toBeGreaterThan(lastSeq);
        lastSeq = result.sequence;
      }

      expect(requests.map((r) => [r.method, r.pathname, r.body])).toEqual([
        [
          "POST",
          "/api/session",
          {
            id: "ses_client_01",
            title: "New chat",
            agent: "plan",
            model: { providerID: "anthropic", id: "claude-sonnet-4", variant: "high" },
            location: { directory: "/repo" },
          },
        ],
        [
          "POST",
          "/api/session/ses_client_01/prompt",
          { id: "msg_init_01", text: "First prompt", delivery: "steer" },
        ],
        [
          "POST",
          "/api/session/ses_client_01/prompt",
          { id: "msg_steer_01", text: "Steer now", delivery: "steer" },
        ],
        [
          "POST",
          "/api/session/ses_client_01/prompt",
          { id: "msg_queue_01", text: "Queue later", delivery: "queue" },
        ],
        [
          "POST",
          "/api/session/ses_client_01/prompt",
          { id: "msg_defer_01", text: "Admit only", delivery: "steer", resume: false },
        ],
        ["POST", "/api/session/ses_client_01/interrupt", undefined],
        ["PATCH", "/api/session/ses_client_01", { archived: true }],
        ["PATCH", "/api/session/ses_client_01", { archived: false }],
        ["PATCH", "/api/session/ses_client_01", { title: "Renamed title" }],
        ["PATCH", "/api/session/ses_client_01", { title: "" }],
        [
          "POST",
          "/api/session/ses_client_01/model",
          { model: { providerID: "anthropic", id: "claude-sonnet-4", variant: "high" } },
        ],
        ["POST", "/api/session/ses_client_01/agent", { agent: "build" }],
        ["PATCH", "/api/session/ses_client_01/inbox/msg_queue_01", { delivery: "steer" }],
        ["DELETE", "/api/session/ses_client_01/inbox/msg_queue_01", undefined],
        [
          "POST",
          "/api/session/ses_client_01/permission/per_req_01/reply",
          { decision: "once", message: "Looks safe" },
        ],
        ["POST", "/api/session/ses_client_01/form/frm_req_01/reply", { answer: { choice: "yes" } }],
        ["DELETE", "/api/session/ses_client_01/form/frm_req_02", undefined],
        ["POST", "/api/session/ses_client_01/fork", { before: "msg_init_01" }],
        [
          "POST",
          "/api/session/ses_client_01/view",
          { idle: Date.parse("2026-01-01T00:00:00.000Z") },
        ],
        ["DELETE", "/api/session/ses_client_01", undefined],
      ]);
      expect(requests.every((r) => r.authorization === EXPECTED_AUTH)).toBe(true);
    }),
  );

  it.effect("handles launchThread with new worktree and forceStopThread honestly", () =>
    Effect.gen(function* () {
      const { requests, http } = createRecorder();
      const dispatcher = createVonCommandDispatcher({ http });

      const launched = yield* dispatcher.launchThread({
        commandId: "cmd_launch_01" as CommandId,
        threadId: "ses_launched_01" as ThreadId,
        projectId: "prj_01" as ProjectId,
        title: "Worktree thread" as typeof TrimmedNonEmptyString.Type,
        modelSelection: MODEL_SELECTION,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: {
          type: "worktree",
          baseRef: "main" as typeof TrimmedNonEmptyString.Type,
          branch: "feature-branch" as typeof TrimmedNonEmptyString.Type,
        },
        initialMessage: {
          messageId: "msg_launch_01" as MessageId,
          text: "Start in worktree",
          attachments: [],
        },
      });

      expect(launched.threadId).toBe("ses_launched_01");
      expect(launched.resumed).toBe(false);
      expect(launched.sequence).toBe(1);
      expect(requests[0]).toEqual({
        method: "POST",
        pathname: "/api/worktree",
        search: "",
        authorization: EXPECTED_AUTH,
        body: { projectID: "prj_01", branch: "feature-branch" },
      });
      expect(requests[1]).toEqual({
        method: "POST",
        pathname: "/api/session",
        search: "",
        authorization: EXPECTED_AUTH,
        body: {
          id: "ses_launched_01",
          title: "Worktree thread",
          agent: "build",
          model: { providerID: "anthropic", id: "claude-sonnet-4", variant: "high" },
          location: { directory: "/repo-wt/feature-branch" },
        },
      });
      expect(requests[2]).toEqual({
        method: "POST",
        pathname: "/api/session/ses_launched_01/prompt",
        search: "",
        authorization: EXPECTED_AUTH,
        body: { id: "msg_launch_01", text: "Start in worktree", delivery: "steer" },
      });

      const stopped = yield* dispatcher.forceStopThread({
        threadId: "ses_launched_01" as ThreadId,
      });
      expect(stopped).toEqual({ outcome: "released", sharedWithThreadIds: [] });
      expect(requests[requests.length - 1]).toEqual({
        method: "POST",
        pathname: "/api/session/ses_launched_01/interrupt",
        search: "",
        authorization: EXPECTED_AUTH,
        body: undefined,
      });
    }),
  );

  it.effect(
    "rejects unsupported sub-commands with VonUnsupportedError without faking success",
    () =>
      Effect.gen(function* () {
        const { requests, http } = createRecorder();
        const dispatcher = createVonCommandDispatcher({ http });

        const unsupportedCommands: ReadonlyArray<OrchestrationV2Command> = [
          {
            type: "thread.settle",
            commandId: "cmd_u1" as CommandId,
            threadId: "ses_01" as ThreadId,
          },
          {
            type: "thread.snooze",
            commandId: "cmd_u2" as CommandId,
            threadId: "ses_01" as ThreadId,
            snoozedUntil: "2026-01-02T00:00:00.000Z",
          },
          {
            type: "thread.pin",
            commandId: "cmd_u3" as CommandId,
            threadId: "ses_01" as ThreadId,
          },
          {
            type: "thread.tag.set",
            commandId: "cmd_u4" as CommandId,
            threadId: "ses_01" as ThreadId,
            tag: "urgent" as never,
            tagged: true,
          },
          {
            type: "thread.pin.reorder",
            commandId: "cmd_u5" as CommandId,
            threadId: "ses_01" as ThreadId,
            orderKey: "a" as typeof TrimmedNonEmptyString.Type,
          },
          {
            type: "queued-run.edit",
            commandId: "cmd_u6" as CommandId,
            threadId: "ses_01" as ThreadId,
            runId: "msg_q1" as RunId,
            text: "edited text",
          },
          {
            type: "checkpoint.rollback",
            commandId: "cmd_u7" as CommandId,
            threadId: "ses_01" as ThreadId,
            scopeId: "scope_1" as never,
            checkpointId: "cp_1" as never,
          },
          {
            type: "thread.pull-request.unlink",
            commandId: "cmd_u8" as CommandId,
            threadId: "ses_01" as ThreadId,
            host: "github.com",
            repository: "org/repo",
            number: 42,
          },
          {
            type: "thread.guest-share.close",
            commandId: "cmd_u9" as CommandId,
            threadId: "ses_01" as ThreadId,
          },
        ];

        for (const command of unsupportedCommands) {
          const exit = yield* Effect.exit(dispatcher.dispatchCommand(command));
          expect(asUnsupportedError(exit)).toBe(true);
        }
        expect(requests).toHaveLength(0);
      }),
  );

  it.effect(
    "wires default write hooks into createVonRpcClient while allowing caller overrides",
    () =>
      Effect.gen(function* () {
        const { requests, http } = createRecorder();
        const eventBus = createVonEventBus({
          http: { openEventStream: () => new Promise<Response>(() => undefined) },
        });

        const defaultClient = createVonRpcClient({
          http,
          eventBus,
          projectCache: createVonProjectCache(),
          getServerConfig: () => Promise.reject(new Error("unused")),
          subscribeServerConfig: () => Stream.empty,
        });

        const archiveResult = yield* defaultClient["orchestration.dispatchCommand"]({
          type: "thread.archive",
          commandId: "cmd_d1" as CommandId,
          threadId: "ses_01" as ThreadId,
        });
        expect(archiveResult.sequence).toBe(1);
        expect(requests[0]?.method).toBe("PATCH");
        expect(requests[0]?.pathname).toBe("/api/session/ses_01");

        let overrideCalled = false;
        const overriddenClient = createVonRpcClient({
          http,
          eventBus,
          projectCache: createVonProjectCache(),
          getServerConfig: () => Promise.reject(new Error("unused")),
          subscribeServerConfig: () => Stream.empty,
          hooks: {
            dispatchCommand: (() => {
              overrideCalled = true;
              return Effect.succeed({ sequence: 99 as never });
            }) as NonNullable<
              NonNullable<Parameters<typeof createVonRpcClient>[0]["hooks"]>["dispatchCommand"]
            >,
          },
        });
        const overrideResult = yield* overriddenClient["orchestration.dispatchCommand"]({
          type: "thread.archive",
          commandId: "cmd_d2" as CommandId,
          threadId: "ses_01" as ThreadId,
        });
        expect(overrideCalled).toBe(true);
        expect(overrideResult.sequence).toBe(99);
        eventBus.stop();
      }),
  );
});
