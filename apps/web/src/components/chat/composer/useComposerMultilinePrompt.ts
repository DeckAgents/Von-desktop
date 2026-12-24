import { useState } from "react";
import { observeResize } from "../../../lib/observeResize";

// Reserve space for the leading (+) and trailing (mic + send) pill controls so
// expanding from single-line to full-width doesn't immediately unwrap and oscillate back.
const PILL_CONTROLS_RESERVE_PX = 128;

function measureComposerMultilinePrompt(
  body: HTMLElement,
  currentlyMultiline: boolean,
): boolean | null {
  const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  if (!editor || editor.clientWidth === 0) return null;
  if ((editor.textContent ?? "").length === 0 && editor.children.length <= 1) {
    return false;
  }

  const bodyStyle = getComputedStyle(body);
  const expandedWidth =
    body.clientWidth -
    Number.parseFloat(bodyStyle.paddingLeft) -
    Number.parseFloat(bodyStyle.paddingRight);
  const lineHeight = Number.parseFloat(getComputedStyle(editor).lineHeight);
  const range = document.createRange();
  range.selectNodeContents(editor);
  const bounds = range.getBoundingClientRect();

  // Require ~1.4x lineHeight (or multiple blocks) so subpixel rounding never traps 1 line in expanded mode.
  if (editor.children.length > 1 || bounds.height > lineHeight * 1.4) return true;
  if (!currentlyMultiline) return bounds.width > expandedWidth + 1;
  return bounds.width > Math.max(0, expandedWidth - PILL_CONTROLS_RESERVE_PX);
}

/** Whether the prompt wraps, and the ref callback that measures it on the composer body. */
export function useComposerMultilinePrompt(): readonly [
  boolean,
  (body: HTMLElement | null) => (() => void) | undefined,
] {
  const [isMultiline, setIsMultiline] = useState(false);
  const observeBody = (body: HTMLElement | null) => {
    if (!body) return;
    // Measuring reads layout, so one measurement per frame runs after all of the frame's DOM
    // writes instead of forcing a layout after each mutation.
    let frame: number | null = null;
    const measure = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        setIsMultiline((prev) => {
          const next = measureComposerMultilinePrompt(body, prev);
          return next ?? prev;
        });
      });
    };
    measure();
    const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
    const stopObserving = observeResize(editor ? [body, editor] : body, measure);
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(body, { childList: true, characterData: true, subtree: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      stopObserving();
      mutationObserver.disconnect();
    };
  };
  return [isMultiline, observeBody] as const;
}
