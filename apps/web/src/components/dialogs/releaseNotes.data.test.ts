import { describe, expect, it } from "vite-plus/test";

import {
  getFallbackReleaseNotes,
  markReleaseNotesSeen,
  normalizeReleaseVersion,
  parseGitHubReleaseNotes,
  shouldShowReleaseNotesForVersion,
} from "./releaseNotes.data";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("releaseNotes.data", () => {
  it("normalizes versions with or without leading v", () => {
    expect(normalizeReleaseVersion("v0.2.7")).toBe("0.2.7");
    expect(normalizeReleaseVersion(" 0.2.8 ")).toBe("0.2.8");
  });

  it("shows release notes once per version and re-triggers on new releases", () => {
    const storage = createMemoryStorage();
    expect(shouldShowReleaseNotesForVersion("0.2.7", storage)).toBe(true);

    markReleaseNotesSeen("v0.2.7", storage);
    expect(shouldShowReleaseNotesForVersion("0.2.7", storage)).toBe(false);

    expect(shouldShowReleaseNotesForVersion("0.2.8", storage)).toBe(true);
    expect(shouldShowReleaseNotesForVersion("0.0.0", storage)).toBe(false);
  });

  it("returns curated notes for 0.2.7 and clean fallback for future versions", () => {
    const current = getFallbackReleaseNotes("0.2.7");
    expect(current.items.length).toBe(3);
    expect(current.changelogUrl).toContain("/releases/tag/v0.2.7");

    const next = getFallbackReleaseNotes("0.2.8");
    expect(next.version).toBe("0.2.8");
    expect(next.items.length).toBeGreaterThan(0);
    expect(next.changelogUrl).toContain("/releases/tag/v0.2.8");

    const latest = getFallbackReleaseNotes("0.2.9");
    expect(latest.version).toBe("0.2.9");
    expect(latest.items.length).toBe(3);
    expect(latest.changelogUrl).toContain("/releases/tag/v0.2.9");
  });

  it("parses GitHub release markdown into summary and up to 3 items", () => {
    const parsed = parseGitHubReleaseNotes(
      "0.2.8",
      [
        "## What's Changed",
        "Faster workspace switching and cleaner diffs.",
        "- **Inline diff polish**: Reduced flicker during rapid file switches.",
        "- Added release notes popup for new versions",
        "- Improved keyboard navigation in menus",
        "- Extra fourth bullet should be truncated",
      ].join("\n"),
      "2026-12-10T12:00:00Z",
      "https://github.com/ianimatethings12-stack/deck-code/releases/tag/v0.2.8",
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.summary).toBe("Faster workspace switching and cleaner diffs.");
    expect(parsed?.items).toEqual([
      {
        title: "Inline diff polish",
        description: "Reduced flicker during rapid file switches.",
      },
      {
        title: "Added release notes popup for new versions",
        description: "",
      },
      {
        title: "Improved keyboard navigation in menus",
        description: "",
      },
    ]);
  });
});
