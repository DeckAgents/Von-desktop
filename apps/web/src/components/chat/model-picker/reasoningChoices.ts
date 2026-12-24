import type { ProviderOptionDescriptor } from "@deckcode/contracts";
import {
  isDefaultReasoningChoice,
  orderReasoningChoices,
  selectableProviderOptionChoices,
} from "@deckcode/client-runtime/model-traits";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

export type ReasoningChoice = {
  id: string;
  label: string;
};

/**
 * The levels a model offers, in increasing order. The provider supplies the list, so the picker
 * shows exactly the levels the model understands. `Default` stays first when offered.
 */
export function reasoningChoices(descriptor: SelectDescriptor): ReadonlyArray<ReasoningChoice> {
  const ordered = orderReasoningChoices(selectableProviderOptionChoices(descriptor));
  return [
    ...ordered.filter(isDefaultReasoningChoice),
    ...ordered.filter((choice) => !isDefaultReasoningChoice(choice)),
  ].map(({ id, label }) => ({ id, label }));
}
