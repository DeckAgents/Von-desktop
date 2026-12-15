import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@deckcode/client-runtime/environment";
import type { ScopedThreadRef } from "@deckcode/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import { useComputerViewportStore } from "~/computerViewportStore";
import { computerEnvironment } from "~/state/computer";

class ComputerViewportThreadKeyParseError extends Schema.TaggedError<
  ComputerViewportThreadKeyParseError,
  { readonly brand: unique symbol }
>()("ComputerViewportThreadKeyParseError", { threadKey: Schema.String }) {
  override get message(): string {
    return `Invalid scoped computer viewport thread key: ${this.threadKey}`;
  }
}

const computerViewportSyncAtom = Atom.family((threadKey: string) => {
  const threadRef = parseScopedThreadKey(threadKey);
  if (threadRef === null) {
    throw new ComputerViewportThreadKeyParseError({ threadKey });
  }

  const eventsAtom = computerEnvironment.subscribe({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId },
  });

  return Atom.make((get) => {
    let disposed = false;
    let eventsVersion = 0;

    const applyLatest = (result: Atom.Type<typeof eventsAtom>) => {
      if (!AsyncResult.isSuccess(result)) return;
      useComputerViewportStore.getState().applyEvent(threadRef, result.value);
    };

    get.addFinalizer(() => {
      disposed = true;
    });

    const initial = get.once(eventsAtom);
    get.subscribe(eventsAtom, (result) => {
      eventsVersion += 1;
      applyLatest(result);
    });
    get.mount(eventsAtom);
    queueMicrotask(() => {
      if (!disposed && eventsVersion === 0) applyLatest(initial);
    });
  }).pipe(Atom.withLabel(`computer-viewport-sync:${threadKey}`));
});

export function useComputerViewportSync(threadRef: ScopedThreadRef): void {
  useAtomValue(computerViewportSyncAtom(scopedThreadKey(threadRef)));
}
