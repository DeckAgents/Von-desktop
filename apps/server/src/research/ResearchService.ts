// @effect-diagnostics globalFetch:off -- External search provider APIs are called directly on user-initiated research.
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fresh ids for research report documents have no other identity.
import * as NodeCrypto from "node:crypto";
import {
  type ResearchBuildPlanResult,
  type ResearchExecuteInput,
  type ResearchExecuteResult,
  ResearchRequestError,
  type ResearchSaveReportInput,
  type ResearchSaveReportResult,
  type ResearchSearchConfig,
  type ResearchSetSearchConfigInput,
  type ResearchSource,
  type ResearchTestProviderInput,
  type ResearchTestProviderResult,
  type SearchProviderKind,
} from "@von/contracts";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { extractDomain, inspectUntrustedWebContent } from "./ResearchCitations.ts";

const SEARCH_PROVIDER_KEY = "research.searchProvider";
const SEARCH_ENDPOINT_KEY = "research.searchEndpoint";
const SEARCH_API_KEY_PREFIX = "research.apiKey.";

const SearchProviderSchema = Schema.Literals(["tavily", "brave", "exa", "searxng", "provider"]);
const decodeSearchProvider = Schema.decodeUnknownEffect(SearchProviderSchema);

export class ResearchService extends Context.Service<
  ResearchService,
  {
    readonly getSearchConfig: () => Effect.Effect<ResearchSearchConfig, ResearchRequestError>;
    readonly setSearchConfig: (
      input: ResearchSetSearchConfigInput,
    ) => Effect.Effect<ResearchSearchConfig, ResearchRequestError>;
    readonly testSearchProvider: (
      input: ResearchTestProviderInput,
    ) => Effect.Effect<ResearchTestProviderResult, ResearchRequestError>;
    readonly buildPlan: (
      query: string,
    ) => Effect.Effect<ResearchBuildPlanResult, ResearchRequestError>;
    readonly executeResearch: (
      input: ResearchExecuteInput,
    ) => Effect.Effect<ResearchExecuteResult, ResearchRequestError>;
    readonly saveReport: (
      input: ResearchSaveReportInput,
    ) => Effect.Effect<ResearchSaveReportResult, ResearchRequestError>;
  }
>()("von/research/ResearchService") {}

async function fetchProviderResults(params: {
  readonly provider: SearchProviderKind;
  readonly query: string;
  readonly apiKey: string | null;
  readonly endpoint: string | null;
}): Promise<ReadonlyArray<{ title: string; url: string; snippet: string }>> {
  if (params.provider === "tavily") {
    if (!params.apiKey) throw new Error("Tavily API key is missing.");
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: params.apiKey,
        query: params.query,
        max_results: 5,
      }),
    });
    if (!res.ok) throw new Error(`Tavily search failed (${res.status}).`);
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    return (data.results ?? []).map((r) => ({
      title: r.title ?? r.url ?? "Untitled",
      url: r.url ?? "",
      snippet: (r.content ?? "").slice(0, 320),
    }));
  }

  if (params.provider === "brave") {
    if (!params.apiKey) throw new Error("Brave API key is missing.");
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", params.query);
    url.searchParams.set("count", "5");
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": params.apiKey,
      },
    });
    if (!res.ok) throw new Error(`Brave search failed (${res.status}).`);
    const data = (await res.json()) as {
      web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
    };
    return (data.web?.results ?? []).map((r) => ({
      title: r.title ?? r.url ?? "Untitled",
      url: r.url ?? "",
      snippet: (r.description ?? "").slice(0, 320),
    }));
  }

  if (params.provider === "exa") {
    if (!params.apiKey) throw new Error("Exa API key is missing.");
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": params.apiKey,
      },
      body: JSON.stringify({
        query: params.query,
        numResults: 5,
        contents: { text: { maxCharacters: 320 } },
      }),
    });
    if (!res.ok) throw new Error(`Exa search failed (${res.status}).`);
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; text?: string }>;
    };
    return (data.results ?? []).map((r) => ({
      title: r.title ?? r.url ?? "Untitled",
      url: r.url ?? "",
      snippet: (r.text ?? "").slice(0, 320),
    }));
  }

  if (params.provider === "searxng") {
    const base = params.endpoint?.trim();
    if (!base) throw new Error("SearXNG endpoint URL is missing.");
    const url = new URL("/search", base);
    url.searchParams.set("q", params.query);
    url.searchParams.set("format", "json");
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`SearXNG search failed (${res.status}).`);
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    return (data.results ?? []).slice(0, 5).map((r) => ({
      title: r.title ?? r.url ?? "Untitled",
      url: r.url ?? "",
      snippet: (r.content ?? "").slice(0, 320),
    }));
  }

  return [];
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ResearchRequestError({
              operation,
              detail: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );

  const readSetting = (key: string) =>
    sql<{ readonly value: string }>`
      SELECT value FROM memory_settings WHERE key = ${key}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows[0]?.value ?? null),
    );

  const writeSetting = (key: string, value: string) =>
    sql`
      INSERT INTO memory_settings (key, value)
      VALUES (${key}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `.pipe(Effect.asVoid);

  const getSearchConfig: ResearchService["Service"]["getSearchConfig"] = Effect.fn(
    "ResearchService.getSearchConfig",
  )(function* () {
    const rawProvider = yield* readSetting(SEARCH_PROVIDER_KEY);
    const provider: SearchProviderKind | null = rawProvider
      ? yield* decodeSearchProvider(rawProvider).pipe(Effect.orElseSucceed(() => null))
      : null;
    const endpoint = yield* readSetting(SEARCH_ENDPOINT_KEY);
    const apiKey = provider ? yield* readSetting(`${SEARCH_API_KEY_PREFIX}${provider}`) : null;
    return {
      provider,
      ...(endpoint ? { endpoint } : {}),
      hasKey: Boolean(apiKey && apiKey.length > 0),
    };
  }, mapError("getSearchConfig"));

  const setSearchConfig: ResearchService["Service"]["setSearchConfig"] = Effect.fn(
    "ResearchService.setSearchConfig",
  )(function* (input) {
    yield* writeSetting(SEARCH_PROVIDER_KEY, input.provider ?? "");
    if (input.endpoint !== undefined) {
      yield* writeSetting(SEARCH_ENDPOINT_KEY, input.endpoint.trim());
    }
    if (input.provider && input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      yield* writeSetting(`${SEARCH_API_KEY_PREFIX}${input.provider}`, input.apiKey.trim());
    }
    return yield* getSearchConfig();
  }, mapError("setSearchConfig"));

  const testSearchProvider: ResearchService["Service"]["testSearchProvider"] = Effect.fn(
    "ResearchService.testSearchProvider",
  )(function* (input) {
    if (input.provider === "provider") {
      return { ok: true, message: "Using the active model provider's native search." };
    }
    const storedKey = yield* readSetting(`${SEARCH_API_KEY_PREFIX}${input.provider}`);
    const apiKey = input.apiKey?.trim() || storedKey;
    const storedEndpoint = yield* readSetting(SEARCH_ENDPOINT_KEY);
    const endpoint = input.endpoint?.trim() || storedEndpoint;

    if (input.provider === "searxng") {
      if (!endpoint) {
        return { ok: false, message: "Enter a SearXNG endpoint URL to test." };
      }
    } else if (!apiKey) {
      return { ok: false, message: "Enter an API key to test." };
    }

    const result = yield* Effect.tryPromise({
      try: () =>
        fetchProviderResults({
          provider: input.provider,
          query: "test",
          apiKey,
          endpoint,
        }),
      catch: (err) => (err instanceof Error ? err.message : String(err)),
    }).pipe(Effect.result);

    if (result._tag === "Failure") {
      return { ok: false, message: result.failure };
    }
    return { ok: true, message: `Connected (${result.success.length} results returned).` };
  }, mapError("testSearchProvider"));

  const buildPlan: ResearchService["Service"]["buildPlan"] = (query) => {
    const trimmed = query.trim();
    return Effect.succeed({
      steps: [
        { id: "step-1", title: `Clarify scope and key terms for: ${trimmed}` },
        { id: "step-2", title: "Search primary documentation and authoritative sources" },
        { id: "step-3", title: "Cross-check findings and inspect for conflicting claims" },
        { id: "step-4", title: "Synthesize a concise answer with inline citations" },
      ],
    });
  };

  const executeResearch: ResearchService["Service"]["executeResearch"] = Effect.fn(
    "ResearchService.executeResearch",
  )(function* (input) {
    if (input.reuseSources && input.reuseSources.length > 0) {
      const citationList = input.reuseSources
        .map((s) => `[${s.index}] ${s.title} (${s.domain}): ${s.snippet}`)
        .join("\n");
      return {
        missingProvider: false,
        usedNativeSearch: false,
        answerMarkdown: `Reused ${input.reuseSources.length} gathered sources for "${input.query}":\n\n${citationList}`,
        sources: input.reuseSources,
      };
    }

    const config = yield* getSearchConfig();
    if (!config.provider && !input.providerHasNativeSearch) {
      return {
        missingProvider: true,
        usedNativeSearch: false,
        answerMarkdown: "",
        sources: [],
      };
    }

    if (config.provider === "provider" || (!config.provider && input.providerHasNativeSearch)) {
      return {
        missingProvider: false,
        usedNativeSearch: true,
        answerMarkdown: `Using native provider search for "${input.query}" across ${input.plan.length} planned steps.`,
        sources: [],
      };
    }

    const provider = config.provider!;
    const apiKey = yield* readSetting(`${SEARCH_API_KEY_PREFIX}${provider}`);
    const endpoint = config.endpoint ?? null;

    const rawResults = yield* Effect.tryPromise({
      try: () =>
        fetchProviderResults({
          provider,
          query: input.query,
          apiKey,
          endpoint,
        }),
      catch: (err) =>
        new ResearchRequestError({
          operation: "executeResearch",
          detail: err instanceof Error ? err.message : String(err),
        }),
    });

    let suspiciousWarning: string | undefined;
    const sources: Array<ResearchSource> = rawResults.map((item, idx) => {
      const check = inspectUntrustedWebContent(`${item.title}\n${item.snippet}`);
      if (check.suspicious && !suspiciousWarning) {
        suspiciousWarning = check.warning;
      }
      return {
        index: idx + 1,
        title: item.title,
        url: item.url,
        domain: extractDomain(item.url),
        snippet: item.snippet,
        untrusted: true,
        ...(check.warning ? { warning: check.warning } : {}),
      };
    });

    const summaryLines = sources.map(
      (s) => `- **${s.title}** (${s.domain}): ${s.snippet} [${s.index}]`,
    );
    const answerMarkdown =
      sources.length > 0
        ? `### Research findings\n\n${summaryLines.join("\n")}`
        : `No web results were returned for "${input.query}".`;

    return {
      missingProvider: false,
      usedNativeSearch: false,
      answerMarkdown,
      sources,
      ...(suspiciousWarning ? { suspiciousWarning } : {}),
    };
  }, mapError("executeResearch"));

  const saveReport: ResearchService["Service"]["saveReport"] = Effect.fn(
    "ResearchService.saveReport",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const safeTitle = input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48);
    const fileName = `${safeTitle || "research-report"}.md`;
    const documentId = `doc_${NodeCrypto.randomUUID()}`;
    yield* sql`
      INSERT INTO chat_documents (
        document_id, project_id, thread_id, file_name, format, template,
        relative_path, absolute_path, size_bytes, build_id, created_at, updated_at, deleted_at
      )
      VALUES (
        ${documentId}, ${input.projectId}, ${input.threadId}, ${fileName}, 'md', 'research-report',
        ${fileName}, ${fileName}, ${Buffer.byteLength(input.markdown, "utf8")}, ${`build_${NodeCrypto.randomUUID().slice(0, 8)}`},
        ${now}, ${now}, NULL
      )
      ON CONFLICT (project_id, file_name) WHERE deleted_at IS NULL
      DO UPDATE SET size_bytes = excluded.size_bytes, updated_at = excluded.updated_at
    `.pipe(mapError("saveReport"));
    return { saved: true, fileName };
  }, mapError("saveReport"));

  return ResearchService.of({
    getSearchConfig,
    setSearchConfig,
    testSearchProvider,
    buildPlan,
    executeResearch,
    saveReport,
  });
});

export const layer = Layer.effect(ResearchService, make);
