/**
 * Lightweight runtime performance tier tracker for live streaming animations.
 * Piggybacks on existing streaming requestAnimationFrame ticks (zero idle timers)
 * so CPU-only or thermally throttled laptops automatically trade redundant React/layout
 * churn for steady, smooth pacing without breaking the visual animations.
 */

export type StreamPerfTier = "full" | "constrained";

const FULL_COMMIT_INTERVAL_MS = 32;
const CONSTRAINED_COMMIT_INTERVAL_MS = 56;
const MAX_SAMPLE_MS = 250;
const SLOW_EMA_THRESHOLD_MS = 24;
const FAST_EMA_THRESHOLD_MS = 15;
const SLOW_STREAK_TO_DEGRADE = 8;
const FAST_STREAK_TO_RECOVER = 24;
const EMA_ALPHA = 0.15;

let tier: StreamPerfTier | null = null;
let emaFrameMs = 16.67;
let slowStreak = 0;
let fastStreak = 0;

function initialTier(): StreamPerfTier {
  if (typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number") {
    if (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2) {
      return "constrained";
    }
  }
  return "full";
}

function syncDocumentAttribute(next: StreamPerfTier): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!root) return;
  if (next === "constrained") {
    if (root.dataset.ocPerf !== "constrained") root.dataset.ocPerf = "constrained";
  } else if (root.dataset.ocPerf !== undefined) {
    delete root.dataset.ocPerf;
  }
}

export function getStreamPerfTier(): StreamPerfTier {
  if (tier === null) {
    tier = initialTier();
  }
  return tier;
}

export function getStreamCommitIntervalMs(): number {
  return getStreamPerfTier() === "constrained"
    ? CONSTRAINED_COMMIT_INTERVAL_MS
    : FULL_COMMIT_INTERVAL_MS;
}

export function recordStreamFrame(frameDeltaMs: number): StreamPerfTier {
  const current = getStreamPerfTier();
  // Ignore tab-switch spikes or zero/negative deltas.
  if (frameDeltaMs <= 0 || frameDeltaMs > MAX_SAMPLE_MS) return current;

  emaFrameMs = emaFrameMs + (frameDeltaMs - emaFrameMs) * EMA_ALPHA;

  if (current === "full") {
    if (emaFrameMs > SLOW_EMA_THRESHOLD_MS) {
      slowStreak += 1;
      fastStreak = 0;
      if (slowStreak >= SLOW_STREAK_TO_DEGRADE) {
        tier = "constrained";
        slowStreak = 0;
        syncDocumentAttribute(tier);
      }
    } else {
      slowStreak = 0;
    }
  } else if (emaFrameMs < FAST_EMA_THRESHOLD_MS) {
    fastStreak += 1;
    slowStreak = 0;
    if (fastStreak >= FAST_STREAK_TO_RECOVER) {
      tier = "full";
      fastStreak = 0;
      syncDocumentAttribute(tier);
    }
  } else {
    fastStreak = 0;
  }

  return tier!;
}

/** @internal Test helper to reset module state between cases. */
export function resetStreamPerfForTests(nextTier: StreamPerfTier | null = null): void {
  tier = nextTier;
  emaFrameMs = 16.67;
  slowStreak = 0;
  fastStreak = 0;
  if (typeof document !== "undefined" && document.documentElement) {
    delete document.documentElement.dataset.ocPerf;
  }
}
