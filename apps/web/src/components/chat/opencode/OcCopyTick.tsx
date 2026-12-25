import { CheckIcon, CopyIcon } from "lucide-react";
import { cn } from "~/lib/utils";

/** Copy checkmark pop: scale 0.7 -> 1.0 over 150ms. */
export function OcCopyTick({
  copied,
  size = 14,
  className,
}: {
  copied: boolean;
  size?: number;
  className?: string;
}) {
  if (copied) {
    return (
      <span className={cn("oc-copy-tick", className)}>
        <CheckIcon size={size} className="shrink-0" aria-hidden />
      </span>
    );
  }
  return <CopyIcon size={size} className={cn("shrink-0", className)} aria-hidden />;
}
