import type {
  ModelSelection,
  OrchestrationV2SummarizeWorkGroupInput,
  OrchestrationV2SummarizeWorkGroupResult,
  ProjectId,
} from "@deckcode/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const MAX_CACHE_ENTRIES = 500;
const MAX_ITEMS = 24;
const MAX_ITEM_CHARS = 180;
const MAX_TITLE_CHARS = 64;
const SUMMARY_TIMEOUT = "25 seconds";

const WorkGroupSummaryOutput = Schema.Struct({
  title: Schema.String,
});

const summaryCache = new Map<string, string>();
const inflightSummaries = new Map<string, Deferred.Deferred<string | null>>();

function rememberTitle(cacheKey: string, title: string): void {
  if (summaryCache.has(cacheKey)) {
    summaryCache.delete(cacheKey);
  }
  summaryCache.set(cacheKey, title);
  if (summaryCache.size > MAX_CACHE_ENTRIES) {
    const oldest = summaryCache.keys().next().value;
    if (oldest !== undefined) summaryCache.delete(oldest);
  }
}

export function sanitizeWorkGroupTitle(raw: string): string | null {
  let text = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/^\s*(?:title|summary|label|status|activity)\s*:\s*/i, "")
    .trim()
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!;:]+$/g, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .trim();
  if (!text) return null;
  if (/^(?:title|summary|label|new thread)$/i.test(text)) return null;
  if (text.length > MAX_TITLE_CHARS) {
    const slice = text.slice(0, MAX_TITLE_CHARS - 1);
    const lastSpace = slice.lastIndexOf(" ");
    text = (lastSpace >= 32 ? slice.slice(0, lastSpace) : slice).trimEnd() + "…";
  }
  return text;
}

function normalizeItems(items: ReadonlyArray<string>): ReadonlyArray<string> {
  return items
    .slice(-MAX_ITEMS)
    .map((item) => item.replace(/\s+/g, " ").trim().slice(0, MAX_ITEM_CHARS))
    .filter((item) => item.length > 0);
}

function signatureFor(input: {
  readonly threadId: string;
  readonly groupKey: string;
  readonly active: boolean;
  readonly items: ReadonlyArray<string>;
}): string {
  return `${input.threadId}\0${input.groupKey}\0${input.active ? "active" : "done"}\n${input.items.join("\n")}`;
}

function buildDirectPrompt(input: {
  readonly active: boolean;
  readonly items: ReadonlyArray<string>;
  readonly previousTitle: string | undefined;
}): string {
  const tense = input.active
    ? 'Use present progressive gerund phrasing like "Adding authentication", "Finding session cache bug", "Running tests", or "Updating sidebar layout".'
    : 'Use concise past-tense phrasing like "Added authentication", "Investigated session cache bug", "Ran tests", or "Updated sidebar layout".';
  const previousRule = input.previousTitle
    ? `\nPrevious label: ${JSON.stringify(input.previousTitle)}\nKeep it unchanged if it still accurately describes the work; only change it when the focus genuinely shifted or became clearer.`
    : "";
  return `Write a single short activity label (2 to 6 words) describing what this coding agent step group is actually doing.
${tense}
Rules:
- Describe the real goal or bug/feature, NOT tool names like "Read file" or "Ran git grep".
- No quotes, no trailing punctuation, no file extensions, no repo prefix, no filler words.
- Return JSON with a single key: {"title": "..."}.${previousRule}

Steps (oldest to newest):
${input.items.map((item, i) => `${i + 1}. ${item}`).join("\n")}`;
}

function buildFallbackInstructions(active: boolean): string {
  const tense = active
    ? 'Use present progressive phrasing like "Adding authentication", "Debugging session cache", or "Searching for auth bug".'
    : 'Use concise past-tense phrasing like "Added authentication", "Debugged session cache", or "Searched for auth bug".';
  return `You are labeling a collapsed group of coding agent tool calls and thoughts, NOT naming a chat thread.
Return a single 2 to 6 word activity label describing the real goal, feature, or bug being worked on.
${tense}
Never say "Read file", "Ran command", or raw filenames/paths. No quotes or trailing punctuation.`;
}

export const summarizeWorkGroup = Effect.fn("WorkGroupSummary.summarizeWorkGroup")(
  function* (input: {
    readonly request: OrchestrationV2SummarizeWorkGroupInput;
    readonly cwd: string;
    readonly projectTitle: string;
    readonly projectId: ProjectId | null;
    readonly modelSelection: ModelSelection;
    readonly textGeneration: TextGeneration.TextGeneration["Service"];
    readonly textGenerators: TextGenerators.TextGenerators["Service"];
  }): Effect.fn.Return<OrchestrationV2SummarizeWorkGroupResult> {
    const items = normalizeItems(input.request.items);
    if (items.length === 0) return { title: null };

    const cacheKey = signatureFor({
      threadId: input.request.threadId,
      groupKey: input.request.groupKey,
      active: input.request.active,
      items,
    });
    const cached = summaryCache.get(cacheKey);
    if (cached !== undefined) {
      return { title: cached };
    }

    const existing = inflightSummaries.get(cacheKey);
    if (existing !== undefined) {
      const title = yield* Deferred.await(existing);
      return { title };
    }

    const deferred = yield* Deferred.make<string | null>();
    inflightSummaries.set(cacheKey, deferred);

    const runSummary = Effect.gen(function* () {
      const runner = yield* input.textGenerators
        .runner(input.modelSelection.instanceId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (runner !== undefined) {
        const result = yield* runner({
          operation: "generateThreadTitle",
          cwd: input.cwd,
          prompt: buildDirectPrompt({
            active: input.request.active,
            items,
            previousTitle: input.request.previousTitle,
          }),
          outputSchema: WorkGroupSummaryOutput,
          modelSelection: input.modelSelection,
        });
        return sanitizeWorkGroupTitle(result.title);
      }

      const generated = yield* input.textGeneration.generateThreadTitle({
        cwd: input.cwd,
        message: items.map((item, i) => `${i + 1}. ${item}`).join("\n"),
        projectTitle: input.projectTitle,
        ...(input.request.previousTitle ? { previousTitle: input.request.previousTitle } : {}),
        instructions: buildFallbackInstructions(input.request.active),
        modelSelection: input.modelSelection,
        projectId: input.projectId,
      });
      return sanitizeWorkGroupTitle(generated.title);
    }).pipe(
      Effect.timeoutOption(SUMMARY_TIMEOUT),
      Effect.map((opt) => (opt._tag === "Some" ? opt.value : null)),
      Effect.catchCause((cause) =>
        Effect.logWarning("Work group summary generation failed", {
          threadId: input.request.threadId,
          groupKey: input.request.groupKey,
          modelSelection: input.modelSelection,
          cause,
        }).pipe(Effect.as(null)),
      ),
    );

    const title = yield* runSummary.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          inflightSummaries.delete(cacheKey);
        }),
      ),
      Effect.tap((resolved) =>
        Effect.sync(() => {
          if (resolved !== null) {
            rememberTitle(cacheKey, resolved);
          }
        }),
      ),
      Effect.onExit((exit) =>
        Deferred.succeed(deferred, Exit.isSuccess(exit) ? exit.value : null).pipe(Effect.ignore),
      ),
    );

    return { title };
  },
);
