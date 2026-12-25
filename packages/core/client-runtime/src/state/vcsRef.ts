import type { EnvironmentId, VcsListRefsResult, VcsRef as ContractVcsRef } from "@von/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

export interface VcsRefTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query?: string | null;
}

export type VcsRef = ContractVcsRef;

export const INITIAL_PAGINATED_BRANCH_CURSORS = [undefined] as const;

/** The page cursor list for `loadNext`: unchanged when the cursor is already requested. */
export function appendPaginatedBranchCursor(
  cursors: ReadonlyArray<number | undefined>,
  cursor: number,
): ReadonlyArray<number | undefined> {
  return cursors.includes(cursor) ? cursors : [...cursors, cursor];
}

export function isPaginatedBranchesNextPagePending<E>(
  results: ReadonlyArray<AsyncResult.AsyncResult<VcsListRefsResult, E>>,
): boolean {
  const lastResult = results.at(-1);
  return (
    results.length > 1 &&
    lastResult?.waiting === true &&
    Option.isNone(AsyncResult.value(lastResult))
  );
}

/** Combines loaded branch pages in request order: later refs win, totals are the maximum seen. */
export function mergePaginatedBranchPages(
  values: ReadonlyArray<VcsListRefsResult>,
): VcsListRefsResult | null {
  const first = values[0];
  const last = values.at(-1);
  if (first === undefined || last === undefined) return null;
  const refs = new Map<string, VcsRef>();
  for (const value of values) {
    for (const ref of value.refs) {
      refs.set(ref.name, ref);
    }
  }
  return {
    refs: [...refs.values()],
    isRepo: first.isRepo,
    hasPrimaryRemote: first.hasPrimaryRemote,
    nextCursor: last.nextCursor,
    totalCount: Math.max(...values.map((value) => value.totalCount)),
  };
}
