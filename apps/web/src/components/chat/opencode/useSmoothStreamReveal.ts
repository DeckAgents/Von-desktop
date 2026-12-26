import { useLayoutEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";
import { OC_SPRINGS, OcSpring, prefersReducedMotion } from "./spring";
import { getStreamPerfTier, recordStreamFrame } from "./streamPerf";

const SETTLE_EPS_PX = 0.75;

interface RevealRefs {
  readonly outerRef: React.RefObject<HTMLDivElement | null>;
  readonly innerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * OpenCode's `ROW_GROWTH` (0.32s spring) + `FEATHER` (14px bottom soft edge).
 * Uses non-flushing resize observation and disables per-frame height reflows when
 * constrained CPU-only frame pacing is detected.
 */
export function useSmoothStreamReveal(active: boolean, skipInitial: boolean): RevealRefs {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const springRef = useRef<OcSpring | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(active);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- keeps latest streaming flag visible to the active spring frame loop
  useLayoutEffect(() => {
    activeRef.current = active;
  }, [active]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- drives OpenCode's 0.32s ROW_GROWTH height spring and 14px bottom feather
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const cancelRaf = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const resetToAuto = () => {
      cancelRaf();
      springRef.current = null;
      outer.style.height = "auto";
      outer.removeAttribute("data-oc-revealing");
    };

    if (prefersReducedMotion()) {
      resetToAuto();
      return;
    }

    if (!active && springRef.current === null) {
      outer.style.height = "auto";
      outer.removeAttribute("data-oc-revealing");
      return;
    }

    // On constrained CPU-only devices, avoid per-frame height reflows and let the
    // natural block growth + per-word ink fade carry the streaming motion smoothly.
    if (active && getStreamPerfTier() === "constrained") {
      resetToAuto();
      return;
    }

    if (active && springRef.current === null) {
      const initial = skipInitial ? inner.scrollHeight : 0;
      springRef.current = new OcSpring(initial, OC_SPRINGS.ROW_GROWTH);
      if (!skipInitial) {
        outer.style.height = "0px";
        outer.setAttribute("data-oc-revealing", "true");
      }
    }

    let lastPx = -1;
    let featherOn = outer.getAttribute("data-oc-revealing") === "true";
    const setFeather = (next: boolean) => {
      if (featherOn === next) return;
      featherOn = next;
      if (next) outer.setAttribute("data-oc-revealing", "true");
      else outer.removeAttribute("data-oc-revealing");
    };
    const writeHeight = (raw: number) => {
      const px = Math.round(Math.max(0, raw));
      if (px === lastPx) return;
      lastPx = px;
      outer.style.height = `${px}px`;
    };

    const settle = () => {
      cancelRaf();
      springRef.current = null;
      lastPx = -1;
      outer.style.height = "auto";
      setFeather(false);
    };

    let last = performance.now();
    const step = (now: number) => {
      const deltaMs = Math.max(0, now - last);
      const dt = Math.min(0.05, deltaMs / 1000);
      last = now;
      if (recordStreamFrame(deltaMs) === "constrained" && activeRef.current) {
        settle();
        return;
      }
      const spring = springRef.current;
      if (!spring) {
        rafRef.current = null;
        return;
      }
      const goal = inner.scrollHeight;
      spring.set(goal);
      const val = spring.step(dt);
      writeHeight(val);

      if (spring.settled || Math.abs(goal - val) < SETTLE_EPS_PX) {
        if (activeRef.current) {
          spring.snap(goal);
          writeHeight(goal);
          setFeather(false);
          rafRef.current = null;
          return;
        }
        settle();
        return;
      }
      setFeather(true);
      rafRef.current = requestAnimationFrame(step);
    };

    const wake = () => {
      if (activeRef.current && getStreamPerfTier() === "constrained") {
        settle();
        return;
      }
      const spring = springRef.current;
      if (!spring) return;
      const goal = inner.scrollHeight;
      if (!activeRef.current && Math.abs(goal - spring.value) < SETTLE_EPS_PX) {
        settle();
        return;
      }
      if (Math.abs(goal - spring.value) >= SETTLE_EPS_PX && rafRef.current === null) {
        spring.set(goal);
        setFeather(true);
        last = performance.now();
        rafRef.current = requestAnimationFrame(step);
      }
    };

    wake();
    const stopResize = observeResize(inner, wake, { flush: false });
    return () => {
      stopResize();
      cancelRaf();
    };
  }, [active, skipInitial]);

  return { outerRef, innerRef };
}
