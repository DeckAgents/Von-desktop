import { describe, expect, it } from "vite-plus/test";
import { groupCommitsForReleaseNotes } from "./releaseNotesDraft.js";

describe("releaseNotesDraft", () => {
  it("groups commits into Features, Fixes, and Other", () => {
    const grouped = groupCommitsForReleaseNotes([
      { hash: "aaa", subject: "feat(web): add release notes draft" },
      { hash: "bbb", subject: "fix: resolve crash on empty tag" },
      { hash: "ccc", subject: "chore: update lockfile" },
    ]);

    expect(grouped.features.map((c) => c.subject)).toEqual(["add release notes draft"]);
    expect(grouped.fixes.map((c) => c.subject)).toEqual(["resolve crash on empty tag"]);
    expect(grouped.other.map((c) => c.subject)).toEqual(["update lockfile"]);
    expect(grouped.markdown).toContain("## Features\n- add release notes draft");
    expect(grouped.markdown).toContain("## Fixes\n- resolve crash on empty tag");
    expect(grouped.markdown).toContain("## Other\n- update lockfile");
  });

  it("handles empty commit list", () => {
    const grouped = groupCommitsForReleaseNotes([]);
    expect(grouped.markdown).toBe("");
  });
});
