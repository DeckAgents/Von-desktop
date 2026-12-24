import type { PullRequestChangeBreakdown } from "@von/contracts";
import { summarizeChangedFiles } from "@von/shared/changedFileKind";
import type { ProviderFileStats } from "@von/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
