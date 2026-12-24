export type SecretMatchKind =
  | "openai_key"
  | "anthropic_key"
  | "aws_access_key"
  | "github_token"
  | "slack_token"
  | "stripe_key"
  | "google_api_key"
  | "private_key"
  | "bearer_token"
  | "generic_assignment"
  | "high_entropy";

export interface SecretMatch {
  readonly id: string;
  readonly kind: SecretMatchKind;
  readonly label: string;
  readonly source: "text" | "attachment";
  readonly attachmentIndex?: number;
  readonly attachmentName?: string;
  readonly start: number;
  readonly end: number;
  /** Masked preview safe for UI review; never contains the full secret. */
  readonly redactedPreview: string;
}

export interface SecretScanInput {
  readonly text?: string;
  readonly attachments?: ReadonlyArray<{
    readonly name?: string;
    readonly text?: string;
  }>;
}

export interface SecretScanResult {
  readonly hasSecrets: boolean;
  readonly matches: ReadonlyArray<SecretMatch>;
}

interface PatternRule {
  readonly kind: SecretMatchKind;
  readonly label: string;
  readonly regex: RegExp;
  /** Capture group index holding the secret value (defaults to 0 = whole match). */
  readonly group?: number;
}

const PATTERN_RULES: ReadonlyArray<PatternRule> = [
  {
    kind: "private_key",
    label: "Private key block",
    regex:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
  },
  {
    kind: "anthropic_key",
    label: "Anthropic API key",
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: "openai_key",
    label: "OpenAI API key",
    regex: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: "aws_access_key",
    label: "AWS access key",
    regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
  },
  {
    kind: "github_token",
    label: "GitHub token",
    regex: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  },
  {
    kind: "slack_token",
    label: "Slack token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    kind: "stripe_key",
    label: "Stripe key",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    kind: "google_api_key",
    label: "Google API key",
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
  },
  {
    kind: "bearer_token",
    label: "Bearer token",
    regex: /\bBearer\s+([A-Za-z0-9_\-.=]{20,})\b/g,
    group: 1,
  },
  {
    kind: "generic_assignment",
    label: "Credential assignment",
    regex:
      /\b(?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret|password|passwd|secret)\s*[:=]\s*['"]?([A-Za-z0-9_\-./+=]{12,})['"]?/gi,
    group: 1,
  },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_ONLY_REGEX = /^[0-9a-f]+$/i;
const URL_REGEX = /^https?:\/\//i;
const PATH_REGEX = /^(?:[A-Za-z]:\\|\/|\.{1,2}\/)/;
const TOKEN_CANDIDATE_REGEX = /[A-Za-z0-9_\-+/=]{24,}/g;

export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function countCharClasses(value: string): number {
  let classes = 0;
  if (/[a-z]/.test(value)) classes += 1;
  if (/[A-Z]/.test(value)) classes += 1;
  if (/[0-9]/.test(value)) classes += 1;
  if (/[^A-Za-z0-9]/.test(value)) classes += 1;
  return classes;
}

function maskSecretPreview(raw: string, kind: SecretMatchKind): string {
  if (kind === "private_key" || raw.length <= 10) {
    return "[redacted]";
  }
  const prefix = raw.slice(0, 4);
  const suffix = raw.slice(-4);
  return `${prefix}…${suffix}`;
}

function isLikelyBenignToken(token: string, fullText: string, start: number): boolean {
  if (UUID_REGEX.test(token)) return true;
  if (HEX_ONLY_REGEX.test(token) && token.length <= 64) return true;
  if (URL_REGEX.test(token) || PATH_REGEX.test(token)) return true;
  // Ignore data URLs (e.g. data:image/png;base64,...) and already-redacted placeholders.
  const preceding = fullText.slice(Math.max(0, start - 32), start);
  if (/data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(preceding)) return true;
  if (token === "[redacted]") return true;
  // Ignore camelCase / snake_case identifiers with no digits.
  if (!/[0-9]/.test(token)) return true;
  return false;
}

function overlapsExisting(
  spans: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  start: number,
  end: number,
): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

function scanString(
  value: string,
  source: "text" | "attachment",
  attachmentIndex?: number,
  attachmentName?: string,
): Array<SecretMatch> {
  if (!value) return [];
  const matches: Array<SecretMatch> = [];
  const coveredSpans: Array<{ start: number; end: number }> = [];

  for (const rule of PATTERN_RULES) {
    const regex = new RegExp(rule.regex.source, rule.regex.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(value)) !== null) {
      const groupIdx = rule.group ?? 0;
      const captured = match[groupIdx];
      if (!captured) continue;
      const groupOffset = groupIdx === 0 ? 0 : match[0].indexOf(captured);
      if (groupOffset < 0) continue;
      const start = match.index + groupOffset;
      const end = start + captured.length;
      if (captured === "[redacted]" || overlapsExisting(coveredSpans, start, end)) {
        continue;
      }
      coveredSpans.push({ start, end });
      matches.push({
        id: `${source}:${attachmentIndex ?? "msg"}:${start}:${end}`,
        kind: rule.kind,
        label: rule.label,
        source,
        ...(attachmentIndex === undefined ? {} : { attachmentIndex }),
        ...(attachmentName === undefined ? {} : { attachmentName }),
        start,
        end,
        redactedPreview: maskSecretPreview(captured, rule.kind),
      });
    }
  }

  // High-entropy fallback scan for tokens not caught by explicit key prefixes.
  const entropyRegex = new RegExp(TOKEN_CANDIDATE_REGEX.source, TOKEN_CANDIDATE_REGEX.flags);
  let tokenMatch: RegExpExecArray | null;
  while ((tokenMatch = entropyRegex.exec(value)) !== null) {
    const token = tokenMatch[0];
    const start = tokenMatch.index;
    const end = start + token.length;
    if (overlapsExisting(coveredSpans, start, end)) continue;
    if (isLikelyBenignToken(token, value, start)) continue;
    if (countCharClasses(token) < 3) continue;
    if (shannonEntropy(token) < 4.3) continue;
    coveredSpans.push({ start, end });
    matches.push({
      id: `${source}:${attachmentIndex ?? "msg"}:${start}:${end}`,
      kind: "high_entropy",
      label: "High-entropy token",
      source,
      ...(attachmentIndex === undefined ? {} : { attachmentIndex }),
      ...(attachmentName === undefined ? {} : { attachmentName }),
      start,
      end,
      redactedPreview: maskSecretPreview(token, "high_entropy"),
    });
  }

  matches.sort((a, b) => a.start - b.start);
  return matches;
}

export function scanForSecrets(input: SecretScanInput): SecretScanResult {
  const matches: Array<SecretMatch> = [];
  if (input.text) {
    matches.push(...scanString(input.text, "text"));
  }
  if (input.attachments) {
    for (let i = 0; i < input.attachments.length; i += 1) {
      const attachment = input.attachments[i];
      if (!attachment?.text) continue;
      matches.push(...scanString(attachment.text, "attachment", i, attachment.name));
    }
  }
  return {
    hasSecrets: matches.length > 0,
    matches,
  };
}

export function redactSecrets(
  text: string,
  matches: ReadonlyArray<Pick<SecretMatch, "start" | "end">>,
  replacement = "[redacted]",
): string {
  if (matches.length === 0 || text.length === 0) return text;
  const sorted = [...matches].sort((a, b) => a.start - b.start);
  let cursor = 0;
  let result = "";
  for (const match of sorted) {
    if (match.start < cursor || match.start < 0 || match.end > text.length) continue;
    result += text.slice(cursor, match.start) + replacement;
    cursor = match.end;
  }
  result += text.slice(cursor);
  return result;
}
