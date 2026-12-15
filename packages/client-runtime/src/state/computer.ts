import { WS_METHODS } from "@deckcode/contracts";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createComputerEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const inputScheduler = createAtomCommandScheduler();
  return {
    subscribe: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:computer:subscribe",
      tag: WS_METHODS.computerSubscribe,
      // Keep every viewport frame/event discrete so none are coalesced across chunks.
      transform: (stream) => stream.pipe(Stream.rechunk(1)),
      idleTtlMs: 0,
    }),
    input: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer:input",
      tag: WS_METHODS.computerInput,
      scheduler: inputScheduler,
    }),
    setControl: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer:set-control",
      tag: WS_METHODS.computerSetControl,
      scheduler: inputScheduler,
    }),
  };
}
