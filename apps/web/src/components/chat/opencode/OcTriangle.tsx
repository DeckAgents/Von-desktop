import { cn } from "~/lib/utils";

/**
 * Exact port of OpenCode's disclosure triangle (`Collapsible.Arrow`,
 * `opencode-ui/src/style.rs:303-311`, `collapsible.css:26-45`):
 * Filled 5×6 triangle inside a 16px box, -90deg shut -> 0deg open (150ms ease).
 * Hidden at rest; fades in on trigger hover/focus; always visible when open or touch.
 */
export function OcTriangle({
  open,
  alwaysVisible = false,
  className,
}: {
  open: boolean;
  alwaysVisible?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("oc-triangle-wrap size-4", className)}
      data-always-visible={open || alwaysVisible ? "true" : undefined}
    >
      <span className="oc-triangle-glyph" data-open={open ? "true" : undefined}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none">
          <path
            d="M5.376 6.752C5.1816 6.4186 5.422 6 5.8079 6H10.1919C10.5778 6 10.8182 6.4186 10.6238 6.752L8.43175 10.5096C8.23881 10.8404 7.76091 10.8404 7.56797 10.5096L5.376 6.752Z"
            fill="currentColor"
          />
        </svg>
      </span>
    </span>
  );
}
