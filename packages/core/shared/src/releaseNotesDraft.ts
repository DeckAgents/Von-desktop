export interface ReleaseCommitEntry {
  readonly hash: string;
  readonly subject: string;
}

export interface GroupedReleaseNotes {
  readonly features: ReadonlyArray<ReleaseCommitEntry>;
  readonly fixes: ReadonlyArray<ReleaseCommitEntry>;
  readonly other: ReadonlyArray<ReleaseCommitEntry>;
  readonly markdown: string;
}

const FEATURE_RE = /^(?:feat|feature)(?:\([^)]*\))?!?:\s*/i;
const FIX_RE = /^(?:fix|bugfix|hotfix)(?:\([^)]*\))?!?:\s*/i;
const OTHER_PREFIX_RE = /^(?:chore|docs|refactor|test|ci|build|perf|style)(?:\([^)]*\))?!?:\s*/i;

function cleanSubject(subject: string): string {
  return subject.replace(FEATURE_RE, "").replace(FIX_RE, "").replace(OTHER_PREFIX_RE, "").trim();
}

export function groupCommitsForReleaseNotes(
  commits: ReadonlyArray<ReleaseCommitEntry>,
): GroupedReleaseNotes {
  const features: Array<ReleaseCommitEntry> = [];
  const fixes: Array<ReleaseCommitEntry> = [];
  const other: Array<ReleaseCommitEntry> = [];

  for (const commit of commits) {
    const subject = commit.subject.trim();
    if (!subject) continue;
    if (FEATURE_RE.test(subject) || /^add\b/i.test(subject)) {
      features.push({ hash: commit.hash, subject: cleanSubject(subject) });
    } else if (FIX_RE.test(subject) || /^fix\b/i.test(subject)) {
      fixes.push({ hash: commit.hash, subject: cleanSubject(subject) });
    } else {
      other.push({ hash: commit.hash, subject: cleanSubject(subject) });
    }
  }

  const sections: Array<string> = [];
  if (features.length > 0) {
    sections.push(`## Features\n${features.map((c) => `- ${c.subject}`).join("\n")}`);
  }
  if (fixes.length > 0) {
    sections.push(`## Fixes\n${fixes.map((c) => `- ${c.subject}`).join("\n")}`);
  }
  if (other.length > 0) {
    sections.push(`## Other\n${other.map((c) => `- ${c.subject}`).join("\n")}`);
  }

  return {
    features,
    fixes,
    other,
    markdown: sections.join("\n\n"),
  };
}
