import type { DesktopPreviewPointerEvent } from "@deckcode/contracts";
import { useEffect, useState } from "react";

import { useBrowserPointerStore } from "~/browser/browserPointerStore";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";

import { agentBrowserCursorOpacity, type BrowserController } from "./agentBrowserCursorLogic";

const CURSOR_ACTIVE_MS = 650;
const DEFAULT_RESTING_POS = { x: 64, y: 64 } as const;

export function AgentBrowserCursor(props: {
  readonly tabId: string;
  readonly zoomFactor: number;
  readonly controller: BrowserController;
  readonly aiWorking?: boolean | undefined;
}) {
  const { tabId, zoomFactor, controller, aiWorking = false } = props;
  const event = useBrowserPointerStore((state) => state.byTabId[tabId] ?? null);
  const content = useBrowserSurfaceStore((state) => state.byTabId[tabId]?.content ?? null);

  if (!event && !aiWorking) return null;

  return (
    <AgentBrowserCursorEvent
      event={event}
      content={content}
      zoomFactor={zoomFactor}
      controller={controller}
      aiWorking={aiWorking}
    />
  );
}

function AgentBrowserCursorEvent(props: {
  readonly event: DesktopPreviewPointerEvent | null;
  readonly content: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
    readonly scrollLeft: number;
    readonly scrollTop: number;
  } | null;
  readonly zoomFactor: number;
  readonly controller: BrowserController;
  readonly aiWorking: boolean;
}) {
  const { event, content, zoomFactor, controller, aiWorking } = props;
  const scale = zoomFactor * (content?.scale ?? 1);
  const px = event?.x ?? DEFAULT_RESTING_POS.x;
  const py = event?.y ?? DEFAULT_RESTING_POS.y;
  return (
    <AgentCursorMark
      phase={event?.phase ?? "move"}
      sequence={event?.sequence ?? 0}
      left={px * scale + (content?.x ?? 0) - (content?.scrollLeft ?? 0)}
      top={py * scale + (content?.y ?? 0) - (content?.scrollTop ?? 0)}
      controller={controller}
      aiWorking={aiWorking}
    />
  );
}

export function AgentCursorMark(props: {
  readonly phase: "move" | "click" | "scroll";
  readonly sequence: number;
  readonly left: number;
  readonly top: number;
  readonly controller: BrowserController;
  readonly aiWorking?: boolean | undefined;
}) {
  const { phase, sequence, left, top, controller, aiWorking = false } = props;
  const [inactiveSequence, setInactiveSequence] = useState<number | null>(null);
  const active = sequence > 0 && inactiveSequence !== sequence;

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- timer settles the click/scroll pulse after each action
  useEffect(() => {
    if (sequence === 0) return;
    const timeout = window.setTimeout(() => setInactiveSequence(sequence), CURSOR_ACTIVE_MS);
    return () => window.clearTimeout(timeout);
  }, [sequence]);

  const isClicking = active && phase === "click";

  return (
    <div
      className="pointer-events-none absolute left-0 top-0 z-40 will-change-transform motion-reduce:transition-none"
      style={{
        opacity: agentBrowserCursorOpacity(active, controller, aiWorking),
        transform: `translate3d(${left}px, ${top}px, 0)`,
        transition: "transform 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 250ms ease",
      }}
      aria-hidden="true"
      data-agent-browser-cursor
    >
      {isClicking ? (
        <span
          key={`ring-${sequence}`}
          className="absolute -left-2.5 -top-2.5 size-5 animate-ping rounded-full border border-foreground/50 bg-background/20 motion-reduce:animate-none"
        />
      ) : null}

      {/* Smooth symmetric rounded delta pointer cursor */}
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        className={`relative -translate-x-1 -translate-y-1 overflow-visible transition-transform duration-150 ease-out motion-reduce:transition-none ${
          isClicking ? "scale-85" : "scale-100"
        }`}
        style={{
          filter:
            "drop-shadow(0 12px 24px rgba(0, 0, 0, 0.65)) drop-shadow(0 4px 10px rgba(0, 0, 0, 0.5)) drop-shadow(0 1px 3px rgba(0, 0, 0, 0.45))",
        }}
      >
        <defs>
          <linearGradient
            id="agent-cursor-fill"
            x1="4"
            y1="4"
            x2="18"
            y2="18"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" style={{ stopColor: "#ffffff" }} />
            <stop offset="70%" style={{ stopColor: "#fafafa" }} />
            <stop offset="100%" style={{ stopColor: "#e4e4e7" }} />
          </linearGradient>
        </defs>
        <path
          d="M5.87 4.70L18.13 9.30Q20 10 18.10 10.63L14.02 11.99Q12.5 12.5 11.99 14.02L10.63 18.10Q10 20 9.30 18.13L4.70 5.87Q4 4 5.87 4.70Z"
          style={{ fill: "url(#agent-cursor-fill)" }}
        />
      </svg>
    </div>
  );
}
