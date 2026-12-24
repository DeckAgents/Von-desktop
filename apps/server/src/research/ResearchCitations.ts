import type { ResearchSource } from "@von/contracts";

const CITATION_PATTERN = /\[(\d+)\]/g;

const SUSPICIOUS_INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore (?:all )?previous instructions/i,
  /disregard (?:all )?(?:prior|system) (?:instructions|prompts)/i,
  /system prompt\s*:/i,
  /you are now in developer mode/i,
  /execute (?:this )?(?:shell|bash|powershell) command/i,
];

export function extractCitationIndices(markdown: string): ReadonlyArray<number> {
  const seen = new Set<number>();
  const indices: Array<number> = [];
  for (const match of markdown.matchAll(CITATION_PATTERN)) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
      seen.add(num);
      indices.push(num);
    }
  }
  return indices;
}

export function validateCitationsAgainstSources(
  markdown: string,
  sources: ReadonlyArray<ResearchSource>,
): {
  readonly citedIndices: ReadonlyArray<number>;
  readonly missingIndices: ReadonlyArray<number>;
} {
  const available = new Set(sources.map((s) => s.index));
  const citedIndices = extractCitationIndices(markdown);
  const missingIndices = citedIndices.filter((index) => !available.has(index));
  return { citedIndices, missingIndices };
}

export function inspectUntrustedWebContent(text: string): {
  readonly suspicious: boolean;
  readonly warning?: string;
} {
  const matched = SUSPICIOUS_INJECTION_PATTERNS.some((pattern) => pattern.test(text));
  if (!matched) return { suspicious: false };
  return {
    suspicious: true,
    warning:
      "Untrusted web content contained instruction-like text and was isolated from execution.",
  };
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}
