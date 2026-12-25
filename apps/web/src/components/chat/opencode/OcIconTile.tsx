import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

/** Clean bare 16px OpenCode icon slot — crisp outline vector, no boxy pill fill. */
export function OcIconTile({
  children,
  state = "idle",
  active = false,
  className,
}: {
  children: ReactNode;
  state?: "idle" | "running" | "failed" | "warning" | "done";
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn("oc-icon-slot", className)}
      data-state={state}
      data-active={active ? "true" : undefined}
      aria-hidden="true"
    >
      {children}
    </span>
  );
}
