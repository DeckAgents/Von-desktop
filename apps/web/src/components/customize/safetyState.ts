import { WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

export const skillsScanPreview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "skills:scan-preview",
  tag: WS_METHODS.skillsScanPreview,
});

export const safetyState = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "safety:state",
  tag: WS_METHODS.safetyGetState,
  staleTimeMs: 2_000,
  idleTtlMs: 60_000,
});

export const safetyClearRecords = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "safety:clear-records",
  tag: WS_METHODS.safetyClearRecords,
});

export const safetySetSafeBox = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "safety:set-safe-box",
  tag: WS_METHODS.safetySetSafeBox,
});
