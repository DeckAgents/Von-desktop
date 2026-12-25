import { useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { cn } from "~/lib/utils";
import { prefersReducedMotion } from "./spring";

/** OpenCode Soft Radar 5×5 dot spinner (1.8s loop, 0.2 resting, 0.55 trail peak). */
const SPAN = 5;
const DOT_SIZE = 2;
const PITCH = 3;
const LOOP_MS = 1800;
const DIM = 0.2;
const FADE = [1, 0.987, 0.934, 0.812, 0.599, 0.384, 0.238, 0.143, 0.081, 0.041, 0.017, 0.004, 0];

interface DotSpec {
  id: string;
  x: number;
  y: number;
  at: number;
  steady: boolean;
  still: number;
}

function frac(n: number): number {
  return ((n % 1) + 1) % 1;
}

function trailLevel(pct: number): number {
  if (pct >= 48) return 0;
  const idx = pct / 4;
  const lo = Math.floor(idx);
  const hi = Math.min(FADE.length - 1, lo + 1);
  const t = idx - lo;
  return 0.55 * (FADE[lo]! + (FADE[hi]! - FADE[lo]!) * t);
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

const RADAR_DOTS: readonly DotSpec[] = Array.from({ length: SPAN * SPAN }, (_, index) => {
  const gx = (index % SPAN) - 2;
  const gy = Math.floor(index / SPAN) - 2;
  const steady = gx === 0 && gy === 0;
  const angle = steady ? 0 : frac(Math.atan2(gx, -gy) / (Math.PI * 2));
  const still = steady
    ? round(DIM + (1 - DIM) * 0.55)
    : round(DIM + (1 - DIM) * trailLevel(frac(0.25 - angle) * 100));
  const x = 8 + gx * PITCH - DOT_SIZE / 2;
  const y = 8 + gy * PITCH - DOT_SIZE / 2;
  return { id: `${x}-${y}`, x, y, at: angle, steady, still };
});

function dotOpacity(dot: DotSpec, phase: number): number {
  if (dot.steady) return DIM + (1 - DIM) * 0.55;
  const behind = frac(phase - dot.at);
  if (behind < 0.04 || behind > 0.96) return 1;
  return DIM + (1 - DIM) * trailLevel(behind * 100);
}

export function OcRadarSpinner({
  size = 14,
  className,
  label,
}: {
  size?: number;
  className?: string;
  label?: string;
}) {
  const gt = useGT();
  const rectRefs = useRef<Array<SVGRectElement | null>>([]);
  const reduced = prefersReducedMotion();

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- drives SVG dot opacity attributes on requestAnimationFrame
  useEffect(() => {
    if (reduced) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const phase = ((now - start) % LOOP_MS) / LOOP_MS;
      for (let i = 0; i < RADAR_DOTS.length; i++) {
        const el = rectRefs.current[i];
        if (!el) continue;
        el.setAttribute("opacity", dotOpacity(RADAR_DOTS[i]!, phase).toFixed(3));
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reduced]);

  return (
    <svg
      role="progressbar"
      aria-label={label ?? gt("Loading")}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={cn("shrink-0 text-icon-muted", className)}
    >
      {RADAR_DOTS.map((dot, idx) => (
        <rect
          key={dot.id}
          ref={(node) => {
            rectRefs.current[idx] = node;
          }}
          x={dot.x}
          y={dot.y}
          width={DOT_SIZE}
          height={DOT_SIZE}
          rx={0.48}
          fill="currentColor"
          opacity={dot.still}
        />
      ))}
    </svg>
  );
}
