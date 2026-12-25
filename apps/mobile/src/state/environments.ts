import { useAtomValue } from "@effect/atom-react";
import {
  projectEnvironmentPresentation,
  type ProjectedEnvironmentPresentation,
} from "@von/client-runtime/connection";
import type { ComposerEnvironmentCandidate } from "@von/client-runtime/composerThreadItems";
import { resolveEnvironmentMachineKind } from "@von/contracts";

import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "./presentation";

export { projectEnvironmentPresentation };
export type EnvironmentPresentation = ProjectedEnvironmentPresentation;

export function useEnvironments() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const networkStatus = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const presentationById = useAtomValue(environmentPresentations.presentationsAtom);

  const environments = [...presentationById.entries()].map(([environmentId, presentation]) =>
    projectEnvironmentPresentation(environmentId, presentation),
  );

  return {
    isReady: catalog.isReady,
    networkStatus,
    environments,
    presentationById,
  };
}

/** The user's machines as `@` mention candidates, drawn with their machine kind. */
export function useMentionableEnvironments(): ReadonlyArray<ComposerEnvironmentCandidate> {
  const { environments } = useEnvironments();
  return environments.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
    machine: resolveEnvironmentMachineKind(environment.serverConfig),
  }));
}
