import {
  DEFAULT_MEMORY_CATEGORY_TOGGLES,
  EMPTY_GUIDED_PROFILE_STATE,
  EMPTY_MEMORY_PROFILE,
  type ExtractedMemoryFact,
  IsoDateTime,
  MemoryCategory,
  MemoryCategoryToggles,
  MemoryConfidence,
  type MemoryFact,
  MemoryFactId,
  type MemoryFactKind,
  MemoryGuidedProfileState,
  type MemoryProfile,
  type MemoryScope,
  MemorySource,
  type MemorySuggestion,
  MemorySuggestionStatus,
  type MemoryUpdateSettingsInput,
  ProjectId,
  ThreadId,
} from "@von/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fresh ids for facts and events have no other identity.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { estimateTextTokens } from "@von/provider-core/server/handoffBudget";

import { inspectFactText } from "./Blocklist.ts";
import { normalizeFactText } from "./FactExtractor.ts";
import { classifyCategory, extractConflictTopicKey, scoreFactForQuery } from "./MemoryPrecision.ts";

const encodeCategoryToggles = Schema.encodeEffect(Schema.fromJsonString(MemoryCategoryToggles));
const decodeGuidedProfile = Schema.decodeEffect(Schema.fromJsonString(MemoryGuidedProfileState));
const encodeGuidedProfile = Schema.encodeEffect(Schema.fromJsonString(MemoryGuidedProfileState));

export class ChatMemoryStoreError extends Schema.TaggedError<
  ChatMemoryStoreError,
  { readonly brand: unique symbol }
>()("ChatMemoryStoreError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Chat memory store operation '${this.operation}' failed.`;
  }
}

/** Personal facts not re-observed or recalled for this many idle days drop out of prompts. */
export const DEFAULT_DECAY_WINDOW_DAYS = 90;

/** Keeps the recall block a side note, not the conversation. */
export const CHAT_MEMORY_CONTEXT_TOKENS = 600;
const MAX_RECALLED_FACTS = 16;

/** The `memory_settings` singleton rows (spec §4.5) plus the configurable decay window. */
export const SETTINGS_KEY_ENABLED = "enabled";
export const SETTINGS_KEY_LAST_EXTRACTION_AT = "lastExtractionAt";
export const SETTINGS_KEY_DECAY_WATERMARK = "decayWatermark";
export const SETTINGS_KEY_DECAY_WINDOW_DAYS = "decayWindowDays";
export const SETTINGS_KEY_LEARN_ABOUT_ME = "learnAboutMe";
export const SETTINGS_KEY_LEARN_PROJECT_FACTS = "learnProjectFacts";
export const SETTINGS_KEY_ASK_BEFORE_SAVING = "askBeforeSaving";
export const SETTINGS_KEY_CATEGORY_TOGGLES = "categoryToggles";
export const SETTINGS_KEY_GUIDED_PROFILE = "guidedProfile";

export const ChatMemorySettings = Schema.Struct({
  enabled: Schema.Boolean,
  learnAboutMe: Schema.Boolean,
  learnProjectFacts: Schema.Boolean,
  askBeforeSaving: Schema.Boolean,
  categoryToggles: Schema.Struct({
    about_me: Schema.Boolean,
    taste: Schema.Boolean,
    rule: Schema.Boolean,
    project: Schema.Boolean,
    person: Schema.Boolean,
    goal: Schema.Boolean,
  }),
  lastExtractionAt: Schema.NullOr(IsoDateTime),
  decayWatermark: Schema.NullOr(IsoDateTime),
  decayWindowDays: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type ChatMemorySettings = typeof ChatMemorySettings.Type;

/**
 * The contract's `MemoryFact` plus staleness, which is derived at read time from the decay window
 * rather than written into a column: a decayed fact is kept in the database (user data is never
 * deleted silently) and excluded from prompts until the settings page removes it.
 */
export type MemoryFactRecord = MemoryFact & {
  readonly stale: boolean;
};

export interface SaveFactsResult {
  /** Newly inserted facts — the only ones that earn a first-save ("Remembered") event. */
  readonly saved: ReadonlyArray<MemoryFactRecord>;
  /** Duplicates of an existing fact: the existing row's last-seen time moved instead. */
  readonly refreshed: ReadonlyArray<MemoryFactRecord>;
  /** Blocklist refusals, each with why. Never stored, never echoed back to the model. */
  readonly refused: ReadonlyArray<{ readonly text: string; readonly reason: string }>;
}

export class ChatMemoryStore extends Context.Service<
  ChatMemoryStore,
  {
    readonly getSettings: () => Effect.Effect<ChatMemorySettings, ChatMemoryStoreError>;
    /** Flipping the master switch takes effect on the very next save and recall. */
    readonly setEnabled: (enabled: boolean) => Effect.Effect<void, ChatMemoryStoreError>;
    readonly updateSettings: (
      input: MemoryUpdateSettingsInput,
    ) => Effect.Effect<ChatMemorySettings, ChatMemoryStoreError>;
    readonly setDecayWindowDays: (days: number) => Effect.Effect<void, ChatMemoryStoreError>;
    readonly getProfile: () => Effect.Effect<MemoryProfile, ChatMemoryStoreError>;
    readonly updateProfile: (
      profile: MemoryProfile,
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<MemoryProfile, ChatMemoryStoreError>;
    /** Records that an extraction pass ran (`lastExtractionAt`, `decayWatermark`). */
    readonly markExtraction: (now?: DateTime.Utc) => Effect.Effect<void, ChatMemoryStoreError>;
    /**
     * Persists candidate facts: blocklist first, then dedup by normalized text within scope and
     * owner (a duplicate bumps the existing row's last-seen time instead of inserting). Saves
     * nothing while the master switch is off.
     */
    readonly saveFacts: (input: {
      readonly projectId: ProjectId;
      readonly threadId: ThreadId | null;
      readonly sourceLabel: string;
      readonly facts: ReadonlyArray<ExtractedMemoryFact>;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<SaveFactsResult, ChatMemoryStoreError>;
    /**
     * Scoped recall for the next prompt build: personal facts everywhere plus the current
     * container's work facts, as one compact block ("" when there is nothing). Reads live rows —
     * a deletion or switch flip is honored by the very next call.
     */
    readonly recallBlock: (input: {
      readonly projectId: ProjectId;
      readonly queryText?: string | undefined;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<string, ChatMemoryStoreError>;
    readonly listSuggestions: () => Effect.Effect<
      ReadonlyArray<MemorySuggestion>,
      ChatMemoryStoreError
    >;
    readonly acceptSuggestion: (input: {
      readonly suggestionId: string;
      readonly text?: string | undefined;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<boolean, ChatMemoryStoreError>;
    readonly rejectSuggestion: (
      suggestionId: string,
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<boolean, ChatMemoryStoreError>;
    readonly recordBehaviorSignal: (input: {
      readonly signalKey: string;
      readonly category: MemoryCategory;
      readonly scope: MemoryScope;
      readonly ownerProjectId: ProjectId | null;
      readonly text: string;
      readonly evidence: string;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<void, ChatMemoryStoreError>;
    readonly getGuidedProfile: () => Effect.Effect<MemoryGuidedProfileState, ChatMemoryStoreError>;
    readonly saveGuidedProfile: (
      state: MemoryGuidedProfileState,
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<MemoryGuidedProfileState, ChatMemoryStoreError>;
    /** The settings feed: facts with their staleness. Deleted rows only when asked. */
    readonly listFacts: (input?: {
      readonly scope?: MemoryScope | undefined;
      readonly ownerProjectId?: ProjectId | null | undefined;
      readonly includeDeleted?: boolean | undefined;
      readonly now?: DateTime.Utc | undefined;
    }) => Effect.Effect<ReadonlyArray<MemoryFactRecord>, ChatMemoryStoreError>;
    /** Per-item edit; checks blocklist before writing. */
    readonly updateFact: (input: {
      readonly factId: MemoryFactId;
      readonly text: string;
      readonly category?: MemoryCategory | undefined;
    }) => Effect.Effect<boolean, ChatMemoryStoreError>;
    /** Pin or unpin a fact so it stays prioritized in recall. */
    readonly pinFact: (input: {
      readonly factId: MemoryFactId;
      readonly pinned: boolean;
    }) => Effect.Effect<boolean, ChatMemoryStoreError>;
    /** Per-item delete; honored by the next recall. */
    readonly deleteFact: (
      factId: MemoryFactId,
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<boolean, ChatMemoryStoreError>;
    /** "Forget everything": clears active facts, history, and profile. */
    readonly forgetEverything: (
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<number, ChatMemoryStoreError>;
    /** History (superseded facts) for export. */
    readonly listHistory: (
      now?: DateTime.Utc | undefined,
    ) => Effect.Effect<ReadonlyArray<MemoryFactRecord>, ChatMemoryStoreError>;
  }
>()("von/memory/ChatMemoryStore") {}

const MemoryFactDbRow = Schema.Struct({
  factId: MemoryFactId,
  scope: Schema.Literals(["personal", "work"]),
  ownerProjectId: Schema.NullOr(ProjectId),
  text: Schema.String,
  kind: Schema.Literals(["preference", "profile", "convention", "decision", "detail"]),
  category: MemoryCategory,
  source: MemorySource,
  confidence: MemoryConfidence,
  pinned: Schema.Int,
  sensitive: Schema.Int,
  sourceLabel: Schema.String,
  sourceThreadId: Schema.NullOr(ThreadId),
  importance: Schema.Int,
  learnedAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  deletedAt: Schema.NullOr(IsoDateTime),
});

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.mapError((cause) => new ChatMemoryStoreError({ operation, cause })));

  const readSetting = Schema.Struct({ key: Schema.String, value: Schema.String });
  const readSettings = SqlSchema.findAll({
    Request: Schema.Struct({}),
    Result: readSetting,
    execute: () => sql`SELECT key, value FROM memory_settings`,
  });

  const parseIso = (value: string | null): string | null =>
    // Rows only ever hold values this store wrote, which are ISO timestamps.
    value === null || value === "" ? null : Option.isSome(DateTime.make(value)) ? value : null;

  const parseCategoryToggles = (raw: string | undefined): MemoryCategoryToggles => {
    if (!raw) return DEFAULT_MEMORY_CATEGORY_TOGGLES;
    try {
      const parsed = JSON.parse(raw) as Partial<MemoryCategoryToggles>;
      return {
        about_me: parsed.about_me ?? true,
        taste: parsed.taste ?? true,
        rule: parsed.rule ?? true,
        project: parsed.project ?? true,
        person: parsed.person ?? true,
        goal: parsed.goal ?? true,
      };
    } catch {
      return DEFAULT_MEMORY_CATEGORY_TOGGLES;
    }
  };

  const getSettings: ChatMemoryStore["Service"]["getSettings"] = () =>
    readSettings({}).pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => {
        const byKey = new Map(rows.map((row) => [row.key, row.value]));
        const enabled = byKey.get(SETTINGS_KEY_ENABLED);
        const learnAboutMe = byKey.get(SETTINGS_KEY_LEARN_ABOUT_ME);
        const learnProjectFacts = byKey.get(SETTINGS_KEY_LEARN_PROJECT_FACTS);
        const askBeforeSaving = byKey.get(SETTINGS_KEY_ASK_BEFORE_SAVING);
        const window = byKey.get(SETTINGS_KEY_DECAY_WINDOW_DAYS);
        return {
          // Master switch defaults ON: memory works until the user turns it off.
          enabled: enabled === undefined ? true : enabled === "true",
          learnAboutMe: learnAboutMe === undefined ? true : learnAboutMe === "true",
          learnProjectFacts: learnProjectFacts === undefined ? true : learnProjectFacts === "true",
          askBeforeSaving: askBeforeSaving === undefined ? false : askBeforeSaving === "true",
          categoryToggles: parseCategoryToggles(byKey.get(SETTINGS_KEY_CATEGORY_TOGGLES)),
          lastExtractionAt: parseIso(byKey.get(SETTINGS_KEY_LAST_EXTRACTION_AT) ?? null),
          decayWatermark: parseIso(byKey.get(SETTINGS_KEY_DECAY_WATERMARK) ?? null),
          decayWindowDays:
            window === undefined
              ? DEFAULT_DECAY_WINDOW_DAYS
              : // A damaged row falls back to the default rather than disabling decay.
                Number.isFinite(Number(window)) && Number(window) > 0
                ? Math.trunc(Number(window))
                : DEFAULT_DECAY_WINDOW_DAYS,
        };
      }),
      mapError("getSettings"),
    );

  const writeSetting = (key: string, value: string) =>
    sql`
      INSERT INTO memory_settings (key, value)
      VALUES (${key}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `.pipe(Effect.asVoid, mapError(`writeSetting:${key}`));

  const setEnabled: ChatMemoryStore["Service"]["setEnabled"] = (enabled) =>
    writeSetting(SETTINGS_KEY_ENABLED, enabled ? "true" : "false");

  const updateSettings: ChatMemoryStore["Service"]["updateSettings"] = Effect.fn(
    "ChatMemoryStore.updateSettings",
  )(function* (input) {
    if (input.enabled !== undefined) {
      yield* writeSetting(SETTINGS_KEY_ENABLED, input.enabled ? "true" : "false");
    }
    if (input.learnAboutMe !== undefined) {
      yield* writeSetting(SETTINGS_KEY_LEARN_ABOUT_ME, input.learnAboutMe ? "true" : "false");
    }
    if (input.learnProjectFacts !== undefined) {
      yield* writeSetting(
        SETTINGS_KEY_LEARN_PROJECT_FACTS,
        input.learnProjectFacts ? "true" : "false",
      );
    }
    if (input.askBeforeSaving !== undefined) {
      yield* writeSetting(SETTINGS_KEY_ASK_BEFORE_SAVING, input.askBeforeSaving ? "true" : "false");
    }
    if (input.categoryToggles !== undefined) {
      const serialized = yield* encodeCategoryToggles(input.categoryToggles).pipe(
        mapError("updateSettings:categoryToggles"),
      );
      yield* writeSetting(SETTINGS_KEY_CATEGORY_TOGGLES, serialized);
    }
    return yield* getSettings();
  }, mapError("updateSettings"));

  const PROFILE_KEYS: ReadonlyArray<keyof MemoryProfile> = [
    "name",
    "addressAs",
    "role",
    "designTaste",
    "tone",
    "stack",
    "goals",
  ];

  const getProfile: ChatMemoryStore["Service"]["getProfile"] = () =>
    sql<{ readonly key: string; readonly value: string }>`
      SELECT key, value FROM memory_profile
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => {
        const byKey = new Map(rows.map((row) => [row.key, row.value]));
        return {
          name: byKey.get("name") ?? EMPTY_MEMORY_PROFILE.name,
          addressAs: byKey.get("addressAs") ?? EMPTY_MEMORY_PROFILE.addressAs,
          role: byKey.get("role") ?? EMPTY_MEMORY_PROFILE.role,
          designTaste: byKey.get("designTaste") ?? EMPTY_MEMORY_PROFILE.designTaste,
          tone: byKey.get("tone") ?? EMPTY_MEMORY_PROFILE.tone,
          stack: byKey.get("stack") ?? EMPTY_MEMORY_PROFILE.stack,
          goals: byKey.get("goals") ?? EMPTY_MEMORY_PROFILE.goals,
        };
      }),
      mapError("getProfile"),
    );

  const updateProfile: ChatMemoryStore["Service"]["updateProfile"] = Effect.fn(
    "ChatMemoryStore.updateProfile",
  )(function* (profile, now) {
    const timestamp = DateTime.formatIso(now ?? (yield* DateTime.now));
    for (const key of PROFILE_KEYS) {
      const value = profile[key].trim();
      if (value.length > 0) {
        const inspection = inspectFactText(value);
        if (!inspection.allowed) {
          return yield* new ChatMemoryStoreError({
            operation: "updateProfile",
            cause: new Error(inspection.reason ?? "Profile field contains blocked secret content."),
          });
        }
      }
      yield* sql`
        INSERT INTO memory_profile (key, value, updated_at)
        VALUES (${key}, ${value}, ${timestamp})
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `.pipe(mapError(`updateProfile:${key}`));
    }
    return yield* getProfile();
  }, mapError("updateProfile"));

  const setDecayWindowDays: ChatMemoryStore["Service"]["setDecayWindowDays"] = (days) =>
    days > 0
      ? writeSetting(SETTINGS_KEY_DECAY_WINDOW_DAYS, String(Math.trunc(days)))
      : Effect.fail(
          new ChatMemoryStoreError({
            operation: "setDecayWindowDays",
            cause: new Error("The decay window must be a positive number of days."),
          }),
        );

  const markExtraction: ChatMemoryStore["Service"]["markExtraction"] = Effect.fn(
    "ChatMemoryStore.markExtraction",
  )(function* (now) {
    const at = DateTime.formatIso(now ?? (yield* DateTime.now));
    yield* writeSetting(SETTINGS_KEY_LAST_EXTRACTION_AT, at);
    yield* writeSetting(SETTINGS_KEY_DECAY_WATERMARK, at);
  }, mapError("markExtraction"));

  const toMemoryFact = (row: typeof MemoryFactDbRow.Type): MemoryFact => ({
    factId: row.factId,
    scope: row.scope,
    ownerProjectId: row.ownerProjectId,
    text: row.text,
    kind: row.kind,
    category: row.category,
    source: row.source,
    confidence: row.confidence,
    pinned: row.pinned !== 0,
    sensitive: row.sensitive !== 0,
    sourceLabel: row.sourceLabel,
    sourceThreadId: row.sourceThreadId,
    importance: row.importance,
    learnedAt: row.learnedAt,
    lastUsedAt: row.lastUsedAt,
    deletedAt: row.deletedAt,
  });

  const selectFactRows = SqlSchema.findAll({
    Request: Schema.Struct({
      scope: Schema.optional(Schema.Literals(["personal", "work"])),
      ownerProjectId: Schema.optional(Schema.NullOr(ProjectId)),
      factId: Schema.optional(MemoryFactId),
      includeDeleted: Schema.Boolean,
      onlySuperseded: Schema.optional(Schema.Boolean),
    }),
    Result: MemoryFactDbRow,
    execute: (request) => sql`
      SELECT
        fact_id AS "factId",
        scope,
        owner_project_id AS "ownerProjectId",
        text,
        kind,
        category,
        source,
        confidence,
        pinned,
        sensitive,
        source_label AS "sourceLabel",
        source_thread_id AS "sourceThreadId",
        importance,
        learned_at AS "learnedAt",
        last_used_at AS "lastUsedAt",
        deleted_at AS "deletedAt"
      FROM memory_facts
      WHERE ${sql.and([
        ...(request.includeDeleted ? [] : [sql`deleted_at IS NULL`]),
        ...(request.onlySuperseded
          ? [sql`superseded_by IS NOT NULL`]
          : [sql`superseded_by IS NULL`]),
        ...(request.scope === undefined ? [] : [sql`scope = ${request.scope}`]),
        ...(request.ownerProjectId === undefined
          ? []
          : request.ownerProjectId === null
            ? [sql`owner_project_id IS NULL`]
            : [sql`owner_project_id = ${request.ownerProjectId}`]),
        ...(request.factId === undefined ? [] : [sql`fact_id = ${request.factId}`]),
      ])}
      ORDER BY pinned DESC, learned_at DESC, fact_id ASC
    `,
  });

  const selectFacts = (request: {
    readonly scope?: MemoryScope | undefined;
    readonly ownerProjectId?: ProjectId | null | undefined;
    readonly factId?: MemoryFactId | undefined;
    readonly includeDeleted: boolean;
    readonly onlySuperseded?: boolean | undefined;
  }) => selectFactRows(request).pipe(Effect.map((rows) => rows.map(toMemoryFact)));

  const isStale = (fact: MemoryFact, settings: ChatMemorySettings, now: DateTime.Utc): boolean => {
    const reference = fact.lastUsedAt ?? fact.learnedAt;
    // Rows only ever hold timestamps this store wrote, so the parse cannot fail.
    const idleMs =
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(DateTime.makeUnsafe(reference));
    // Only facts already old enough matter; a future timestamp is never stale.
    return idleMs > settings.decayWindowDays * 24 * 60 * 60 * 1000;
  };

  const withStaleness = (
    rows: ReadonlyArray<MemoryFact>,
    settings: ChatMemorySettings,
    now: DateTime.Utc,
  ): ReadonlyArray<MemoryFactRecord> =>
    rows.map((fact) => ({ ...fact, stale: isStale(fact, settings, now) }));

  const saveFacts: ChatMemoryStore["Service"]["saveFacts"] = Effect.fn("ChatMemoryStore.saveFacts")(
    function* (input) {
      const now = input.now ?? (yield* DateTime.now);
      const timestamp = DateTime.formatIso(now);
      const settings = yield* getSettings();
      // Master switch off: the save path writes nothing at all.
      if (!settings.enabled) {
        return { saved: [], refreshed: [], refused: [] };
      }
      const saved: Array<MemoryFactRecord> = [];
      const refreshed: Array<MemoryFactRecord> = [];
      const refused: Array<{ text: string; reason: string }> = [];
      for (const fact of input.facts) {
        // Hard blocklist before any write: credentials and file dumps never reach the database.
        const inspection = inspectFactText(fact.text);
        if (!inspection.allowed) {
          refused.push({ text: fact.text, reason: inspection.reason ?? "blocked" });
          continue;
        }
        const category = classifyCategory(fact.text, fact.scope, fact.kind);
        if (fact.scope === "personal" && !settings.learnAboutMe) continue;
        if (fact.scope === "work" && !settings.learnProjectFacts) continue;
        if (!settings.categoryToggles[category]) continue;

        const ownerProjectId = fact.scope === "work" ? input.projectId : null;
        const existing = yield* selectFacts({
          scope: fact.scope,
          ownerProjectId,
          includeDeleted: false,
        }).pipe(NodeSqliteClient.readOnly, mapError("saveFacts"));
        const textKey = normalizeFactText(fact.text);
        const duplicate = existing.find((row) => normalizeFactText(row.text) === textKey);
        if (duplicate !== undefined) {
          // Re-observed, not new: bump the existing row's last-seen time so decay restarts.
          yield* sql`
            UPDATE memory_facts
            SET last_used_at = ${timestamp},
                importance = MAX(importance, ${fact.importance})
            WHERE fact_id = ${duplicate.factId}
          `.pipe(mapError("saveFacts"));
          const updated: MemoryFactRecord = {
            ...duplicate,
            importance: Math.max(duplicate.importance, fact.importance),
            lastUsedAt: timestamp,
            stale: false,
          };
          refreshed.push(updated);
          continue;
        }

        const record: MemoryFact = {
          factId: MemoryFactId.make(`fact_${NodeCrypto.randomUUID()}`),
          scope: fact.scope,
          ownerProjectId,
          text: fact.text,
          kind: fact.kind,
          category,
          source: "stated",
          confidence: "certain",
          pinned: false,
          sensitive: false,
          sourceLabel: input.sourceLabel,
          sourceThreadId: input.threadId,
          importance: fact.importance,
          learnedAt: timestamp,
          lastUsedAt: timestamp,
          deletedAt: null,
        };
        yield* sql`
          INSERT INTO memory_facts (
            fact_id, scope, owner_project_id, text, text_key, kind,
            category, source, confidence, pinned, sensitive,
            source_label, source_thread_id, importance, learned_at, last_used_at, deleted_at
          )
          VALUES (
            ${record.factId}, ${record.scope}, ${record.ownerProjectId}, ${record.text},
            ${textKey}, ${record.kind}, ${record.category}, ${record.source},
            ${record.confidence}, ${record.pinned ? 1 : 0}, ${record.sensitive ? 1 : 0},
            ${record.sourceLabel}, ${record.sourceThreadId},
            ${record.importance}, ${record.learnedAt}, ${record.lastUsedAt}, NULL
          )
        `.pipe(mapError("saveFacts"));

        // Supersede any active fact sharing the same single-valued conflict topic key.
        const topicKey = extractConflictTopicKey(fact.text);
        if (topicKey !== null) {
          for (const prev of existing) {
            if (extractConflictTopicKey(prev.text) === topicKey) {
              yield* sql`
                UPDATE memory_facts
                SET superseded_by = ${record.factId},
                    superseded_at = ${timestamp}
                WHERE fact_id = ${prev.factId} AND superseded_by IS NULL
              `.pipe(mapError("saveFacts:supersede"));
            }
          }
        }

        saved.push({ ...record, stale: false });
      }
      return { saved, refreshed, refused };
    },
    mapError("saveFacts"),
  );

  const recallBlock: ChatMemoryStore["Service"]["recallBlock"] = Effect.fn(
    "ChatMemoryStore.recallBlock",
  )(function* (input) {
    const now = input.now ?? (yield* DateTime.now);
    const settings = yield* getSettings();
    // Master switch off: the retrieve path returns nothing, live, on every call.
    if (!settings.enabled) return "";
    const profile = yield* getProfile();
    const rows = yield* selectFacts({ includeDeleted: false }).pipe(
      NodeSqliteClient.readOnly,
      mapError("recallBlock"),
    );
    // Personal facts apply everywhere; work facts never leave their owning project or notebook.
    const inScope = rows.filter(
      (row) =>
        (row.scope === "personal" || row.ownerProjectId === input.projectId) &&
        (!row.sensitive ||
          (input.queryText !== undefined &&
            input.queryText.toLowerCase().includes(row.text.toLowerCase().slice(0, 12)))),
    );
    const live = withStaleness(inScope, settings, now).filter((row) => !row.stale);
    const profileLines: Array<string> = [];
    if (profile.name) profileLines.push(`- Name: ${profile.name}`);
    if (profile.addressAs) profileLines.push(`- Address as: ${profile.addressAs}`);
    if (profile.role) profileLines.push(`- Role: ${profile.role}`);
    if (profile.designTaste) profileLines.push(`- Design taste: ${profile.designTaste}`);
    if (profile.tone) profileLines.push(`- Tone: ${profile.tone}`);
    if (profile.stack) profileLines.push(`- Stack: ${profile.stack}`);
    if (profile.goals) profileLines.push(`- Goals: ${profile.goals}`);

    if (live.length === 0 && profileLines.length === 0) return "";
    const ranked = live
      .toSorted(
        (a, b) =>
          scoreFactForQuery(b, input.queryText) - scoreFactForQuery(a, input.queryText) ||
          (b.lastUsedAt ?? b.learnedAt).localeCompare(a.lastUsedAt ?? a.learnedAt),
      )
      .slice(0, MAX_RECALLED_FACTS);
    const header =
      "Memory about the user and this project (recalled from earlier conversations; may be out of date):";
    const lines: Array<string> = [...profileLines];
    let used = estimateTextTokens(header) + estimateTextTokens(profileLines.join("\n"));
    for (const fact of ranked) {
      const line =
        fact.scope === "personal"
          ? `- ${fact.text}`
          : `- ${fact.text} (learned in ${fact.sourceLabel})`;
      const cost = estimateTextTokens(line);
      if (used + cost > CHAT_MEMORY_CONTEXT_TOKENS) continue;
      used += cost;
      lines.push(line);
    }
    if (lines.length === 0) return "";
    // Touch what was recalled so decay measures attention, not age alone.
    yield* Effect.forEach(ranked, (fact) =>
      sql`UPDATE memory_facts SET last_used_at = ${DateTime.formatIso(now)} WHERE fact_id = ${fact.factId}`.pipe(
        mapError("recallBlock"),
      ),
    ).pipe(Effect.asVoid);
    return `${header}\n${lines.join("\n")}`;
  }, mapError("recallBlock"));

  const listFacts: ChatMemoryStore["Service"]["listFacts"] = Effect.fn("ChatMemoryStore.listFacts")(
    function* (input) {
      const now = input?.now ?? (yield* DateTime.now);
      const settings = yield* getSettings();
      const rows = yield* selectFacts({
        includeDeleted: input?.includeDeleted === true,
        ...(input?.scope === undefined ? {} : { scope: input.scope }),
        ...(input?.ownerProjectId === undefined ? {} : { ownerProjectId: input.ownerProjectId }),
      }).pipe(NodeSqliteClient.readOnly, mapError("listFacts"));
      return withStaleness(rows, settings, now);
    },
    mapError("listFacts"),
  );

  const updateFact: ChatMemoryStore["Service"]["updateFact"] = Effect.fn(
    "ChatMemoryStore.updateFact",
  )(function* (input) {
    const inspection = inspectFactText(input.text);
    if (!inspection.allowed) {
      return yield* new ChatMemoryStoreError({
        operation: "updateFact",
        cause: new Error(inspection.reason ?? "Fact text contains blocked secret content."),
      });
    }
    const rows = yield* selectFacts({ factId: input.factId, includeDeleted: false }).pipe(
      NodeSqliteClient.readOnly,
      mapError("updateFact"),
    );
    const existing = rows[0];
    if (!existing) return false;
    const textKey = normalizeFactText(input.text);
    const category = input.category ?? existing.category;
    yield* sql`
      UPDATE memory_facts
      SET text = ${input.text.trim()},
          text_key = ${textKey},
          category = ${category}
      WHERE fact_id = ${input.factId}
    `.pipe(mapError("updateFact"));
    return true;
  }, mapError("updateFact"));

  const pinFact: ChatMemoryStore["Service"]["pinFact"] = Effect.fn("ChatMemoryStore.pinFact")(
    function* (input) {
      const rows = yield* selectFacts({ factId: input.factId, includeDeleted: false }).pipe(
        NodeSqliteClient.readOnly,
        mapError("pinFact"),
      );
      if (rows.length === 0) return false;
      yield* sql`
      UPDATE memory_facts SET pinned = ${input.pinned ? 1 : 0} WHERE fact_id = ${input.factId}
    `.pipe(mapError("pinFact"));
      return true;
    },
    mapError("pinFact"),
  );

  const deleteFact: ChatMemoryStore["Service"]["deleteFact"] = Effect.fn(
    "ChatMemoryStore.deleteFact",
  )(function* (factId, now) {
    const timestamp = DateTime.formatIso(now ?? (yield* DateTime.now));
    const rows = yield* selectFacts({ factId, includeDeleted: false }).pipe(
      NodeSqliteClient.readOnly,
      mapError("deleteFact"),
    );
    if (rows.length === 0) return false;
    yield* sql`
        UPDATE memory_facts SET deleted_at = ${timestamp} WHERE fact_id = ${factId}
      `.pipe(mapError("deleteFact"));
    return true;
  }, mapError("deleteFact"));

  const forgetEverything: ChatMemoryStore["Service"]["forgetEverything"] = Effect.fn(
    "ChatMemoryStore.forgetEverything",
  )(function* (now) {
    const timestamp = DateTime.formatIso(now ?? (yield* DateTime.now));
    const rows = yield* selectFacts({ includeDeleted: false }).pipe(
      NodeSqliteClient.readOnly,
      mapError("forgetEverything"),
    );
    yield* sql`UPDATE memory_facts SET deleted_at = ${timestamp} WHERE deleted_at IS NULL`.pipe(
      mapError("forgetEverything"),
    );
    yield* sql`DELETE FROM memory_facts WHERE superseded_by IS NOT NULL`.pipe(
      mapError("forgetEverything"),
    );
    yield* sql`DELETE FROM memory_profile`.pipe(mapError("forgetEverything"));
    return rows.length;
  }, mapError("forgetEverything"));

  const listHistory: ChatMemoryStore["Service"]["listHistory"] = Effect.fn(
    "ChatMemoryStore.listHistory",
  )(function* (nowInput) {
    const now = nowInput ?? (yield* DateTime.now);
    const settings = yield* getSettings();
    const rows = yield* selectFacts({
      includeDeleted: true,
      onlySuperseded: true,
    }).pipe(NodeSqliteClient.readOnly, mapError("listHistory"));
    return withStaleness(rows, settings, now);
  }, mapError("listHistory"));

  const MemorySuggestionRow = Schema.Struct({
    suggestionId: Schema.String,
    scope: Schema.Literals(["personal", "work"]),
    ownerProjectId: Schema.NullOr(ProjectId),
    text: Schema.String,
    category: MemoryCategory,
    kind: Schema.Literals(["preference", "profile", "convention", "decision", "detail"]),
    evidence: Schema.String,
    signalCount: Schema.Int,
    confidence: MemoryConfidence,
    status: MemorySuggestionStatus,
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  });

  const selectPendingSuggestions = SqlSchema.findAll({
    Request: Schema.Struct({}),
    Result: MemorySuggestionRow,
    execute: () => sql`
      SELECT
        suggestion_id AS "suggestionId",
        scope,
        owner_project_id AS "ownerProjectId",
        text,
        category,
        kind,
        evidence,
        signal_count AS "signalCount",
        confidence,
        status,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM memory_suggestions
      WHERE status = 'pending'
      ORDER BY updated_at DESC, suggestion_id ASC
    `,
  });

  const listSuggestions: ChatMemoryStore["Service"]["listSuggestions"] = Effect.fn(
    "ChatMemoryStore.listSuggestions",
  )(
    () => selectPendingSuggestions({}).pipe(NodeSqliteClient.readOnly, mapError("listSuggestions")),
    mapError("listSuggestions"),
  );

  const acceptSuggestion: ChatMemoryStore["Service"]["acceptSuggestion"] = Effect.fn(
    "ChatMemoryStore.acceptSuggestion",
  )(function* (input) {
    const timestamp = DateTime.formatIso(input.now ?? (yield* DateTime.now));
    const rows = yield* sql<typeof MemorySuggestionRow.Type>`
      SELECT
        suggestion_id AS "suggestionId",
        scope,
        owner_project_id AS "ownerProjectId",
        text,
        category,
        kind,
        evidence,
        signal_count AS "signalCount",
        confidence,
        status,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM memory_suggestions
      WHERE suggestion_id = ${input.suggestionId} AND status = 'pending'
    `.pipe(NodeSqliteClient.readOnly, mapError("acceptSuggestion"));
    const suggestion = rows[0];
    if (!suggestion) return false;
    const finalText = (input.text ?? suggestion.text).trim();
    const inspection = inspectFactText(finalText);
    if (!inspection.allowed) {
      return yield* new ChatMemoryStoreError({
        operation: "acceptSuggestion",
        cause: new Error(inspection.reason ?? "Suggestion text contains blocked secret content."),
      });
    }
    const factId = MemoryFactId.make(`fact_${NodeCrypto.randomUUID()}`);
    const textKey = normalizeFactText(finalText);
    yield* sql`
      INSERT INTO memory_facts (
        fact_id, scope, owner_project_id, text, text_key, kind,
        category, source, confidence, pinned, sensitive,
        source_label, source_thread_id, importance, learned_at, last_used_at, deleted_at
      )
      VALUES (
        ${factId}, ${suggestion.scope}, ${suggestion.ownerProjectId}, ${finalText},
        ${textKey}, ${suggestion.kind}, ${suggestion.category}, 'learned',
        ${suggestion.confidence}, 0, 0,
        ${suggestion.evidence}, NULL, 2, ${timestamp}, ${timestamp}, NULL
      )
    `.pipe(mapError("acceptSuggestion"));
    yield* sql`
      UPDATE memory_suggestions
      SET status = 'accepted', updated_at = ${timestamp}
      WHERE suggestion_id = ${input.suggestionId}
    `.pipe(mapError("acceptSuggestion"));
    return true;
  }, mapError("acceptSuggestion"));

  const rejectSuggestion: ChatMemoryStore["Service"]["rejectSuggestion"] = Effect.fn(
    "ChatMemoryStore.rejectSuggestion",
  )(function* (suggestionId, nowInput) {
    const timestamp = DateTime.formatIso(nowInput ?? (yield* DateTime.now));
    const rows = yield* sql<{ readonly suggestionId: string }>`
      SELECT suggestion_id AS "suggestionId"
      FROM memory_suggestions
      WHERE suggestion_id = ${suggestionId} AND status = 'pending'
    `.pipe(NodeSqliteClient.readOnly, mapError("rejectSuggestion"));
    if (rows.length === 0) return false;
    yield* sql`
      UPDATE memory_suggestions
      SET status = 'rejected', updated_at = ${timestamp}
      WHERE suggestion_id = ${suggestionId}
    `.pipe(mapError("rejectSuggestion"));
    return true;
  }, mapError("rejectSuggestion"));

  const recordBehaviorSignal: ChatMemoryStore["Service"]["recordBehaviorSignal"] = Effect.fn(
    "ChatMemoryStore.recordBehaviorSignal",
  )(function* (input) {
    const timestamp = DateTime.formatIso(input.now ?? (yield* DateTime.now));
    const settings = yield* getSettings();
    if (!settings.enabled || !settings.categoryToggles[input.category]) return;
    const inspection = inspectFactText(input.text);
    if (!inspection.allowed) return;

    const existing = yield* sql<{ readonly count: number }>`
      SELECT count FROM memory_behavior_signals WHERE signal_key = ${input.signalKey}
    `.pipe(NodeSqliteClient.readOnly, mapError("recordBehaviorSignal"));
    const nextCount = (existing[0]?.count ?? 0) + 1;
    yield* sql`
      INSERT INTO memory_behavior_signals (
        signal_key, category, scope, owner_project_id, text, evidence, count, last_seen_at
      )
      VALUES (
        ${input.signalKey}, ${input.category}, ${input.scope}, ${input.ownerProjectId},
        ${input.text}, ${input.evidence}, ${nextCount}, ${timestamp}
      )
      ON CONFLICT (signal_key) DO UPDATE SET
        count = excluded.count,
        evidence = excluded.evidence,
        last_seen_at = excluded.last_seen_at
    `.pipe(mapError("recordBehaviorSignal"));

    // 3 consistent signals in low-risk taste category become an active learned fact unless askBeforeSaving is on.
    const isLowRiskTaste = input.category === "taste" && !settings.askBeforeSaving;
    if (isLowRiskTaste && nextCount >= 3) {
      const factId = MemoryFactId.make(`fact_${NodeCrypto.randomUUID()}`);
      const textKey = normalizeFactText(input.text);
      yield* sql`
        INSERT OR IGNORE INTO memory_facts (
          fact_id, scope, owner_project_id, text, text_key, kind,
          category, source, confidence, pinned, sensitive,
          source_label, source_thread_id, importance, learned_at, last_used_at, deleted_at
        )
        VALUES (
          ${factId}, ${input.scope}, ${input.ownerProjectId}, ${input.text},
          ${textKey}, 'preference', 'taste', 'learned', 'likely', 0, 0,
          ${input.evidence}, NULL, 2, ${timestamp}, ${timestamp}, NULL
        )
      `.pipe(mapError("recordBehaviorSignal:promote"));
      return;
    }

    // Identity, personal, rules, and project facts inferred from behavior always go to Suggested.
    if (!isLowRiskTaste) {
      const suggestionId = `sug_${NodeCrypto.randomUUID()}`;
      const textKey = normalizeFactText(input.text);
      const kind: MemoryFactKind =
        input.category === "project"
          ? "convention"
          : input.category === "taste"
            ? "preference"
            : "profile";
      const existingSug = yield* sql<{ readonly suggestionId: string }>`
        SELECT suggestion_id AS "suggestionId"
        FROM memory_suggestions
        WHERE text_key = ${textKey} AND status = 'pending'
      `.pipe(NodeSqliteClient.readOnly, mapError("recordBehaviorSignal:checkSuggestion"));
      if (existingSug[0]) {
        yield* sql`
          UPDATE memory_suggestions
          SET signal_count = ${nextCount}, evidence = ${input.evidence}, updated_at = ${timestamp}
          WHERE suggestion_id = ${existingSug[0].suggestionId}
        `.pipe(mapError("recordBehaviorSignal:updateSuggestion"));
      } else {
        yield* sql`
          INSERT INTO memory_suggestions (
            suggestion_id, scope, owner_project_id, text, text_key, category, kind,
            evidence, signal_count, confidence, status, created_at, updated_at
          )
          VALUES (
            ${suggestionId}, ${input.scope}, ${input.ownerProjectId}, ${input.text},
            ${textKey}, ${input.category}, ${kind}, ${input.evidence}, ${nextCount},
            'likely', 'pending', ${timestamp}, ${timestamp}
          )
        `.pipe(mapError("recordBehaviorSignal:insertSuggestion"));
      }
    }
  }, mapError("recordBehaviorSignal"));

  const getGuidedProfile: ChatMemoryStore["Service"]["getGuidedProfile"] = Effect.fn(
    "ChatMemoryStore.getGuidedProfile",
  )(function* () {
    const rows = yield* readSettings({}).pipe(
      NodeSqliteClient.readOnly,
      mapError("getGuidedProfile"),
    );
    const raw = rows.find((row) => row.key === SETTINGS_KEY_GUIDED_PROFILE)?.value;
    if (!raw) return EMPTY_GUIDED_PROFILE_STATE;
    return yield* decodeGuidedProfile(raw).pipe(
      Effect.orElseSucceed(() => EMPTY_GUIDED_PROFILE_STATE),
    );
  }, mapError("getGuidedProfile"));

  const saveGuidedProfile: ChatMemoryStore["Service"]["saveGuidedProfile"] = Effect.fn(
    "ChatMemoryStore.saveGuidedProfile",
  )(function* (state, nowInput) {
    const serialized = yield* encodeGuidedProfile(state).pipe(mapError("saveGuidedProfile"));
    yield* writeSetting(SETTINGS_KEY_GUIDED_PROFILE, serialized);
    if (state.completed) {
      const currentProfile = yield* getProfile();
      const answers = state.answers;
      yield* updateProfile(
        {
          name: answers["name"]?.trim() || currentProfile.name,
          addressAs: answers["addressAs"]?.trim() || currentProfile.addressAs,
          role: answers["role"]?.trim() || currentProfile.role,
          designTaste: answers["designTaste"]?.trim() || currentProfile.designTaste,
          tone: answers["tone"]?.trim() || currentProfile.tone,
          stack: answers["stack"]?.trim() || currentProfile.stack,
          goals: answers["goals"]?.trim() || currentProfile.goals,
        },
        nowInput,
      );
    }
    return state;
  }, mapError("saveGuidedProfile"));

  return ChatMemoryStore.of({
    getSettings,
    setEnabled,
    updateSettings,
    setDecayWindowDays,
    getProfile,
    updateProfile,
    markExtraction,
    saveFacts,
    recallBlock,
    listFacts,
    updateFact,
    pinFact,
    deleteFact,
    forgetEverything,
    listHistory,
    listSuggestions,
    acceptSuggestion,
    rejectSuggestion,
    recordBehaviorSignal,
    getGuidedProfile,
    saveGuidedProfile,
  });
});

export const layer = Layer.effect(ChatMemoryStore, make);
