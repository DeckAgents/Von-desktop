import type { WorkLogPresentationEntry } from "@deckcode/client-runtime/work-log/presentation";
import { describe, expect, it } from "vite-plus/test";
import {
  buildWorkGroupSummaryItems,
  clipAtWordBoundary,
  humanizeShellCommandLabel,
  splitReadEntryPath,
  stripGitWrapperFlags,
  stripWorkspaceRootPrefix,
} from "./workLogPhaseLabel";

function makeEntry(
  id: string,
  overrides: Partial<WorkLogPresentationEntry> = {},
): WorkLogPresentationEntry {
  return {
    id,
    createdAt: "2026-12-21T07:00:00.000Z",
    label: id,
    tone: "tool",
    ...overrides,
  };
}

describe("clipAtWordBoundary", () => {
  it("keeps short strings untouched", () => {
    expect(clipAtWordBoundary("Checking authentication", 40)).toBe("Checking authentication");
  });

  it("clips at a word boundary instead of mid-word", () => {
    const input =
      "Session cache validation logic aggressively invalidates active sessions on transient network errors";
    const clipped = clipAtWordBoundary(input, 45);
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.length).toBeLessThanOrEqual(45);
    expect(clipped).not.toMatch(/aggressiv…$/);
  });
});

describe("stripWorkspaceRootPrefix", () => {
  it("strips Windows workspace roots case-insensitively", () => {
    expect(
      stripWorkspaceRootPrefix(
        "d:/von desktop/apps/server/src/auth/SupabaseAuthService.ts",
        "D:\\Von desktop",
      ),
    ).toBe("apps/server/src/auth/SupabaseAuthService.ts");
  });

  it("strips a leading repo name prefix", () => {
    expect(
      stripWorkspaceRootPrefix(
        "Von desktop/apps/web/src/components/chat/useRightPanelActions.ts",
        "D:\\Von desktop",
      ),
    ).toBe("apps/web/src/components/chat/useRightPanelActions.ts");
  });
});

describe("splitReadEntryPath", () => {
  it("splits read entries into basename, stripped directory, and extra count", () => {
    const entry = makeEntry("r1", {
      label: "Read",
      itemType: "dynamic_tool",
      toolTitle: "Read",
      changedFiles: [
        "Von desktop/apps/server/src/auth/SupabaseAuthService.ts",
        "Von desktop/apps/server/src/auth/SessionStore.ts",
      ],
    });
    expect(splitReadEntryPath(entry, "D:\\Von desktop")).toEqual({
      fileName: "SupabaseAuthService.ts",
      directory: "apps/server/src/auth",
      extraCount: 1,
    });
  });
});

describe("stripGitWrapperFlags & humanizeShellCommandLabel", () => {
  it("strips git safe.directory noise", () => {
    expect(
      stripGitWrapperFlags('git -c "safe.directory=D:/Von desktop" grep -n -E "supabaseAuth|foo"'),
    ).toBe('git grep -n -E "supabaseAuth|foo"');
  });

  it("humanizes noisy git grep commands", () => {
    expect(
      humanizeShellCommandLabel(
        'git -c "safe.directory=D:/Von desktop" grep -n -E "supabaseAuth|SupabaseAuth"',
        true,
      ),
    ).toBe("Searching for “supabaseAuth|SupabaseAuth”");
  });

  it("humanizes test and typecheck commands", () => {
    expect(humanizeShellCommandLabel("pnpm test", true)).toBe("Running tests");
    expect(humanizeShellCommandLabel("pnpm test", false)).toBe("Ran tests");
    expect(humanizeShellCommandLabel("vp lint apps/web", true)).toBe("Checking types & lint");
  });
});

describe("buildWorkGroupSummaryItems", () => {
  it("serializes reads, reasoning, and stripped commands for AI summarization", () => {
    const items = buildWorkGroupSummaryItems(
      [
        makeEntry("1", {
          label: "Read",
          itemType: "dynamic_tool",
          toolTitle: "Read",
          changedFiles: ["Von desktop/apps/server/src/auth/SupabaseAuthService.ts"],
        }),
        makeEntry("2", {
          label: "Thought",
          tone: "thinking",
          itemType: "reasoning",
          detail: "Session cache validation logic invalidates active sessions.",
        }),
        makeEntry("3", {
          label: "grep",
          itemType: "command_execution",
          command: 'git -c "safe.directory=D:/Von desktop" grep -n "supabaseAuth"',
        }),
        makeEntry("4", {
          label: "Edit",
          itemType: "file_change",
          changedFiles: ["Von desktop/apps/server/src/auth/SupabaseAuthService.ts"],
        }),
      ],
      "D:\\Von desktop",
    );
    expect(items).toEqual([
      "Read: apps/server/src/auth/SupabaseAuthService.ts",
      "Thought: Session cache validation logic invalidates active sessions.",
      'Command: git grep -n "supabaseAuth"',
      "Edit: apps/server/src/auth/SupabaseAuthService.ts",
    ]);
  });
});
