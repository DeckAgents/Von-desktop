import { describe, expect, it } from "vite-plus/test";
import { deriveSmartWorkTitle } from "./workGroupTitle";

describe("deriveSmartWorkTitle", () => {
  it("caps bold reasoning headings to 4 words max", () => {
    const title = deriveSmartWorkTitle(
      [
        {
          id: "r1",
          itemType: "reasoning",
          detail: "**Fixing the auth redirect inside middleware**\nMore details here.",
        } as never,
      ],
      "live",
    );
    expect(title).toBe("Fixing the auth redirect");
    expect(title!.split(" ").length).toBeLessThanOrEqual(4);
  });

  it("extracts short 2-4 word gerund phrases from plain reasoning lines", () => {
    const title = deriveSmartWorkTitle(
      [
        {
          id: "r2",
          itemType: "reasoning",
          detail: "Let me check the auth middleware to see why cookies drop.",
        } as never,
      ],
      "live",
    );
    expect(title).toBe("Checking auth middleware");
    expect(title!.split(" ").length).toBeLessThanOrEqual(4);
  });

  it("formats web search queries within 4 words", () => {
    const entries = [
      {
        id: "w1",
        projectedItem: {
          item: { type: "web_search", patterns: ["today's sports news updates"] },
        },
      } as never,
    ];
    expect(deriveSmartWorkTitle(entries, "live")).toBe("Searching today's sports news");
    expect(deriveSmartWorkTitle(entries, "done")).toBe("Searched today's sports news");
  });

  it("summarizes edited files and commands crisply", () => {
    const single = deriveSmartWorkTitle(
      [
        {
          id: "f1",
          projectedItem: {
            item: { type: "file_change", fileName: "apps/web/src/ChatComposer.tsx" },
          },
        } as never,
      ],
      "done",
    );
    expect(single).toBe("Edited ChatComposer.tsx");

    const multi = deriveSmartWorkTitle(
      [
        {
          id: "f1",
          projectedItem: {
            item: { type: "file_change", fileName: "apps/web/src/ChatComposer.tsx" },
          },
        } as never,
        {
          id: "f2",
          projectedItem: {
            item: { type: "file_change", fileName: "apps/web/src/ComposerSurface.tsx" },
          },
        } as never,
      ],
      "done",
    );
    expect(multi).toBe("Edited 2 files");

    const cmd = deriveSmartWorkTitle(
      [
        {
          id: "c1",
          projectedItem: {
            item: { type: "command_execution", input: "pnpm --filter @von/web build" },
          },
        } as never,
      ],
      "live",
    );
    expect(cmd).toBe("Running build");
  });
});
