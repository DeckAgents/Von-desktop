import { prefersReducedMotion } from "../opencode/spring";

export interface FlightRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FlightTypography {
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
  readonly letterSpacing: string;
  readonly color: string;
  readonly paddingTop: string;
  readonly paddingRight: string;
  readonly paddingBottom: string;
  readonly paddingLeft: string;
  readonly direction: string;
}

interface PendingFlight {
  readonly sourceRect: FlightRect;
  readonly text: string;
  readonly typography: FlightTypography;
  readonly expiresAt: number;
  cleanupTimer: number | null;
}

const FLIGHT_CLAIM_TTL_MS = 900;
const COMPOSER_ECHO_DURATION_MS = 130;
const FLIGHT_DURATION_MS = 300;
const LANDING_CROSSFADE_START = 0.72;
const MAX_FLIGHT_TEXT_CHARS = 4_000;
const MAX_PENDING_FLIGHTS = 12;
const MIN_FLIGHT_DISTANCE_PX = 4;
const MAX_SETTLE_FRAMES = 6;
const SETTLE_THRESHOLD_PX = 3;

const pendingFlights = new Map<string, PendingFlight>();

/** Computes a quiet, silky-smooth glide from composer to bubble (GPU-composited transform + opacity only). */
export function buildSendFlightKeyframes(
  sourceRect: FlightRect,
  targetRect: FlightRect,
  steps = 16,
): Keyframe[] {
  const dx = sourceRect.left - targetRect.left;
  const dy = sourceRect.top - targetRect.top;
  const distance = Math.hypot(dx, dy);
  const arcAmp = distance >= 24 ? Math.min(8, distance * 0.03) : 0;
  const safeSteps = Math.max(2, steps);
  const frames: Keyframe[] = [];

  for (let i = 0; i <= safeSteps; i += 1) {
    const t = i / safeSteps;
    // Unified cubic ease-out so the message glides effortlessly in one cohesive path.
    const ease = 1 - Math.pow(1 - t, 3);
    const arcLift = -arcAmp * Math.sin(Math.PI * t);
    const rawX = dx * (1 - ease);
    const rawY = dy * (1 - ease) + arcLift;
    const x = Math.abs(rawX) < 0.005 ? 0 : rawX;
    const y = Math.abs(rawY) < 0.005 ? 0 : rawY;
    const scale = 1 - 0.015 * Math.pow(1 - t, 2.2);

    // Subtle fade-in overlapping the composer echo, then crossfade cleanly into the real bubble.
    let opacity: number;
    if (t < 0.16) {
      opacity = 0.55 + (t / 0.16) * 0.45;
    } else if (t > LANDING_CROSSFADE_START) {
      const outT = (t - LANDING_CROSSFADE_START) / (1 - LANDING_CROSSFADE_START);
      opacity = 1 - outT * outT * (3 - 2 * outT);
    } else {
      opacity = 1;
    }

    frames.push({
      offset: t,
      opacity,
      transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
    });
  }

  return frames;
}

export function shouldRunSendFlight(sourceRect: FlightRect, targetRect: FlightRect): boolean {
  if (
    sourceRect.width <= 0 ||
    sourceRect.height <= 0 ||
    targetRect.width <= 0 ||
    targetRect.height <= 0
  ) {
    return false;
  }
  const dx = sourceRect.left - targetRect.left;
  const dy = sourceRect.top - targetRect.top;
  return Math.hypot(dx, dy) >= MIN_FLIGHT_DISTANCE_PX;
}

function isRectInViewport(rect: DOMRect): boolean {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return rect.bottom > -40 && rect.top < vh + 40 && rect.right > -40 && rect.left < vw + 40;
}

function findActiveComposerEditor(): HTMLElement | null {
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    const insideEditor = active.closest<HTMLElement>('[data-testid="composer-editor"]');
    if (insideEditor && insideEditor.closest('[data-chat-composer-main-surface="true"]')) {
      const rect = insideEditor.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return insideEditor;
    }
  }

  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-chat-composer-main-surface="true"] [data-testid="composer-editor"]',
  );
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && isRectInViewport(rect)) {
      return candidate;
    }
  }
  return null;
}

function readEditorTypography(editor: HTMLElement): FlightTypography {
  const cs = getComputedStyle(editor);
  return {
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    color: cs.color,
    paddingTop: cs.paddingTop,
    paddingRight: cs.paddingRight,
    paddingBottom: cs.paddingBottom,
    paddingLeft: cs.paddingLeft,
    direction: cs.direction,
  };
}

function spawnComposerFadeEcho(rect: FlightRect, text: string, typography: FlightTypography): void {
  const echo = document.createElement("div");
  echo.setAttribute("aria-hidden", "true");
  echo.dataset.sendFlightEcho = "composer";
  echo.textContent = text;
  echo.style.position = "fixed";
  echo.style.left = `${rect.left}px`;
  echo.style.top = `${rect.top}px`;
  echo.style.width = `${rect.width}px`;
  echo.style.maxHeight = `${Math.max(rect.height, 24)}px`;
  echo.style.overflow = "hidden";
  echo.style.pointerEvents = "none";
  echo.style.zIndex = "60";
  echo.style.boxSizing = "border-box";
  echo.style.whiteSpace = "pre-wrap";
  echo.style.overflowWrap = "anywhere";
  echo.style.fontFamily = typography.fontFamily;
  echo.style.fontSize = typography.fontSize;
  echo.style.fontWeight = typography.fontWeight;
  echo.style.lineHeight = typography.lineHeight;
  echo.style.letterSpacing = typography.letterSpacing;
  echo.style.color = typography.color;
  echo.style.paddingTop = typography.paddingTop;
  echo.style.paddingRight = typography.paddingRight;
  echo.style.paddingBottom = typography.paddingBottom;
  echo.style.paddingLeft = typography.paddingLeft;
  echo.style.direction = typography.direction;
  echo.style.willChange = "transform, opacity";

  document.body.appendChild(echo);

  const remove = () => echo.remove();
  const safetyTimer = window.setTimeout(remove, COMPOSER_ECHO_DURATION_MS + 120);
  try {
    const animation = echo.animate(
      [
        { opacity: 0.85, transform: "translate3d(0, 0, 0)" },
        { opacity: 0, transform: "translate3d(0, -4px, 0)" },
      ],
      {
        duration: COMPOSER_ECHO_DURATION_MS,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      },
    );
    animation.addEventListener(
      "finish",
      () => {
        window.clearTimeout(safetyTimer);
        remove();
      },
      { once: true },
    );
    animation.addEventListener(
      "cancel",
      () => {
        window.clearTimeout(safetyTimer);
        remove();
      },
      { once: true },
    );
  } catch {
    window.clearTimeout(safetyTimer);
    remove();
  }
}

function softFadeComposerPlaceholder(editor: HTMLElement): void {
  try {
    editor.animate([{ opacity: 0.45 }, { opacity: 1 }], {
      duration: 160,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  } catch {
    // Graceful no-op in browsers/test environments without WAAPI.
  }
}

function removePendingFlight(messageId: string): void {
  const entry = pendingFlights.get(messageId);
  if (!entry) return;
  if (entry.cleanupTimer !== null) {
    window.clearTimeout(entry.cleanupTimer);
  }
  pendingFlights.delete(messageId);
}

/**
 * Captures the outgoing message from the live composer editor right before it clears,
 * plays a fluid fade-out echo directly inside the composer, and queues the flight
 * for the destination timeline bubble to claim on mount.
 */
export function launchMessageSendFlight(messageId: string, fallbackText: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (prefersReducedMotion()) return false;

  const editor = findActiveComposerEditor();
  if (!editor) return false;

  const domRect = editor.getBoundingClientRect();
  if (domRect.width <= 0 || domRect.height <= 0) return false;

  const rawText = (editor.innerText || fallbackText).trim();
  if (rawText.length === 0) return false;
  const text =
    rawText.length > MAX_FLIGHT_TEXT_CHARS ? rawText.slice(0, MAX_FLIGHT_TEXT_CHARS) : rawText;

  const sourceRect: FlightRect = {
    left: domRect.left,
    top: domRect.top,
    width: domRect.width,
    height: domRect.height,
  };
  const typography = readEditorTypography(editor);

  spawnComposerFadeEcho(sourceRect, text, typography);
  softFadeComposerPlaceholder(editor);

  if (pendingFlights.size >= MAX_PENDING_FLIGHTS) {
    const oldest = pendingFlights.keys().next().value;
    if (oldest !== undefined) removePendingFlight(oldest);
  }

  removePendingFlight(messageId);
  const cleanupTimer = window.setTimeout(() => {
    removePendingFlight(messageId);
  }, FLIGHT_CLAIM_TTL_MS);

  pendingFlights.set(messageId, {
    sourceRect,
    text,
    typography,
    expiresAt: Date.now() + FLIGHT_CLAIM_TTL_MS,
    cleanupTimer,
  });

  return true;
}

export function hasPendingSendFlight(messageId: string): boolean {
  const entry = pendingFlights.get(messageId);
  if (!entry) return false;
  if (Date.now() > entry.expiresAt) {
    removePendingFlight(messageId);
    return false;
  }
  return true;
}

function createFlightBubbleGhost(
  targetRect: DOMRect,
  flight: PendingFlight,
  bubbleEl: HTMLElement,
): HTMLDivElement {
  const cs = getComputedStyle(bubbleEl);
  const ghost = document.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  ghost.dataset.sendFlightGhost = "bubble";
  ghost.textContent = flight.text;
  ghost.style.position = "fixed";
  ghost.style.left = `${targetRect.left}px`;
  ghost.style.top = `${targetRect.top}px`;
  ghost.style.width = `${targetRect.width}px`;
  ghost.style.maxHeight = `${Math.max(targetRect.height, 36)}px`;
  ghost.style.overflow = "hidden";
  ghost.style.pointerEvents = "none";
  ghost.style.zIndex = "60";
  ghost.style.boxSizing = "border-box";
  ghost.style.whiteSpace = "pre-wrap";
  ghost.style.overflowWrap = "anywhere";
  ghost.style.borderRadius = cs.borderRadius || "10px";
  const bg = cs.backgroundColor;
  ghost.style.backgroundColor =
    !bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent" ? "var(--message-surface)" : bg;
  ghost.style.color = cs.color || flight.typography.color;
  ghost.style.fontFamily = cs.fontFamily || flight.typography.fontFamily;
  ghost.style.fontSize = cs.fontSize || flight.typography.fontSize;
  ghost.style.fontWeight = cs.fontWeight || flight.typography.fontWeight;
  ghost.style.lineHeight = cs.lineHeight || flight.typography.lineHeight;
  ghost.style.letterSpacing = cs.letterSpacing || flight.typography.letterSpacing;
  ghost.style.paddingTop = cs.paddingTop || "8px";
  ghost.style.paddingRight = cs.paddingRight || "12px";
  ghost.style.paddingBottom = cs.paddingBottom || "8px";
  ghost.style.paddingLeft = cs.paddingLeft || "12px";
  ghost.style.direction = cs.direction || flight.typography.direction;
  ghost.style.transformOrigin = "top left";
  ghost.style.willChange = "transform, opacity";
  return ghost;
}

/**
 * Claims a pending flight for a newly mounted user message bubble and animates
 * a GPU-composited ghost bubble along a fluid curved arc from the composer to
 * the bubble's settled rect. Safe under React StrictMode double-effects: the
 * pending entry is only consumed once the flight actually starts after rAF.
 */
export function claimMessageSendFlight(messageId: string, bubbleEl: HTMLElement): () => void {
  const initialFlight = pendingFlights.get(messageId);
  if (!initialFlight || Date.now() > initialFlight.expiresAt || prefersReducedMotion()) {
    removePendingFlight(messageId);
    return () => {};
  }

  let cancelled = false;
  let started = false;
  let rafId: number | null = null;
  let safetyTimer: number | null = null;
  let ghost: HTMLDivElement | null = null;
  let ghostAnim: Animation | null = null;
  let bubbleAnim: Animation | null = null;

  const prevOpacity = bubbleEl.style.opacity;
  const prevWillChange = bubbleEl.style.willChange;
  const restoreBubble = () => {
    bubbleEl.style.opacity = prevOpacity;
    bubbleEl.style.willChange = prevWillChange;
  };

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    if (safetyTimer !== null) window.clearTimeout(safetyTimer);
    ghostAnim?.cancel();
    bubbleAnim?.cancel();
    ghost?.remove();
    ghost = null;
    restoreBubble();
    // If React StrictMode cleans up before startFlight() ran, leave pendingFlights
    // intact so the immediate remount claims and plays the flight seamlessly.
  };

  // Hold the real bubble invisible until the ghost arrives and crossfades it in.
  bubbleEl.style.opacity = "0";
  bubbleEl.style.willChange = "opacity";

  const startFlight = (targetRect: DOMRect) => {
    if (cancelled || started) return;
    const flight = pendingFlights.get(messageId);
    if (!flight || Date.now() > flight.expiresAt) {
      removePendingFlight(messageId);
      restoreBubble();
      return;
    }
    started = true;
    removePendingFlight(messageId);

    if (!isRectInViewport(targetRect) || !shouldRunSendFlight(flight.sourceRect, targetRect)) {
      restoreBubble();
      try {
        bubbleEl.animate(
          [
            { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.985)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      } catch {
        // Already restored.
      }
      return;
    }

    ghost = createFlightBubbleGhost(targetRect, flight, bubbleEl);
    document.body.appendChild(ghost);

    const keyframes = buildSendFlightKeyframes(flight.sourceRect, targetRect);
    const crossfadeDelayMs = Math.round(FLIGHT_DURATION_MS * LANDING_CROSSFADE_START);
    const crossfadeDurationMs = FLIGHT_DURATION_MS - crossfadeDelayMs;

    safetyTimer = window.setTimeout(() => {
      ghost?.remove();
      ghost = null;
      restoreBubble();
    }, FLIGHT_DURATION_MS + 140);

    try {
      ghostAnim = ghost.animate(keyframes, {
        duration: FLIGHT_DURATION_MS,
        easing: "linear",
        fill: "forwards",
      });
      bubbleAnim = bubbleEl.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: crossfadeDurationMs,
        delay: crossfadeDelayMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      });
      ghostAnim.addEventListener(
        "finish",
        () => {
          if (cancelled) return;
          if (safetyTimer !== null) window.clearTimeout(safetyTimer);
          ghost?.remove();
          ghost = null;
          bubbleAnim?.cancel();
          restoreBubble();
        },
        { once: true },
      );
      ghostAnim.addEventListener(
        "cancel",
        () => {
          if (cancelled) return;
          if (safetyTimer !== null) window.clearTimeout(safetyTimer);
          ghost?.remove();
          ghost = null;
          restoreBubble();
        },
        { once: true },
      );
    } catch {
      cleanup();
    }
  };

  let lastTop: number | null = null;
  let lastLeft: number | null = null;
  let attempts = 0;

  const waitForSettledRect = () => {
    if (cancelled) return;
    attempts += 1;
    const rect = bubbleEl.getBoundingClientRect();
    const hasSize = rect.width > 0 && rect.height > 0;
    const inView = isRectInViewport(rect);
    const moved =
      lastTop === null ||
      lastLeft === null ||
      Math.abs(rect.top - lastTop) > SETTLE_THRESHOLD_PX ||
      Math.abs(rect.left - lastLeft) > SETTLE_THRESHOLD_PX;

    if (hasSize && ((inView && !moved) || attempts >= MAX_SETTLE_FRAMES)) {
      startFlight(rect);
      return;
    }

    lastTop = rect.top;
    lastLeft = rect.left;
    rafId = window.requestAnimationFrame(waitForSettledRect);
  };

  rafId = window.requestAnimationFrame(waitForSettledRect);

  return cleanup;
}

/** Test-only helper to clear any queued flights between test cases. */
export function resetSendFlightsForTests(): void {
  for (const id of pendingFlights.keys()) {
    removePendingFlight(id);
  }
}
