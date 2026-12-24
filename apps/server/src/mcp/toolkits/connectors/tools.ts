import { OrchestratorMcpFailure, TrimmedNonEmptyString } from "@von/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ConnectorService from "../../../connectors/ConnectorService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    ConnectorService.ConnectorService,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

export const ConnectorsToolkit = Toolkit.make(
  Tool.make("connectors_list", {
    ...shared,
    description:
      "List connected external apps (Gmail, Slack, Linear, Google Calendar, Notion, etc.) and their permission modes.",
    parameters: Schema.Struct({
      connectedOnly: Schema.optional(
        Schema.Boolean.annotate({ description: "Only return currently connected apps." }),
      ),
    }),
    success: Schema.Struct({
      hasApiKey: Schema.Boolean,
      connectors: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          toolkitSlug: Schema.String,
          status: Schema.String,
          permissionMode: Schema.String,
          accountLabel: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  }).annotate(Tool.Destructive, false),

  Tool.make("connectors_search_actions", {
    ...shared,
    description:
      "Search Composio actions for a connector (e.g. toolkitSlug='gmail', query='send email') and inspect their parameter schemas.",
    parameters: Schema.Struct({
      toolkitSlug: TrimmedNonEmptyString.annotate({
        description: "Composio toolkit slug (e.g. 'gmail', 'slack', 'googlecalendar', 'linear').",
      }),
      query: Schema.String.annotate({
        description: "Natural-language search query for the action you need.",
      }),
      limit: Schema.optional(Schema.Number),
    }),
    success: Schema.Struct({
      actions: Schema.Array(
        Schema.Struct({
          slug: Schema.String,
          name: Schema.String,
          description: Schema.String,
          inputParameters: Schema.Unknown,
        }),
      ),
    }),
  }).annotate(Tool.Destructive, false),

  Tool.make("connectors_execute", {
    ...shared,
    description:
      "Execute a Composio connector action. If the app is not connected, returns needs_auth with a connect link; if permission is ask_write and the action modifies data, ask the user before passing confirmed: true.",
    parameters: Schema.Struct({
      connectorId: TrimmedNonEmptyString.annotate({
        description: "Connector ID (e.g. 'gmail', 'slack', 'googlemeet').",
      }),
      actionSlug: TrimmedNonEmptyString.annotate({
        description: "Exact Composio action slug from connectors_search_actions.",
      }),
      arguments: Schema.optional(
        Schema.Record(Schema.String, Schema.Unknown).annotate({
          description: "Action input arguments matching the action schema.",
        }),
      ),
      confirmed: Schema.optional(
        Schema.Boolean.annotate({
          description: "Set true only after the user confirms a write action.",
        }),
      ),
    }),
    success: Schema.Unknown,
  }).annotate(Tool.Destructive, true),
);
