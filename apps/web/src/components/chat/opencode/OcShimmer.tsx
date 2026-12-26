import { useLayoutEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { OC_TIMING, prefersReducedMotion } from "./spring";

/**
 * 1:1 port of OpenCode's shimmer sweep (`sweep.rs` + `knobs.rs:265-275`): 140pt band at
 * 145pt/s using transform + counter-transform with a static mask to avoid repainting.
 */
export function OcShimmer({
  text,
  active = true,
  speedPxS = OC_TIMING.SHIMMER_SPEED_PX_S,
  bandPx = OC_TIMING.SHIMMER_BAND_PX,
  once = false,
  className,
}: {
  text: string;
  active?: boolean;
  speedPxS?: number;
  bandPx?: number;
  once?: boolean;
  className?: string;
}) {
  const reduced = prefersReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- measures label width to keep OpenCode's constant pt/s shimmer sweep velocity
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || reduced || !text || !el) return;
    const band = Math.max(4, bandPx);
    const speed = Math.max(20, speedPxS);
    const update = () => {
      const w = Math.max(1, el.getBoundingClientRect().width);
      const durationS = (w + band) / speed;
      el.style.setProperty("--oc-shimmer-band", `${band}px`);
      el.style.setProperty("--oc-shimmer-dur", `${durationS.toFixed(3)}s`);
    };
    update();
    return observeResize(el, update, { flush: false });
  }, [active, reduced, text, speedPxS, bandPx]);

  if (!active || reduced || !text) {
    return (
      <span className={cn("inline-flex items-center whitespace-nowrap", className)}>{text}</span>
    );
  }

  return (
    <span ref={ref} className={cn("oc-shimmer", className)} data-once={once ? "true" : undefined}>
      {text}
      <span aria-hidden className="oc-shimmer-window">
        <span className="oc-shimmer-sweep">
          <span className="oc-shimmer-text">{text}</span>
        </span>
      </span>
    </span>
  );
}
