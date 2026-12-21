import { describe, expect, it } from "vite-plus/test";
import { sanitizeWorkGroupTitle } from "./WorkGroupSummary.ts";

describe("sanitizeWorkGroupTitle", () => {
  it("strips prefixes, quotes, newlines, and trailing punctuation", () => {
    expect(sanitizeWorkGroupTitle('Title: "Adding authentication."\n')).toBe(
      "Adding authentication",
    );
  });

  it("rejects placeholder labels", () => {
    expect(sanitizeWorkGroupTitle("title")).toBeNull();
    expect(sanitizeWorkGroupTitle("Summary")).toBeNull();
    expect(sanitizeWorkGroupTitle("   ")).toBeNull();
  });

  it("clips overly long titles at a word boundary", () => {
    const title = sanitizeWorkGroupTitle(
      "Investigating the authentication session cache invalidation logic across server and web clients",
    );
    expect(title).not.toBeNull();
    expect(title!.length).toBeLessThanOrEqual(64);
    expect(title!.endsWith("…")).toBe(true);
  });
});
