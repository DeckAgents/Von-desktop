import { useEffect, useRef } from "react";

let sharedMirror: HTMLSpanElement | null = null;

function getMirror(): HTMLSpanElement {
  if (sharedMirror && document.body.contains(sharedMirror)) {
    return sharedMirror;
  }
  const el = document.createElement("span");
  el.className = "von-caret-mirror";
  el.setAttribute("aria-hidden", "true");
  document.body.appendChild(el);
  sharedMirror = el;
  return el;
}

function measureCaretX(input: HTMLInputElement, pos: number): number {
  const mirror = getMirror();
  const cs = getComputedStyle(input);
  mirror.style.fontFamily = cs.fontFamily;
  mirror.style.fontSize = cs.fontSize;
  mirror.style.fontWeight = cs.fontWeight;
  mirror.style.fontStyle = cs.fontStyle;
  mirror.style.fontStretch = cs.fontStretch;
  mirror.style.fontOpticalSizing = cs.fontOpticalSizing;
  mirror.style.fontVariationSettings = cs.fontVariationSettings;
  mirror.style.letterSpacing = cs.letterSpacing;
  mirror.style.wordSpacing = cs.wordSpacing;
  mirror.style.textTransform = cs.textTransform;
  mirror.style.textRendering = cs.textRendering;
  mirror.style.fontFeatureSettings = cs.fontFeatureSettings;
  mirror.style.fontKerning = cs.fontKerning;

  const borderLeft = Number.parseFloat(cs.borderLeftWidth) || 0;
  const borderRight = Number.parseFloat(cs.borderRightWidth) || 0;
  const padLeft = Number.parseFloat(cs.paddingLeft) || 0;
  const padRight = Number.parseFloat(cs.paddingRight) || 0;

  // Use offsetWidth (untransformed border-box) so Chromium's <input>.clientWidth
  // quirk never double-subtracts padding on centered or left-aligned inputs.
  const contentWidth = Math.max(
    0,
    input.offsetWidth - borderLeft - borderRight - padLeft - padRight,
  );
  const originX = input.offsetLeft + borderLeft + padLeft;
  const minX = originX;
  const maxX = originX + contentWidth;

  const raw = input.value.slice(0, pos);
  mirror.textContent = input.type === "password" ? "\u2022".repeat(raw.length) : raw;
  const textBeforeWidth = mirror.getBoundingClientRect().width;

  if (cs.textAlign === "center") {
    const fullText = input.type === "password" ? "\u2022".repeat(input.value.length) : input.value;
    if (!fullText) {
      return originX + contentWidth * 0.5;
    }
    mirror.textContent = fullText;
    const fullWidth = mirror.getBoundingClientRect().width;
    if (fullWidth < contentWidth) {
      const startX = originX + (contentWidth - fullWidth) * 0.5;
      return Math.max(minX, Math.min(maxX, startX + textBeforeWidth));
    }
  }

  return Math.max(minX, Math.min(maxX, originX + textBeforeWidth - input.scrollLeft));
}

export function useSmoothCaret(deps: readonly unknown[] = []) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const caretRef = useRef<HTMLSpanElement | null>(null);
  const updateRef = useRef<((isTyping?: boolean) => void) | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- tracks native input selection/caret coordinates into an imperatively positioned overlay caret element.
  useEffect(() => {
    const input = inputRef.current;
    const caret = caretRef.current;
    if (!input || !caret) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) return;

    let lastX: number | null = null;
    let typingTimer: number | null = null;

    const update = (isTyping = false) => {
      if (document.activeElement !== input || input.disabled) {
        caret.classList.remove("visible", "typing");
        return;
      }
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      caret.classList.toggle("invalid", input.getAttribute("aria-invalid") === "true");

      if (start !== end) {
        caret.classList.remove("visible", "typing");
        return;
      }

      const x = measureCaretX(input, start);
      const snap = lastX === null;
      if (snap) {
        caret.style.transition =
          "opacity 110ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms cubic-bezier(0.22, 1, 0.36, 1)";
      }
      caret.style.transform = `translate3d(${x.toFixed(2)}px, -50%, 0)`;
      if (snap) {
        void caret.offsetWidth;
        caret.style.transition = "";
      }
      lastX = x;

      caret.classList.add("visible");
      if (isTyping) {
        caret.classList.add("typing");
        if (typingTimer !== null) window.clearTimeout(typingTimer);
        typingTimer = window.setTimeout(() => {
          caret.classList.remove("typing");
        }, 480);
      }
    };

    updateRef.current = update;

    const onFocus = () => {
      lastX = null;
      requestAnimationFrame(() => update(false));
    };
    const onBlur = () => {
      caret.classList.remove("visible", "typing");
      if (typingTimer !== null) window.clearTimeout(typingTimer);
    };
    const onInput = () => update(true);
    const onKeyUp = () => update(false);
    const onKeyDown = () => requestAnimationFrame(() => update(true));
    const onClick = () => requestAnimationFrame(() => update(false));
    const onSelect = () => update(false);
    const onScroll = () => update(false);
    const onSelectionChange = () => {
      if (document.activeElement === input) update(false);
    };
    const onResize = () => {
      if (document.activeElement === input) update(false);
    };

    input.addEventListener("focus", onFocus);
    input.addEventListener("blur", onBlur);
    input.addEventListener("input", onInput);
    input.addEventListener("keyup", onKeyUp);
    input.addEventListener("keydown", onKeyDown);
    input.addEventListener("click", onClick);
    input.addEventListener("mouseup", onClick);
    input.addEventListener("select", onSelect);
    input.addEventListener("scroll", onScroll);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("resize", onResize);

    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (document.activeElement === input) update(false);
      });
    }

    if (document.activeElement === input) {
      requestAnimationFrame(() => update(false));
    }

    return () => {
      updateRef.current = null;
      if (typingTimer !== null) window.clearTimeout(typingTimer);
      input.removeEventListener("focus", onFocus);
      input.removeEventListener("blur", onBlur);
      input.removeEventListener("input", onInput);
      input.removeEventListener("keyup", onKeyUp);
      input.removeEventListener("keydown", onKeyDown);
      input.removeEventListener("click", onClick);
      input.removeEventListener("mouseup", onClick);
      input.removeEventListener("select", onSelect);
      input.removeEventListener("scroll", onScroll);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- re-syncs the caret overlay after controlled value or input-type updates.
  useEffect(() => {
    const input = inputRef.current;
    if (input && document.activeElement === input) {
      requestAnimationFrame(() => updateRef.current?.(false));
    }
  }, deps);

  return { inputRef, caretRef };
}
