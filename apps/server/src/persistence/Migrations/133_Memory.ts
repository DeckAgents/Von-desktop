import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Single clean notebook table for Von's redesigned memory layer.
 * Each row stores one crisp title + one concise memory sentence.
 * `project_id = NULL` means global (shared across all chats); non-NULL stays inside that project.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      project_id TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_used_at TEXT
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS memories_scope_updated
    ON memories (project_id, pinned DESC, updated_at DESC)
  `;
});
