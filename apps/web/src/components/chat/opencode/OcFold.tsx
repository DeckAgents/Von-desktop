import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { OC_SPRINGS, OC_TIMING, OcSpring, prefersReducedMotion } from "./spring";

/** Critically damped 0.20s height fold with 24px moving feather and 1000px sweep cap. */
export function OcFold({
  open,
  children,
  className,
  feather = true,
  instant = false,
  onSettled,
}: {
  open: boolean;
  children: ReactNode;
  className?: string | undefined;
  feather?: boolean | undefined;
  instant?: boolean | undefined;
  onSettled?: ((open: boolean) => void) | undefined;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const springRef = useRef<OcSpring | null>(null);
  const rafRef = useRef<number | null>(null);
  const onSettledRef = useRef(onSettled);
  const [mounted, setMounted] = useState(open);

  if (open && !mounted) {
    setMounted(true);
  }

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- keeps latest callback ref synced without restarting the height spring
  useLayoutEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- drives DOM height and feather attribute via analytic spring on requestAnimationFrame
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!mounted || !outer || !inner) return;

    const cancel = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const setFeather = (active: boolean) => {
      if (feather && active) outer.setAttribute("data-feather", "true");
      else outer.removeAttribute("data-feather");
    };

    const reduced = instant || prefersReducedMotion();
    const fullHeight = inner.scrollHeight;
    const exceedsCap = !open && fullHeight > OC_TIMING.FOLD_TRAVEL_CAP_PX;

    if (reduced || exceedsCap) {
      cancel();
      springRef.current = null;
      setFeather(false);
      if (open) {
        outer.style.height = "auto";
        onSettledRef.current?.(true);
      } else {
        outer.style.height = "0px";
        const raf = requestAnimationFrame(() => {
          setMounted(false);
          onSettledRef.current?.(false);
        });
        rafRef.current = raf;
      }
      return cancel;
    }

    const currentHeight =
      springRef.current?.value ?? (open ? 0 : outer.getBoundingClientRect().height || fullHeight);
    const targetHeight = open ? fullHeight : 0;

    if (Math.abs(currentHeight - targetHeight) < 0.5) {
      setFeather(false);
      if (open) {
        outer.style.height = "auto";
        onSettledRef.current?.(true);
      } else {
        outer.style.height = "0px";
        const raf = requestAnimationFrame(() => {
          setMounted(false);
          onSettledRef.current?.(false);
        });
        rafRef.current = raf;
      }
      return cancel;
    }

    const spring = springRef.current ?? new OcSpring(currentHeight, OC_SPRINGS.FOLD);
    spring.value = currentHeight;
    spring.set(targetHeight);
    springRef.current = spring;
    let featherActive = true;
    setFeather(true);
    let lastPx = Math.round(Math.max(0, currentHeight));
    outer.style.height = `${lastPx}px`;

    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const goal = open ? inner.scrollHeight : 0;
      spring.set(goal);
      const val = spring.step(dt);
      const nextPx = Math.round(Math.max(0, val));
      if (nextPx !== lastPx) {
        outer.style.height = `${nextPx}px`;
        lastPx = nextPx;
      }

      if (spring.settled || Math.abs(val - goal) < 0.75) {
        rafRef.current = null;
        springRef.current = null;
        if (featherActive) {
          featherActive = false;
          setFeather(false);
        }
        if (open) {
          outer.style.height = "auto";
        } else {
          outer.style.height = "0px";
          setMounted(false);
        }
        onSettledRef.current?.(open);
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };

    cancel();
    rafRef.current = requestAnimationFrame(step);
    return cancel;
  }, [open, mounted, instant, feather]);

  if (!mounted) return null;

  return (
    <div
      ref={outerRef}
      className={cn("oc-fold", className)}
      style={{
        height: open ? "auto" : undefined,
        pointerEvents: open ? undefined : "none",
      }}
    >
      <div ref={innerRef} className="min-h-0">
        {children}
      </div>
    </div>
  );
}
