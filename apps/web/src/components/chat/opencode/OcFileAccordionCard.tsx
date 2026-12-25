import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { OcFold } from "./OcFold";
import { OcFileIcon } from "./OcIcons";
import { OcTriangle } from "./OcTriangle";

export interface OcFileAccordionItem {
  id: string;
  path: string;
  statusLabel?: string | undefined;
  statusTone?: "add" | "delete" | "muted" | undefined;
  additions?: number | undefined;
  deletions?: number | undefined;
  actions?: ReactNode;
  body?: ReactNode;
}

function splitDirAndName(path: string): { dir: string; name: string } {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (idx === -1) return { dir: "", name: path };
  return { dir: path.slice(0, idx + 1), name: path.slice(idx + 1) };
}

/**
 * Port of OpenCode `tools/files.rs:38-45, 620-725`: bordered 8px accordion card with
 * file icon, muted directory + ink filename (13px/19.5px sans), 14px mono +N -M (hiding
 * zero sides), "Created"/"Deleted" badge (13px medium), and 200ms inline fold.
 */
export function OcFileAccordionCard({
  items,
  defaultOpenIds,
  className,
}: {
  items: ReadonlyArray<OcFileAccordionItem>;
  defaultOpenIds?: ReadonlySet<string>;
  className?: string;
}) {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(defaultOpenIds ?? []));

  const toggle = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className={cn("oc-file-card", className)}>
      {items.map((item) => {
        const { dir, name } = splitDirAndName(item.path);
        const expandable = Boolean(item.body);
        const isOpen = expandable && openIds.has(item.id);
        const adds = item.additions ?? 0;
        const dels = item.deletions ?? 0;
        const showCounts = adds > 0 || dels > 0;
        return (
          <div key={item.id} className="oc-file-row">
            <div className="oc-file-row-trigger oc-row-group oc-trigger-static justify-between">
              <button
                type="button"
                disabled={!expandable}
                aria-expanded={expandable ? isOpen : undefined}
                onClick={expandable ? () => toggle(item.id) : undefined}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/60",
                  expandable && "cursor-pointer",
                )}
              >
                <OcFileIcon size={14} className="oc-text-icon shrink-0" />
                <span className="oc-file-path oc-truncate-fade-fit min-w-0">
                  {dir ? <span className="oc-text-muted">{dir}</span> : null}
                  <span className="oc-text-ink">{name}</span>
                </span>
                {expandable ? (
                  <OcTriangle open={isOpen} alwaysVisible={isOpen} className="ms-0.5" />
                ) : null}
              </button>
              <span className="flex shrink-0 items-center gap-2.5">
                {item.statusLabel ? (
                  <span
                    className={cn(
                      "oc-file-badge",
                      item.statusTone === "add"
                        ? "text-diff-addition"
                        : item.statusTone === "delete"
                          ? "text-diff-deletion"
                          : "oc-text-muted",
                    )}
                  >
                    {item.statusLabel}
                  </span>
                ) : showCounts ? (
                  <span className="oc-diff-counts">
                    {adds > 0 ? <span className="text-diff-addition">+{adds}</span> : null}
                    {dels > 0 ? <span className="text-diff-deletion">-{dels}</span> : null}
                  </span>
                ) : null}
                {item.actions}
              </span>
            </div>
            {expandable ? (
              <OcFold open={isOpen}>
                <div className="oc-border-muted border-t">{item.body}</div>
              </OcFold>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
