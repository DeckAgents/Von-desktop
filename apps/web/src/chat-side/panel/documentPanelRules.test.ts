import type { GeneratedDocument } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  activeTabId,
  chatStateWithDocuments,
  documentOpened,
  emptyChatPanelState,
  panelClosedByUser,
  panelIsOpen,
  tabClosed,
  visibleTabIds,
} from "./documentPanelRules";
import {
  ARTIFACTS_PANEL_KEY,
  activePanelDocument,
  useDocumentPanelStore,
} from "./documentPanelStore";
import {
  clampPanelWidth,
  persistPanelWidth,
  readStoredPanelWidth,
  type WidthStorage,
} from "./panelWidth";

function document(fileName: string, documentId = `doc-${fileName}`): GeneratedDocument {
  return {
    documentId: documentId as GeneratedDocument["documentId"],
    projectId: "project-1" as GeneratedDocument["projectId"],
    threadId: "thread-1" as GeneratedDocument["threadId"],
    fileName,
    format: "docx",
    template: null,
    relativePath: `Von/Notebook/${fileName}`,
    absolutePath: `C:/Users/me/Documents/Von/Notebook/${fileName}`,
    sizeBytes: 10,
    buildId: `build-${documentId}`,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  };
}

describe("document panel open/close rules", () => {
  it("opens on the first document in a chat and selects it", () => {
    const state = chatStateWithDocuments(undefined, [document("Report.docx")]);
    expect(panelIsOpen(state)).toBe(true);
    expect(activeTabId(state)).toBe("doc-Report.docx");
  });

  it("stays closed after the user closes it, even when the document is rebuilt", () => {
    let state = chatStateWithDocuments(undefined, [document("Report.docx")]);
    state = panelClosedByUser(state);
    expect(panelIsOpen(state)).toBe(false);
    // A rebuild re-reports the same document identity; the panel must not reopen.
    state = chatStateWithDocuments(state, [document("Report.docx", "doc-Report.docx")]);
    expect(panelIsOpen(state)).toBe(false);
  });

  it("reopens when a new, different document appears, and switches to it", () => {
    let state = chatStateWithDocuments(undefined, [document("Report.docx")]);
    state = panelClosedByUser(state);
    state = chatStateWithDocuments(state, [document("Report.docx"), document("Budget.xlsx")]);
    expect(panelIsOpen(state)).toBe(true);
    expect(activeTabId(state)).toBe("doc-Budget.xlsx");
    expect(visibleTabIds(state)).toEqual(["doc-Report.docx", "doc-Budget.xlsx"]);
  });

  it("reads an absent chat as closed, so switching to a chat without documents closes the panel", () => {
    expect(panelIsOpen(emptyChatPanelState)).toBe(false);
    expect(panelIsOpen(chatStateWithDocuments(undefined, []))).toBe(false);
  });

  it("shows the chat's last-active document when returning to it", () => {
    let first = chatStateWithDocuments(undefined, [document("Report.docx"), document("Deck.pptx")]);
    // The user opened an older document from its `Created` line.
    first = documentOpened(first, "doc-Report.docx");
    const reopened = chatStateWithDocuments(first, [
      document("Report.docx"),
      document("Deck.pptx"),
    ]);
    expect(panelIsOpen(reopened)).toBe(true);
    expect(activeTabId(reopened)).toBe("doc-Report.docx");
  });

  it("reopens the panel when a closed chat's line is clicked", () => {
    let state = chatStateWithDocuments(undefined, [document("Report.docx")]);
    state = panelClosedByUser(state);
    state = documentOpened(state, "doc-Report.docx");
    expect(panelIsOpen(state)).toBe(true);
    expect(activeTabId(state)).toBe("doc-Report.docx");
  });

  it("drops a closed tab and falls back to the most recent open one", () => {
    let state = chatStateWithDocuments(undefined, [document("Report.docx"), document("Deck.pptx")]);
    state = tabClosed(state, "doc-Deck.pptx");
    expect(visibleTabIds(state)).toEqual(["doc-Report.docx"]);
    expect(activeTabId(state)).toBe("doc-Report.docx");
    expect(panelIsOpen(state)).toBe(true);
  });

  it("closes the panel when its last visible tab is closed", () => {
    let state = chatStateWithDocuments(undefined, [document("Report.docx")]);
    state = tabClosed(state, "doc-Report.docx");
    expect(panelIsOpen(state)).toBe(false);
    // A rebuild still does not reopen it.
    state = chatStateWithDocuments(state, [document("Report.docx")]);
    expect(panelIsOpen(state)).toBe(false);
    // The closed tab does not come back on an explicit open of another document.
    state = chatStateWithDocuments(state, [document("Report.docx"), document("Budget.xlsx")]);
    expect(visibleTabIds(state)).toEqual(["doc-Budget.xlsx"]);
  });
});

describe("document panel store", () => {
  it("seeds an unseen chat as a visit: the panel opens on its most recent document", () => {
    const store = useDocumentPanelStore;
    store.setState({ chats: {}, documents: {} });
    store.getState().appearDocuments("t1", [document("Report.docx"), document("Deck.pptx")]);
    const state = store.getState();
    expect(panelIsOpen(state.chats["t1"]!)).toBe(true);
    expect(activeTabId(state.chats["t1"]!)).toBe("doc-Deck.pptx");
    expect(activePanelDocument(state, "t1")?.fileName).toBe("Deck.pptx");
  });

  it("keeps per-chat state apart and closes for a chat without documents", () => {
    const store = useDocumentPanelStore;
    store.setState({ chats: {}, documents: {} });
    store.getState().appearDocuments("t1", [document("Report.docx")]);
    // Chat t2 has no documents: the panel is closed while it is active.
    expect(activePanelDocument(store.getState(), "t2")).toBeNull();
    expect(activePanelDocument(store.getState(), "t1")?.fileName).toBe("Report.docx");
    store.getState().closePanel("t1");
    expect(activePanelDocument(store.getState(), "t1")).toBeNull();
    // A line click reopens it.
    store.getState().openDocument("t1", document("Report.docx"));
    expect(activePanelDocument(store.getState(), "t1")).not.toBeNull();
  });

  it("refreshes a rebuilt document's record without reopening the panel", () => {
    const store = useDocumentPanelStore;
    store.setState({ chats: {}, documents: {} });
    store.getState().appearDocuments("t1", [document("Report.docx")]);
    store.getState().closePanel("t1");
    const rebuilt = { ...document("Report.docx"), buildId: "build-2", sizeBytes: 99 };
    store.getState().appearDocuments("t1", [rebuilt]);
    expect(panelIsOpen(store.getState().chats["t1"]!)).toBe(false);
    // The record still refreshes, so a later open shows the current file.
    store.getState().openDocument("t1", rebuilt);
    expect(store.getState().documents["t1"]?.["doc-Report.docx"]?.sizeBytes).toBe(99);
  });

  it("supports a detached panel key for open, switch, tab close, panel close, and removal without touching thread state", () => {
    const store = useDocumentPanelStore;
    store.setState({ chats: {}, documents: {} });

    const threadDoc = document("ThreadNotes.docx");
    const artifactA = document("Q4Budget.xlsx", "doc-budget");
    const artifactB = document("LaunchDeck.pptx", "doc-deck");

    // Thread panel state stays isolated from the detached Artifacts panel key.
    store.getState().appearDocuments("env:thread-1", [threadDoc]);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)).toBeNull();

    // Clicking an artifact row opens it in the detached panel.
    store.getState().openDocument(ARTIFACTS_PANEL_KEY, artifactA);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)?.documentId).toBe(
      "doc-budget",
    );

    // Clicking a second artifact opens a tab and switches to it.
    store.getState().openDocument(ARTIFACTS_PANEL_KEY, artifactB);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)?.documentId).toBe("doc-deck");
    expect(visibleTabIds(store.getState().chats[ARTIFACTS_PANEL_KEY]!)).toEqual([
      "doc-budget",
      "doc-deck",
    ]);

    // Switching back to the first artifact activates its tab.
    store.getState().openDocument(ARTIFACTS_PANEL_KEY, artifactA);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)?.documentId).toBe(
      "doc-budget",
    );

    // Removing the active document closes its tab and falls back to the remaining tab.
    store.getState().removeDocument(ARTIFACTS_PANEL_KEY, "doc-budget");
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)?.documentId).toBe("doc-deck");
    expect(store.getState().documents[ARTIFACTS_PANEL_KEY]?.["doc-budget"]).toBeUndefined();

    // Closing the panel hides it without disturbing the thread panel.
    store.getState().closePanel(ARTIFACTS_PANEL_KEY);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)).toBeNull();
    expect(activePanelDocument(store.getState(), "env:thread-1")?.documentId).toBe(
      "doc-ThreadNotes.docx",
    );

    // Clicking an artifact row again reopens the detached panel.
    store.getState().openDocument(ARTIFACTS_PANEL_KEY, artifactB);
    expect(activePanelDocument(store.getState(), ARTIFACTS_PANEL_KEY)?.documentId).toBe("doc-deck");
  });
});

describe("panel width persistence", () => {
  function memoryStorage(): WidthStorage & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
    };
  }

  it("clamps to the contract bounds and keeps the default outside them", () => {
    expect(clampPanelWidth(420)).toBe(420);
    expect(clampPanelWidth(100)).toBe(320);
    expect(clampPanelWidth(2000)).toBe(720);
    expect(clampPanelWidth(Number.NaN)).toBe(420);
  });

  it("persists a width and reads it back on the next mount", () => {
    const storage = memoryStorage();
    expect(readStoredPanelWidth(storage)).toBe(420);
    persistPanelWidth(560, storage);
    // A remount reads the same value.
    expect(readStoredPanelWidth(storage)).toBe(560);
    // An out-of-bounds stored value clamps instead of breaking the panel.
    storage.map.set("deckcode.chatSide.panelWidth", "9999");
    expect(readStoredPanelWidth(storage)).toBe(720);
  });
});
