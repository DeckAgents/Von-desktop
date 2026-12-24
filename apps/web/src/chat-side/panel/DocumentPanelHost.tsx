import type {
  EnvironmentId,
  GeneratedDocument,
  ProjectId,
  ScopedThreadRef,
} from "@deckcode/contracts";
import { scopeThreadRef, scopedThreadKey } from "@deckcode/client-runtime/environment";
import { useEffect, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import type { TimelineEntry } from "~/utils/session-logic";
import { chatDocumentsList } from "~/state/chatDocuments";
import { useEnvironmentQuery } from "~/state/query";

import { useConversationCapabilities } from "../conversation/ConversationCapabilities";
import { chatDocumentsFromTimelineEntries } from "./chatDocuments";
import { DocumentPanel } from "./DocumentPanel";
import { activeTabId, panelIsOpen } from "./documentPanelRules";
import { useDocumentPanelStore } from "./documentPanelStore";

/** Below this content width the panel overlays the page instead of shrinking it. */
const OVERLAY_CONTENT_WIDTH = 900;

function usePanelOverlay(open: boolean, layoutElement: HTMLElement | null): boolean {
  const [overlay, setOverlay] = useState(false);
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- derives the overlay decision from the measured content width, only when it changes
  useEffect(() => {
    if (!open) return;
    if (layoutElement === null) return;
    const measure = () => {
      const next = layoutElement.clientWidth < OVERLAY_CONTENT_WIDTH;
      setOverlay((previous) => (previous === next ? previous : next));
    };
    measure();
    return observeResize(layoutElement, measure);
  }, [open, layoutElement]);
  return overlay;
}

function PanelHostBody(props: {
  readonly panelKey: string | null;
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly resolveThreadRef: (document: GeneratedDocument) => ScopedThreadRef | null;
  readonly resolveWorkspaceRoot: (document: GeneratedDocument) => string | null;
  readonly layoutElement: HTMLElement | null;
}) {
  const chat = useDocumentPanelStore((state) =>
    props.panelKey === null ? undefined : state.chats[props.panelKey],
  );
  const keyDocuments = useDocumentPanelStore((state) =>
    props.panelKey === null ? undefined : state.documents[props.panelKey],
  );

  const open = props.enabled && chat !== undefined && panelIsOpen(chat);
  const document = (() => {
    if (!open || chat === undefined || props.panelKey === null) return null;
    const documentId = activeTabId(chat);
    return documentId === null ? null : (keyDocuments?.[documentId] ?? null);
  })();

  const overlay = usePanelOverlay(open, props.layoutElement);
  const threadRef = document === null ? null : props.resolveThreadRef(document);

  if (!open || props.panelKey === null || document === null || threadRef === null) return null;

  const panelKey = props.panelKey;
  const closedTabs = new Set(chat?.closedTabIds ?? []);
  const visibleDocuments = (chat?.seenDocumentIds ?? [])
    .filter((id) => !closedTabs.has(id))
    .map((id) => keyDocuments?.[id])
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);

  return (
    <DocumentPanel
      document={document}
      documents={visibleDocuments}
      threadRef={threadRef}
      environmentId={props.environmentId}
      workspaceRoot={props.resolveWorkspaceRoot(document)}
      overlay={overlay}
      onOpenTab={(opened) => useDocumentPanelStore.getState().openDocument(panelKey, opened)}
      onCloseTab={(documentId) => useDocumentPanelStore.getState().closeTab(panelKey, documentId)}
      onClosePanel={() => useDocumentPanelStore.getState().closePanel(panelKey)}
    />
  );
}

/**
 * Mounts the notebook chat's document panel beside the conversation: it derives the chat's
 * documents from the thread's timeline, applies the open/close rules through the store, and
 * renders nothing on the Code side or while the panel is closed for this chat.
 */
export function DocumentPanelHost(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly timelineEntries: ReadonlyArray<TimelineEntry>;
  readonly workspaceRoot: string | null;
  readonly layoutElement: HTMLElement | null;
}) {
  const conversation = useConversationCapabilities();
  const threadKey = props.threadRef === null ? null : scopedThreadKey(props.threadRef);
  const threadId = props.threadRef?.threadId ?? null;
  const isNotebook = conversation.kind === "notebook";
  const documentsQuery = useEnvironmentQuery(
    isNotebook && threadId !== null
      ? chatDocumentsList({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const refreshDocuments = documentsQuery.refresh;
  const serverDocuments = (documentsQuery.data?.documents ?? []).filter(
    (doc) => threadId !== null && doc.threadId === threadId,
  );

  const entryCount = props.timelineEntries.length;

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- refreshes thread documents from the server store when timeline entries change
  useEffect(() => {
    if (!isNotebook || threadId === null || entryCount === 0) return;
    refreshDocuments();
  }, [isNotebook, threadId, entryCount, refreshDocuments]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- syncs newly created timeline and server documents into the panel store
  useEffect(() => {
    if (!isNotebook || threadKey === null) return;
    const byId = new Map<string, GeneratedDocument>();
    for (const doc of serverDocuments) {
      byId.set(doc.documentId, doc);
    }
    for (const doc of chatDocumentsFromTimelineEntries(props.timelineEntries)) {
      byId.set(doc.documentId, doc);
    }
    const documents = [...byId.values()];
    if (documents.length === 0) return;
    useDocumentPanelStore.getState().appearDocuments(threadKey, documents);
  }, [isNotebook, threadKey, props.timelineEntries, serverDocuments]);

  return (
    <PanelHostBody
      panelKey={threadKey}
      enabled={isNotebook}
      environmentId={props.environmentId}
      resolveThreadRef={() => props.threadRef}
      resolveWorkspaceRoot={() => props.workspaceRoot}
      layoutElement={props.layoutElement}
    />
  );
}

/**
 * Detached document panel host for pages outside a chat thread (such as `/artifacts`).
 * Reuses the exact `DocumentPanel`, `DocumentViewer`, width persistence, and open/close rules
 * under a detached panel key without navigating away from the current page.
 */
export function DetachedDocumentPanelHost(props: {
  readonly panelKey: string;
  readonly environmentId: EnvironmentId;
  readonly resolveWorkspaceRoot: (
    projectId: ProjectId,
    document: GeneratedDocument,
  ) => string | null;
  readonly layoutElement: HTMLElement | null;
}) {
  return (
    <PanelHostBody
      panelKey={props.panelKey}
      enabled
      environmentId={props.environmentId}
      resolveThreadRef={(document) => scopeThreadRef(props.environmentId, document.threadId)}
      resolveWorkspaceRoot={(document) => props.resolveWorkspaceRoot(document.projectId, document)}
      layoutElement={props.layoutElement}
    />
  );
}
