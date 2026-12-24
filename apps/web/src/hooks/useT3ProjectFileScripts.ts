import {
  DECK_PROJECT_FILE_NAME,
  type EnvironmentId,
  type DeckProjectFile,
  type DeckProjectFileScript,
} from "@von/contracts";
import { parseT3ProjectFile } from "@von/shared/deckProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<DeckProjectFileScript> = [];

export interface DeckProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: DeckProjectFile | null;
  scripts: ReadonlyArray<DeckProjectFileScript>;
  refresh: () => void;
}

export function useT3ProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): DeckProjectFileState {
  const query = useProjectFileQuery(environmentId, cwd ?? "", DECK_PROJECT_FILE_NAME, cwd !== null);
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseT3ProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
