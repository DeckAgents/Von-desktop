import type { ReviewRiskLabel, ReviewTestsStatus } from "@von/contracts";

export const DEFAULT_LARGE_CHANGE_LINES = 400;

const SENSITIVE_PATH_PATTERN =
  /(?:^|\/)(?:auth|login|oauth|session|billing|payment|stripe|checkout|migrations?|infra|terraform|k8s|docker|package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|\.env)/i;

const SECRET_DIFF_PATTERN =
  /(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{30,}|-----BEGIN (?:RSA|EC|OPENSSH) PRIVATE KEY-----|AWS_SECRET_ACCESS_KEY\s*=)/;

export interface RiskScoringInput {
  readonly changedPaths: ReadonlyArray<string>;
  readonly additions: number;
  readonly deletions: number;
  readonly largeChangeThreshold?: number | undefined;
  readonly testsStatus: ReviewTestsStatus;
  readonly mergeConflictLikely?: boolean | undefined;
  readonly diffPatch?: string | undefined;
}

export function computeReviewRiskLabels(input: RiskScoringInput): ReadonlyArray<ReviewRiskLabel> {
  const labels: Array<ReviewRiskLabel> = [];
  const threshold = input.largeChangeThreshold ?? DEFAULT_LARGE_CHANGE_LINES;

  if (input.changedPaths.some((filePath) => SENSITIVE_PATH_PATTERN.test(filePath))) {
    labels.push({
      kind: "sensitive_files",
      label: "Touches auth, payments, migrations, infrastructure, or dependencies",
      explanation:
        "Modified paths include authentication, billing, migrations, infra, or package manifests.",
    });
  }

  if (input.additions + input.deletions >= threshold) {
    labels.push({
      kind: "large_change",
      label: "Large change",
      explanation: `Changed ${input.additions + input.deletions} lines (threshold ${threshold}).`,
    });
  }

  if (input.testsStatus === "not_run" || input.testsStatus === "failed") {
    labels.push({
      kind: "tests_missing_or_failed",
      label: "No tests run or tests failed",
      explanation:
        input.testsStatus === "failed"
          ? "One or more test checks failed."
          : "No test run was recorded for this change.",
    });
  }

  if (input.mergeConflictLikely) {
    labels.push({
      kind: "merge_conflict_likely",
      label: "Merge conflict likely",
      explanation: "The worktree or branch has conflicts or diverged from its base.",
    });
  }

  if (input.diffPatch && SECRET_DIFF_PATTERN.test(input.diffPatch)) {
    labels.push({
      kind: "possible_secret",
      label: "Possible secret in the diff",
      explanation: "A pattern matching an API key, token, or private key appeared in the diff.",
    });
  }

  return labels;
}
