import { useEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";
import { prefersReducedMotion } from "../chat/opencode/spring";

const MAX_EDITOR_HEIGHT_PX = 180;
const HEIGHT_TRANSITION = "height 200ms cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * Drives a single monotonic CSS height transition on the composer editor wrapper
 * for every line wrap (1→2, 2→3, 3→4, paste, delete) — zero JS rAF jitter, zero rubber-band.
 */
export function useSmoothEditorHeight() {
  const wrapperRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- keeps explicit pixel height synced to contenteditable scrollHeight for native CSS transitions
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    let initialized = false;
    let lastHeight = 0;
    let currentEditor: HTMLElement | null = null;

    const updateScrollChrome = (el: HTMLElement, rawHeight: number) => {
      const overflowing = rawHeight > MAX_EDITOR_HEIGHT_PX + 2;
      el.style.overflowY = overflowing ? "auto" : "hidden";
      if (!overflowing) {
        el.classList.remove(
          "oc-composer-editor-fade-top",
          "oc-composer-editor-fade-bottom",
          "oc-composer-editor-fade-both",
        );
        return;
      }
      const atTop = el.scrollTop <= 1;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      el.classList.toggle("oc-composer-editor-fade-top", !atTop && atBottom);
      el.classList.toggle("oc-composer-editor-fade-bottom", atTop && !atBottom);
      el.classList.toggle("oc-composer-editor-fade-both", !atTop && !atBottom);
    };

    const sync = (el: HTMLElement) => {
      const raw = el.scrollHeight;
      if (raw <= 0) return;
      const cs = getComputedStyle(el);
      const verticalMargin =
        (Number.parseFloat(cs.marginTop) || 0) + (Number.parseFloat(cs.marginBottom) || 0);
      const nextHeight = Math.max(0, Math.min(MAX_EDITOR_HEIGHT_PX, raw) + verticalMargin);
      updateScrollChrome(el, raw);

      if (!initialized || prefersReducedMotion()) {
        initialized = true;
        lastHeight = nextHeight;
        wrapper.style.transition = "none";
        wrapper.style.height = `${nextHeight}px`;
        wrapper.style.overflow = "clip";
        // Commit initial height before enabling transitions.
        void wrapper.offsetHeight;
        wrapper.style.transition = prefersReducedMotion() ? "none" : HEIGHT_TRANSITION;
        return;
      }

      if (Math.abs(nextHeight - lastHeight) < 1) return;
      lastHeight = nextHeight;
      wrapper.style.height = `${nextHeight}px`;
    };

    let unobserveResize: (() => void) | null = null;
    let contentObserver: MutationObserver | null = null;

    const onScroll = () => {
      if (currentEditor) updateScrollChrome(currentEditor, currentEditor.scrollHeight);
    };

    const onContentChange = () => {
      if (currentEditor) sync(currentEditor);
    };

    const attachEditor = () => {
      const next = wrapper.querySelector<HTMLElement>('[data-testid="composer-editor"]');
      if (next === currentEditor) return;
      if (currentEditor) {
        unobserveResize?.();
        unobserveResize = null;
        contentObserver?.disconnect();
        contentObserver = null;
        currentEditor.removeEventListener("scroll", onScroll);
        currentEditor.removeEventListener("input", onContentChange);
      }
      currentEditor = next;
      if (currentEditor) {
        const observed = currentEditor;
        initialized = false;
        sync(observed);
        observed.addEventListener("scroll", onScroll, { passive: true });
        observed.addEventListener("input", onContentChange, { passive: true });
        contentObserver = new MutationObserver(onContentChange);
        contentObserver.observe(observed, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        unobserveResize = observeResize(observed, () => sync(observed));
      }
    };

    attachEditor();
    const mountObserver = new MutationObserver(attachEditor);
    mountObserver.observe(wrapper, { childList: true, subtree: true });

    return () => {
      unobserveResize?.();
      contentObserver?.disconnect();
      mountObserver.disconnect();
      if (currentEditor) {
        currentEditor.removeEventListener("scroll", onScroll);
        currentEditor.removeEventListener("input", onContentChange);
      }
      wrapper.style.transition = "";
      wrapper.style.height = "";
      wrapper.style.overflow = "";
    };
  }, []);

  return wrapperRef;
}
