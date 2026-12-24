import type {
  AssetResource,
  EnvironmentId,
  GeneratedDocument,
  ScopedThreadRef,
} from "@von/contracts";
import { useAssetUrlState } from "~/assets/assetUrls";
import { BrowserDocumentFrame } from "~/components/files/BrowserDocumentFrame";
import { ChunkedMarkdown } from "~/components/files/ChunkedMarkdown";
import { DelimitedTablePreview } from "~/components/files/DelimitedTablePreview";
import OfficeViewer from "~/components/files/OfficeViewer";
import { FileSurfaceLoading } from "~/components/files/fileSurfaceChrome";
import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";
import { splitMarkdown } from "@von/shared/markdownChunks";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { DocumentFallbackCard } from "./DocumentFallbackCard";

/**
 * Renders the active document using existing file viewers, falling back to a metadata card.
 */
export function DocumentViewer(props: {
  readonly document: GeneratedDocument;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly onDownload: () => void;
  readonly onOpenNative: () => void;
  readonly onOpenFolder: () => void;
}) {
  const format = props.document.format;
  return format === "csv" || format === "md" ? (
    <TextDocumentViewer {...props} />
  ) : (
    <BinaryDocumentViewer {...props} />
  );
}

function TextDocumentViewer(props: {
  readonly document: GeneratedDocument;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly onDownload: () => void;
  readonly onOpenNative: () => void;
  readonly onOpenFolder: () => void;
}) {
  const { document: doc } = props;
  // The notebook folder is the workspace root; without it the file cannot be read, only named.
  const file = useProjectFileQuery(
    props.environmentId,
    props.workspaceRoot ?? doc.absolutePath,
    props.workspaceRoot === null ? null : doc.absolutePath,
    props.workspaceRoot !== null,
  );
  if (props.workspaceRoot === null) {
    return <DocumentFallbackCard {...fallbackProps(props)} />;
  }
  if (file.isPending) return <FileSurfaceLoading />;
  if (file.data === null) {
    return (
      <DocumentFallbackCard
        {...fallbackProps(props)}
        unavailable={file.error ?? m(msg("This file could not be read."))}
      />
    );
  }
  const contents = file.data.contents;
  if (doc.format === "csv") {
    return <DelimitedTablePreview name={doc.fileName} text={contents} delimiter="," />;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <ChunkedMarkdown
        {...splitMarkdown(contents)}
        cwd={props.workspaceRoot}
        relativePath={doc.fileName}
        threadRef={props.threadRef}
        workspaceMutationId={null}
      />
    </div>
  );
}

function BinaryDocumentViewer(props: {
  readonly document: GeneratedDocument;
  readonly environmentId: EnvironmentId;
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly onDownload: () => void;
  readonly onOpenNative: () => void;
  readonly onOpenFolder: () => void;
}) {
  const { document: doc } = props;
  const resource: AssetResource = {
    _tag: "workspace-file",
    threadId: doc.threadId,
    path: doc.absolutePath,
  };
  const asset = useAssetUrlState(props.environmentId, resource);
  if (asset._tag === "Loading") return <FileSurfaceLoading />;
  if (asset._tag === "Failure") {
    return (
      <DocumentFallbackCard
        {...fallbackProps(props)}
        unavailable={m(msg("This file is not available right now."))}
      />
    );
  }
  switch (doc.format) {
    case "docx":
    case "xlsx":
    case "pptx":
    case "odt":
    case "ods":
    case "odp":
    case "rtf":
      return (
        <OfficeViewer
          src={asset.url}
          name={doc.fileName}
          kind={doc.format}
          sizeBytes={doc.sizeBytes}
        />
      );
    case "pdf":
      return (
        <BrowserDocumentFrame
          src={asset.url}
          title={doc.fileName}
          pdf
          documentKey={`${doc.documentId}:${doc.buildId}`}
          documentId={doc.documentId}
        />
      );
    case "html":
      return (
        <BrowserDocumentFrame
          src={asset.url}
          title={doc.fileName}
          pdf={false}
          documentKey={`${doc.documentId}:${doc.buildId}`}
        />
      );
    default:
      // Legacy binary office formats (.doc, .ppt, .xls) and ZIP archives have no in-app viewer;
      // the card offers Download, Open in App, and Reveal in Folder instead.
      return <DocumentFallbackCard {...fallbackProps(props)} />;
  }
}

function fallbackProps(props: {
  readonly document: GeneratedDocument;
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly onDownload: () => void;
  readonly onOpenNative: () => void;
  readonly onOpenFolder: () => void;
}) {
  return {
    document: props.document,
    canOpenNative: props.canOpenNative,
    canOpenFolder: props.canOpenFolder,
    onDownload: props.onDownload,
    onOpenNative: props.onOpenNative,
    onOpenFolder: props.onOpenFolder,
  };
}
