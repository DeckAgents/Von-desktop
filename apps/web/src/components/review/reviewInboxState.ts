import { WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

export const reviewInboxList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "review-inbox:list",
  tag: WS_METHODS.reviewInboxList,
  staleTimeMs: 2_000,
  idleTtlMs: 60_000,
});

export const reviewInboxApprove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "review-inbox:approve",
  tag: WS_METHODS.reviewInboxApprove,
});

export const reviewInboxRequestFix = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "review-inbox:request-fix",
  tag: WS_METHODS.reviewInboxRequestFix,
});

export const reviewInboxDiscard = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "review-inbox:discard",
  tag: WS_METHODS.reviewInboxDiscard,
});

export const reviewInboxMerge = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "review-inbox:merge",
  tag: WS_METHODS.reviewInboxMerge,
});
