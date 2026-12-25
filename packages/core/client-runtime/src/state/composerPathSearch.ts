import type { EnvironmentId } from "@von/contracts";

export interface ComposerPathSearchEntry {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly parentPath?: string;
}

export interface ComposerPathSearchTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query: string | null;
}

export function normalizeComposerPathSearchQuery(query: string | null): string | null {
  return query?.trim() ?? null;
}
