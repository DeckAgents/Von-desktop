import {
  CreateDocumentInput,
  GeneratedDocument,
  OrchestratorMcpFailure,
} from "@deckcode/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { ChatDocumentStore } from "../../../documents/ChatDocumentStore.ts";
import * as DocumentStorage from "../../../documents/DocumentStorage.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/**
 * The one document tool. Parameters are the landed `CreateDocumentInput` contract: format,
 * file name, optional template, and structured content — never binary data. Builders in
 * `src/documents` assemble the real file.
 */

const DOCUMENT_TOOL_GUIDE = `Create a real document file in the notebook's folder (Documents/Von/<notebook>/). Builds Word (.docx), Excel (.xlsx), PowerPoint (.pptx), PDF, CSV, Markdown, HTML and ZIP archives from structured content; you never emit binary data. Excel formulas are real formulas (e.g. "=SUM(B2:B9)"), written into the workbook. Templates improve the output: "brief" (one-page overview), "report" (executive summary + sections), "deck" (slides from headings), "budget" (adds SUM totals rows). Charts and diagrams render as images; tables get styled headers; zip members fold already-built files into one archive. The file name may omit the extension (added from the format). Rebuilding an existing file name overwrites it in place.`;

const CreateDocumentTool = Tool.make("create_document", {
  description: DOCUMENT_TOOL_GUIDE,
  parameters: Schema.Struct({
    ...CreateDocumentInput.fields,
  }),
  success: Schema.Struct({
    event: Schema.Literals(["document_created", "document_rebuilt"]),
    document: GeneratedDocument,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ChatDocumentStore,
    DocumentStorage.DocumentStorage,
    ProjectService.ProjectService,
  ],
})
  .annotate(Tool.Title, "Create document")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DocumentToolkit = Toolkit.make(CreateDocumentTool);
