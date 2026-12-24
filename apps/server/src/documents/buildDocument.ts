import {
  DocumentBuildError,
  type CreateDocumentInput,
  type DocumentContent,
} from "@von/contracts";
import * as Schema from "effect/Schema";

import { buildDocx } from "./buildDocx.ts";
import { buildPdf } from "./buildPdf.ts";
import { buildPptx } from "./buildPptx.ts";
import { buildCsv, buildHtml, buildMarkdown } from "./buildText.ts";
import { buildXlsx } from "./buildXlsx.ts";
import { buildZip, type ArchiveMember } from "./buildZip.ts";
import { applyTemplate } from "./templates.ts";

const isDocumentBuildError = Schema.is(DocumentBuildError);

/**
 * The format dispatcher: structured content in, real file bytes out. The model never emits a
 * binary format — every format here is assembled by a maintained writer library.
 */

export const FORMAT_EXTENSIONS: Readonly<Record<CreateDocumentInput["format"], string>> = {
  docx: ".docx",
  xlsx: ".xlsx",
  pptx: ".pptx",
  pdf: ".pdf",
  csv: ".csv",
  md: ".md",
  html: ".html",
  zip: ".zip",
};

/** The extension a correct file name ends with; storage appends it when missing. */
export const formatExtension = (format: CreateDocumentInput["format"]): string =>
  FORMAT_EXTENSIONS[format];

export interface BuildContext {
  /**
   * Reads an already-built file for zip members. Storage provides it with a path guard so a
   * member can only pull files from inside the notebook folder.
   */
  readonly readMember: (filePath: string) => Promise<Uint8Array>;
}

export const buildDocument = async (
  input: CreateDocumentInput,
  context: BuildContext,
): Promise<Uint8Array> => {
  const content: DocumentContent =
    input.template === undefined ? input.content : applyTemplate(input.template, input.content);
  try {
    switch (input.format) {
      case "docx":
        return await buildDocx(content);
      case "xlsx":
        return await buildXlsx(content);
      case "pptx":
        return await buildPptx(content);
      case "pdf":
        return await buildPdf(content);
      case "csv":
        return buildCsv(content);
      case "md":
        return buildMarkdown(content);
      case "html":
        return await buildHtml(content);
      case "zip":
        return await buildZip(
          content,
          await Promise.all(
            content.archiveMembers.map(async (member): Promise<ArchiveMember> => {
              if (member.filePath !== undefined && member.filePath.length > 0) {
                return { name: member.name, bytes: await context.readMember(member.filePath) };
              }
              return { name: member.name, text: member.text ?? "" };
            }),
          ),
        );
    }
  } catch (error) {
    if (isDocumentBuildError(error)) throw error;
    throw new DocumentBuildError({
      code: "invalid_content",
      detail: `The ${input.format} builder failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
  // The parameter schema makes every format a literal, so this is unreachable; kept explicit.
  throw new DocumentBuildError({
    code: "unsupported_format",
    detail: `Format ${input.format} has no builder.`,
  });
};
