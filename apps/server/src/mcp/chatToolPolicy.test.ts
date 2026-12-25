import { describe, expect, it } from "vite-plus/test";

import {
  CHAT_ALLOWED_MCP_TOOLS,
  CHAT_DIRECT_MCP_TOOLS,
  CHAT_MODE_MCP_CAPABILITY,
  CLAUDE_CHAT_BUILT_IN_TOOLS,
  CLAUDE_CHAT_DISALLOWED_TOOLS,
  filterMcpToolsForProjectKind,
  isChatMcpSession,
  isMcpToolAllowedForProjectKind,
  mcpCapabilitiesForProjectKind,
} from "./chatToolPolicy.ts";

const ALL_REPRESENTATIVE_TOOLS = [
  // Allowed in chat
  { name: "create_document" },
  { name: "memory_search" },
  { name: "memory_save" },
  { name: "memory_delete" },
  { name: "deck_attachment_prepare_upload" },
  { name: "deck_attachment_discard" },
  { name: "deck_thread_send_attachments" },
  { name: "deck_thread_search" },
  { name: "send_to_user" },
  { name: "deck_submit_output" },
  { name: "html_preview" },
  { name: "html_render" },
  // Coding / git / PR / worktree / device / orchestration tools excluded in chat
  { name: "deck_worktree_handoff" },
  { name: "deck_worktree_status" },
  { name: "deck_worktree_list" },
  { name: "link_pull_request" },
  { name: "pull_request_create" },
  { name: "pull_request_merge" },
  { name: "ci_logs" },
  { name: "list_issues" },
  { name: "create_issue" },
  { name: "device_list" },
  { name: "device_open" },
  { name: "device_screenshot" },
  { name: "preview_open" },
  { name: "preview_evaluate" },
  { name: "orchestrator_capabilities" },
  { name: "delegate_task" },
  { name: "task_status" },
  { name: "deck_workflow" },
  { name: "deck_project_clone" },
  { name: "deck_project_create" },
  { name: "deck_thread_launch" },
  { name: "deck_background_wait" },
  { name: "request_secret" },
  { name: "skills_install" },
  { name: "connectors_execute" },
] as const;

describe("chatToolPolicy", () => {
  it("keeps every toolkit unchanged for code and absent project kinds", () => {
    expect(filterMcpToolsForProjectKind(ALL_REPRESENTATIVE_TOOLS, "code")).toBe(
      ALL_REPRESENTATIVE_TOOLS,
    );
    expect(filterMcpToolsForProjectKind(ALL_REPRESENTATIVE_TOOLS, undefined)).toBe(
      ALL_REPRESENTATIVE_TOOLS,
    );
    expect(filterMcpToolsForProjectKind(ALL_REPRESENTATIVE_TOOLS, null)).toBe(
      ALL_REPRESENTATIVE_TOOLS,
    );
  });

  it("includes document, memory, search, and attachment tools for chat", () => {
    const allowedNames = filterMcpToolsForProjectKind(ALL_REPRESENTATIVE_TOOLS, "chat").map(
      (tool) => tool.name,
    );
    expect(allowedNames).toContain("create_document");
    expect(allowedNames).toContain("memory_search");
    expect(allowedNames).toContain("memory_save");
    expect(allowedNames).toContain("memory_delete");
    expect(allowedNames).toContain("deck_attachment_prepare_upload");
    expect(allowedNames).toContain("deck_attachment_discard");
    expect(allowedNames).toContain("deck_thread_send_attachments");
    expect(allowedNames).toContain("deck_thread_search");
    expect(allowedNames).toContain("send_to_user");
  });

  it("excludes worktree, PR, issue, device, preview, and coding-orchestration tools for chat", () => {
    const excludedForChat = [
      "deck_worktree_handoff",
      "deck_worktree_status",
      "deck_worktree_list",
      "link_pull_request",
      "pull_request_create",
      "pull_request_merge",
      "ci_logs",
      "list_issues",
      "create_issue",
      "device_list",
      "device_open",
      "device_screenshot",
      "preview_open",
      "preview_evaluate",
      "orchestrator_capabilities",
      "delegate_task",
      "task_status",
      "deck_workflow",
      "deck_project_clone",
      "deck_project_create",
      "deck_thread_launch",
      "deck_background_wait",
      "request_secret",
      "skills_install",
      "connectors_execute",
    ];
    for (const toolName of excludedForChat) {
      expect(isMcpToolAllowedForProjectKind(toolName, "chat")).toBe(false);
      expect(isMcpToolAllowedForProjectKind(toolName, "code")).toBe(true);
    }
  });

  it("allows tool_search and tool_call in chat only for matching deferred exposure modes", () => {
    expect(isMcpToolAllowedForProjectKind("tool_search", "chat")).toBe(false);
    expect(isMcpToolAllowedForProjectKind("tool_call", "chat")).toBe(false);
    expect(
      isMcpToolAllowedForProjectKind("tool_search", "chat", { exposureMode: "deferred" }),
    ).toBe(true);
    expect(isMcpToolAllowedForProjectKind("tool_call", "chat", { exposureMode: "deferred" })).toBe(
      false,
    );
    expect(
      isMcpToolAllowedForProjectKind("tool_search", "chat", { exposureMode: "deferred-proxy" }),
    ).toBe(true);
    expect(
      isMcpToolAllowedForProjectKind("tool_call", "chat", { exposureMode: "deferred-proxy" }),
    ).toBe(true);
  });

  it("grants only chat-mode capability for chat sessions and preserves full capabilities for code", () => {
    const chatCaps = mcpCapabilitiesForProjectKind({
      projectKind: "chat",
      browserToolsAvailable: true,
      deviceToolsAvailable: true,
      supportsBackgroundWait: true,
    });
    expect(Array.from(chatCaps)).toEqual([CHAT_MODE_MCP_CAPABILITY]);
    expect(isChatMcpSession({ capabilities: chatCaps })).toBe(true);

    const codeCaps = mcpCapabilitiesForProjectKind({
      projectKind: "code",
      browserToolsAvailable: true,
      deviceToolsAvailable: true,
      supportsBackgroundWait: true,
    });
    expect(codeCaps.has("orchestration")).toBe(true);
    expect(codeCaps.has("worktree")).toBe(true);
    expect(codeCaps.has("pull-requests")).toBe(true);
    expect(codeCaps.has("issues")).toBe(true);
    expect(codeCaps.has("preview")).toBe(true);
    expect(codeCaps.has("device")).toBe(true);
    expect(codeCaps.has("background-wait")).toBe(true);
    expect(isChatMcpSession({ capabilities: codeCaps })).toBe(false);
  });

  it("permits Claude chat built-in research tools while blocking filesystem mutation tools", () => {
    expect(CLAUDE_CHAT_BUILT_IN_TOOLS).toContain("WebSearch");
    expect(CLAUDE_CHAT_BUILT_IN_TOOLS).toContain("WebFetch");
    expect(CLAUDE_CHAT_BUILT_IN_TOOLS).toContain("Read");
    expect(CLAUDE_CHAT_BUILT_IN_TOOLS).toContain("Bash");
    expect(CLAUDE_CHAT_DISALLOWED_TOOLS).not.toContain("Bash");
    expect(CLAUDE_CHAT_DISALLOWED_TOOLS).toContain("Edit");
    expect(CLAUDE_CHAT_DISALLOWED_TOOLS).toContain("Write");
    expect(CHAT_DIRECT_MCP_TOOLS.has("create_document")).toBe(true);
    expect(CHAT_DIRECT_MCP_TOOLS.has("delegate_task")).toBe(false);
    expect(CHAT_ALLOWED_MCP_TOOLS.has("create_document")).toBe(true);
  });
});
