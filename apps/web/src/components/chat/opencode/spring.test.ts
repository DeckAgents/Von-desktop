import { describe, expect, it } from "vite-plus/test";
import { OC_SPRINGS, OC_TIMING, OcSlotStore, OcSpring, ocGlowIntensity } from "./spring";

describe("OcSpring", () => {
  it("converges monotonically with zero overshoot when critically damped", () => {
    const spring = new OcSpring(0, OC_SPRINGS.FOLD);
    spring.set(100);
    let prev = 0;
    for (let i = 0; i < 40; i++) {
      const next = spring.step(1 / 60);
      expect(next).toBeGreaterThanOrEqual(prev);
      expect(next).toBeLessThanOrEqual(100);
      prev = next;
    }
    expect(spring.value).toBeCloseTo(100, 1);
  });

  it("matches OpenCode timing constants", () => {
    expect(OC_SPRINGS.ROLL.duration).toBe(0.36);
    expect(OC_SPRINGS.FOLD.duration).toBe(0.2);
    expect(OC_TIMING.HANDOFF_OUT_MS + OC_TIMING.HANDOFF_IN_MS).toBe(230);
    expect(OC_TIMING.STATUS_SETTLE_MS).toBe(250);
    expect(OC_TIMING.STATUS_DWELL_MS).toBe(500);
    expect(OC_TIMING.SHIMMER_SPEED_PX_S).toBe(145);
    expect(OC_TIMING.SHIMMER_WAITING_SPEED_PX_S).toBe(190);
    expect(OC_TIMING.FOLD_TRAVEL_CAP_PX).toBe(1000);
  });

  it("evicts oldest entries when slot store exceeds cap", () => {
    const store = new OcSlotStore<number>(4);
    store.set("a", 1);
    store.set("b", 2);
    store.set("c", 3);
    store.set("d", 4);
    // Touch "a" so it becomes most-recent.
    expect(store.get("a")).toBe(1);
    store.set("e", 5);
    expect(store.get("a")).toBe(1);
    expect(store.get("b")).toBeUndefined();
    expect(store.get("e")).toBe(5);
  });

  it("evaluates ocGlowIntensity curve matching knobs.rs", () => {
    expect(ocGlowIntensity(0)).toBe(0);
    expect(ocGlowIntensity(0.07)).toBeCloseTo(1, 3);
    expect(ocGlowIntensity(0.18)).toBeGreaterThan(0.45);
    expect(ocGlowIntensity(0.18)).toBeLessThan(0.65);
    expect(ocGlowIntensity(0.7)).toBeGreaterThan(0);
    expect(ocGlowIntensity(0.7)).toBeLessThan(0.1);
    expect(ocGlowIntensity(0.9)).toBe(0);
    expect(ocGlowIntensity(1.2)).toBe(0);
  });
});
