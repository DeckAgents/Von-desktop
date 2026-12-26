import { useEffect, useRef, useState } from "react";
import { OC_TIMING, OcSlotStore, prefersReducedMotion } from "./spring";
import { getStreamCommitIntervalMs, recordStreamFrame } from "./streamPerf";

interface DiagramCursorState {
  scannedTo: number;
  checkedTo: number;
  openMark: string | null;
  openLen: number;
  openDiagram: boolean;
  floor: number;
}

interface DripCursorState {
  cursor: number;
  shown: number;
  rate: number;
  arrRate: number;
  lastLen: number;
  lastArrival: number;
  emaBatchDt: number;
  lastTick: number;
  lastCommitMs: number;
  wasBehind: boolean;
  drainStartedAt: number | null;
  drainFrom: number;
  inkingUntil: number | null;
  hadLiveReveal: boolean;
  diagram: DiagramCursorState;
}

const dripStore = new OcSlotStore<DripCursorState>(512);

function emptyDiagramCursor(): DiagramCursorState {
  return {
    scannedTo: 0,
    checkedTo: 0,
    openMark: null,
    openLen: 0,
    openDiagram: false,
    floor: 0,
  };
}

function mayBeMermaidFence(line: string): boolean {
  const afterMark = line
    .replace(/^[`~]+/, "")
    .trim()
    .toLowerCase();
  return afterMark === "mermaid" || afterMark.startsWith("mermaid ");
}

function stepDiagramLine(state: DiagramCursorState, rawLine: string, end: number): void {
  const raw = rawLine.trimEnd();
  const line = state.openMark ? raw.replace(/^[ \t>]+/, "") : raw.trimStart();
  if (line.startsWith("```") || line.startsWith("~~~")) {
    const mark = line[0]!;
    let run = 0;
    while (run < line.length && line[run] === mark) run += 1;
    const rest = line.slice(run);
    if (state.openMark) {
      if (mark === state.openMark && run >= state.openLen && rest.length === 0) {
        if (state.openDiagram) state.floor = end;
        state.openMark = null;
        state.openLen = 0;
        state.openDiagram = false;
      } else if (state.openDiagram) {
        state.floor = end;
      }
    } else if (mark === "~" || !rest.includes("`")) {
      state.openMark = mark;
      state.openLen = run;
      state.openDiagram = mayBeMermaidFence(line);
    }
  } else if (state.openMark && state.openDiagram) {
    state.floor = end;
  }
}

/** Port of OpenCode `snap.rs:116`: commits live Mermaid lines as soon as `\n` lands. */
export function advanceDiagramFloor(
  state: DiagramCursorState,
  text: string,
  limit: number,
): number {
  const capped = Math.min(limit, text.length);
  if (
    state.checkedTo > text.length ||
    (state.scannedTo > 0 && text.charCodeAt(state.scannedTo - 1) !== 10)
  ) {
    Object.assign(state, emptyDiagramCursor());
  }
  if (capped < state.scannedTo) {
    const temp = emptyDiagramCursor();
    return advanceDiagramFloor(temp, text, capped);
  }
  if (capped > state.checkedTo) {
    const relLast = text.lastIndexOf("\n", capped - 1);
    if (relLast < state.checkedTo) {
      state.checkedTo = capped;
    } else {
      const endAll = relLast + 1;
      const chunk = text.slice(state.scannedTo, endAll);
      if (!chunk.includes("```") && !chunk.includes("~~~")) {
        if (state.openMark && state.openDiagram) state.floor = endAll;
      } else {
        let start = 0;
        while (start < chunk.length) {
          const nl = chunk.indexOf("\n", start);
          if (nl === -1) break;
          stepDiagramLine(state, chunk.slice(start, nl), state.scannedTo + nl + 1);
          start = nl + 1;
        }
      }
      state.scannedTo = endAll;
      state.checkedTo = capped;
    }
  }
  if (state.openMark && state.openDiagram) {
    const tail = text.slice(state.scannedTo, capped);
    const afterLead = tail.replace(/^[ \t>]+/, "");
    if (afterLead.startsWith(state.openMark)) {
      const trimmed = afterLead.trimEnd();
      let run = 0;
      while (run < trimmed.length && trimmed[run] === state.openMark) run += 1;
      if (run >= state.openLen && run === trimmed.length && /^[ \t\r]*$/.test(text.slice(capped))) {
        return state.scannedTo + (tail.length - afterLead.length) + trimmed.length;
      }
    }
  }
  return state.floor;
}

/** OpenCode `snap.rs:35` word separator characters. */
export function isWordSep(code: number): boolean {
  return (
    code === 32 ||
    code === 10 ||
    code === 9 ||
    code === 46 ||
    code === 44 ||
    code === 33 ||
    code === 63 ||
    code === 59 ||
    code === 58 ||
    code === 41 ||
    code === 93
  );
}

/** OpenCode `snap.rs:286` bare block marker check to prevent empty heading/list/fence flicker. */
export function isBareBlockPrefix(line: string): boolean {
  if (line.length === 0) return true;
  if (
    line === "-" ||
    line === "*" ||
    line === "+" ||
    line === ">" ||
    line === "|" ||
    line === "---" ||
    line === "***" ||
    line === "___"
  ) {
    return true;
  }
  const stem = line.endsWith(".") || line.endsWith(")") ? line.slice(0, -1) : line;
  if (stem.length > 0 && stem.length <= 4 && /^\d+$/.test(stem)) {
    return true;
  }
  if (/^[#`~]+$/.test(line)) {
    return true;
  }
  if (line.startsWith("|") && /^[|\-: ]+$/.test(line)) {
    return true;
  }
  if ((line.startsWith("```") || line.startsWith("~~~")) && !line.includes(" ")) {
    return true;
  }
  return false;
}

function isAsciiWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function isSeedPrefixByte(code: number): boolean {
  return (
    code === 35 ||
    code === 45 ||
    code === 42 ||
    code === 43 ||
    code === 62 ||
    (code >= 48 && code <= 57) ||
    code === 46 ||
    code === 41
  );
}

function avoidSplitSurrogate(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const prev = text.charCodeAt(index - 1);
  return prev >= 0xd800 && prev <= 0xdbff ? index - 1 : index;
}

/** Trims dangling inline marker tails (`**`, `` ` ``, `~~`) so raw punctuation never pops. */
function trimDanglingInlineMarker(text: string, end: number): number {
  if (end <= 0 || end >= text.length) return end;
  const lineStart = text.lastIndexOf("\n", end - 1) + 1;
  const slice = text.slice(lineStart, end);
  const match = /(?:^|\s)(\*\*|~~|`|__)$/.exec(slice);
  if (!match) return end;
  return avoidSplitSurrogate(text, lineStart + slice.length - match[1]!.length);
}

/**
 * Port of OpenCode `snap.rs:242`: snaps to word boundaries, commits Mermaid lines,
 * holds incomplete table rows below 280 chars, and strips bare block/inline markers.
 */
export function snapMarkdownBoundary(
  text: string,
  target: number,
  allowPartialTable: boolean,
  diagram?: DiagramCursorState,
): number {
  const len = text.length;
  if (target <= 0) return 0;
  if (target >= len && allowPartialTable) return len;

  let end = avoidSplitSurrogate(text, Math.min(target, len));
  const diagramFloor = diagram ? advanceDiagramFloor(diagram, text, end) : 0;

  if (end < len && !isAsciiWhitespace(text.charCodeAt(end))) {
    let w = end;
    for (let steps = 0; steps < 16; steps++) {
      if (w === 0 || isWordSep(text.charCodeAt(w - 1))) break;
      w -= 1;
    }
    if (w > 0 && end - w < 16) {
      end = avoidSplitSurrogate(text, w);
    }
  }

  const lineStartForLink = text.lastIndexOf("\n", end - 1) + 1;
  const openBracket = text.lastIndexOf("[", end - 1);
  if (openBracket >= lineStartForLink) {
    const closeBracket = text.indexOf("]", openBracket);
    if (closeBracket === -1 || closeBracket >= end) {
      end = openBracket;
    } else if (text.charCodeAt(closeBracket + 1) === 40) {
      const closeParen = text.indexOf(")", closeBracket + 2);
      if (closeParen === -1 || closeParen >= end) {
        end = openBracket;
      }
    }
  }

  end = trimDanglingInlineMarker(text, end);

  if (!allowPartialTable && end > 0) {
    const curLs = text.lastIndexOf("\n", end - 1) + 1;
    if (
      text.slice(curLs, end).trimStart().startsWith("|") &&
      end - curLs < OC_TIMING.DRIP_TABLE_LONG_ROW_BYTES
    ) {
      end = curLs > 0 ? curLs - 1 : 0;
    }
  }

  while (end > 0) {
    let trimmedEnd = end;
    while (trimmedEnd > 0) {
      const ch = text.charCodeAt(trimmedEnd - 1);
      if (ch !== 32 && ch !== 9) break;
      trimmedEnd -= 1;
    }
    if (trimmedEnd === 0) return diagramFloor;

    const ls = text.lastIndexOf("\n", trimmedEnd - 1) + 1;
    const lastLine = text.slice(ls, trimmedEnd).trim();
    let drop = isBareBlockPrefix(lastLine);

    if (
      !drop &&
      !allowPartialTable &&
      lastLine.startsWith("|") &&
      lastLine.length < OC_TIMING.DRIP_TABLE_LONG_ROW_BYTES
    ) {
      if (ls === 0) {
        drop = true;
      } else {
        let prevEnd = ls - 1;
        while (prevEnd > 0) {
          const ch = text.charCodeAt(prevEnd - 1);
          if (ch !== 32 && ch !== 9) break;
          prevEnd -= 1;
        }
        const prevLs = prevEnd > 0 ? text.lastIndexOf("\n", prevEnd - 1) + 1 : 0;
        if (!text.slice(prevLs, prevEnd).trim().startsWith("|")) {
          drop = true;
        }
      }
    }

    if (drop) {
      if (ls === 0) return diagramFloor;
      end = ls - 1;
      continue;
    }
    break;
  }

  return Math.max(diagramFloor, avoidSplitSurrogate(text, end));
}

/** Port of OpenCode `snap.rs:41`: earliest offset past `target` advancing revealable output. */
export function nextRevealOffset(
  text: string,
  target: number,
  shown: number,
  allowPartialTable: boolean,
): number {
  const len = text.length;
  if (target >= len) return len;
  let k = target + 1;
  for (let pass = 0; pass < 4; pass++) {
    k = avoidSplitSurrogate(text, Math.min(k, len));
    if (k >= len) return len;
    let sep = -1;
    for (let w = k, steps = 0; w > 0 && steps < 16; w -= 1, steps += 1) {
      if (isWordSep(text.charCodeAt(w - 1))) {
        sep = w;
        break;
      }
    }
    let m = k;
    if (sep >= 0 && sep < k) {
      const cap = Math.min(len, sep + 16);
      while (
        m < cap &&
        !isAsciiWhitespace(text.charCodeAt(m)) &&
        !isWordSep(text.charCodeAt(m - 1))
      ) {
        m += 1;
      }
      m = avoidSplitSurrogate(text, m);
    }
    if (m >= len || snapMarkdownBoundary(text, m, allowPartialTable) > shown) {
      return Math.min(len, m);
    }
    const nl = text.indexOf("\n", m);
    k = (nl === -1 ? len : nl) + 1;
  }
  return Math.min(len, k);
}

/**
 * Port of OpenCode `snap.rs:5`: seeds the first displayable word of a live stream so
 * replies never flash an empty padding box or dump an abrupt 48-char block on frame 1.
 */
export function initialStreamSeed(text: string): number {
  const len = text.length;
  if (len === 0) return 0;
  let i = 0;
  while (i < len && isAsciiWhitespace(text.charCodeAt(i))) i += 1;
  while (i < len && isSeedPrefixByte(text.charCodeAt(i))) i += 1;
  while (i < len && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i += 1;
  const cap = Math.min(len, i + 18);
  while (i < cap && !isAsciiWhitespace(text.charCodeAt(i))) i += 1;
  i = avoidSplitSurrogate(text, i);
  return snapMarkdownBoundary(text, i, false);
}

/**
 * Updates drip pacing when streamed text grows, matching OpenCode `drip.rs:198,288-295`.
 * Resets `lastTick` when waking from idle (`!wasBehind`) so idle gaps match `drip.rs:263`
 * (`stalled = was_behind && (now - last_tick) > 0.25`).
 */
export function recordDripArrival(
  st: Pick<
    DripCursorState,
    | "shown"
    | "rate"
    | "arrRate"
    | "lastLen"
    | "lastArrival"
    | "emaBatchDt"
    | "lastTick"
    | "wasBehind"
    | "drainStartedAt"
    | "inkingUntil"
    | "hadLiveReveal"
  >,
  len: number,
  now: number,
  isStreaming: boolean,
): void {
  const prevLen = st.lastLen;
  if (len <= prevLen) return;
  const wasBehind = st.shown < prevLen;
  st.wasBehind = wasBehind;
  const added = len - prevLen;
  const gap = Math.min(0.35, Math.max(0.016, now - st.lastArrival));
  const instRate = Math.min(2400, Math.max(24, added / gap));
  const w = 1 - Math.exp(-gap / 0.28);
  st.arrRate += (instRate - st.arrRate) * w;
  st.emaBatchDt = st.emaBatchDt * 0.65 + gap * 0.35;
  st.lastArrival = now;
  if (!wasBehind) {
    st.lastTick = now;
  }
  st.lastLen = len;
  st.drainStartedAt = null;
  st.inkingUntil = null;
  if (isStreaming) st.hadLiveReveal = true;
}

/**
 * 1:1 port of OpenCode `drip.rs`: causal leaky-bucket Adaptive Drip with `Inking` tail
 * (`WORD_FADE_S = 0.18s`, `DRAIN = 0.09s`, `STALL_SNAP_SECS = 0.25s`, `TABLE_HOLD = 0.18s`).
 */
export function useAdaptiveDrip(
  text: string,
  isStreaming: boolean,
  streamId: string | undefined,
): { visibleText: string; isDraining: boolean; commitTimeMs: number } {
  const reduced = prefersReducedMotion();
  const key = streamId ?? "";
  const [shownState, setShownState] = useState<{ len: number; commitTimeMs: number }>(() => {
    const initialLen = (() => {
      if (!isStreaming || reduced || !key) return text.length;
      const saved = dripStore.get(key);
      if (saved && saved.lastLen <= text.length) return saved.shown;
      if (text.length > OC_TIMING.DRIP_SEED_MAX_LEN) return text.length;
      return initialStreamSeed(text);
    })();
    return { len: initialLen, commitTimeMs: 0 };
  });
  const shownLen = shownState.len;
  const [inking, setInking] = useState(false);
  const rafRef = useRef<number | null>(null);
  const inkTimerRef = useRef<number | null>(null);
  const textRef = useRef(text);
  const isStreamingRef = useRef(isStreaming);
  const activeKeyRef = useRef(key);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- keeps latest streamed text and streaming flag accessible to the active requestAnimationFrame loop
  useEffect(() => {
    textRef.current = text;
    isStreamingRef.current = isStreaming;
  }, [text, isStreaming]);

  // Cancel active timers only on unmount so rapid token-by-token arrivals (>60 Hz) never
  // cancel and starve the pending rAF frame.
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- cleans up active animation frame and Inking timer on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (inkTimerRef.current !== null) {
        window.clearTimeout(inkTimerRef.current);
        inkTimerRef.current = null;
      }
    };
  }, []);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- steps the causal leaky-bucket reveal cursor on requestAnimationFrame and holds the 180ms Inking tail
  useEffect(() => {
    const cancelAll = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (inkTimerRef.current !== null) {
        window.clearTimeout(inkTimerRef.current);
        inkTimerRef.current = null;
      }
    };

    if (activeKeyRef.current !== key) {
      activeKeyRef.current = key;
      cancelAll();
    }

    if (reduced || !key) {
      cancelAll();
      return;
    }

    const now = performance.now() / 1000;
    const len = text.length;
    let st = dripStore.get(key);

    if (!st || len < st.lastLen) {
      const start =
        !isStreaming || len > OC_TIMING.DRIP_SEED_MAX_LEN ? len : initialStreamSeed(text);
      const initRate = Math.min(420, Math.max(90, len / 0.08));
      st = {
        cursor: start,
        shown: start,
        rate: initRate,
        arrRate: initRate,
        lastLen: len,
        lastArrival: now,
        emaBatchDt: 0.065,
        lastTick: now,
        lastCommitMs: 0,
        wasBehind: false,
        drainStartedAt: null,
        drainFrom: start,
        inkingUntil: null,
        hadLiveReveal: isStreaming && len <= OC_TIMING.DRIP_SEED_MAX_LEN,
        diagram: emptyDiagramCursor(),
      };
      dripStore.set(key, st);
    } else if (len > st.lastLen) {
      recordDripArrival(st, len, now, isStreaming);
    }

    const scheduleInkingTail = (current: DripCursorState, atS: number) => {
      if (!current.hadLiveReveal) {
        setInking(false);
        return;
      }
      const until = current.inkingUntil ?? atS + OC_TIMING.DRIP_WORD_FADE_S;
      current.inkingUntil = until;
      const remainMs = Math.ceil((until - atS) * 1000);
      if (remainMs <= 0) {
        current.inkingUntil = null;
        current.hadLiveReveal = false;
        setInking(false);
        return;
      }
      setInking(true);
      if (inkTimerRef.current !== null) window.clearTimeout(inkTimerRef.current);
      inkTimerRef.current = window.setTimeout(() => {
        inkTimerRef.current = null;
        const latest = dripStore.get(key);
        if (latest) {
          latest.inkingUntil = null;
          latest.hadLiveReveal = false;
        }
        setInking(false);
      }, remainMs);
    };

    if (st.shown >= len) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      st.wasBehind = false;
      if (!isStreaming) scheduleInkingTail(st, now);
      return;
    }

    if (rafRef.current !== null) {
      return;
    }

    const tick = (rafNowMs: number) => {
      const t = rafNowMs / 1000;
      const current = dripStore.get(key);
      const fullText = textRef.current;
      const live = isStreamingRef.current;
      const total = fullText.length;
      if (!current) {
        rafRef.current = null;
        return;
      }

      const dt = Math.min(OC_TIMING.DRIP_MAX_STREAM_DT_S, Math.max(0.004, t - current.lastTick));
      const frameDeltaMs = Math.max(0, (t - current.lastTick) * 1000);
      // Sample frame pacing only while advancing mid-stream so idle gaps never degrade the tier.
      if (current.wasBehind) {
        recordStreamFrame(frameDeltaMs);
      }
      // Exact OpenCode `drip.rs:263`: only stall-snap when already behind and frozen.
      const stalled = current.wasBehind && t - current.lastTick > OC_TIMING.DRIP_STALL_SNAP_S;
      current.lastTick = t;
      current.wasBehind = true;

      let target = total;
      if (live && !stalled) {
        const quietThreshold = current.emaBatchDt * 1.25;
        const dtPost = Math.max(0, Math.min(dt, t - current.lastArrival - quietThreshold));
        if (dtPost > 0) {
          current.arrRate = Math.max(24, current.arrRate * Math.exp(-dtPost / 0.45));
        }
        const backlog = total - current.cursor;
        const tau = Math.min(0.26, Math.max(0.075, current.emaBatchDt * 1.45));
        const cDes = current.arrRate * Math.min(0.14, Math.max(0.025, current.emaBatchDt * 0.65));
        const vTarget =
          backlog >= cDes
            ? current.arrRate + (backlog - cDes) / tau
            : Math.max(18, backlog / tau, current.arrRate * (backlog / Math.max(8, cDes)));
        const smoothTau = vTarget > current.rate ? 0.065 : 0.14;
        const alpha = 1 - Math.exp(-dt / smoothTau);
        current.rate += (vTarget - current.rate) * alpha;
        current.cursor = Math.min(total, current.cursor + current.rate * dt);
        target = Math.floor(current.cursor);
      } else {
        if (current.drainStartedAt === null) {
          current.drainStartedAt = t;
          current.drainFrom = current.shown;
        }
        const progress = Math.min(
          1,
          Math.max(0, (t - current.drainStartedAt) / OC_TIMING.DRIP_DRAIN_S),
        );
        current.cursor = Math.min(
          total,
          Math.max(current.cursor, current.drainFrom + (total - current.drainFrom) * progress),
        );
        target = progress >= 1 ? total : Math.floor(current.cursor);
      }

      const quietRelease =
        !live || t - current.lastArrival >= OC_TIMING.DRIP_TABLE_HOLD_S || stalled;
      const snapped =
        target >= total && quietRelease
          ? total
          : Math.max(
              current.shown,
              snapMarkdownBoundary(fullText, target, quietRelease, current.diagram),
            );

      // Throttle React/WASM markdown commits to match the active performance tier
      // (~31 Hz on fast hardware, ~18 Hz on constrained CPU-only laptops) while keeping
      // the leaky-bucket cursor advancing smoothly every frame and flushing immediately
      // when the stream ends, stalls, or catches up.
      const isFinalCatchUp = !live || stalled || snapped >= total;
      const commitIntervalMs = getStreamCommitIntervalMs();
      const canCommit =
        isFinalCatchUp ||
        current.lastCommitMs === 0 ||
        rafNowMs - current.lastCommitMs >= commitIntervalMs;

      if (snapped !== current.shown && canCommit) {
        current.shown = snapped;
        current.lastCommitMs = rafNowMs;
        setShownState({ len: snapped, commitTimeMs: rafNowMs });
      }

      if (current.shown < total) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        if (!live) scheduleInkingTail(current, t);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [text, isStreaming, key, reduced]);

  if (reduced || !key) {
    return { visibleText: text, isDraining: false, commitTimeMs: 0 };
  }
  const behind = shownLen < text.length;
  if (!isStreaming && !behind && !inking) {
    return { visibleText: text, isDraining: false, commitTimeMs: shownState.commitTimeMs };
  }
  return {
    visibleText: text.slice(0, Math.min(text.length, shownLen)),
    isDraining: behind || inking,
    commitTimeMs: shownState.commitTimeMs,
  };
}
