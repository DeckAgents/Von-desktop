import { WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

/** The Memory settings page's fact feed; reads live rows so changes are visible on the next read. */
export const memoryFacts = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "chat-side:memory:facts",
  tag: WS_METHODS.memoryListFacts,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const memorySettings = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "chat-side:memory:settings",
  tag: WS_METHODS.memoryGetSettings,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const memoryProfile = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "chat-side:memory:profile",
  tag: WS_METHODS.memoryGetProfile,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const memoryUpdateProfile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:update-profile",
  tag: WS_METHODS.memoryUpdateProfile,
});

export const memoryUpdateFact = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:update-fact",
  tag: WS_METHODS.memoryUpdateFact,
});

export const memoryPinFact = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:pin-fact",
  tag: WS_METHODS.memoryPinFact,
});

export const memoryDeleteFact = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:delete-fact",
  tag: WS_METHODS.memoryDeleteFact,
});

export const memoryForgetEverything = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:forget-everything",
  tag: WS_METHODS.memoryForgetEverything,
});

export const memorySetEnabled = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:set-enabled",
  tag: WS_METHODS.memorySetEnabled,
});

export const memoryUpdateSettings = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:update-settings",
  tag: WS_METHODS.memoryUpdateSettings,
});

export const memoryExportAll = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:export-all",
  tag: WS_METHODS.memoryExportAll,
});

export const memorySuggestions = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "chat-side:memory:suggestions",
  tag: WS_METHODS.memoryListSuggestions,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const memoryAcceptSuggestion = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:accept-suggestion",
  tag: WS_METHODS.memoryAcceptSuggestion,
});

export const memoryRejectSuggestion = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:reject-suggestion",
  tag: WS_METHODS.memoryRejectSuggestion,
});

export const memoryGuidedProfile = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "chat-side:memory:guided-profile",
  tag: WS_METHODS.memoryGetGuidedProfile,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const memorySaveGuidedProfile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "chat-side:memory:save-guided-profile",
  tag: WS_METHODS.memorySaveGuidedProfile,
});
