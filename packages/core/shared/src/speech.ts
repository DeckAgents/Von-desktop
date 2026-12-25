import {
  SPEECH_MAX_OPTIONS_BYTES,
  type SpeechCustomWords,
  type SpeechBenchmarkTier,
  SpeechTranscriptionOptions,
} from "@von/contracts";
import * as Schema from "effect/Schema";
import recommendationPolicy from "./speechRecommendationPolicy.json" with { type: "json" };

const decodeOptions = Schema.decodeUnknownSync(Schema.fromJsonString(SpeechTranscriptionOptions));
const encodeOptions = Schema.encodeSync(Schema.fromJsonString(SpeechTranscriptionOptions));

export type SpeechRecommendationRole = "recommended" | "faster" | "accurate";
type RecommendationModel = {
  readonly id: string;
  readonly languages: readonly string[];
  readonly benchmark?: {
    readonly accuracy: Readonly<Record<string, { readonly errorPercent: number }>>;
    readonly secondsPer30s: {
      readonly cpu?: number | null;
      readonly accelerated: number | null;
    };
  };
};

/** Reference accuracy/speed picks; no preference or incomplete measurements get no badge. */
export function recommendSpeechModels(
  models: readonly RecommendationModel[],
  languages: readonly string[],
  tier: SpeechBenchmarkTier | undefined,
) {
  const wanted = [...new Set(languages)];
  const roles = new Map<string, SpeechRecommendationRole>();
  if (wanted.length === 0 || tier === undefined) return roles;
  const policy = recommendationPolicy;
  const scored = models.flatMap((model) => {
    if (!wanted.every((language) => model.languages.includes(language))) return [];
    const errors = wanted.map((language) => model.benchmark?.accuracy[language]?.errorPercent);
    const wait = model.benchmark?.secondsPer30s[tier];
    if (
      wait == null ||
      !Number.isFinite(wait) ||
      wait < 0 ||
      errors.some((error) => error === undefined || !Number.isFinite(error) || error < 0)
    )
      return [];
    const measured = errors as number[];
    const error = Math.exp(
      measured.reduce((sum, value) => sum + Math.log(value), 0) / measured.length,
    );
    return [
      {
        id: model.id,
        error,
        worst: Math.max(...measured),
        wait,
        cost: error + policy.waitWeight * Math.max(0, wait - policy.freeWaitSeconds),
      },
    ];
  });
  if (scored.length === 0) return roles;
  const useful = scored.filter((model) => model.worst < policy.maxLanguageErrorPercent);
  const pool = useful.length ? useful : scored;
  const lowest = (items: typeof scored, score: (item: (typeof scored)[number]) => number) =>
    items.reduce<(typeof scored)[number] | undefined>(
      (best, item) => (best === undefined || score(item) < score(best) ? item : best),
      undefined,
    );
  const withinBudget = pool.filter((model) => model.wait <= policy.overallMaxWaitSeconds);
  const best = (
    useful.length
      ? lowest(withinBudget.length ? withinBudget : pool, (model) => model.cost)
      : lowest(pool, (model) => model.worst + model.error / 1000)
  )!;
  const quicker = pool.filter((model) => model.wait < best.wait);
  const fast = useful.length
    ? (lowest(
        quicker.filter((model) => model.wait <= policy.fastMaxWaitSeconds),
        (model) => model.error,
      ) ?? lowest(quicker, (model) => model.wait + model.error / 1000))
    : undefined;
  const accurate = useful.length
    ? lowest(
        pool.filter(
          (model) => model.error < best.error && model.wait <= policy.accurateMaxWaitSeconds,
        ),
        (model) => model.error,
      )
    : undefined;
  for (const [model, role] of [
    [best, "recommended"],
    [fast, "faster"],
    [accurate, "accurate"],
  ] as const) {
    if (model && !roles.has(model.id)) roles.set(model.id, role);
  }
  return roles;
}

// Only offer explicit hints understood by all cloud APIs; other languages can still be detected.
export const cloudSpeechLanguages = {
  supportsLanguageDetection: true,
  languages:
    "ar bg ca cs da de el en es fa fi fr hi hr hu id it ja ko mk ms nl pl pt ro ru sk sv th tr uk ur vi zh".split(
      " ",
    ),
};

/** Resolve the language the model can produce from the requested language. */
export function effectiveSpeechLanguage(
  model: { readonly languages: readonly string[]; readonly supportsLanguageDetection: boolean },
  intent: string,
): string {
  if (model.languages.length === 1) return model.languages[0]!;
  if (intent !== "auto" && model.languages.includes(intent)) return intent;
  if (model.supportsLanguageDetection) return "auto";
  return model.languages.find((language) => language === "en") ?? model.languages[0] ?? "auto";
}

/** The final byte count can arrive before the download finishes writing to disk. */
export function speechModelDownloadPercent(downloaded: number, size: number) {
  return Math.min(99, Math.floor((downloaded * 100) / size));
}

/** Built-in lightweight speech model used across desktop and server (45.9 MB, fast on CPU). */
export const BUILTIN_SPEECH_MODEL_ID = "handy-computer/whisper-tiny.en-gguf";

/**
 * The model first-run setup offers: prefers the built-in lightweight model, else the selected
 * one, else the benchmark pick, else any that the server would transcribe the language with.
 */
export function chooseSetupSpeechModel<
  Model extends RecommendationModel & {
    readonly supportsLanguageDetection: boolean;
  },
>(
  models: readonly Model[],
  input: {
    readonly selectedModelId: string;
    readonly intent: string;
    readonly preferred: readonly string[];
    readonly benchmarkTier: SpeechBenchmarkTier | undefined;
  },
) {
  if (input.intent === "auto" && input.preferred.length === 0) {
    const model =
      models.find(({ id }) => id === BUILTIN_SPEECH_MODEL_ID) ??
      models.find(({ id }) => id === input.selectedModelId);
    return model && { model, language: null, recommended: false };
  }
  for (const language of input.intent === "auto" ? input.preferred : [input.intent]) {
    const capable = models.filter((model) => {
      const effective = effectiveSpeechLanguage(model, input.intent);
      return effective === language || (effective === "auto" && model.languages.includes(language));
    });
    const recommendedId = recommendSpeechModels(capable, [language], input.benchmarkTier)
      .keys()
      .next().value;
    const model =
      capable.find(({ id }) => id === BUILTIN_SPEECH_MODEL_ID) ??
      capable.find(({ id }) => id === input.selectedModelId) ??
      capable.find(({ id }) => id === recommendedId) ??
      capable[0];
    if (model) return { model, language, recommended: model.id === recommendedId };
  }
  return undefined;
}

const vocabularyKey = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase();

/**
 * Project spellings win over personal ones. Hint terms, such as the project name or the
 * correction cue, only steer recognition, so they travel apart from the dictionary.
 */
export function resolveSpeechVocabulary(input: {
  readonly personal: SpeechCustomWords;
  readonly project: SpeechCustomWords;
  readonly hints?: ReadonlyArray<string>;
}): { readonly speechCustomWords: SpeechCustomWords; readonly speechHints: string[] } {
  const seen = new Set<string>();
  const speechCustomWords = [...input.project, ...input.personal]
    .flatMap(({ term, aliases }) => {
      if (seen.has(vocabularyKey(term))) return [];
      seen.add(vocabularyKey(term));
      const uniqueAliases = aliases.filter((alias) => {
        if (seen.has(vocabularyKey(alias))) return false;
        seen.add(vocabularyKey(alias));
        return true;
      });
      return [{ term, aliases: uniqueAliases }];
    })
    .slice(0, 100);
  const known = new Set(
    speechCustomWords.flatMap(({ term, aliases }) => [term, ...aliases].map(vocabularyKey)),
  );
  // A hint that is already a dictionary entry keeps that entry and its aliases in place.
  const speechHints = (input.hints ?? []).flatMap((hint) => {
    const term = hint.replace(/\s+/g, " ").trim();
    if (term.length === 0 || term.length > 50 || known.has(vocabularyKey(term))) return [];
    known.add(vocabularyKey(term));
    return [term];
  });
  return { speechCustomWords, speechHints };
}

const UNIVERSAL_FILLER_WORDS = [
  "uh",
  "uhm",
  "umm",
  "uhh",
  "uhhh",
  "er",
  "erm",
  "ehh",
  "ehm",
  "ahm",
  "hmm",
  "hm",
  "mmm",
  "хм",
  "ммм",
] as const;

const LANGUAGE_FILLER_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ["um", "ah", "eh"],
  de: ["äh", "ähm"],
  fr: ["euh"],
};

const LEGIT_DOUBLE_WORDS = new Set([
  "bye",
  "ha",
  "had",
  "no",
  "really",
  "so",
  "that",
  "very",
  "wait",
  "well",
]);

const ENGLISH_CONTRACTION_FIXES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\p{L}\p{N}_./])i(?=(?:['’](?:m|ve|ll|d))?(?![\p{L}\p{N}_./]))/gu, "I"],
];

const escapeSpeechRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Lightweight, zero-latency deterministic cleanup modeled after Wispr Flow:
 * strips hesitation/filler words, collapses stutters, applies spoken newline
 * commands, and normalizes punctuation and capitalization with no LLM required.
 */
export function formatSpeechTranscript(
  text: string,
  language?: string,
  correctionCue?: string,
  options?: { readonly finalize?: boolean },
): string {
  const finalize = options?.finalize !== false;
  const baseLanguage = language?.split(/[-_]/, 1)[0]?.toLowerCase();
  const isEnglish = !baseLanguage || baseLanguage === "en" || baseLanguage === "auto";
  const words = [
    ...UNIVERSAL_FILLER_WORDS,
    ...(baseLanguage
      ? (LANGUAGE_FILLER_WORDS[baseLanguage] ?? (isEnglish ? LANGUAGE_FILLER_WORDS.en! : []))
      : LANGUAGE_FILLER_WORDS.en!),
  ];
  const cuePattern = correctionCue?.trim().split(/\s+/).map(escapeSpeechRegex).join("\\s+");
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])(?:(${cuePattern || "(?!)"})(?![\\p{L}\\p{N}_])|(?:${words.map(escapeSpeechRegex).join("|")})(?![\\p{L}\\p{N}_])[,.]?)`,
    "giu",
  );
  let filtered = text.replace(pattern, (_match, cue: string | undefined) => cue ?? "");
  if (isEnglish) {
    filtered = filtered
      .replace(/^\s*(?:you know|i mean)\s*,\s*/giu, "")
      .replace(/,\s*(?:you know|i mean|like|sort of|kind of)\s*,/giu, ",")
      .replace(/,\s*(?:you know|i mean)(?=[.?!]|\s*$)/giu, "");
  }
  filtered = filtered
    .replace(/[,.]?\s*\bnew paragraph\b\s*[,.]?/giu, "\n\n")
    .replace(/[,.]?\s*\bnew\s*line\b\s*[,.]?/giu, "\n")
    .replace(/(?<![\p{L}\p{N}_])([\p{L}]+)(?:,\s+|\s+)\1(?![\p{L}\p{N}_])/giu, (match, w: string) =>
      LEGIT_DOUBLE_WORDS.has(w.toLowerCase()) ? match : w,
    );

  let result = filtered
    .replace(/[^\S\r\n]{2,}/g, " ")
    .replace(/[^\S\r\n]*([,.?!:;])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/,\s*([.?!:;])/g, "$1")
    .replace(/([?!])\s*,+/g, "$1")
    .replace(/(^|\n)[ \t]*[,;]+[ \t]*/g, "$1")
    .replace(/[^\S\r\n]*([\r\n])[^\S\r\n]*/g, "$1")
    .replace(/([,:;])(?=\p{L})/gu, "$1 ")
    .replace(/([?!])(?=[\p{L}])/gu, "$1 ")
    .replace(/\.{3}/g, "\u2026")
    .replace(/\.{2,}/g, ".")
    .replace(/\u2026/g, "...")
    .replace(/(\b[\p{L}]{2,}\.)(?=[A-Z][\p{Ll}])/gu, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!result) return "";

  if (isEnglish) {
    for (const [fixPattern, replacement] of ENGLISH_CONTRACTION_FIXES) {
      result = result.replace(fixPattern, replacement);
    }
  }

  result = result.replace(/(^|[.?!]\s+|\n+)(\p{Ll})/gu, (_m, prefix: string, letter: string) => {
    return `${prefix}${letter.toUpperCase()}`;
  });

  if (finalize && isEnglish && !/[.?!:;,)"'…\]}]$/u.test(result)) {
    const lastLine = result.slice(result.lastIndexOf("\n") + 1).trim();
    const lastLineWords = lastLine.split(/\s+/).filter(Boolean).length;
    if (lastLineWords >= 4) {
      result = `${result}.`;
    }
  }

  return result;
}

/** Binary requests contain a four-byte JSON length, UTF-8 options, then unencoded PCM. */
export function encodeSpeechPcmRequest(
  pcm: Uint8Array,
  options: SpeechTranscriptionOptions,
): Uint8Array<ArrayBuffer> {
  const metadata = new TextEncoder().encode(encodeOptions(options));
  if (metadata.byteLength > SPEECH_MAX_OPTIONS_BYTES)
    throw new Error("Speech options are too large.");
  const body = new Uint8Array(4 + metadata.byteLength + pcm.byteLength);
  new DataView(body.buffer).setUint32(0, metadata.byteLength, true);
  body.set(metadata, 4);
  body.set(pcm, 4 + metadata.byteLength);
  return body;
}

export function decodeSpeechPcmRequest(body: Uint8Array) {
  if (body.byteLength < 4) throw new Error("Missing speech options.");
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
  if (length > SPEECH_MAX_OPTIONS_BYTES || 4 + length >= body.byteLength)
    throw new Error("Invalid speech options length.");
  const options = decodeOptions(
    new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(4, 4 + length)),
  );
  return { pcm: body.subarray(4 + length), options };
}
