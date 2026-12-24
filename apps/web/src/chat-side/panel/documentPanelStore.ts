import type { GeneratedDocument } from "@von/contracts";
import { create } from "zustand";

import {
  activeTabId,
  chatStateWithDocuments,
  documentOpened,
  panelClosedByUser,
  panelIsOpen,
  tabClosed,
  type ChatPanelState,
} from "./documentPanelRules";

/** Detached panel key for the `/artifacts` page; never collides with scoped thread keys. */
export const ARTIFACTS_PANEL_KEY = "artifacts";

/**
 * The document panel's per-chat (and detached page) state, kept for the whole client session.
 * Chat-side panel state is per `threadId` (the width is global and persists separately), so
 * switching chats reads the state of the chat being entered. Detached pages such as `/artifacts`
 * pass a detached panel key (e.g. `ARTIFACTS_PANEL_KEY`) and share the same open/close rules.
 */
export interface DocumentPanelStoreState {
  readonly chats: Readonly<Record<string, ChatPanelState>>;
  /** Latest known record per document identity, so rebuilds refresh size and timestamps. */
  readonly documents: Readonly<Record<string, Readonly<Record<string, GeneratedDocument>>>>;
  /** Folds the documents a chat's timeline carries into its state; idempotent. */
  appearDocuments: (panelKey: string, documents: ReadonlyArray<GeneratedDocument>) => void;
  /** A `Created ...` line or Artifacts row was clicked, or the panel reopens a document explicitly. */
  openDocument: (panelKey: string, document: GeneratedDocument) => void;
  closePanel: (panelKey: string) => void;
  closeTab: (panelKey: string, documentId: string) => void;
  /** Removes a deleted document from a panel key, closing its tab if open. */
  removeDocument: (panelKey: string, documentId: string) => void;
}

export const useDocumentPanelStore = create<DocumentPanelStoreState>()((set) => ({
  chats: {},
  documents: {},

  appearDocuments: (threadKey, documents) => {
    if (documents.length === 0) return;
    set((state) => {
      const previous = state.chats[threadKey];
      const known = state.documents[threadKey] ?? {};
      let recordsChanged = false;
      const records: Record<string, GeneratedDocument> = { ...known };
      for (const document of documents) {
        const existing = records[document.documentId];
        if (existing === document) continue;
        records[document.documentId] = document;
        recordsChanged = true;
      }
      const nextChat = chatStateWithDocuments(previous, documents);
      if (nextChat === previous && !recordsChanged) return state;
      return {
        chats: { ...state.chats, [threadKey]: nextChat },
        documents: recordsChanged ? { ...state.documents, [threadKey]: records } : state.documents,
      };
    });
  },

  openDocument: (threadKey, document) => {
    set((state) => {
      const previous = state.chats[threadKey];
      const nextChat = documentOpened(
        previous ?? chatStateWithDocuments(undefined, [document]),
        document.documentId,
      );
      const known = state.documents[threadKey] ?? {};
      return {
        chats: { ...state.chats, [threadKey]: nextChat },
        documents:
          known[document.documentId] === document
            ? state.documents
            : { ...state.documents, [threadKey]: { ...known, [document.documentId]: document } },
      };
    });
  },

  closePanel: (threadKey) => {
    set((state) => {
      const previous = state.chats[threadKey];
      if (previous === undefined) return state;
      const nextChat = panelClosedByUser(previous);
      if (nextChat === previous) return state;
      return { chats: { ...state.chats, [threadKey]: nextChat } };
    });
  },

  closeTab: (panelKey, documentId) => {
    set((state) => {
      const previous = state.chats[panelKey];
      if (previous === undefined) return state;
      const nextChat = tabClosed(previous, documentId);
      if (nextChat === previous) return state;
      return { chats: { ...state.chats, [panelKey]: nextChat } };
    });
  },

  removeDocument: (panelKey, documentId) => {
    set((state) => {
      const previous = state.chats[panelKey];
      const known = state.documents[panelKey];
      const hasKnown = known !== undefined && documentId in known;
      const hasSeen = previous !== undefined && previous.seenDocumentIds.includes(documentId);
      if (!hasKnown && !hasSeen) return state;

      let nextDocuments = state.documents;
      if (hasKnown) {
        const rest: Record<string, GeneratedDocument> = { ...known };
        delete rest[documentId];
        nextDocuments = { ...state.documents, [panelKey]: rest };
      }

      const nextChat = hasSeen ? tabClosed(previous, documentId) : previous;
      return {
        chats: nextChat === undefined ? state.chats : { ...state.chats, [panelKey]: nextChat },
        documents: nextDocuments,
      };
    });
  },
}));

/** The document the panel shows for a chat, or `null` while the panel is closed for it. */
export function activePanelDocument(
  state: Pick<DocumentPanelStoreState, "chats" | "documents">,
  threadKey: string | null,
): GeneratedDocument | null {
  if (threadKey === null) return null;
  const chat = state.chats[threadKey];
  if (chat === undefined || !panelIsOpen(chat)) return null;
  const documentId = activeTabId(chat);
  if (documentId === null) return null;
  return state.documents[threadKey]?.[documentId] ?? null;
}
