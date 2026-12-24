import {
  type EnvironmentId,
  type GeneratedDocument,
  type ScopedThreadRef,
} from "@von/contracts";
import { DownloadIcon, ExternalLinkIcon, FolderOpenIcon, XIcon } from "lucide-react";
import { msg } from "gt-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { cn } from "~/lib/utils";

import { DocumentFormatIcon } from "./DocumentFallbackCard";
import { DocumentViewer } from "./DocumentViewer";
import {
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
  persistPanelWidth,
  readStoredPanelWidth,
} from "./panelWidth";
import { useDocumentFileActions } from "./useDocumentFileActions";

/**
 * The right-hand document panel of a notebook chat: one tab per open document, a filename
 * header with Download, Open in native app, Open folder and Close, and the document's viewer.
 * Docked beside the conversation, or overlaying it on narrow windows.
 */
export function DocumentPanel(props: {
  readonly document: GeneratedDocument;
  readonly documents: ReadonlyArray<GeneratedDocument>;
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string | null;
  readonly overlay: boolean;
  readonly onOpenTab: (document: GeneratedDocument) => void;
  readonly onCloseTab: (documentId: string) => void;
  readonly onClosePanel: () => void;
}) {
  const { document: doc } = props;
  const [width, setWidth] = useState(() => readStoredPanelWidth());
  const drag = useResizeDrag<HTMLElement>(() => ({
    width,
    edge: "left",
    bounds: { min: PANEL_WIDTH_MIN, max: PANEL_WIDTH_MAX },
    resize: (nextWidth) => {
      setWidth(nextWidth);
      return nextWidth;
    },
    finish: (finalWidth, moved) => {
      if (moved) persistPanelWidth(finalWidth);
    },
  }));
  const fileActions = useDocumentFileActions(props.environmentId);
  const openNative = () => fileActions.openNative(doc, props.workspaceRoot);
  const openFolder = () => fileActions.openFolder(doc, props.workspaceRoot);
  const save = () => void fileActions.download(doc);
  const canOpenNative = fileActions.canOpenNative;
  const canOpenFolder = fileActions.canOpenFolder;
  const viewerProps = {
    document: doc,
    environmentId: props.environmentId,
    threadRef: props.threadRef,
    workspaceRoot: props.workspaceRoot,
    canOpenNative,
    canOpenFolder,
    onDownload: save,
    onOpenNative: openNative,
    onOpenFolder: openFolder,
  };

  return (
    <aside
      aria-label={m(msg("Documents"))}
      className={cn(
        "flex h-full min-h-0 flex-col bg-background",
        props.overlay
          ? "absolute inset-y-0 right-0 z-30 border-l border-border shadow-2xl"
          : "relative shrink-0 border-l border-border",
      )}
      style={{ width: props.overlay ? width : `${width}px` }}
    >
      {!props.overlay ? (
        <RightPanelResizeHandle handlers={drag} label={m(msg("Resize documents panel"))} />
      ) : null}
      <div
        role="tablist"
        aria-label={m(msg("Open documents"))}
        className="flex h-9 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border px-1.5 pt-1.5"
      >
        {props.documents.map((tab) => {
          const active = tab.documentId === doc.documentId;
          return (
            <div
              key={tab.documentId}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              onClick={() => {
                if (!active) props.onOpenTab(tab);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  if (!active) props.onOpenTab(tab);
                }
              }}
              className={cn(
                "group flex min-w-0 max-w-48 shrink-0 cursor-default items-center gap-1.5 rounded-t-md border border-b-0 px-2 py-1 text-xs",
                active
                  ? "border-border bg-secondary text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-secondary/60",
              )}
            >
              <DocumentFormatIcon format={tab.format} className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{tab.fileName}</span>
              <button
                type="button"
                aria-label={m(msg("Close {fileName}", { fileName: tab.fileName }))}
                className="-mr-1 rounded-sm p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation();
                  props.onCloseTab(tab.documentId);
                }}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <div className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <DocumentFormatIcon format={doc.format} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {doc.fileName}
        </span>
        <HeaderAction
          label={m(msg("Download"))}
          icon={<DownloadIcon aria-hidden />}
          onClick={save}
        />
        <HeaderAction
          label={m(msg("Open in native app"))}
          icon={<ExternalLinkIcon aria-hidden />}
          disabled={!canOpenNative}
          onClick={openNative}
        />
        <HeaderAction
          label={fileActions.revealLabel ?? m(msg("Open folder"))}
          icon={<FolderOpenIcon aria-hidden />}
          disabled={!canOpenFolder}
          onClick={openFolder}
        />
        <HeaderAction
          label={m(msg("Close panel"))}
          icon={<XIcon aria-hidden />}
          onClick={props.onClosePanel}
        />
      </div>
      <DocumentViewer {...viewerProps} />
    </aside>
  );
}

function HeaderAction(props: {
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
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {props.icon}
    </button>
  );
}
