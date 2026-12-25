import { useEffect, useRef, useState } from "react";
import { OC_TIMING } from "./spring";

/** Status anti-flap state machine: 250ms settle before showing, 500ms minimum dwell. */
export function useStatusSteady<T>(
  incoming: T,
  {
    settleMs = OC_TIMING.STATUS_SETTLE_MS,
    dwellMs = OC_TIMING.STATUS_DWELL_MS,
    enabled = true,
  }: {
    settleMs?: number;
    dwellMs?: number;
    enabled?: boolean;
  } = {},
): T {
  const [shown, setShown] = useState<T>(incoming);
  const shownAtRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- manages settle/dwell timer to debounce transient status label flips
  useEffect(() => {
    if (!enabled) return;
    const now = performance.now();
    if (shownAtRef.current === null) {
      shownAtRef.current = now;
    }
    if (Object.is(incoming, shown)) return;

    const dwellRemaining = Math.max(0, dwellMs - (now - shownAtRef.current));
    const waitMs = Math.max(settleMs, dwellRemaining);

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      shownAtRef.current = performance.now();
      setShown(incoming);
    }, waitMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [incoming, shown, settleMs, dwellMs, enabled]);

  return enabled ? shown : incoming;
}
