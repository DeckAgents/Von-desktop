import { layer } from "@effect/vitest";
import { ProjectId, ThreadId } from "@von/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as ChatMemoryStore from "./ChatMemoryStore.ts";

// Each test rebuilds the layer, so each one gets its own migrated in-memory database: a fresh
// store, no cross-test state.
layer(ChatMemoryStore.layer.pipe(Layer.provide(Sqlite.layerMemory)), { buildPerTest: true })(
  "chat memory store",
  (it) => {
    const NOW = DateTime.makeUnsafe("2026-06-01T00:00:00Z");
    const SIXTY_DAYS_AGO = DateTime.makeUnsafe("2026-04-02T00:00:00Z");
    const ONE_HUNDRED_DAYS_AGO = DateTime.makeUnsafe("2026-02-21T00:00:00Z");

    const NOTEBOOK_A = ProjectId.make("proj-notebook-a");
    const NOTEBOOK_B = ProjectId.make("proj-notebook-b");
    const CODE_PROJECT = ProjectId.make("proj-code");
    const DEFAULT_CHAT = ProjectId.make("proj-default-chats");
    const THREAD_A = ThreadId.make("thread-a");

    const preference = (text: string) => ({
      text,
      scope: "personal" as const,
      kind: "preference" as const,
      importance: 2,
    });

    const savePreference = (
      store: ChatMemoryStore.ChatMemoryStore["Service"],
      text: string,
      now: DateTime.Utc,
    ) =>
      store.saveFacts({
        projectId: NOTEBOOK_A,
        threadId: THREAD_A,
        sourceLabel: "chat: Research",
        facts: [preference(text)],
        now,
      });

    it.effect(
      "recalls a personal fact learned in notebook A inside notebook B and a code project",
      () =>
        Effect.gen(function* () {
          const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
          yield* savePreference(storeValue, "I prefer short answers", SIXTY_DAYS_AGO);
          const inB = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
          const inCode = yield* storeValue.recallBlock({ projectId: CODE_PROJECT, now: NOW });
          expect(inB).toContain("I prefer short answers");
          expect(inCode).toContain("I prefer short answers");
        }),
    );

    it.effect("never recalls a work fact outside its own container", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        yield* storeValue.saveFacts({
          projectId: NOTEBOOK_A,
          threadId: THREAD_A,
          sourceLabel: "chat: Research",
          facts: [
            {
              text: "We use pnpm in this project",
              scope: "work",
              kind: "convention",
              importance: 2,
            },
          ],
          now: SIXTY_DAYS_AGO,
        });
        const inA = yield* storeValue.recallBlock({ projectId: NOTEBOOK_A, now: NOW });
        const inB = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
        expect(inA).toContain("We use pnpm in this project");
        expect(inB).toBe("");
      }),
    );

    it.effect(
      "returns personal facts for the default container and never leaks work facts from notebooks or code projects",
      () =>
        Effect.gen(function* () {
          const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
          yield* savePreference(storeValue, "I prefer short answers", SIXTY_DAYS_AGO);
          yield* storeValue.saveFacts({
            projectId: NOTEBOOK_A,
            threadId: THREAD_A,
            sourceLabel: "chat: Notebook A",
            facts: [
              {
                text: "We decided to present on Friday",
                scope: "work",
                kind: "decision",
                importance: 2,
              },
            ],
            now: SIXTY_DAYS_AGO,
          });
          yield* storeValue.saveFacts({
            projectId: CODE_PROJECT,
            threadId: null,
            sourceLabel: "project: Code App",
            facts: [
              {
                text: "We use pnpm in this repository",
                scope: "work",
                kind: "convention",
                importance: 2,
              },
            ],
            now: SIXTY_DAYS_AGO,
          });

          const inDefault = yield* storeValue.recallBlock({ projectId: DEFAULT_CHAT, now: NOW });
          const inNotebookB = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
          const inNotebookA = yield* storeValue.recallBlock({ projectId: NOTEBOOK_A, now: NOW });

          expect(inDefault).toContain("I prefer short answers");
          expect(inDefault).not.toContain("We decided to present on Friday");
          expect(inDefault).not.toContain("We use pnpm in this repository");

          expect(inNotebookB).toContain("I prefer short answers");
          expect(inNotebookB).not.toContain("We decided to present on Friday");
          expect(inNotebookB).not.toContain("We use pnpm in this repository");

          expect(inNotebookA).toContain("I prefer short answers");
          expect(inNotebookA).toContain("We decided to present on Friday");
          expect(inNotebookA).not.toContain("We use pnpm in this repository");
        }),
    );

    it.effect("honors a deletion from the very next recall", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        const { saved } = yield* savePreference(
          storeValue,
          "I prefer short answers",
          SIXTY_DAYS_AGO,
        );
        const before = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
        const removed = yield* storeValue.deleteFact(saved[0]!.factId, NOW);
        const after = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
        expect(before).toContain("I prefer short answers");
        expect(removed).toBe(true);
        expect(after).toBe("");
      }),
    );

    it.effect("refuses a fake API key instead of storing it", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        const refused = yield* savePreference(
          storeValue,
          "My API key is sk-test-1234567890abcdef",
          NOW,
        );
        const rows = yield* storeValue.listFacts({ now: NOW });
        expect(refused.saved).toHaveLength(0);
        expect(refused.refused).toEqual([
          { text: "My API key is sk-test-1234567890abcdef", reason: "api-key" },
        ]);
        expect(rows).toHaveLength(0);
      }),
    );

    it.effect("deduplicates by normalized text within scope and owner", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        const first = yield* savePreference(storeValue, "I prefer short answers.", SIXTY_DAYS_AGO);
        const second = yield* savePreference(storeValue, "i prefer short answers", NOW);
        const rows = yield* storeValue.listFacts({ now: NOW });
        expect(first.saved).toHaveLength(1);
        expect(second.saved).toHaveLength(0);
        expect(second.refreshed).toHaveLength(1);
        // The existing row's last-seen time moved instead of a second row appearing.
        expect(rows).toHaveLength(1);
        expect(rows[0]!.lastUsedAt).toBe(DateTime.formatIso(NOW));
      }),
    );

    it.effect("keeps the same wording in two containers as separate work facts", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        for (const projectId of [NOTEBOOK_A, NOTEBOOK_B]) {
          yield* storeValue.saveFacts({
            projectId,
            threadId: null,
            sourceLabel: "chat: Setup",
            facts: [
              {
                text: "We use pnpm in this project",
                scope: "work",
                kind: "convention",
                importance: 2,
              },
            ],
            now: NOW,
          });
        }
        const rows = yield* storeValue.listFacts({ now: NOW });
        expect(rows).toHaveLength(2);
        expect(new Set(rows.map((row) => row.ownerProjectId))).toEqual(
          new Set([NOTEBOOK_A.toString(), NOTEBOOK_B.toString()]),
        );
      }),
    );

    it.effect("drops stale personal facts from recall without deleting them", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        const { saved } = yield* savePreference(
          storeValue,
          "I prefer short answers",
          ONE_HUNDRED_DAYS_AGO,
        );
        const block = yield* storeValue.recallBlock({ projectId: NOTEBOOK_A, now: NOW });
        const rows = yield* storeValue.listFacts({ includeDeleted: true, now: NOW });
        // Excluded from prompts...
        expect(block).toBe("");
        // ...but the user's data is still there, flagged stale for the settings page.
        expect(rows).toHaveLength(1);
        expect(rows[0]!.stale).toBe(true);
        expect(rows[0]!.deletedAt).toBeNull();
        expect(saved[0]!.factId).toBeDefined();
      }),
    );

    it.effect("stops both saving and recalling when the master switch is off", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        yield* savePreference(storeValue, "I prefer short answers", SIXTY_DAYS_AGO);
        yield* storeValue.setEnabled(false);
        const blocked = yield* savePreference(storeValue, "I like dark mode", NOW);
        const recall = yield* storeValue.recallBlock({ projectId: NOTEBOOK_A, now: NOW });
        const settings = yield* storeValue.getSettings();
        const rows = yield* storeValue.listFacts({ now: NOW });
        expect(blocked).toEqual({ saved: [], refreshed: [], refused: [] });
        expect(recall).toBe("");
        expect(settings.enabled).toBe(false);
        // Only the fact saved before the switch was flipped exists.
        expect(rows).toHaveLength(1);
      }),
    );

    it.effect("forgets everything with one call and keeps rows recoverable from disk", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        yield* storeValue.saveFacts({
          projectId: NOTEBOOK_A,
          threadId: THREAD_A,
          sourceLabel: "chat: Research",
          // Personal facts dedupe across containers, so saving the same pair for notebook B adds
          // nothing — two facts exist, and "forget everything" clears both.
          facts: [preference("I prefer short answers"), preference("I like dark mode")],
          now: NOW,
        });
        const before = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
        const removed = yield* storeValue.forgetEverything(NOW);
        const after = yield* storeValue.recallBlock({ projectId: NOTEBOOK_B, now: NOW });
        const rows = yield* storeValue.listFacts({ includeDeleted: true, now: NOW });
        expect(before).toContain("I prefer short answers");
        expect(removed).toBe(2);
        expect(after).toBe("");
        expect(rows.every((row) => row.deletedAt !== null)).toBe(true);
      }),
    );

    it.effect("supersedes conflicting facts and moves the old fact to history", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        yield* storeValue.saveFacts({
          projectId: NOTEBOOK_A,
          threadId: THREAD_A,
          sourceLabel: "chat: Intro",
          facts: [{ text: "My name is Alex.", scope: "personal", kind: "profile", importance: 3 }],
          now: NOW,
        });
        yield* storeValue.saveFacts({
          projectId: NOTEBOOK_A,
          threadId: THREAD_A,
          sourceLabel: "chat: Correction",
          facts: [{ text: "My name is Sam.", scope: "personal", kind: "profile", importance: 3 }],
          now: NOW,
        });
        const active = yield* storeValue.listFacts({ now: NOW });
        const history = yield* storeValue.listHistory(NOW);
        expect(active.map((f) => f.text)).toEqual(["My name is Sam."]);
        expect(history.map((f) => f.text)).toEqual(["My name is Alex."]);
      }),
    );

    it.effect("promotes 3 taste signals to active learned fact and routes rules to Suggested", () =>
      Effect.gen(function* () {
        const storeValue = yield* ChatMemoryStore.ChatMemoryStore;
        for (let i = 0; i < 3; i += 1) {
          yield* storeValue.recordBehaviorSignal({
            signalKey: "taste:no-shadows",
            category: "taste",
            scope: "personal",
            ownerProjectId: null,
            text: "Prefer flat cards without drop shadows",
            evidence: "you removed shadows in 3 redesigns",
            now: NOW,
          });
        }
        yield* storeValue.recordBehaviorSignal({
          signalKey: "rule:no-any",
          category: "rule",
          scope: "personal",
          ownerProjectId: null,
          text: "Never use TypeScript any",
          evidence: "corrected in 1 review",
          now: NOW,
        });
        const facts = yield* storeValue.listFacts({ now: NOW });
        const suggestions = yield* storeValue.listSuggestions();
        expect(
          facts.some(
            (f) => f.text === "Prefer flat cards without drop shadows" && f.source === "learned",
          ),
        ).toBe(true);
        expect(suggestions.some((s) => s.text === "Never use TypeScript any")).toBe(true);
      }),
    );
  },
);
