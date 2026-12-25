import type { Element, Root } from "hast";
import { describe, expect, it } from "vite-plus/test";
import {
  advanceDiagramFloor,
  initialStreamSeed,
  isBareBlockPrefix,
  nextRevealOffset,
  recordDripArrival,
  snapMarkdownBoundary,
} from "./useAdaptiveDrip";
import { OC_SPRINGS, OC_TIMING } from "./spring";
import { OC_STREAM_WORD_CLASS, countProseChars, wrapStreamingWords } from "./streamingWords";

describe("OpenCode live streaming helpers", () => {
  it("seeds the first displayable word instead of a fixed 48-char slice", () => {
    expect(initialStreamSeed("")).toBe(0);
    const seed = initialStreamSeed("Hello world from OpenCode streaming");
    expect("Hello world from OpenCode streaming".slice(0, seed)).toBe("Hello");
    const headingSeed = initialStreamSeed("## Summary of changes");
    expect("## Summary of changes".slice(0, headingSeed)).toBe("## Summary");
  });

  it("identifies bare markdown block prefixes that would flicker mid-stream", () => {
    expect(isBareBlockPrefix("###")).toBe(true);
    expect(isBareBlockPrefix("-")).toBe(true);
    expect(isBareBlockPrefix("1.")).toBe(true);
    expect(isBareBlockPrefix("```")).toBe(true);
    expect(isBareBlockPrefix("| --- | --- |")).toBe(true);
    expect(isBareBlockPrefix("## Title")).toBe(false);
    expect(isBareBlockPrefix("Hello")).toBe(false);
  });

  it("snaps mid-word targets back to clean word boundaries and strips bare trailing markers", () => {
    const sample = "First sentence.\n### ";
    const snapped = snapMarkdownBoundary(sample, sample.length, false);
    expect(sample.slice(0, snapped)).toBe("First sentence.");

    const prose = "Streaming feels super smooth";
    const midWord = snapMarkdownBoundary(prose, 13, false);
    expect(prose.slice(0, midWord)).toBe("Streaming ");

    const table = "Intro line\n| Col A | Col B";
    const held = snapMarkdownBoundary(table, table.length, false);
    expect(table.slice(0, held)).toBe("Intro line");
    const released = snapMarkdownBoundary(table, table.length, true);
    expect(released).toBe(table.length);
  });

  it("wraps only prose words and skips already-settled prefixes and code elements", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [
            { type: "text", value: "Hello world " },
            {
              type: "element",
              tagName: "code",
              properties: {},
              children: [{ type: "text", value: "const x = 1" }],
            },
            { type: "text", value: " done" },
          ],
        },
      ],
    };

    expect(countProseChars(tree)).toBe("Hello world  done".length);
    const wrapped = wrapStreamingWords(tree, "Hello ".length);
    const paragraph = wrapped.children[0] as Element;
    const spans = paragraph.children.filter(
      (child): child is Element => child.type === "element" && child.tagName === "span",
    );
    expect(spans).toHaveLength(3);
    // "Hello" ends at 5 <= 6, so it stays settled (no animation class).
    expect(spans[0]!.properties.className).toBeUndefined();
    // "world" and "done" fade in.
    expect(spans[1]!.properties.className).toEqual([OC_STREAM_WORD_CLASS]);
    expect(spans[2]!.properties.className).toEqual([OC_STREAM_WORD_CLASS]);
    // Code node stays completely untouched.
    const code = paragraph.children.find(
      (child): child is Element => child.type === "element" && child.tagName === "code",
    );
    expect(code?.children[0]).toEqual({ type: "text", value: "const x = 1" });
  });

  it("commits completed Mermaid diagram lines and trims dangling inline markers", () => {
    const mermaid = "Intro\n```mermaid\ngraph TD\nA-->B\n```\nAfter";
    const state = {
      scannedTo: 0,
      checkedTo: 0,
      openMark: null,
      openLen: 0,
      openDiagram: false,
      floor: 0,
    };
    const floor = advanceDiagramFloor(state, mermaid, mermaid.indexOf("A-->B") + 6);
    expect(mermaid.slice(0, floor)).toBe("Intro\n```mermaid\ngraph TD\nA-->B\n");

    const boldTail = "Here is **";
    const trimmed = snapMarkdownBoundary(boldTail, boldTail.length - 1, false);
    expect(boldTail.slice(0, trimmed)).toBe("Here is ");

    const next = nextRevealOffset("alpha beta gamma", 2, 0, false);
    expect(next).toBeGreaterThan(2);
  });

  it("matches OpenCode drip.rs arrival EMA and stall-snap semantics", () => {
    const emptyState = {
      shown: 0,
      rate: 90,
      arrRate: 90,
      lastLen: 0,
      lastArrival: 0,
      emaBatchDt: 0.065,
      lastTick: 0,
      wasBehind: false,
      drainStartedAt: null as number | null,
      inkingUntil: null as number | null,
      hadLiveReveal: true,
    };
    // Exact `drip.rs:288-295`: gap clamped to [0.016, 0.35], inst_rate clamped to [24, 2400].
    recordDripArrival(emptyState, 400, 1.2, true);
    const expectedGap = 0.35;
    const expectedW = 1 - Math.exp(-expectedGap / 0.28);
    const expectedArrRate = 90 + (400 / expectedGap - 90) * expectedW;
    expect(emptyState.wasBehind).toBe(false);
    expect(emptyState.lastTick).toBe(1.2);
    expect(emptyState.lastArrival).toBe(1.2);
    expect(emptyState.arrRate).toBeCloseTo(expectedArrRate, 6);

    // Next chunk arrives after previous chunk finished dripping: resets lastTick (no false stall).
    const idleWake = { ...emptyState, shown: 400, lastLen: 400, lastTick: 1.5, lastArrival: 1.2 };
    recordDripArrival(idleWake, 700, 2.3, true);
    expect(idleWake.wasBehind).toBe(false);
    expect(idleWake.lastTick).toBe(2.3);

    // Arrival while already mid-drip preserves lastTick so real freezes still stall-snap.
    const midDrip = { ...emptyState, shown: 100, lastLen: 400, lastTick: 1.5, lastArrival: 1.4 };
    recordDripArrival(midDrip, 460, 1.9, true);
    expect(midDrip.wasBehind).toBe(true);
    expect(midDrip.lastTick).toBe(1.5);

    // Exact 1:1 OpenCode constants (`experiments.rs:12,17`, `knobs.rs:52,62`, `drip.rs:191`).
    expect(OC_TIMING.DRIP_WORD_FADE_S).toBe(0.18);
    expect(OC_TIMING.STREAM_FEATHER_PX).toBe(14);
    expect(OC_TIMING.COMPOSER_FADE_PX).toBe(20);
    expect(OC_TIMING.DRIP_SEED_MAX_LEN).toBe(256);
    expect(OC_SPRINGS.ROW_GROWTH).toEqual({ duration: 0.32, bounce: 0 });
  });
});
