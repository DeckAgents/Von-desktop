import { createContext, use, type ReactNode } from "react";
import type { GeneratedDocument } from "@von/contracts";

/**
 * Which conversation surface a thread renders with. A notebook conversation is a project
 * conversation without a checkout: no branches, worktrees, engine approvals, folders or
 * terminals, while messages, attachments, slash commands and the model picker stay.
 */
export type ConversationKind = "code" | "notebook";

export interface ConversationCapabilities {
  readonly kind: ConversationKind;
  /** Branch and worktree controls, and the composer workspace strip. */
  readonly workspaceControls: boolean;
  /** Runtime-mode (approval) controls and the engine they gate. */
  readonly engineApprovals: boolean;
  /** Folder attachments on the composer. */
  readonly folderAttachments: boolean;
  /** Terminal drawers and terminal contexts. */
  readonly terminals: boolean;
  /** The right work panel: diffs, files, previews, pull requests, side chats. */
  readonly workPanel: boolean;
  /** Tool rows that build documents read as one plain `Created <file>` line. */
  readonly plainDocumentRows: boolean;
  /** Opens a built document from its plain line; unset leaves the line inert. */
  readonly onOpenDocument?: ((document: GeneratedDocument) => void) | undefined;
}

/** Everything a project conversation has; the default so Code-side threads are unchanged. */
export const CODE_CONVERSATION_CAPABILITIES: ConversationCapabilities = {
  kind: "code",
  workspaceControls: true,
  engineApprovals: true,
  folderAttachments: true,
  terminals: true,
  workPanel: true,
  plainDocumentRows: false,
};

export const NOTEBOOK_CONVERSATION_CAPABILITIES: ConversationCapabilities = {
  kind: "notebook",
  workspaceControls: false,
  engineApprovals: false,
  folderAttachments: false,
  terminals: false,
  workPanel: false,
  plainDocumentRows: true,
};

/** Explicit chrome visibility rules derived from a conversation's capabilities. */
export interface ConversationChromePolicy {
  readonly showDiffViewer: boolean;
  readonly showBranchControls: boolean;
  readonly showWorktreeControls: boolean;
  readonly showTerminalEntryPoints: boolean;
  readonly showPullRequestControls: boolean;
  readonly showDeviceControls: boolean;
  readonly showPreviewControls: boolean;
  readonly showGitSlashAndMentions: boolean;
  readonly showMultiModelWorktreeFanout: boolean;
}

export function resolveConversationChromePolicy(
  capabilities: ConversationCapabilities,
): ConversationChromePolicy {
  return {
    showDiffViewer: capabilities.workPanel,
    showBranchControls: capabilities.workspaceControls,
    showWorktreeControls: capabilities.workspaceControls,
    showTerminalEntryPoints: capabilities.terminals,
    showPullRequestControls: capabilities.workspaceControls && capabilities.workPanel,
    showDeviceControls: capabilities.workPanel,
    showPreviewControls: capabilities.workPanel,
    showGitSlashAndMentions: capabilities.workspaceControls,
    showMultiModelWorktreeFanout: capabilities.workspaceControls,
  };
}

export const ConversationCapabilitiesCtx = createContext<ConversationCapabilities>(
  CODE_CONVERSATION_CAPABILITIES,
);

/**
 * A notebook project (kind `chat`) narrows the conversation; anything else keeps Code. The
 * shell types gain `kind` with the project-side work, so read it structurally here rather than
 * requiring that field before it lands.
 */
export function conversationCapabilitiesForProject(project: unknown): ConversationCapabilities {
  const kind =
    typeof project === "object" && project !== null
      ? (project as { readonly kind?: unknown }).kind
      : undefined;
  return kind === "chat" ? NOTEBOOK_CONVERSATION_CAPABILITIES : CODE_CONVERSATION_CAPABILITIES;
}

export function useConversationCapabilities(): ConversationCapabilities {
  return use(ConversationCapabilitiesCtx);
}

export function ConversationCapabilitiesProvider({
  capabilities,
  onOpenDocument,
  children,
}: {
  capabilities: ConversationCapabilities;
  onOpenDocument?: ((document: GeneratedDocument) => void) | undefined;
  children: ReactNode;
}) {
  const value = onOpenDocument === undefined ? capabilities : { ...capabilities, onOpenDocument };
  return (
    <ConversationCapabilitiesCtx.Provider value={value}>
      {children}
    </ConversationCapabilitiesCtx.Provider>
  );
}
