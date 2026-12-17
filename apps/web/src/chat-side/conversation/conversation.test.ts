import type { GeneratedDocument, ModelSelection, RuntimeMode } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  CODE_CONVERSATION_CAPABILITIES,
  conversationCapabilitiesForProject,
  NOTEBOOK_CONVERSATION_CAPABILITIES,
  resolveConversationChromePolicy,
} from "./ConversationCapabilities";
import {
  createdDocumentLineText,
  createdDocumentsFromToolOutput,
  createdDocumentsForWorkEntry,
} from "./createdDocumentLine";
import {
  formatNotebookModelLine,
  parseNotebookModelLine,
  resolveNotebookModelLine,
} from "./notebookModelLine";
import {
  buildNotebookThreadCreation,
  resolveConversationModelSelection,
  resolveEffectiveConversationDefaultModelSelection,
  resolveModeDefaultModelSelection,
} from "./notebookThreadCreation";

function document(fileName: string, documentId = `doc-${fileName}`): GeneratedDocument {
  return {
    documentId: documentId as GeneratedDocument["documentId"],
    projectId: "project-1" as GeneratedDocument["projectId"],
    threadId: "thread-1" as GeneratedDocument["threadId"],
    fileName,
    format: "docx",
    template: null,
    relativePath: `Von/Notebook/${fileName}`,
    absolutePath: `C:/Documents/Von/Notebook/${fileName}`,
    sizeBytes: 10,
    buildId: `build-1`,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  };
}

describe("conversation capabilities", () => {
  it("keeps Code behavior for absent and code project kinds", () => {
    expect(conversationCapabilitiesForProject(null)).toBe(CODE_CONVERSATION_CAPABILITIES);
    expect(conversationCapabilitiesForProject(undefined)).toBe(CODE_CONVERSATION_CAPABILITIES);
    expect(conversationCapabilitiesForProject({})).toBe(CODE_CONVERSATION_CAPABILITIES);
    expect(conversationCapabilitiesForProject({ kind: "code" })).toBe(
      CODE_CONVERSATION_CAPABILITIES,
    );
    expect(CODE_CONVERSATION_CAPABILITIES).toMatchObject({
      kind: "code",
      workspaceControls: true,
      engineApprovals: true,
      folderAttachments: true,
      terminals: true,
      workPanel: true,
      plainDocumentRows: false,
    });
  });

  it("narrows notebook conversations to the Code-only controls", () => {
    expect(conversationCapabilitiesForProject({ kind: "chat" })).toBe(
      NOTEBOOK_CONVERSATION_CAPABILITIES,
    );
    expect(NOTEBOOK_CONVERSATION_CAPABILITIES).toMatchObject({
      kind: "notebook",
      workspaceControls: false,
      engineApprovals: false,
      folderAttachments: false,
      terminals: false,
      workPanel: false,
      plainDocumentRows: true,
    });
  });

  it("hides all coding chrome in chat mode and preserves everything in code mode", () => {
    expect(resolveConversationChromePolicy(NOTEBOOK_CONVERSATION_CAPABILITIES)).toEqual({
      showDiffViewer: false,
      showBranchControls: false,
      showWorktreeControls: false,
      showTerminalEntryPoints: false,
      showPullRequestControls: false,
      showDeviceControls: false,
      showPreviewControls: false,
      showGitSlashAndMentions: false,
      showMultiModelWorktreeFanout: false,
    });
    expect(resolveConversationChromePolicy(CODE_CONVERSATION_CAPABILITIES)).toEqual({
      showDiffViewer: true,
      showBranchControls: true,
      showWorktreeControls: true,
      showTerminalEntryPoints: true,
      showPullRequestControls: true,
      showDeviceControls: true,
      showPreviewControls: true,
      showGitSlashAndMentions: true,
      showMultiModelWorktreeFanout: true,
    });
  });
});

describe("notebook model line", () => {
  it("formats a single-line model label and parses it back", () => {
    const line = resolveNotebookModelLine({
      modelLabel: "Opus 4.5",
      providerLabel: "Anthropic",
      instancesForModel: 2,
    });
    expect(formatNotebookModelLine(line)).toBe("Opus 4.5 · Anthropic");
    expect(line.providerLabel).toBe("Anthropic");
    expect(parseNotebookModelLine(formatNotebookModelLine(line))).toEqual(line);
  });

  it("omits an unambiguous provider and falls back to a default label", () => {
    expect(
      formatNotebookModelLine(
        resolveNotebookModelLine({
          modelLabel: "Opus 4.5",
          providerLabel: "Anthropic",
          instancesForModel: 1,
        }),
      ),
    ).toBe("Opus 4.5");
    expect(
      resolveNotebookModelLine({ modelLabel: null, providerLabel: null, instancesForModel: 1 }),
    ).toEqual({
      modelLabel: "Default model",
      providerLabel: null,
    });
    expect(parseNotebookModelLine("")).toEqual({ modelLabel: "", providerLabel: null });
  });
});

describe("created document lines", () => {
  it("renders exactly one plain Created line per file", () => {
    const report = document("report.docx");
    const budget = document("budget.xlsx");
    const lines = createdDocumentsFromToolOutput({ documents: [report, budget] });
    expect(lines.map(createdDocumentLineText)).toEqual([
      "Created report.docx",
      "Created budget.xlsx",
    ]);
    for (const line of lines.map(createdDocumentLineText)) {
      expect(line.split("\n")).toHaveLength(1);
      expect(line.startsWith("Created ")).toBe(true);
    }
  });

  it("reads the shapes tool results can take and dedupes by document id", () => {
    const report = document("report.docx");
    expect(createdDocumentsFromToolOutput(report)).toHaveLength(1);
    expect(createdDocumentsFromToolOutput([report])).toHaveLength(1);
    expect(createdDocumentsFromToolOutput({ document: report })).toHaveLength(1);
    expect(createdDocumentsFromToolOutput(JSON.stringify({ documents: [report] }))).toHaveLength(1);
    expect(createdDocumentsFromToolOutput({ documents: [report, report] })).toHaveLength(1);
    expect(
      createdDocumentsFromToolOutput({ documents: [{ fileName: "report.docx" }] }),
    ).toHaveLength(0);
    expect(
      createdDocumentsFromToolOutput({ attachments: [{ fileName: "report.docx" }] }),
    ).toHaveLength(0);
    expect(
      createdDocumentsForWorkEntry({
        structuredPayload: { type: "dynamic_tool", output: { document: report } },
      }),
    ).toHaveLength(1);
    expect(
      createdDocumentsForWorkEntry({ structuredPayload: { type: "assistant_message" } }),
    ).toHaveLength(0);
  });
});

describe("notebook thread creation", () => {
  const fallback = { instanceId: "instance-1", model: "fallback-model" } as ModelSelection;
  const projectDefault = { instanceId: "instance-2", model: "project-default" } as ModelSelection;

  it("creates a local thread with no branch or worktree and the project default model", () => {
    const payload = buildNotebookThreadCreation({
      threadId: "thread-1" as never,
      projectId: "project-1" as never,
      title: "Research",
      selectedModelSelection: null,
      projectDefaultModelSelection: projectDefault,
      fallbackModelSelection: fallback,
      runtimeMode: "full-auto" as RuntimeMode,
      interactionMode: "default",
    });
    expect(payload).toMatchObject({
      threadId: "thread-1",
      projectId: "project-1",
      modelSelection: { model: "project-default" },
      branch: null,
      worktreePath: null,
    });
    expect(payload.modelSelection).toEqual({ instanceId: "instance-2", model: "project-default" });
  });

  it("honors an explicit selection and falls back without a project default", () => {
    const explicit = { instanceId: "instance-3", model: "chosen" } as ModelSelection;
    expect(
      buildNotebookThreadCreation({
        threadId: "thread-1" as never,
        projectId: "project-1" as never,
        title: "Research",
        selectedModelSelection: explicit,
        projectDefaultModelSelection: projectDefault,
        fallbackModelSelection: fallback,
        runtimeMode: "full-auto" as RuntimeMode,
        interactionMode: "default",
      }).modelSelection,
    ).toEqual(explicit);
    expect(
      buildNotebookThreadCreation({
        threadId: "thread-1" as never,
        projectId: "project-1" as never,
        title: "Research",
        selectedModelSelection: null,
        projectDefaultModelSelection: null,
        fallbackModelSelection: fallback,
        runtimeMode: "full-auto" as RuntimeMode,
        interactionMode: "default",
      }).modelSelection,
    ).toEqual(fallback);
  });

  it("routes defaults by project kind with thread > project > mode default > shared default precedence", () => {
    const threadPick = { instanceId: "claude", model: "opus" } as ModelSelection;
    const projectPick = { instanceId: "codex", model: "codex-5" } as ModelSelection;
    const chatDefault = { instanceId: "opencode", model: "zen-free" } as ModelSelection;
    const codeDefault = { instanceId: "claude", model: "sonnet" } as ModelSelection;
    const sharedDefault = { instanceId: "codex", model: "mini" } as ModelSelection;
    const settings = {
      defaultModelSelection: sharedDefault,
      chatDefaultModelSelection: chatDefault,
      codeDefaultModelSelection: codeDefault,
    };

    expect(resolveModeDefaultModelSelection(settings, "chat")).toEqual(chatDefault);
    expect(resolveModeDefaultModelSelection(settings, "code")).toEqual(codeDefault);
    expect(resolveModeDefaultModelSelection(settings, undefined)).toEqual(codeDefault);
    expect(
      resolveModeDefaultModelSelection({ ...settings, chatDefaultModelSelection: null }, "chat"),
    ).toEqual(sharedDefault);

    expect(
      resolveConversationModelSelection({
        projectKind: "chat",
        threadModelSelection: threadPick,
        projectOverrideModelSelection: projectPick,
        settings,
      }),
    ).toEqual(threadPick);
    expect(
      resolveConversationModelSelection({
        projectKind: "chat",
        threadModelSelection: null,
        projectOverrideModelSelection: projectPick,
        settings,
      }),
    ).toEqual(projectPick);
    expect(
      resolveConversationModelSelection({
        projectKind: "chat",
        threadModelSelection: null,
        projectOverrideModelSelection: null,
        settings,
      }),
    ).toEqual(chatDefault);

    expect(
      resolveEffectiveConversationDefaultModelSelection({
        projectKind: "chat",
        resolvedSettings: { settings, sources: { defaultModelSelection: "environment" } },
      }),
    ).toEqual(chatDefault);
    expect(
      resolveEffectiveConversationDefaultModelSelection({
        projectKind: "chat",
        resolvedSettings: {
          settings: { ...settings, defaultModelSelection: projectPick },
          sources: { defaultModelSelection: "project" },
        },
      }),
    ).toEqual(projectPick);
  });
});
