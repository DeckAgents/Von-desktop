import { WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

export const researchSearchConfig = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "research:search-config",
  tag: WS_METHODS.researchGetSearchConfig,
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});

export const researchSetSearchConfig = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "research:set-search-config",
  tag: WS_METHODS.researchSetSearchConfig,
});

export const researchTestSearchProvider = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "research:test-search-provider",
  tag: WS_METHODS.researchTestSearchProvider,
});

export const researchBuildPlan = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "research:build-plan",
  tag: WS_METHODS.researchBuildPlan,
});

export const researchExecute = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "research:execute",
  tag: WS_METHODS.researchExecute,
});

export const researchSaveReport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "research:save-report",
  tag: WS_METHODS.researchSaveReport,
});
