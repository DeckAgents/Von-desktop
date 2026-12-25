import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

/**
 * Port of OpenCode's interactive nested collapse rail
 * (`packages/desktop/crates/opencode-ui/src/style.rs` + `timeline-next.css:130-146`).
 * 14px hit strip holding a 1px rail 2px in from the leading edge.
 * Rests at 50% border opacity, brightens to 100% on hover; click collapses only.
 */
export function OcNestedRail({
  onCollapse,
  children,
  topGap = 8,
  className,
}: {
  onCollapse?: () => void;
  children: ReactNode;
  topGap?: number;
  className?: string;
}) {
  return (
    <div className={cn("oc-nested", className)} style={{ paddingTop: topGap }}>
      {onCollapse ? (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className="oc-nested-rail"
          style={{ top: topGap + 2, bottom: 2 }}
          onClick={(e) => {
            e.stopPropagation();
            onCollapse();
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="oc-nested-rail pointer-events-none"
          style={{ top: topGap + 2, bottom: 2 }}
        />
      )}
      {children}
    </div>
  );
}
