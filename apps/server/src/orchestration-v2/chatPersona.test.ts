import { describe, expect, it } from "vite-plus/test";

import {
  buildTurnPromptPreamble,
  buildTurnSystemPrompt,
  CHAT_PERSONA_PREAMBLE,
  isChatProjectKind,
  normalizeProjectKind,
} from "./chatPersona.ts";

const SAMPLE_CODE_SYSTEM_PROMPT = [
  "<runtime_info>In case you're asked: you are running in Von through the Claude Code harness.</runtime_info>",
  "<pull_request_linking>Link each PR you create, take over, or push to: link_pull_request.</pull_request_linking>",
  "## Von orchestration",
  'Use delegate_task for a separate checkout (isolation:"worktree").',
].join("\n\n");

describe("chatPersona", () => {
  it("normalizes absent or code project kinds to code and chat to chat", () => {
    expect(normalizeProjectKind(undefined)).toBe("code");
    expect(normalizeProjectKind(null)).toBe("code");
    expect(normalizeProjectKind("code")).toBe("code");
    expect(normalizeProjectKind("chat")).toBe("chat");
    expect(isChatProjectKind(undefined)).toBe(false);
    expect(isChatProjectKind("code")).toBe(false);
    expect(isChatProjectKind("chat")).toBe(true);
  });

  it("keeps the code system prompt unchanged byte for byte", () => {
    expect(
      buildTurnSystemPrompt({
        projectKind: "code",
        codePrompt: SAMPLE_CODE_SYSTEM_PROMPT,
      }),
    ).toBe(SAMPLE_CODE_SYSTEM_PROMPT);

    expect(
      buildTurnSystemPrompt({
        projectKind: undefined,
        codePrompt: SAMPLE_CODE_SYSTEM_PROMPT,
      }),
    ).toBe(SAMPLE_CODE_SYSTEM_PROMPT);

    expect(
      buildTurnSystemPrompt({
        projectKind: null,
        codePrompt: SAMPLE_CODE_SYSTEM_PROMPT,
      }),
    ).toBe(SAMPLE_CODE_SYSTEM_PROMPT);
  });

  it("replaces coding-harness instructions with the warm plain-language preamble for chat", () => {
    const chatPrompt = buildTurnSystemPrompt({
      projectKind: "chat",
      codePrompt: SAMPLE_CODE_SYSTEM_PROMPT,
    });

    expect(chatPrompt).toBe(CHAT_PERSONA_PREAMBLE);
    expect(chatPrompt.toLowerCase()).toContain("warm");
    expect(chatPrompt.toLowerCase()).toContain("plain");
    expect(chatPrompt.toLowerCase()).toContain("python");
    expect(chatPrompt.toLowerCase()).toContain("never make up facts");

    // Coding-harness instructions must be completely omitted.
    expect(chatPrompt).not.toContain("pull_request_linking");
    expect(chatPrompt).not.toContain("Von orchestration");
    expect(chatPrompt).not.toContain("delegate_task");

    // Chat persona preamble itself avoids file/branch/diff/repo/commit/patch/worktree vocabulary.
    const forbiddenVocabulary =
      /\b(files?|branch(es)?|diffs?|repos?|repository|repositories|commits?|patch(es)?|worktrees?|git|pull requests?)\b/i;
    expect(chatPrompt).not.toMatch(forbiddenVocabulary);
  });

  it("returns an empty turn preamble for code, slash commands, and system messages", () => {
    expect(buildTurnPromptPreamble({ projectKind: "code" })).toBe("");
    expect(buildTurnPromptPreamble({ projectKind: undefined })).toBe("");
    expect(buildTurnPromptPreamble({ projectKind: null })).toBe("");
    expect(buildTurnPromptPreamble({ projectKind: "chat", isSlashCommand: true })).toBe("");
    expect(buildTurnPromptPreamble({ projectKind: "chat", isSystemMessage: true })).toBe("");
  });

  it("wraps the chat persona preamble for non-slash chat turns", () => {
    const preamble = buildTurnPromptPreamble({ projectKind: "chat" });
    expect(preamble).toContain("<conversation_persona>");
    expect(preamble).toContain(CHAT_PERSONA_PREAMBLE);
    expect(preamble).toContain("</conversation_persona>");
  });
});
