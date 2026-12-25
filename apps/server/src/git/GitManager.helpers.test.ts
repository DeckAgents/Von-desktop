import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  matchesBranchHeadContext,
  parseRepositoryNameWithOwnerFromRemoteUrl,
} from "./GitManager.ts";

describe("GitManager pure helpers", () => {
  it("parses repository owner/name from HTTPS and SSH remotes", () => {
    expect(parseRepositoryNameWithOwnerFromRemoteUrl("https://github.com/acme/repo.git")).toBe(
      "acme/repo",
    );
    expect(parseRepositoryNameWithOwnerFromRemoteUrl("git@github.com:acme/repo.git")).toBe(
      "acme/repo",
    );
    expect(parseRepositoryNameWithOwnerFromRemoteUrl("   ")).toBeNull();
  });

  it("matches PR head context case-insensitively across repo and owner checks", () => {
    const basePr = {
      number: 1,
      title: "Fix",
      url: "https://github.com/acme/repo/pull/1",
      baseRefName: "main",
      headRefName: "feat/x",
      state: "open" as const,
      updatedAt: Option.none(),
    };

    expect(
      matchesBranchHeadContext(
        {
          ...basePr,
          headRepositoryNameWithOwner: "Acme/Repo",
          headRepositoryOwnerLogin: "Acme",
          isCrossRepository: false,
        },
        {
          headBranch: "feat/x",
          headRepositoryNameWithOwner: "acme/repo",
          headRepositoryOwnerLogin: "acme",
          isCrossRepository: false,
        },
      ),
    ).toBe(true);

    expect(
      matchesBranchHeadContext(
        {
          ...basePr,
          headRepositoryNameWithOwner: "other/repo",
          headRepositoryOwnerLogin: "other",
          isCrossRepository: true,
        },
        {
          headBranch: "feat/x",
          headRepositoryNameWithOwner: "acme/repo",
          headRepositoryOwnerLogin: "acme",
          isCrossRepository: true,
        },
      ),
    ).toBe(false);

    expect(
      matchesBranchHeadContext(
        { ...basePr, isCrossRepository: false },
        {
          headBranch: "feat/x",
          headRepositoryNameWithOwner: "acme/repo",
          headRepositoryOwnerLogin: "acme",
          isCrossRepository: true,
        },
      ),
    ).toBe(false);

    expect(
      matchesBranchHeadContext(
        { ...basePr, headRefName: "other-branch" },
        {
          headBranch: "feat/x",
          headRepositoryNameWithOwner: null,
          headRepositoryOwnerLogin: null,
          isCrossRepository: false,
        },
      ),
    ).toBe(false);
  });
});
