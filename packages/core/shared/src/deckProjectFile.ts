import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { DeckProjectFile, DECK_PROJECT_FILE_SCHEMA_URL } from "@deckcode/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const DeckProjectFileFromJson = fromLenientJson(DeckProjectFile);

const decodeT3ProjectFile = Schema.decodeExit(DeckProjectFileFromJson);

export function parseT3ProjectFile(contents: string): DeckProjectFile | null {
  const decoded = decodeT3ProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildT3ProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(DeckProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: DECK_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
