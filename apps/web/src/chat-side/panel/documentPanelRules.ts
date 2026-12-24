import type { GeneratedDocument } from "@von/contracts";

/**
 * Pure open/close/tab transitions for a chat's document panel (see `documentPanelRules.test.ts`).
 */
export interface ChatPanelState {
  /** Document identities this chat has produced, in creation order. */
  readonly seenDocumentIds: ReadonlyArray<string>;
  /** Tabs the user closed; a rebuild does not bring a closed tab back. */
  readonly closedTabIds: ReadonlyArray<string>;
  /** The document the panel shows, or the last one shown before a close. */
  readonly activeDocumentId: string | null;
  /** The user closed the panel for this chat; only a new or explicitly opened document clears it. */
  readonly userClosed: boolean;
}

export const emptyChatPanelState: ChatPanelState = {
  seenDocumentIds: [],
  closedTabIds: [],
  activeDocumentId: null,
  userClosed: false,
};

/** A document this chat has not built before. Rebuilds keep their document identity. */
export function documentAppeared(state: ChatPanelState, documentId: string): ChatPanelState {
  if (state.seenDocumentIds.includes(documentId)) return state;
  return {
    ...state,
    seenDocumentIds: [...state.seenDocumentIds, documentId],
    activeDocumentId: documentId,
    userClosed: false,
  };
}

/** Clicking a `Created …` line, or any explicit open: clears a user close and selects the tab. */
export function documentOpened(state: ChatPanelState, documentId: string): ChatPanelState {
  return {
    ...state,
    seenDocumentIds: state.seenDocumentIds.includes(documentId)
      ? state.seenDocumentIds
      : [...state.seenDocumentIds, documentId],
    closedTabIds: state.closedTabIds.filter((id) => id !== documentId),
    activeDocumentId: documentId,
    userClosed: false,
  };
}

/** Closing the whole panel. It stays closed for this chat until a new document or a line click. */
export function panelClosedByUser(state: ChatPanelState): ChatPanelState {
  if (!panelIsOpen(state)) return state;
  return { ...state, userClosed: true };
}

/** Closing one tab. Closing the last visible tab closes the panel for this chat. */
export function tabClosed(state: ChatPanelState, documentId: string): ChatPanelState {
  if (state.closedTabIds.includes(documentId)) return state;
  const next: ChatPanelState = {
    ...state,
    closedTabIds: [...state.closedTabIds, documentId],
  };
  if (visibleTabIds(next).length === 0) {
    return { ...next, activeDocumentId: null, userClosed: true };
  }
  const active = next.activeDocumentId;
  return {
    ...next,
    activeDocumentId:
      active !== null && !next.closedTabIds.includes(active)
        ? active
        : (lastOf(visibleTabIds(next)) ?? null),
  };
}

/** Tabs in creation order, without the closed ones. */
export function visibleTabIds(state: ChatPanelState): ReadonlyArray<string> {
  return state.seenDocumentIds.filter((id) => !state.closedTabIds.includes(id));
}

/** The tab the panel shows: the active one when it is still open, else the most recent one. */
export function activeTabId(state: ChatPanelState): string | null {
  const visible = visibleTabIds(state);
  if (visible.length === 0) return null;
  const active = state.activeDocumentId;
  return active !== null && visible.includes(active) ? active : (lastOf(visible) ?? null);
}

export function panelIsOpen(state: ChatPanelState): boolean {
  return !state.userClosed && activeTabId(state) !== null;
}

/**
 * Every document a thread's timeline carries, folded into the chat's state in order. An absent
 * state seeds the chat as a visit to it: the panel opens on its most recent document. Unknown
 * documents apply the appearance rule; known ones (rebuilds) change nothing.
 */
export function chatStateWithDocuments(
  state: ChatPanelState | undefined,
  documents: ReadonlyArray<Pick<GeneratedDocument, "documentId">>,
): ChatPanelState {
  let next = state ?? {
    ...emptyChatPanelState,
    seenDocumentIds: documents.map((document) => document.documentId),
    activeDocumentId: documents.at(-1)?.documentId ?? null,
  };
  for (const document of documents) {
    next = documentAppeared(next, document.documentId);
  }
  return next;
}

function lastOf(values: ReadonlyArray<string>): string | undefined {
  return values.length === 0 ? undefined : values[values.length - 1];
}
