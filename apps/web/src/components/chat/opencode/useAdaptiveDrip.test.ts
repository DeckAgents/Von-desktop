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
import {
  OC_STREAM_WORD_CLASS,
  OC_STREAM_WORD_DATA_PROP,
  type WordBirthEntry,
  countProseChars,
  pruneWordBirths,
  wrapStreamingWords,
} from "./streamingWords";
import {
  splitMarkdownBlocks,
  splitMarkdownBlocksIncremental,
} from "../markdown/markdownStreamBlocks";
import {
  getStreamCommitIntervalMs,
  getStreamPerfTier,
  recordStreamFrame,
  resetStreamPerfForTests,
} from "./streamPerf";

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

  it("folds settled words into plain text and preserves active fade keys without re-fading", () => {
    const settledParagraph: Element = {
      type: "element",
      tagName: "p",
      properties: {},
      children: [{ type: "text", value: "Already settled paragraph." }],
    };
    const activeParagraph: Element = {
      type: "element",
      tagName: "p",
      properties: {},
      children: [{ type: "text", value: "Hello world foo" }],
    };
    const tree: Root = { type: "root", children: [settledParagraph, activeParagraph] };
    const births = new Map<number, WordBirthEntry>();
    const settledOffset = "Already settled paragraph.".length;

    // Render 1 at t=1000: "Hello" and "world" arrive and get offset-keyed fading spans.
    const r1 = wrapStreamingWords(
      {
        type: "root",
        children: [
          settledParagraph,
          {
            type: "element",
            tagName: "p",
            properties: {},
            children: [{ type: "text", value: "Hello world" }],
          },
        ],
      },
      settledOffset,
      { omitSettledSpans: true, wordBirths: births, nowMs: 1000, settleAgeMs: 260 },
    );
    // Completely settled paragraph keeps exact node identity (zero cloning).
    expect(r1.children[0]).toBe(settledParagraph);
    const p1 = r1.children[1] as Element;
    const spans1 = p1.children.filter((c): c is Element => c.type === "element");
    expect(spans1).toHaveLength(2);
    expect(spans1[0]!.properties[OC_STREAM_WORD_DATA_PROP]).toBe(String(settledOffset));
    expect(spans1[1]!.properties[OC_STREAM_WORD_DATA_PROP]).toBe(String(settledOffset + 6));

    // Render 2 at t=1150: "foo" arrives while "Hello" and "world" are still mid-fade.
    const settled2 = pruneWordBirths(births, 1150, 260, settledOffset);
    expect(settled2).toBe(settledOffset);
    const r2 = wrapStreamingWords(tree, settled2, {
      omitSettledSpans: true,
      wordBirths: births,
      nowMs: 1150,
      settleAgeMs: 260,
    });
    const spans2 = (r2.children[1] as Element).children.filter(
      (c): c is Element => c.type === "element",
    );
    expect(spans2).toHaveLength(3);

    // Render 3 at t=1300: "Hello" and "world" expired, only "foo" stays fading.
    const settled3 = pruneWordBirths(births, 1300, 260, settled2);
    expect(settled3).toBe(settledOffset + "Hello world".length);
    const r3 = wrapStreamingWords(tree, settled3, {
      omitSettledSpans: true,
      wordBirths: births,
      nowMs: 1300,
      settleAgeMs: 260,
    });
    expect(r3.children[0]).toBe(settledParagraph);
    const p3 = r3.children[1] as Element;
    expect(p3.children[0]).toEqual({ type: "text", value: "Hello world " });
    const spans3 = p3.children.filter((c): c is Element => c.type === "element");
    expect(spans3).toHaveLength(1);
    expect(spans3[0]!.properties[OC_STREAM_WORD_DATA_PROP]).toBe(String(settledOffset + 12));
    expect(spans3[0]!.properties.className).toEqual([OC_STREAM_WORD_CLASS]);

    // Render 4 at t=1500: "foo" also expired; full tree returns identical reference.
    const settled4 = pruneWordBirths(births, 1500, 260, settled3);
    expect(settled4).toBe(settledOffset + "Hello world foo".length);
    expect(births.size).toBe(0);
    const r4 = wrapStreamingWords(tree, settled4, {
      omitSettledSpans: true,
      wordBirths: births,
      nowMs: 1500,
      settleAgeMs: 260,
    });
    expect(r4).toBe(tree);
  });

  it("incrementally splits growing markdown and falls back on document-wide delimiters", () => {
    const step1 = "First paragraph.\n\nSecond paragraph";
    const blocks1 = splitMarkdownBlocks(step1);
    expect(blocks1).toEqual(["First paragraph.\n\n", "Second paragraph"]);

    const step2 = `${step1} keeps growing.\n\nThird`;
    const blocks2 = splitMarkdownBlocksIncremental(step2, step1, blocks1);
    expect(blocks2).toEqual(splitMarkdownBlocks(step2));
    // Reuses the closed prefix block unchanged.
    expect(blocks2?.[0]).toBe(blocks1?.[0]);

    // Cross-chunk display math delimiter falls back cleanly to full split.
    const math1 = "First paragraph.\n\n$";
    const mathBlocks1 = splitMarkdownBlocks(math1);
    const math2 = `${math1}$\nx^2\n$$`;
    expect(splitMarkdownBlocks(math2)).toBeNull();
    expect(splitMarkdownBlocksIncremental(math2, math1, mathBlocks1)).toBeNull();
  });

  it("adapts streaming commit tier on sustained slow frames and ignores tab-switch spikes", () => {
    resetStreamPerfForTests("full");
    expect(getStreamPerfTier()).toBe("full");
    expect(getStreamCommitIntervalMs()).toBe(32);

    // Tab-switch spike (> 250ms) is ignored.
    for (let i = 0; i < 12; i++) recordStreamFrame(500);
    expect(getStreamPerfTier()).toBe("full");

    // Sustained slow frames degrade cleanly.
    for (let i = 0; i < 20; i++) recordStreamFrame(35);
    expect(getStreamPerfTier()).toBe("constrained");
    expect(getStreamCommitIntervalMs()).toBe(56);

    // Sustained fast frames recover cleanly.
    for (let i = 0; i < 40; i++) recordStreamFrame(10);
    expect(getStreamPerfTier()).toBe("full");
    expect(getStreamCommitIntervalMs()).toBe(32);

    resetStreamPerfForTests(null);
  });
});
