import {
  type AtomCommandResult,
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";
import { WS_METHODS } from "@von/contracts";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { formatEnvironmentQueryError } from "./query";

export function unwrapCommandResult<A, E>(
  result: AtomCommandResult<A, E>,
): { readonly ok: true; readonly value: A } | { readonly ok: false; readonly message: string } {
  if (result._tag === "Success") {
    return { ok: true, value: result.value };
  }
  return { ok: false, message: formatEnvironmentQueryError(result.cause) };
}

const commandScheduler = createAtomCommandScheduler();

const connectorsListQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "customize:connectors:list",
  tag: WS_METHODS.connectorsList,
});

const skillsListQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "customize:skills:list",
  tag: WS_METHODS.skillsList,
});

const skillsMarketplaceListQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "customize:skills:marketplaceList",
  tag: WS_METHODS.skillsMarketplaceList,
});

const serialByEnvironment = {
  mode: "serial" as const,
  key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
};

export const customizeAtoms = {
  connectorsList: connectorsListQuery,
  skillsList: skillsListQuery,
  skillsMarketplaceList: skillsMarketplaceListQuery,

  setApiKey: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:set-api-key",
    tag: WS_METHODS.connectorsSetApiKey,
    scheduler: commandScheduler,
    concurrency: serialByEnvironment,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(connectorsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  searchCatalog: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:search-catalog",
    tag: WS_METHODS.connectorsSearchCatalog,
    scheduler: commandScheduler,
  }),

  connectConnector: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:connect",
    tag: WS_METHODS.connectorsConnect,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(connectorsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  pollConnector: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:poll",
    tag: WS_METHODS.connectorsPoll,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(connectorsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  setPermission: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:set-permission",
    tag: WS_METHODS.connectorsSetPermission,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(connectorsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  disconnectConnector: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:disconnect",
    tag: WS_METHODS.connectorsDisconnect,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(connectorsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  capabilities: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:connectors:capabilities",
    tag: WS_METHODS.connectorsCapabilities,
    scheduler: commandScheduler,
  }),

  readSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:read",
    tag: WS_METHODS.skillsRead,
    scheduler: commandScheduler,
  }),

  createSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:create",
    tag: WS_METHODS.skillsCreate,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(skillsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  updateSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:update",
    tag: WS_METHODS.skillsUpdate,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(skillsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  toggleSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:toggle",
    tag: WS_METHODS.skillsToggle,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() =>
        registry.refresh(skillsListQuery({ environmentId: target.environmentId, input: {} })),
      ),
  }),

  importSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:import",
    tag: WS_METHODS.skillsImport,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(skillsListQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          skillsMarketplaceListQuery({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),

  deleteSkill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "customize:skills:delete",
    tag: WS_METHODS.skillsDelete,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(skillsListQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          skillsMarketplaceListQuery({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),
};
