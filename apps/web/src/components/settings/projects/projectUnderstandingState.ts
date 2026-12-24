import { WS_METHODS } from "@deckcode/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@deckcode/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../../connection/runtime";

export const projectUnderstandingStatus = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "project-understanding:status",
    tag: WS_METHODS.projectUnderstandingGetStatus,
    staleTimeMs: 2_000,
    idleTtlMs: 60_000,
  },
);

export const projectUnderstandingRebuild = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-understanding:rebuild",
  tag: WS_METHODS.projectUnderstandingRebuild,
});

export const projectUnderstandingSetPaused = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-understanding:set-paused",
  tag: WS_METHODS.projectUnderstandingSetPaused,
});

export const projectUnderstandingQuery = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "project-understanding:query",
    tag: WS_METHODS.projectUnderstandingQuery,
    staleTimeMs: 5_000,
    idleTtlMs: 30_000,
  },
);
