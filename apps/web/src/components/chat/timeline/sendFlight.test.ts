import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  buildSendFlightKeyframes,
  resetSendFlightsForTests,
  shouldRunSendFlight,
} from "./sendFlight";

describe("sendFlight", () => {
  afterEach(() => {
    resetSendFlightsForTests();
  });

  it("starts at the composer rect and lands flush on the bubble rect", () => {
    const source = { left: 120, top: 680, width: 640, height: 48 };
    const target = { left: 460, top: 520, width: 300, height: 44 };
    const frames = buildSendFlightKeyframes(source, target, 10);

    expect(frames).toHaveLength(11);
    expect(frames[0]?.offset).toBe(0);
    expect(frames[0]?.transform).toContain("translate3d(-340.00px, 160.00px, 0)");

    const last = frames[frames.length - 1];
    expect(last?.offset).toBe(1);
    expect(last?.transform).toBe("translate3d(0.00px, 0.00px, 0) scale(1.0000)");
    expect(last?.opacity).toBe(0);
  });

  it("lifts slightly upward mid-flight and reaches full opacity before crossfade", () => {
    const source = { left: 100, top: 600, width: 600, height: 40 };
    const target = { left: 500, top: 600, width: 200, height: 40 };
    const frames = buildSendFlightKeyframes(source, target, 8);
    const mid = frames[4];

    expect(mid?.opacity).toBe(1);
    const match = /translate3d\(([-\d.]+)px, ([-\d.]+)px, 0\)/.exec(String(mid?.transform));
    expect(match).not.toBeNull();
    // Same top Y means the mid-flight offset must be strictly negative (gentle arc lift).
    expect(Number(match?.[2])).toBeLessThan(0);
    expect(Number(match?.[2])).toBeGreaterThanOrEqual(-8);
  });

  it("skips flights for zero-sized or nearly stationary rects", () => {
    expect(
      shouldRunSendFlight(
        { left: 100, top: 100, width: 0, height: 40 },
        { left: 300, top: 200, width: 200, height: 40 },
      ),
    ).toBe(false);
    expect(
      shouldRunSendFlight(
        { left: 100, top: 100, width: 200, height: 40 },
        { left: 101, top: 101, width: 200, height: 40 },
      ),
    ).toBe(false);
    expect(
      shouldRunSendFlight(
        { left: 100, top: 600, width: 600, height: 40 },
        { left: 400, top: 450, width: 300, height: 40 },
      ),
    ).toBe(true);
  });
});
