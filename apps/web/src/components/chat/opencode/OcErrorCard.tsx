import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { OcCopyTick } from "./OcCopyTick";
import { OC_TIMING } from "./spring";

/**
 * Port of OpenCode `tools/error.rs`: bordered/tinted error body capped at 240px
 * with danger text-selection tint (mapped to Von `--destructive`) and hover-reveal Copy.
 */
export function OcErrorCard({
  errorText,
  relocatedSubtitle,
  children,
  className,
}: {
  errorText: string;
  relocatedSubtitle?: string | undefined;
  children?: ReactNode;
  className?: string;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!errorText || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(errorText).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), OC_TIMING.COPY_SHOW_MS);
      },
      () => {},
    );
  };

  return (
    <div className={cn("oc-error-card oc-row-group relative min-w-0", className)}>
      {relocatedSubtitle ? (
        <div className="oc-error-subtitle oc-border-muted border-b px-3 py-1.5 font-mono">
          {relocatedSubtitle}
        </div>
      ) : null}
      <div className="oc-console-output oc-error-selection">
        {children ?? <pre className="whitespace-pre-wrap break-words font-mono">{errorText}</pre>}
      </div>
      {errorText ? (
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? gt("Copied error") : gt("Copy error")}
          className="oc-copy-reveal oc-hover-actions"
        >
          <OcCopyTick copied={copied} size={13} />
          <span>{copied ? gt("Copied") : gt("Copy error")}</span>
        </button>
      ) : null}
    </div>
  );
}

/** Compact "Failed" tag matching OpenCode `error.rs:64` using Von `--destructive`. */
export function OcFailedTag({ label }: { label: string }) {
  return <span className="oc-failed-tag">{label}</span>;
}
