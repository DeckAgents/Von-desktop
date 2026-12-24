import type { EnvironmentId, GeneratedDocument, ScopedThreadRef } from "@von/contracts";

import { createdDocumentLineText, type CreatedDocumentLineItem } from "./createdDocumentLine";
import { InlineDocumentCanvas } from "./InlineDocumentCanvas";

/**
 * One built document as a plain line of conversation text: no card, thumbnail, download
 * control or attachment chip. Used only when the document record is not known.
 */
export function CreatedDocumentLine({
  item,
  onOpenDocument,
}: {
  readonly item: CreatedDocumentLineItem;
  readonly onOpenDocument?: ((document: GeneratedDocument) => void) | undefined;
}) {
  const text = <span className="min-w-0 break-words">{createdDocumentLineText(item)}</span>;
  const document = item.document;
  if (!onOpenDocument || !document) {
    return <p className="text-sm leading-relaxed text-foreground">{text}</p>;
  }
  return (
    <p className="text-sm leading-relaxed text-foreground">
      <button
        type="button"
        className="min-w-0 rounded-sm text-start underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => onOpenDocument(document)}
      >
        {text}
      </button>
    </p>
  );
}

/** Every document a tool result built, shown as an inline canvas in the conversation. */
export function CreatedDocumentLines({
  documents,
  environmentId,
  threadRef,
  workspaceRoot,
}: {
  readonly documents: ReadonlyArray<CreatedDocumentLineItem>;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | null;
}) {
  if (documents.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 py-2" data-created-document-lines="true">
      {documents.map((item) =>
        item.document ? (
          <InlineDocumentCanvas
            key={item.key}
            document={item.document}
            environmentId={environmentId}
            threadRef={threadRef}
            workspaceRoot={workspaceRoot}
          />
        ) : (
          <CreatedDocumentLine key={item.key} item={item} />
        ),
      )}
    </div>
  );
}
