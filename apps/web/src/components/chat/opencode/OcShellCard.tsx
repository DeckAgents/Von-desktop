import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { OcCopyTick } from "./OcCopyTick";
import { OC_TIMING } from "./spring";

/**
 * Port of OpenCode `tools/console.rs:297-335`: 6px card with 0.5px border, single 240px
 * scrolling viewport (command + output together) with hidden scrollbar, 24px edge fade,
 * 10×12 padding, and 150ms hover-reveal Copy button.
 */
export function OcShellCard({
  command,
  copyText,
  hasOutput = true,
  children,
  className,
}: {
  command?: ReactNode;
  copyText?: string | undefined;
  hasOutput?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- toggles 24px scroll edge fade mask attributes based on actual overflow
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const syncFades = () => {
      const top = el.scrollTop > 1;
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
      if (top) el.setAttribute("data-fade-top", "true");
      else el.removeAttribute("data-fade-top");
      if (bottom) el.setAttribute("data-fade-bottom", "true");
      else el.removeAttribute("data-fade-bottom");
    };
    syncFades();
    el.addEventListener("scroll", syncFades, { passive: true });
    const stopResize = observeResize(el, syncFades);
    const observer = new MutationObserver(syncFades);
    observer.observe(el, { childList: true, characterData: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", syncFades);
      stopResize();
      observer.disconnect();
    };
  }, []);

  const handleCopy = () => {
    if (!copyText || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(copyText).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), OC_TIMING.COPY_SHOW_MS);
      },
      () => {},
    );
  };

  return (
    <div className={cn("oc-console-card oc-row-group relative min-w-0", className)}>
      <div ref={scrollRef} tabIndex={-1} className="oc-console-scroll outline-none">
        {command ? <div className="oc-console-cmd-band">{command}</div> : null}
        {hasOutput ? <div className="oc-console-output">{children}</div> : null}
      </div>
      {copyText ? (
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? gt("Copied output") : gt("Copy output")}
          className="oc-copy-reveal oc-hover-actions"
        >
          <OcCopyTick copied={copied} size={13} />
          <span>{copied ? gt("Copied") : gt("Copy")}</span>
        </button>
      ) : null}
    </div>
  );
}
