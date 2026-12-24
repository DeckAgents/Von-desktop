import type { ExtractedMemoryFact, MemoryFactKind, MemoryScope } from "@von/contracts";

/**
 * Deterministic extraction of durable facts from a settled conversation's user message: a sentence
 * becomes a fact only when it states something first-person and durable. Classification rule of
 * thumb (binding spec §7): true in another conversation → `personal`; only true inside the
 * originating project or notebook → `work`.
 */
import { MAX_MEMORY_FACT_CHARS } from "./Blocklist.ts";
import { isCompoundStatement, isTransientTaskRequest } from "./MemoryPrecision.ts";

/** At most 5 atomic facts per settled conversation (binding spec §4.4). */
export const MAX_FACTS_PER_CONVERSATION = 5;

/** Facts this short are noise, not statements. */
const MIN_FACT_CHARS = 8;

interface FactPattern {
  readonly pattern: RegExp;
  readonly scope: MemoryScope;
  readonly kind: MemoryFactKind;
}

// Matched against a lower-cased copy of the sentence.
const FACT_PATTERNS: ReadonlyArray<FactPattern> = [
  // How the user likes things done — true in every conversation, Chat or Code.
  {
    pattern: /\bi (?:prefer|like|love|dislike|hate|want|need|favor)\b/,
    scope: "personal",
    kind: "preference",
  },
  {
    pattern: /\bi (?:always|never|usually|typically|tend to|don't|do not)\b/,
    scope: "personal",
    kind: "preference",
  },
  {
    pattern: /\b(?:please )?remember (?:that )?i\b/,
    scope: "personal",
    kind: "preference",
  },
  // Who the user is — name, location, role, schedule.
  {
    pattern: /\bmy (?:name|job|role|title|company|team|timezone|time zone|email|birthday)\b/,
    scope: "personal",
    kind: "profile",
  },
  { pattern: /\bi (?:live|am based|work from|study)\b/, scope: "personal", kind: "profile" },
  { pattern: /\b(?:call me|i'm|i am) (?:a|an|the)\b/, scope: "personal", kind: "profile" },
  // How the team or this project works — only true inside this container.
  {
    pattern: /\bwe (?:use|prefer|require|always|never|deploy|ship|standardize on|build with)\b/,
    scope: "work",
    kind: "convention",
  },
  {
    pattern:
      /\bour (?:team|client|repo|repository|convention|standard|policy|style guide|process)\b/,
    scope: "work",
    kind: "convention",
  },
  {
    pattern: /\bin this (?:project|repo|repository|notebook)\b/,
    scope: "work",
    kind: "convention",
  },
  // Decisions made in this container.
  {
    pattern: /\bwe (?:decided|chose|agreed|switched|moved|dropped|deprecated|renamed)\b/,
    scope: "work",
    kind: "decision",
  },
  {
    pattern: /\bthe (?:decision|conclusion) is\b/,
    scope: "work",
    kind: "decision",
  },
  { pattern: /\bremember that\b/, scope: "work", kind: "detail" },
];

const SENTENCE_SPLIT = /(?<=[.!?])\s+(?=[A-Z0-9"'])|\n+/;

/** Carries code, links or markdown structure — not a durable fact about the user or project. */
const looksLikeCode = (sentence: string): boolean =>
  sentence.includes("`") ||
  sentence.includes("{") ||
  sentence.includes("}") ||
  sentence.includes("://") ||
  sentence.includes("```") ||
  /https?:/iu.test(sentence) ||
  /^\s*(?:[-*+]|\d+[.)]|#|>|\|)/.test(sentence);

const isQuestion = (sentence: string): boolean => sentence.includes("?");

const compact = (value: string): string => value.replace(/\s+/gu, " ").trim();

/**
 * Splits a message into sentence-scale candidates and keeps the ones that match a fact pattern.
 * A first-person-singular statement is personal unless it also talks about the project's "we/our"
 * context; first-person-plural statements are work facts. Returns at most 5, most confident first.
 */
export const extractFactCandidates = (userText: string): ReadonlyArray<ExtractedMemoryFact> => {
  const seen = new Set<string>();
  const facts: Array<ExtractedMemoryFact> = [];
  for (const rawSentence of userText.split(SENTENCE_SPLIT)) {
    if (facts.length >= MAX_FACTS_PER_CONVERSATION) break;
    const sentence = compact(rawSentence);
    if (sentence.length < MIN_FACT_CHARS || sentence.length > MAX_MEMORY_FACT_CHARS) continue;
    if (
      isQuestion(sentence) ||
      looksLikeCode(sentence) ||
      isTransientTaskRequest(sentence) ||
      isCompoundStatement(sentence)
    ) {
      continue;
    }
    const folded = sentence.toLowerCase();
    // Personal pronouns win for "I/my" statements unless the sentence is about the shared project.
    const plural = /\b(?:we|our|us)\b/.test(folded);
    const singular = /\b(?:i|my|me)\b/.test(folded);
    const match = FACT_PATTERNS.find((candidate) => candidate.pattern.test(folded));
    if (match === undefined) continue;
    // A sentence about "we" describes the container even when it says "I" too.
    const scope: MemoryScope = plural ? "work" : match.scope;
    if (!plural && !singular && scope === "work") continue;
    const key = normalizeFactText(sentence);
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({ text: sentence, scope, kind: match.kind, importance: 2 });
  }
  return facts.slice(0, MAX_FACTS_PER_CONVERSATION);
};

/**
 * The dedup key: case, punctuation and whitespace-insensitive. "I prefer short answers." and
 * "i prefer short answers" are one fact. Stored in `memory_facts.text_key`.
 */
export const normalizeFactText = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
