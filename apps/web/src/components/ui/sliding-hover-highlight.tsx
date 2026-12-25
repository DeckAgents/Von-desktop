import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";

interface HighlightRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  readonly glide: boolean;
}

const HIDDEN_RECT: HighlightRect = {
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  visible: false,
  glide: false,
};

function measureTarget(container: HTMLElement, target: HTMLElement): HighlightRect {
  let top = 0;
  let left = 0;
  let current: HTMLElement | null = target;
  while (current && current !== container) {
    top += current.offsetTop;
    left += current.offsetLeft;
    current = current.offsetParent instanceof HTMLElement ? current.offsetParent : null;
  }
  // Fall back to bounding rects only if the target is not in container's offsetParent chain.
  if (current !== container) {
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return {
      top: targetRect.top - containerRect.top + container.scrollTop,
      left: targetRect.left - containerRect.left + container.scrollLeft,
      width: targetRect.width,
      height: targetRect.height,
      visible: true,
      glide: false,
    };
  }
  return {
    top,
    left,
    width: target.offsetWidth,
    height: target.offsetHeight,
    visible: true,
    glide: false,
  };
}

function isSameRect(prev: HighlightRect, next: HighlightRect): boolean {
  return (
    prev.visible &&
    prev.top === next.top &&
    prev.left === next.left &&
    prev.width === next.width &&
    prev.height === next.height
  );
}

export type SlidingHoverVariant = "menu" | "sidebar" | "combobox";

const INDICATOR_VARIANT_CLASSES: Record<SlidingHoverVariant, string> = {
  menu: "rounded-sm bg-accent",
  sidebar: "rounded-(--control-radius) bg-sidebar-row-hover",
  combobox: "rounded-sm bg-foreground/[0.09]",
};

/**
 * Renders a smooth gliding hover/highlight pill behind matching descendant items,
 * mirroring the sliding indicator inside `Select`.
 */
export function SlidingHoverContainer({
  itemSelector,
  highlightedSelector,
  variant = "menu",
  className,
  children,
}: {
  readonly itemSelector: string;
  readonly highlightedSelector?: string;
  readonly variant?: SlidingHoverVariant;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<HighlightRect>(HIDDEN_RECT);

  const syncToElement = (element: HTMLElement | null) => {
    const container = containerRef.current;
    if (!container || !element || !container.contains(element)) {
      setRect((prev) => (prev.visible ? { ...prev, visible: false, glide: false } : prev));
      return;
    }
    const next = measureTarget(container, element);
    setRect((prev) => (isSameRect(prev, next) ? prev : { ...next, glide: prev.visible }));
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- tracks keyboard highlight attribute changes so the hover pill glides on arrow navigation
  useEffect(() => {
    if (!highlightedSelector) return;
    const container = containerRef.current;
    if (!container) return;
    const syncHighlighted = () => {
      const item = container.querySelector<HTMLElement>(highlightedSelector);
      if (!item) {
        setRect((prev) => (prev.visible ? { ...prev, visible: false, glide: false } : prev));
        return;
      }
      const next = measureTarget(container, item);
      setRect((prev) => (isSameRect(prev, next) ? prev : { ...next, glide: prev.visible }));
    };
    const observer = new MutationObserver(syncHighlighted);
    observer.observe(container, {
      attributes: true,
      attributeFilter: ["data-highlighted", "aria-selected"],
      subtree: true,
    });
    const raf = window.requestAnimationFrame(syncHighlighted);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [highlightedSelector]);

  return (
    <div
      ref={containerRef}
      className={cn("relative isolate", className)}
      onPointerMove={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const item = target.closest<HTMLElement>(itemSelector);
        if (!item) return;
        if (!item.hasAttribute("data-disabled") && item.getAttribute("aria-disabled") !== "true") {
          syncToElement(item);
        } else {
          syncToElement(null);
        }
      }}
      onPointerLeave={() => {
        setRect((prev) => (prev.visible ? { ...prev, visible: false, glide: false } : prev));
      }}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-0 left-0 z-0 motion-reduce:transition-none",
          INDICATOR_VARIANT_CLASSES[variant],
          rect.glide
            ? "transition-[transform,width,height,opacity] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)]"
            : "transition-opacity duration-120 ease-out",
        )}
        style={{
          width: rect.width,
          height: rect.height,
          opacity: rect.visible ? 1 : 0,
          transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
        }}
      />
      {children}
    </div>
  );
}
