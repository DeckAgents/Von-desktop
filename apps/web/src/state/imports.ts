import { WS_METHODS } from "@von/contracts";
import { createEnvironmentRpcCommand } from "@von/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const importsScan = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:imports:scan",
  tag: WS_METHODS.importsScan,
});

export const importsPreview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:imports:preview",
  tag: WS_METHODS.importsPreview,
});

export const importsStart = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:imports:start",
  tag: WS_METHODS.importsStart,
});
