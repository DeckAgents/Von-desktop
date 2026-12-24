import type { ImportedProject, ImportedThread, ImportSourceId } from "@von/contracts";

/** Result of auto-detecting a source on the environment host. */
export interface AdapterDetection {
  readonly available: boolean;
  readonly location?: string | undefined;
  readonly versionHint?: string | undefined;
}

/** A parsed source ready to enumerate. */
export interface SourceSnapshot {
  readonly source: ImportSourceId;
  readonly projects: ReadonlyArray<ImportedProject>;
  readonly threads: ReadonlyArray<ImportedThread>;
}

/**
 * A source adapter. Plain async (not Effect) so adapters stay tiny; `ImportService`
 * wraps calls. `location` for `open` is a detected path or a user-picked file/folder.
 */
export interface ImportSourceAdapter {
  readonly id: ImportSourceId;
  /** Probe default locations on this machine. */
  detect(): Promise<AdapterDetection>;
  /** Parse a source. `location === undefined` uses the detected default. */
  open(location: string | undefined): Promise<SourceSnapshot>;
}
