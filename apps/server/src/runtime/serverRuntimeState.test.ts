import { describe, expect, it } from "vite-plus/test";

import { isProcessAlive } from "./serverRuntimeState.ts";

describe("isProcessAlive", () => {
  it("reports the current process alive", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it("rejects non-positive, non-integer, and NaN PIDs", () => {
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
    expect(isProcessAlive(1.5)).toBe(false);
    expect(isProcessAlive(Number.NaN)).toBe(false);
  });

  it("reports a nonexistent PID as dead", () => {
    expect(isProcessAlive(999_999_999)).toBe(false);
  });
});
