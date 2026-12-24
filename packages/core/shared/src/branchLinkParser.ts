export interface ParsedBranchIssueRefs {
  /** Tracker-style keys such as `ABC-123` or `ENG-42`. */
  readonly trackerKeys: ReadonlyArray<string>;
  /** Numeric issue IDs such as `123` from `fix/123-title` or `feat/123`. */
  readonly numericIds: ReadonlyArray<string>;
  /** Combined unique issue identifiers (trackerKeys first, then `#numericId`). */
  readonly allKeys: ReadonlyArray<string>;
}

const TRACKER_KEY_RE = /(?:^|\/|-)([A-Z]{2,10}-\d{1,6})(?=$|\/|-|_)/g;
const NUMERIC_PREFIX_RE = /^(?:[a-z]+\/)?(?:#|gh-)?(\d{1,6})(?=$|[-_/])/i;

/**
 * Parse issue keys and numeric IDs from Git branch names like
 * `fix/123-title`, `feat/ABC-123`, or `ABC-123-some-task`.
 * Ignores version tags like `release/v1.2.3` or plain branches like `main`.
 */
export function parseBranchIssueRefs(branchName: string | null | undefined): ParsedBranchIssueRefs {
  if (!branchName) {
    return { trackerKeys: [], numericIds: [], allKeys: [] };
  }
  const trimmed = branchName.trim();
  if (!trimmed) {
    return { trackerKeys: [], numericIds: [], allKeys: [] };
  }

  const trackerKeys: Array<string> = [];
  const seenTracker = new Set<string>();
  const upperCandidate = trimmed;
  let match: RegExpExecArray | null;
  const trackerRegex = new RegExp(TRACKER_KEY_RE.source, TRACKER_KEY_RE.flags);
  while ((match = trackerRegex.exec(upperCandidate)) !== null) {
    const key = match[1];
    if (key && !seenTracker.has(key)) {
      seenTracker.add(key);
      trackerKeys.push(key);
    }
  }

  const numericIds: Array<string> = [];
  const seenNumeric = new Set<string>();
  // Avoid treating semver branches like `release/v1.2.3` or `v2026.01` as issue IDs.
  if (!/(?:^|\/)v\d+(?:\.\d+)+/i.test(trimmed)) {
    const numMatch = trimmed.match(NUMERIC_PREFIX_RE);
    const num = numMatch?.[1];
    if (num && !seenNumeric.has(num)) {
      seenNumeric.add(num);
      numericIds.push(num);
    }
  }

  const allKeys = [...trackerKeys, ...numericIds];
  return { trackerKeys, numericIds, allKeys };
}

/**
 * Build a deterministic, git-safe branch name from an issue key and title.
 */
export function buildIssueBranchName(key: string, title: string): string {
  const cleanKey = key
    .trim()
    .replace(/^#/, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const prefix = /\bfix\b|\bbug\b|\berror\b/i.test(title) ? "fix" : "feat";
  if (cleanKey && slug) return `${prefix}/${cleanKey}-${slug}`;
  if (cleanKey) return `${prefix}/${cleanKey}`;
  if (slug) return `${prefix}/${slug}`;
  return `${prefix}/issue`;
}
