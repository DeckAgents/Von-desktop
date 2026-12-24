import { useEffect, useRef, useState } from "react";

/** Base reveal pace (~1.5 chars per 60Hz frame) for a fluid, legible stream. */
const BASE_CHARS_PER_SEC = 90;
/** Exponential catch-up rate (1/s) when a token burst arrives while streaming. */
const STREAM_CATCH_UP_RATE = 12;
/** Faster drain rate (1/s) once streaming ends so buffered tail chars still fade in cleanly. */
const FINISH_CATCH_UP_RATE = 28;
/** Minimum drain pace (chars/s) after streaming ends so short tails finish within ~120ms. */
const FINISH_MIN_CHARS_PER_SEC = 360;
/** Cap frame delta to 50ms so backgrounded tabs catch up smoothly instead of jumping. */
const MAX_FRAME_DT_SEC = 0.05;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface StreamingTextReveal {
  /** The newest text, cut to the characters revealed so far. */
  readonly text: string;
  /** Whether text is revealed character by character (false for reduced motion or settled text). */
  readonly revealing: boolean;
}

/**
 * Reveals `text` character-by-character synced to display VSync via `requestAnimationFrame`
 * with sub-frame fractional accumulation and exponential burst catch-up.
 * `Array.from` keeps emoji surrogate pairs whole.
 */
export function useStreamingTextReveal(text: string, active: boolean): StreamingTextReveal {
  const characters = Array.from(text);

  // Reduced motion is read once per mount; toggling it takes a reload, as the CSS animations do.
  const [reducedMotion] = useState(prefersReducedMotion);
  const canAnimate = !reducedMotion;

  // Track whether this instance ever streamed so settled history/remounts never animate,
  // while an active stream that just ended smoothly drains its remaining buffered tail.
  const [wasActive, setWasActive] = useState(active);
  if (active && !wasActive) setWasActive(true);

  const [visibleCount, setVisibleCount] = useState(() =>
    active && canAnimate ? 0 : characters.length,
  );
  const totalRef = useRef(characters.length);
  const activeRef = useRef(active);
  const progressRef = useRef(visibleCount);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- cancels any active rAF loop on unmount or when reduced motion takes effect
  useEffect(() => {
    if (canAnimate) {
      return () => {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    progressRef.current = totalRef.current;
    setVisibleCount(totalRef.current);
    return undefined;
  }, [canAnimate]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- feeds latest length/active state to the VSync rAF loop and wakes it from idle
  useEffect(() => {
    totalRef.current = characters.length;
    activeRef.current = active;

    if (!canAnimate || !wasActive) return;
    if (progressRef.current >= characters.length) return;
    if (rafIdRef.current !== null) return;

    lastFrameTimeRef.current = performance.now();

    const step = (now: number) => {
      const dt = Math.min(Math.max((now - lastFrameTimeRef.current) / 1000, 0), MAX_FRAME_DT_SEC);
      lastFrameTimeRef.current = now;

      const total = totalRef.current;
      const current = progressRef.current;
      const gap = total - current;

      if (gap <= 0) {
        progressRef.current = total;
        setVisibleCount((prev) => (prev >= total ? prev : total));
        rafIdRef.current = null;
        return;
      }

      const isStreaming = activeRef.current;
      const minSpeed = isStreaming ? BASE_CHARS_PER_SEC : FINISH_MIN_CHARS_PER_SEC;
      const catchUpRate = isStreaming ? STREAM_CATCH_UP_RATE : FINISH_CATCH_UP_RATE;
      const delta = Math.min(gap, Math.max(minSpeed * dt, gap * (1 - Math.exp(-catchUpRate * dt))));

      const nextProgress = Math.min(total, current + delta);
      progressRef.current = nextProgress;
      const nextCount = nextProgress >= total - 0.001 ? total : Math.floor(nextProgress);

      if (nextCount > Math.floor(current)) {
        setVisibleCount(nextCount);
      }

      if (nextCount < total) {
        rafIdRef.current = window.requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
      }
    };

    rafIdRef.current = window.requestAnimationFrame(step);
  }, [canAnimate, wasActive, active, characters.length]);

  const revealing = canAnimate && wasActive && (active || visibleCount < characters.length);
  const count = Math.min(visibleCount, characters.length);
  if (!revealing || count >= characters.length) return { text, revealing };
  return { text: characters.slice(0, count).join(""), revealing: true };
}
