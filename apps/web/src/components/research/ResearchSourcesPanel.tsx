import type { ResearchSource } from "@von/contracts";
import { AlertTriangleIcon, CopyIcon, ExternalLinkIcon, FileTextIcon } from "lucide-react";
import { useState } from "react";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";

export function ResearchSourcesPanel({
  sources,
  suspiciousWarning,
  onSaveReport,
  savingReport = false,
}: {
  readonly sources: ReadonlyArray<ResearchSource>;
  readonly suspiciousWarning?: string;
  readonly onSaveReport?: () => void;
  readonly savingReport?: boolean;
}) {
  const gt = useGT();
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  if (sources.length === 0) return null;

  const handleCopyCitation = (source: ResearchSource) => {
    const citation = `[${source.index}] ${source.title} (${source.url})`;
    void navigator.clipboard.writeText(citation);
    setCopiedIndex(source.index);
    window.setTimeout(() => setCopiedIndex(null), 1_500);
  };

  return (
    <div className="space-y-3 border-t border-border/60 pt-3" data-research-sources-panel="true">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          {gt("Research sources ({count})", { count: sources.length })}
        </span>
        {onSaveReport ? (
          <Button size="xs" variant="outline" disabled={savingReport} onClick={onSaveReport}>
            <FileTextIcon className="mr-1 size-3" aria-hidden="true" />
            <T>Save report</T>
          </Button>
        ) : null}
      </div>

      {suspiciousWarning ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>{suspiciousWarning}</span>
        </div>
      ) : null}

      <div className="space-y-2">
        {sources.map((source) => (
          <div
            key={source.index}
            className="space-y-1 rounded-md border border-border/60 bg-background p-2.5 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-foreground">
                [{source.index}] {source.title}
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground">{source.domain}</span>
            </div>
            <p className="line-clamp-3 text-muted-foreground">{source.snippet}</p>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-2xs text-muted-foreground">
                <T>Untrusted web content</T>
              </span>
              <div className="flex items-center gap-1">
                <Button
                  size="micro"
                  variant="ghost-muted"
                  onClick={() => handleCopyCitation(source)}
                >
                  <CopyIcon className="mr-1 size-3" aria-hidden="true" />
                  {copiedIndex === source.index ? gt("Copied") : gt("Copy citation")}
                </Button>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium text-primary hover:underline"
                >
                  <ExternalLinkIcon className="size-3" aria-hidden="true" />
                  <T>Open</T>
                </a>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
