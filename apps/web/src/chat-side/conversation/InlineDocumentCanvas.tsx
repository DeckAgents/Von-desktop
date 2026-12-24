import type { EnvironmentId, GeneratedDocument, ScopedThreadRef } from "@von/contracts";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  XIcon,
} from "lucide-react";
import { msg } from "gt-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";

import { DocumentFormatIcon } from "../panel/DocumentFallbackCard";
import { DocumentViewer } from "../panel/DocumentViewer";
import { useDocumentFileActions } from "../panel/useDocumentFileActions";
import { createdDocumentLineText } from "./createdDocumentLine";

/**
 * A built document shown in the conversation itself, like a canvas: the file name and its
 * actions in the header, and the rendered document underneath. Collapsing it keeps a slim
 * header in place so the document stays reachable without reopening a side panel.
 */
export function InlineDocumentCanvas(props: {
  readonly document: GeneratedDocument;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | null;
}) {
  const { document: doc } = props;
  const [expanded, setExpanded] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const fileActions = useDocumentFileActions(props.environmentId);
  const openNative = () => fileActions.openNative(doc, props.workspaceRoot);
  const openFolder = () => fileActions.openFolder(doc, props.workspaceRoot);
  const save = () => void fileActions.download(doc);

  if (dismissed) {
    return (
      <p className="text-sm leading-relaxed text-foreground">
        <button
          type="button"
          className="min-w-0 rounded-sm text-start underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => setDismissed(false)}
        >
          {createdDocumentLineText(doc)}
        </button>
      </p>
    );
  }

  return (
    <article
      data-inline-document-canvas="true"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
    >
      <header className="flex h-10 items-center gap-2 bg-muted/25 ps-3 pe-1.5">
        <DocumentFormatIcon format={doc.format} className="size-4 shrink-0 text-icon-muted" />
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? m(msg("Collapse {fileName}", { fileName: doc.fileName }))
              : m(msg("Expand {fileName}", { fileName: doc.fileName }))
          }
          className="min-w-0 flex-1 truncate text-start text-sm font-medium text-foreground"
          onClick={() => setExpanded((value) => !value)}
        >
          {doc.fileName}
        </button>
        <CanvasAction
          label={m(msg("Export"))}
          icon={<DownloadIcon aria-hidden className="size-3.5" />}
          onClick={save}
        />
        <CanvasAction
          label={m(msg("Open in native app"))}
          icon={<ExternalLinkIcon aria-hidden className="size-3.5" />}
          disabled={!fileActions.canOpenNative}
          onClick={openNative}
        />
        <CanvasAction
          label={fileActions.revealLabel ?? m(msg("Open folder"))}
          icon={<FolderOpenIcon aria-hidden className="size-3.5" />}
          disabled={!fileActions.canOpenFolder}
          onClick={openFolder}
        />
        <CanvasAction
          label={expanded ? m(msg("Collapse preview")) : m(msg("Expand preview"))}
          icon={
            expanded ? (
              <ChevronUpIcon aria-hidden className="size-3.5" />
            ) : (
              <ChevronDownIcon aria-hidden className="size-3.5" />
            )
          }
          onClick={() => setExpanded((value) => !value)}
        />
        <CanvasAction
          label={m(msg("Close preview"))}
          icon={<XIcon aria-hidden className="size-3.5" />}
          onClick={() => setDismissed(true)}
        />
      </header>
      {expanded ? (
        <div className="flex h-[clamp(20rem,55vh,38rem)] min-h-0 flex-col border-t border-border/70 bg-background">
          {props.threadRef === null ? (
            <p className="flex flex-1 items-center justify-center px-6 text-center text-xs text-muted-foreground">
              {m(msg("This document is not available right now."))}
            </p>
          ) : (
            <DocumentViewer
              document={doc}
              environmentId={props.environmentId}
              threadRef={props.threadRef}
              workspaceRoot={props.workspaceRoot}
              canOpenNative={fileActions.canOpenNative}
              canOpenFolder={fileActions.canOpenFolder}
              onDownload={save}
              onOpenNative={openNative}
              onOpenFolder={openFolder}
            />
          )}
        </div>
      ) : null}
    </article>
  );
}

function CanvasAction(props: {
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly disabled?: boolean | undefined;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors",
        "hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
      )}
    >
      {props.icon}
    </button>
  );
}
