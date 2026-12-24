import type { GeneratedDocument } from "@von/contracts";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";

type RecordValue = Record<string, unknown>;

/** A built document as the conversation shows it: a file name, and the document when known. */
export interface CreatedDocumentLineItem {
  readonly key: string;
  readonly fileName: string;
  readonly document: GeneratedDocument | null;
}

function asRecord(value: unknown): RecordValue | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RecordValue)
    : null;
}

function asJson(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/** A document-creation result carries the built document, not only a file name. */
export function isGeneratedDocument(value: unknown): value is GeneratedDocument {
  const record = asRecord(value);
  return (
    record !== null &&
    typeof record.documentId === "string" &&
    record.documentId.length > 0 &&
    typeof record.fileName === "string" &&
    record.fileName.length > 0 &&
    typeof record.format === "string" &&
    typeof record.relativePath === "string" &&
    typeof record.buildId === "string"
  );
}

function createdDocumentLineItem(value: unknown): CreatedDocumentLineItem | null {
  const record = asRecord(value);
  if (record === null) return null;
  if (typeof record.fileName !== "string" || record.fileName.length === 0) return null;
  if (typeof record.documentId !== "string" || record.documentId.length === 0) return null;
  return {
    key: record.documentId,
    fileName: record.fileName,
    document: isGeneratedDocument(record) ? record : null,
  };
}

/**
 * Documents built by a tool result, in the order the result lists them. Tolerates the direct
 * document shape, arrays, nested `document`/`documents` fields and JSON-encoded tool text.
 */
export function createdDocumentsFromToolOutput(
  value: unknown,
): ReadonlyArray<CreatedDocumentLineItem> {
  const documents: CreatedDocumentLineItem[] = [];
  const seen = new Set<string>();
  const visited = new WeakSet<object>();
  let remaining = 200;
  const collect = (candidate: unknown, depth: number) => {
    if (remaining <= 0 || depth > 8) return;
    remaining -= 1;
    if (typeof candidate === "string") {
      const decoded = asJson(candidate);
      if (decoded !== null) collect(decoded, depth + 1);
      return;
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) collect(item, depth + 1);
      return;
    }
    const record = asRecord(candidate);
    if (record === null) return;
    const item = createdDocumentLineItem(record);
    if (item !== null) {
      if (!seen.has(item.key)) {
        seen.add(item.key);
        documents.push(item);
      }
      return;
    }
    if (visited.has(record)) return;
    visited.add(record);
    for (const nested of Object.values(record)) collect(nested, depth + 1);
  };
  collect(value, 0);
  return documents;
}

/** The complete line a built document renders as: plain text, one line per file. */
export function createdDocumentLineText(
  document: Pick<CreatedDocumentLineItem, "fileName">,
): string {
  return m(msg("Created {fileName}", { fileName: document.fileName }));
}

export interface ToolOutputCarrier {
  readonly structuredPayload?:
    | { readonly type: string; readonly output?: unknown; readonly result?: unknown }
    | undefined;
  readonly toolData?: unknown;
}

export function workEntryToolOutput(entry: ToolOutputCarrier): unknown {
  const item = entry.structuredPayload;
  if (item?.type === "dynamic_tool") return item.output;
  if (item?.output !== undefined) return item.output;
  if (item?.result !== undefined) return item.result;
  const data = asRecord(entry.toolData);
  return data?.output ?? data?.result ?? data?.rawOutput ?? data?.content;
}

export function createdDocumentsForWorkEntry(
  entry: ToolOutputCarrier,
): ReadonlyArray<CreatedDocumentLineItem> {
  return createdDocumentsFromToolOutput(workEntryToolOutput(entry));
}
