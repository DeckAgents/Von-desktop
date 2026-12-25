import type {
  EnvironmentId,
  OrchestrationGetFullThreadDiffInput,
  OrchestrationGetFullThreadDiffResult,
  OrchestrationGetTurnDiffInput,
  OrchestrationGetTurnDiffResult,
  ThreadId,
} from "@von/contracts";

export type CheckpointDiffResult =
  | OrchestrationGetTurnDiffResult
  | OrchestrationGetFullThreadDiffResult;

export interface CheckpointDiffState {
  readonly data: CheckpointDiffResult | null;
  readonly error: string | null;
  readonly isPending: boolean;
}

export interface CheckpointDiffTarget {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly fromTurnCount: number | null;
  readonly toTurnCount: number | null;
  readonly ignoreWhitespace: boolean;
  readonly cacheScope?: string | null;
}

export interface CheckpointDiffTargets {
  readonly fullThread: {
    readonly environmentId: EnvironmentId;
    readonly input: OrchestrationGetFullThreadDiffInput;
  } | null;
  readonly turn: {
    readonly environmentId: EnvironmentId;
    readonly input: OrchestrationGetTurnDiffInput;
  } | null;
}

/** Picks the full-thread or single-turn diff request, or none when the target is incomplete. */
export function buildCheckpointDiffTargets(
  target: Pick<
    CheckpointDiffTarget,
    "environmentId" | "threadId" | "fromTurnCount" | "toTurnCount" | "ignoreWhitespace"
  >,
  options?: { readonly enabled?: boolean },
): CheckpointDiffTargets {
  const enabled = options?.enabled !== false;
  if (
    !enabled ||
    target.environmentId === null ||
    target.threadId === null ||
    target.fromTurnCount === null ||
    target.toTurnCount === null
  ) {
    return { fullThread: null, turn: null };
  }

  if (target.fromTurnCount === 0) {
    return {
      fullThread: {
        environmentId: target.environmentId,
        input: {
          threadId: target.threadId,
          toTurnCount: target.toTurnCount,
          ignoreWhitespace: target.ignoreWhitespace,
        },
      },
      turn: null,
    };
  }

  return {
    fullThread: null,
    turn: {
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        fromTurnCount: target.fromTurnCount,
        toTurnCount: target.toTurnCount,
        ignoreWhitespace: target.ignoreWhitespace,
      },
    },
  };
}
