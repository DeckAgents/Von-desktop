import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { OC_TIMING, OcSlotStore, prefersReducedMotion } from "./spring";

interface DrumSlotMemory {
  faces: Array<{ id: number; text: string }>;
  target: number;
  base: number;
  text: string;
  maxWidth: number;
}

const drumStore = new OcSlotStore<DrumSlotMemory>(512);

export interface OcDrumProps {
  slotKey: string;
  text: string;
  lineHeight?: number;
  padY?: number;
  edgeX?: number;
  lead?: number;
  delayMs?: number;
  growOnly?: boolean;
  shrink?: boolean;
  className?: string;
  renderFace?: (value: string, isCurrent: boolean) => ReactNode;
}

/** Linear-masked vertical word drum (opencode-ui/src/drum.rs); survives list recycling. */
export function OcDrum({
  slotKey,
  text,
  lineHeight = 16,
  padY = OC_TIMING.WORD_PAD,
  edgeX = OC_TIMING.EDGE_X,
  lead = 0,
  delayMs = 0,
  growOnly = false,
  shrink = false,
  className,
  renderFace,
}: OcDrumProps) {
  const reduced = prefersReducedMotion();
  const rootRef = useRef<HTMLSpanElement>(null);
  const reelRef = useRef<HTMLSpanElement>(null);
  const faceRefs = useRef(new Map<number, HTMLSpanElement>());
  const [snap, setSnap] = useState<{
    key: string;
    text: string;
    faces: Array<{ id: number; text: string }>;
    target: number;
    base: number;
    instant: boolean;
  }>(() => ({
    key: slotKey,
    text,
    faces: [{ id: 0, text }],
    target: 0,
    base: 0,
    instant: true,
  }));

  if (!reduced && (snap.key !== slotKey || snap.text !== text)) {
    const nextTarget = snap.key === slotKey ? snap.target + 1 : 0;
    const nextFaces =
      snap.key === slotKey
        ? [...snap.faces, { id: nextTarget, text }].filter((f) => f.id >= nextTarget - 2)
        : [{ id: 0, text }];
    setSnap({
      key: slotKey,
      text,
      faces: nextFaces,
      target: nextTarget,
      base: 0,
      instant: snap.key !== slotKey,
    });
  }

  const windowH = lineHeight + 2 * padY;
  const pitch = lineHeight + padY;

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- measures active face width and updates drum DOM width/offset directly
  useLayoutEffect(() => {
    if (reduced) {
      drumStore.delete(slotKey);
      return;
    }
    const mem = drumStore.get(slotKey) ?? {
      faces: snap.faces,
      target: snap.target,
      base: snap.base,
      text: snap.text,
      maxWidth: 0,
    };
    const root = rootRef.current;
    const reel = reelRef.current;
    const activeNode = faceRefs.current.get(snap.target);
    if (root && activeNode) {
      const contentW = text.length === 0 ? 0 : lead + activeNode.scrollWidth;
      const targetW = growOnly ? Math.max(mem.maxWidth, contentW) : contentW;
      mem.maxWidth = growOnly ? targetW : contentW;
      root.style.width = `${targetW > 0 ? targetW + 1 + edgeX : 0}px`;
    }
    if (reel) {
      reel.style.transform = `translate3d(0, ${-((snap.target - snap.base) * pitch)}px, 0)`;
    }
    mem.faces = snap.faces;
    mem.target = snap.target;
    mem.text = snap.text;
    drumStore.set(slotKey, mem);
  }, [slotKey, text, snap, pitch, lead, edgeX, growOnly, reduced]);

  if (reduced) {
    return (
      <span
        className={cn(
          "inline-flex items-center whitespace-nowrap",
          shrink && "min-w-0 shrink overflow-hidden",
          className,
        )}
        style={{ height: lineHeight, paddingInlineStart: text ? lead : 0 }}
      >
        {renderFace ? (
          renderFace(text, true)
        ) : (
          <span className={cn(shrink && "oc-truncate-fade-fit")}>{text}</span>
        )}
      </span>
    );
  }

  const maskV = `linear-gradient(to bottom, transparent 0px, #000 ${padY}px, #000 calc(100% - ${padY}px), transparent 100%)`;
  const maskH =
    shrink && edgeX > 0
      ? `linear-gradient(to right, #000 calc(100% - ${edgeX}px), transparent 100%)`
      : null;

  return (
    <span
      ref={rootRef}
      className={cn("oc-drum", shrink && "min-w-0 shrink", className)}
      data-instant={snap.instant ? "true" : "false"}
      style={{
        height: windowH,
        marginTop: -padY,
        marginBottom: -padY,
        paddingInlineStart: 1,
        marginInlineStart: -1,
        paddingInlineEnd: shrink ? edgeX : 0,
        marginInlineEnd: shrink ? -edgeX : 0,
        WebkitMaskImage: maskH ? `${maskV}, ${maskH}` : maskV,
        maskImage: maskH ? `${maskV}, ${maskH}` : maskV,
        WebkitMaskComposite: maskH ? "source-in" : undefined,
        maskComposite: maskH ? "intersect" : undefined,
      }}
    >
      <span
        ref={reelRef}
        className="oc-drum-reel"
        style={{
          height: windowH,
          transform: `translate3d(0, ${-((snap.target - snap.base) * pitch)}px, 0)`,
          transitionDelay: delayMs > 0 ? `${delayMs}ms` : undefined,
        }}
      >
        {snap.faces.map((face) => {
          const isCurrent = face.id === snap.target;
          const faceY = (face.id - snap.base) * pitch + padY;
          return (
            <span
              key={face.id}
              ref={(node) => {
                if (node) faceRefs.current.set(face.id, node);
                else faceRefs.current.delete(face.id);
              }}
              aria-hidden={!isCurrent || undefined}
              className="oc-drum-face"
              style={{
                top: faceY,
                height: lineHeight,
                paddingInlineStart: lead,
                width: "max-content",
              }}
            >
              {renderFace ? renderFace(face.text, isCurrent) : face.text}
            </span>
          );
        })}
      </span>
    </span>
  );
}
