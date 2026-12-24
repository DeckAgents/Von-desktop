import { OrchestratorMcpFailure } from "@von/contracts";
import * as Effect from "effect/Effect";

import * as ConnectorService from "../../../connectors/ConnectorService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ConnectorsToolkit } from "./tools.ts";

const toMcpFailure = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(ConnectorsToolkit, {
  connectors_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* ConnectorService.ConnectorService;
      const result = yield* service.list.pipe(Effect.mapError(toMcpFailure));
      const filtered = input.connectedOnly
        ? result.connectors.filter((c) => c.status === "connected")
        : result.connectors;
      return {
        hasApiKey: result.hasApiKey,
        connectors: filtered.map((c) => ({
          id: c.id,
          name: c.name,
          toolkitSlug: c.composioToolkitSlug,
          status: c.status,
          permissionMode: c.permissionMode,
          accountLabel: c.accountLabel,
        })),
      };
    }),
  ),

  connectors_search_actions: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* ConnectorService.ConnectorService;
      const items = yield* service
        .searchActions({
          toolkitSlug: input.toolkitSlug,
          query: input.query,
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
      return {
        actions: items.map((item) => ({
          slug: item.slug,
          name: item.name ?? item.slug,
          description: item.description ?? "",
          inputParameters: item.input_parameters ?? {},
        })),
      };
    }),
  ),

  connectors_execute: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const service = yield* ConnectorService.ConnectorService;
      return yield* service
        .executeAction({
          connectorId: input.connectorId,
          actionSlug: input.actionSlug,
          arguments: (input.arguments ?? {}) as Record<string, unknown>,
          ...(input.confirmed !== undefined ? { bypassAskWrite: input.confirmed } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),
});
