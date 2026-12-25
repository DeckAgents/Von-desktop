import { cn } from "~/lib/utils";
import { OcDrum } from "./OcDrum";
import { prefersReducedMotion } from "./spring";

interface Segment {
  readonly kind: "digit" | "text";
  readonly value: string;
  /** Right-to-left place index within its contiguous digit run so 9 -> 10 keeps the ones wheel. */
  readonly key: string;
}

function splitOdometerSegments(str: string): Segment[] {
  const tokens = str.match(/\d+|\D+/g) ?? [];
  const segments: Segment[] = [];
  let runIdx = 0;
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const len = token.length;
      for (let i = 0; i < len; i += 1) {
        const place = len - 1 - i;
        segments.push({ kind: "digit", value: token[i]!, key: `r${runIdx}:d${place}` });
      }
      runIdx += 1;
    } else {
      segments.push({ kind: "text", value: token, key: `t${runIdx}:${token}` });
    }
  }
  return segments;
}

/**
 * Port of OpenCode's tabular rolling odometer (`opencode-ui/src/odometer.rs` +
 * `packages/ui/src/components/rolling-number.tsx`):
 * rolls only digit characters (keyed right-to-left so 9 -> 10 preserves the ones wheel)
 * while keeping units (`s`, `m`, `h`) stationary.
 */
export function OcOdometer({
  slotKey,
  value,
  animate = true,
  className,
}: {
  slotKey: string;
  value: number | string;
  animate?: boolean;
  className?: string;
}) {
  const str = String(value);
  if (!animate || prefersReducedMotion()) {
    return (
      <span dir="ltr" className={cn("tabular-nums [unicode-bidi:isolate]", className)}>
        {str}
      </span>
    );
  }

  const segments = splitOdometerSegments(str);
  return (
    <span
      dir="ltr"
      className={cn("inline-flex items-center tabular-nums [unicode-bidi:isolate]", className)}
    >
      {segments.map((seg) =>
        seg.kind === "digit" ? (
          <OcDrum
            key={seg.key}
            slotKey={`${slotKey}:${seg.key}`}
            text={seg.value}
            lineHeight={16}
            padY={4}
            edgeX={0}
          />
        ) : (
          <span key={seg.key} className="whitespace-pre">
            {seg.value}
          </span>
        ),
      )}
    </span>
  );
}
