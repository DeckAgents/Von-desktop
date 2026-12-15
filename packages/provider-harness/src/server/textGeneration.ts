import { Generate } from "@deckcode/harness-core/generate";
import { Model } from "@deckcode/harness-core/model";
import { Provider } from "@deckcode/harness-core/provider";
import { TextGenerationError, type ProviderInstanceId } from "@deckcode/contracts";
import {
  decodeJsonReply,
  fromRunner,
  withoutInvestigation,
  type Runner,
} from "@deckcode/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import type { HarnessProviderDescriptor } from "../providers.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";

export function makeHarnessTextGeneration(input: {
  readonly descriptor: HarnessProviderDescriptor;
  readonly instanceId: ProviderInstanceId;
  readonly harnessProviderId: string;
  readonly harnessRuntime: HarnessRuntime["Service"];
  readonly fallbackModelId: () => string;
}) {
  const name = `${input.descriptor.label}HarnessTextGeneration`;

  const runner: Runner = withoutInvestigation(
    input.descriptor.label,
    Effect.fn(`${name}.run`)(function* (request) {
      const requestedSlug = request.modelSelection.model.trim();
      const fallbackSlug = input.fallbackModelId().trim();
      const modelSlug =
        requestedSlug.length > 0
          ? requestedSlug
          : fallbackSlug || input.descriptor.defaultTextGenModel || input.descriptor.defaultModel;

      if (!modelSlug) {
        return yield* new TextGenerationError({
          operation: request.operation,
          detail: `No model configured for ${input.descriptor.label} text generation.`,
        });
      }

      const modelRef = Model.Ref.make({
        providerID: Provider.ID.make(input.harnessProviderId),
        id: Model.ID.make(modelSlug),
      });

      const raw = yield* input.harnessRuntime
        .withLocation(
          request.cwd,
          Effect.gen(function* () {
            const generate = yield* Generate.Service;
            return yield* generate.text({
              prompt: request.prompt,
              model: modelRef,
            });
          }),
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new TextGenerationError({
                operation: request.operation,
                detail: `Failed to run ${request.operation} via ${input.descriptor.label}.`,
                cause,
              }),
          ),
        );

      return yield* decodeJsonReply(request, input.descriptor.label, raw);
    }),
  );

  return fromRunner(name, runner);
}
