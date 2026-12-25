import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Adds `source_mode` ('chat' | 'code') and replaces the basename-only unique index so Code
// repos can hold identically named artifacts in different folders (`docs/spec.pdf` vs `exports/spec.pdf`).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const columns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('chat_documents')
  `;
  if (!columns.some((column) => column.name === "source_mode")) {
    yield* sql`ALTER TABLE chat_documents ADD COLUMN source_mode TEXT NOT NULL DEFAULT 'chat'`;
  }

  yield* sql`DROP INDEX IF EXISTS chat_documents_project_file`;
});
