import type { GeneratedDocument } from "@deckcode/contracts";

import type { TimelineEntry } from "~/utils/session-logic";

import { createdDocumentsForWorkEntry } from "../conversation/createdDocumentLine";

/**
 * The documents a chat's timeline carries, in creation order, with the latest record per
 * document identity (a rebuild refreshes its record without changing its position). This is
 * client-side state derived from the thread's own tool results — the same tolerant parsing the
 * `Created …` lines use — so no document list is fetched separately.
 */
export function chatDocumentsFromTimelineEntries(
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyArray<GeneratedDocument> {
  const byDocumentId = new Map<string, GeneratedDocument>();
  for (const entry of entries) {
    if (entry.kind !== "work") continue;
    for (const created of createdDocumentsForWorkEntry(entry.entry)) {
      const document = created.document;
      // A line without a full record (a parse fell back) cannot be shown or opened.
      if (document === null) continue;
      byDocumentId.set(document.documentId, document);
    }
  }
  return [...byDocumentId.values()];
}
