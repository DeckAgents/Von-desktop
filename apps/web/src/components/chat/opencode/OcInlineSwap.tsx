import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import { prefersReducedMotion } from "./spring";

interface InlineSwapState {
  key: string;
  current: string;
  outgoing: string | null;
  stem: string;
  suffix: string;
  mode: "idle" | "suffix" | "swap";
  gen: number;
}

function isPrefixRelated(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  return x.length > 0 && y.length > 0 && (x.startsWith(y) || y.startsWith(x));
}

function commonPrefix(a: string, b: string): string {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return a.slice(0, i);
}

/**
 * Horizontal inline text slot (opencode-ui/src/inline.rs):
 * prefix extension fades only the suffix (180ms); full swap does 80ms out / 65ms hold / 160ms in.
 */
export function OcInlineSwap({
  slotKey,
  text,
  extend = true,
  className,
}: {
  slotKey: string;
  text: string;
  extend?: boolean;
  className?: string;
}) {
  const reduced = prefersReducedMotion();
  const rootRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<InlineSwapState>(() => ({
    key: slotKey,
    current: text,
    outgoing: null,
    stem: text,
    suffix: "",
    mode: "idle",
    gen: 0,
  }));

  if (!reduced && (state.key !== slotKey || state.current !== text)) {
    if (state.key !== slotKey) {
      setState({
        key: slotKey,
        current: text,
        outgoing: null,
        stem: text,
        suffix: "",
        mode: "idle",
        gen: 0,
      });
    } else {
      const nextGen = state.gen + 1;
      const prefix = commonPrefix(state.current, text);
      setState(
        extend && isPrefixRelated(state.current, text)
          ? {
              key: slotKey,
              current: text,
              outgoing: null,
              stem: prefix,
              suffix: text.slice(prefix.length),
              mode: "suffix",
              gen: nextGen,
            }
          : {
              key: slotKey,
              current: text,
              outgoing: state.current,
              stem: text,
              suffix: "",
              mode: "swap",
              gen: nextGen,
            },
      );
    }
  }

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- tracks rendered slot width via ResizeObserver to drive CSS width transitions
  useLayoutEffect(() => {
    const root = rootRef.current;
    const measure = measureRef.current;
    if (reduced || !root || !measure) return;
    const update = () => {
      root.style.width = `${measure.scrollWidth}px`;
    };
    update();
    return observeResize(measure, update);
  }, [reduced]);

  if (reduced) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span ref={rootRef} className={cn("oc-inline-swap", className)}>
      <span ref={measureRef} className="inline-flex items-baseline whitespace-nowrap">
        {state.mode === "suffix" && state.suffix ? (
          <>
            <span>{state.stem}</span>
            <span key={state.gen} className="oc-inline-suffix-in">
              {state.suffix}
            </span>
          </>
        ) : state.mode === "swap" ? (
          <span key={state.gen} className="oc-inline-word-in">
            {state.current}
          </span>
        ) : (
          <span>{state.current}</span>
        )}
      </span>
      {state.mode === "swap" && state.outgoing !== null ? (
        <span key={`out-${state.gen}`} aria-hidden className="oc-inline-word-out">
          {state.outgoing}
        </span>
      ) : null}
    </span>
  );
}
