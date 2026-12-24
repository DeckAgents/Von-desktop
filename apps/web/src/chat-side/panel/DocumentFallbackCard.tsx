import type { GeneratedDocument } from "@von/contracts";
import { formatAttachmentSize } from "@von/client-runtime/state/attachments";
import {
  DownloadIcon,
  ExternalLinkIcon,
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  PresentationIcon,
} from "lucide-react";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { Button } from "~/components/ui/button";

/** The icon a document format reads as; shared by tabs, fallback card, and Artifacts rows. */
export function DocumentFormatIcon({
  format,
  className,
}: {
  readonly format: GeneratedDocument["format"];
  readonly className?: string | undefined;
}) {
  const Icon =
    format === "docx" ||
    format === "doc" ||
    format === "rtf" ||
    format === "odt" ||
    format === "md" ||
    format === "pdf"
      ? FileTextIcon
      : format === "xlsx" || format === "xls" || format === "csv" || format === "ods"
        ? FileSpreadsheetIcon
        : format === "pptx" || format === "ppt" || format === "odp"
          ? PresentationIcon
          : format === "html"
            ? GlobeIcon
            : format === "zip"
              ? FileArchiveIcon
              : FileIcon;
  return <Icon className={className ?? "size-4 shrink-0 text-icon-muted"} aria-hidden />;
}

/**
 * The surface for formats without an in-app viewer (and for files that cannot be read right
 * now): the format icon, the file name, its size, and the actions that still work.
 */
export function DocumentFallbackCard(props: {
  readonly document: GeneratedDocument;
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly onDownload: () => void;
  readonly onOpenNative: () => void;
  readonly onOpenFolder: () => void;
  readonly unavailable?: string | undefined;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-72 flex-col items-center gap-3 text-center">
        <DocumentFormatIcon format={props.document.format} className="size-10 text-icon-muted" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{props.document.fileName}</p>
          <p className="text-xs text-muted-foreground">
            {formatAttachmentSize(props.document.sizeBytes)}
          </p>
        </div>
        {props.unavailable !== undefined ? (
          <p role="status" className="text-xs text-muted-foreground">
            {props.unavailable}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" variant="secondary" onClick={props.onDownload}>
            <DownloadIcon aria-hidden />
            {m(msg("Download"))}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!props.canOpenNative}
            onClick={props.onOpenNative}
          >
            <ExternalLinkIcon aria-hidden />
            {m(msg("Open"))}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!props.canOpenFolder}
            onClick={props.onOpenFolder}
          >
            <FolderOpenIcon aria-hidden />
            {m(msg("Open folder"))}
          </Button>
        </div>
      </div>
    </div>
  );
}
