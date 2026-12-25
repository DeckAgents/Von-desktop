import { layer } from "@effect/vitest";
import { ProjectId } from "@von/contracts";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect } from "vite-plus/test";

import migration133 from "../persistence/Migrations/133_Memory.ts";
import { layer as layerMemoryStore, looksLikeSecret, MemoryStore } from "./MemoryStore.ts";

const makeTestLayer = () => {
  const clientLayer = NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.orDie);
  const schemaSetup = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TABLE IF NOT EXISTS memory_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `;
      yield* migration133;
    }),
  ).pipe(Layer.provide(clientLayer));

  return Layer.mergeAll(
    clientLayer,
    schemaSetup,
    layerMemoryStore.pipe(Layer.provide(clientLayer)),
  );
};

layer(makeTestLayer())("MemoryStore", (it) => {
  it.effect("saves, updates duplicates by title, deletes, and clears memories", () =>
    Effect.gen(function* () {
      const store = yield* MemoryStore;
      yield* store.clear();

      const first = yield* store.save({
        title: "Answer style",
        content: "Use plain English and keep answers short.",
        source: "user",
      });
      expect(first.created).toBe(true);
      expect(first.memory.title).toBe("Answer style");

      // Same title updates in place instead of piling up duplicates.
      const updated = yield* store.save({
        title: "  answer   style ",
        content: "Always explain things in plain English with zero jargon.",
        source: "auto",
      });
      expect(updated.created).toBe(false);
      expect(updated.memory.id).toBe(first.memory.id);
      expect(updated.memory.content).toBe(
        "Always explain things in plain English with zero jargon.",
      );
      // User-authored entry keeps its 'user' source so it never auto-expires.
      expect(updated.memory.source).toBe("user");

      const all = yield* store.list();
      expect(all).toHaveLength(1);

      const deleted = yield* store.remove(first.memory.id);
      expect(deleted).toBe(true);
      expect(yield* store.remove(first.memory.id)).toBe(false);
      expect(yield* store.list()).toHaveLength(0);
    }),
  );

  it.effect("rejects secrets and empty inputs", () =>
    Effect.gen(function* () {
      const store = yield* MemoryStore;
      expect(looksLikeSecret("sk-proj-1234567890abcdefghijklmno")).toBe(true);
      expect(looksLikeSecret("password=supersecretvalue")).toBe(true);
      expect(looksLikeSecret("Keep working steps collapsed.")).toBe(false);

      const err = yield* store
        .save({
          title: "API key",
          content: "sk-proj-1234567890abcdefghijklmno",
        })
        .pipe(Effect.flip);
      expect(err.message).toMatch(/secrets/i);
    }),
  );

  it.effect("keeps project memories isolated and respects the enabled switch", () =>
    Effect.gen(function* () {
      const store = yield* MemoryStore;
      yield* store.clear();
      yield* store.setEnabled(true);

      const projA = "proj-a" as ProjectId;
      const projB = "proj-b" as ProjectId;

      yield* store.save({
        title: "Global style",
        content: "Keep settings clean and simple.",
        pinned: true,
      });
      yield* store.save({
        title: "Email provider",
        content: "Use Brevo for transactional emails.",
        projectId: projA,
      });
      yield* store.save({
        title: "Other project note",
        content: "Should never leak into project A.",
        projectId: projB,
      });

      const contextA = yield* store.renderContext({
        projectId: projA,
        promptText: "update email templates",
      });
      expect(contextA).toContain("Global style");
      expect(contextA).toContain("Email provider");
      expect(contextA).not.toContain("Other project note");

      yield* store.setEnabled(false);
      expect(yield* store.isEnabled()).toBe(false);
      expect(yield* store.renderContext({ projectId: projA, promptText: "email" })).toBe("");
      yield* store.setEnabled(true);
    }),
  );

  it.effect("auto-expires old unpinned auto notes but preserves pinned and user notes", () =>
    Effect.gen(function* () {
      const store = yield* MemoryStore;
      const sql = yield* SqlClient.SqlClient;
      yield* store.clear();

      const now = yield* DateTime.now;
      const oldDate = DateTime.formatIso(DateTime.subtract(now, { days: 90 }));
      const staleAuto = yield* store.save({
        title: "Old guess",
        content: "Temporary preference from long ago.",
        source: "auto",
      });
      const pinnedAuto = yield* store.save({
        title: "Pinned guess",
        content: "Keep this even if old.",
        source: "auto",
        pinned: true,
      });
      const oldUser = yield* store.save({
        title: "User note",
        content: "Explicitly written by the user.",
        source: "user",
      });

      yield* sql`UPDATE memories SET updated_at = ${oldDate}, last_used_at = NULL`;

      const remaining = yield* store.list();
      const ids = remaining.map((entry) => entry.id);
      expect(ids).not.toContain(staleAuto.memory.id);
      expect(ids).toContain(pinnedAuto.memory.id);
      expect(ids).toContain(oldUser.memory.id);
    }),
  );
});
