/**
 * Attempt-scoped revert state machine ported from OpenCode's `SessionRevert`.
 * Enforces one active revert per thread, 30 s timeout, 60 s doubt window,
 * and draft-change guards so rollback never clobbers newly typed text.
 */

import { OC_TIMING } from "../opencode/spring";

export const REVERT_TIMEOUT_MS = OC_TIMING.REVERT_TIMEOUT_MS;
export const REVERT_DOUBT_MS = OC_TIMING.REVERT_DOUBT_MS;

export interface RevertRollback<D = string> {
  readonly revert: string | null;
  readonly draft: D | null;
  readonly left: D | null;
  readonly toastId: string | null;
}

export type RevertOperation<D = string> =
  | {
      readonly kind: "rewind";
      readonly messageId: string;
      readonly prior: string | null;
      readonly draft: D;
      readonly restored: D;
      readonly rollback: RevertRollback<D>;
    }
  | {
      readonly kind: "redo";
      readonly rollback: RevertRollback<D>;
    }
  | {
      readonly kind: "undo-rewind";
      readonly prior: string | null;
      readonly rollback: RevertRollback<D>;
    };

export type RevertState<D = string> =
  | { readonly kind: "idle" }
  | {
      readonly kind: "running";
      readonly attempt: number;
      readonly operation: RevertOperation<D>;
      readonly due: number;
      readonly echoed: boolean;
    }
  | {
      readonly kind: "restored";
      readonly attempt: number;
      readonly boundary: string;
      readonly prior: string | null;
      readonly draft: D;
    }
  | {
      readonly kind: "doubtful";
      readonly attempt: number;
      readonly boundary: string;
      readonly prior: string | null;
      readonly draft: D;
      readonly restored: D;
      readonly due: number;
    };

export interface SessionRevertMachine<D = string> {
  readonly state: RevertState<D>;
  readonly echoes: ReadonlyArray<string | null>;
  readonly seq: number;
}

export type RevertEvent<D = string> =
  | { readonly type: "requested"; readonly operation: RevertOperation<D>; readonly now: number }
  | {
      readonly type: "toast-undo";
      readonly attempt: number;
      readonly now: number;
      readonly rollback: RevertRollback<D>;
    }
  | { readonly type: "succeeded"; readonly attempt: number }
  | {
      readonly type: "failed";
      readonly attempt: number;
      readonly why: string;
      readonly now: number;
    }
  | { readonly type: "due"; readonly now: number }
  | { readonly type: "reported"; readonly boundary: string | null }
  | { readonly type: "read"; readonly boundary: string | null }
  | { readonly type: "committed" };

export type RevertEffect<D = string> =
  | { readonly type: "run"; readonly attempt: number; readonly operation: RevertOperation<D> }
  | { readonly type: "undo"; readonly rollback: RevertRollback<D> | null; readonly why: string }
  | { readonly type: "restore-draft"; readonly draft: D }
  | { readonly type: "dismiss-toast" }
  | {
      readonly type: "land";
      readonly attempt: number;
      readonly boundary: string;
      readonly rolledBack: D;
      readonly restored: D;
    };

export function createSessionRevertMachine<D = string>(): SessionRevertMachine<D> {
  return {
    state: { kind: "idle" },
    echoes: [],
    seq: 0,
  };
}

export function isRevertRunning<D>(machine: SessionRevertMachine<D>): boolean {
  return machine.state.kind === "running";
}

export function isRevertDoubtful<D>(machine: SessionRevertMachine<D>): boolean {
  return machine.state.kind === "doubtful";
}

export function shouldRestoreDraftOnRollback(
  currentDraft: string,
  leftDraft: string | null,
): boolean {
  if (leftDraft === null) return false;
  return currentDraft === leftDraft;
}

function operationEcho<D>(operation: RevertOperation<D>): string | null {
  switch (operation.kind) {
    case "rewind":
      return operation.messageId;
    case "redo":
      return null;
    case "undo-rewind":
      return operation.prior;
  }
}

function startOperation<D>(
  machine: SessionRevertMachine<D>,
  operation: RevertOperation<D>,
  now: number,
): { machine: SessionRevertMachine<D>; effects: RevertEffect<D>[] } {
  const attempt = machine.seq + 1;
  const wasRestored = machine.state.kind === "restored";
  const echoes = [...machine.echoes, operationEcho(operation)];
  const next: SessionRevertMachine<D> = {
    state: {
      kind: "running",
      attempt,
      operation,
      due: now + REVERT_TIMEOUT_MS,
      echoed: false,
    },
    echoes,
    seq: attempt,
  };
  const effects: RevertEffect<D>[] = [{ type: "run", attempt, operation }];
  if (wasRestored) effects.push({ type: "dismiss-toast" });
  return { machine: next, effects };
}

function failOperation<D>(
  machine: SessionRevertMachine<D>,
  attempt: number,
  why: string,
  now: number,
): { machine: SessionRevertMachine<D>; effects: RevertEffect<D>[] } {
  if (machine.state.kind !== "running" || machine.state.attempt !== attempt) {
    return { machine, effects: [] };
  }
  const { operation, echoed } = machine.state;
  if (echoed) {
    // The server already reported the requested boundary before the answer failed.
    if (operation.kind === "rewind") {
      return {
        machine: {
          ...machine,
          state: {
            kind: "restored",
            attempt,
            boundary: operation.messageId,
            prior: operation.prior,
            draft: operation.draft,
          },
        },
        effects: [],
      };
    }
    return {
      machine: { ...machine, state: { kind: "idle" } },
      effects: [],
    };
  }
  if (operation.kind === "rewind") {
    return {
      machine: {
        ...machine,
        state: {
          kind: "doubtful",
          attempt,
          boundary: operation.messageId,
          prior: operation.prior,
          draft: operation.draft,
          restored: operation.restored,
          due: now + REVERT_DOUBT_MS,
        },
      },
      effects: [{ type: "undo", rollback: operation.rollback, why }],
    };
  }
  return {
    machine: { ...machine, state: { kind: "idle" } },
    effects: [{ type: "undo", rollback: operation.rollback, why }],
  };
}

function landDoubtful<D>(
  machine: SessionRevertMachine<D>,
  boundary: string | null,
): { machine: SessionRevertMachine<D>; effects: RevertEffect<D>[] } | null {
  if (machine.state.kind !== "doubtful") return null;
  if (boundary === null || boundary !== machine.state.boundary) return null;
  const { attempt, prior, draft, restored } = machine.state;
  return {
    machine: {
      ...machine,
      state: { kind: "restored", attempt, boundary, prior, draft },
    },
    effects: [
      {
        type: "land",
        attempt,
        boundary,
        rolledBack: draft,
        restored,
      },
    ],
  };
}

export function stepSessionRevert<D>(
  machine: SessionRevertMachine<D>,
  event: RevertEvent<D>,
): { machine: SessionRevertMachine<D>; effects: RevertEffect<D>[] } {
  switch (event.type) {
    case "requested": {
      if (isRevertRunning(machine)) return { machine, effects: [] };
      return startOperation(machine, event.operation, event.now);
    }
    case "toast-undo": {
      let prior: string | null;
      let draft: D;
      if (machine.state.kind === "restored" && machine.state.attempt === event.attempt) {
        prior = machine.state.prior;
        draft = machine.state.draft;
      } else if (
        machine.state.kind === "running" &&
        machine.state.attempt === event.attempt &&
        machine.state.operation.kind === "rewind"
      ) {
        prior = machine.state.operation.prior;
        draft = machine.state.operation.draft;
      } else {
        return { machine, effects: [] };
      }
      const nextRollback: RevertRollback<D> = {
        ...event.rollback,
        left: draft,
      };
      const started = startOperation(
        machine,
        { kind: "undo-rewind", prior, rollback: nextRollback },
        event.now,
      );
      return {
        machine: started.machine,
        effects: [{ type: "restore-draft", draft }, ...started.effects],
      };
    }
    case "succeeded": {
      if (machine.state.kind !== "running" || machine.state.attempt !== event.attempt) {
        return { machine, effects: [] };
      }
      const { operation } = machine.state;
      if (operation.kind === "rewind") {
        return {
          machine: {
            ...machine,
            state: {
              kind: "restored",
              attempt: event.attempt,
              boundary: operation.messageId,
              prior: operation.prior,
              draft: operation.draft,
            },
          },
          effects: [],
        };
      }
      return {
        machine: { ...machine, state: { kind: "idle" } },
        effects: [],
      };
    }
    case "failed":
      return failOperation(machine, event.attempt, event.why, event.now);
    case "due": {
      if (machine.state.kind === "running" && event.now >= machine.state.due) {
        return failOperation(machine, machine.state.attempt, "", event.now);
      }
      if (machine.state.kind === "doubtful" && event.now >= machine.state.due) {
        return { machine: { ...machine, state: { kind: "idle" } }, effects: [] };
      }
      return { machine, effects: [] };
    }
    case "reported": {
      const late = landDoubtful(machine, event.boundary);
      if (late) return late;
      let nextState = machine.state;
      if (nextState.kind === "running" && operationEcho(nextState.operation) === event.boundary) {
        nextState = { ...nextState, echoed: true };
      }
      const echoIndex = machine.echoes.indexOf(event.boundary);
      if (echoIndex >= 0) {
        return {
          machine: {
            ...machine,
            state: nextState,
            echoes: machine.echoes.slice(echoIndex + 1),
          },
          effects: [],
        };
      }
      if (nextState.kind === "restored") {
        return {
          machine: { ...machine, state: { kind: "idle" } },
          effects: [{ type: "dismiss-toast" }],
        };
      }
      return { machine: { ...machine, state: nextState }, effects: [] };
    }
    case "read":
      return landDoubtful(machine, event.boundary) ?? { machine, effects: [] };
    case "committed": {
      const keepLast = machine.state.kind === "running";
      const last =
        machine.echoes.length > 0 ? machine.echoes[machine.echoes.length - 1] : undefined;
      const echoes = keepLast && last !== undefined ? [last] : [];
      if (machine.state.kind === "restored") {
        return {
          machine: { ...machine, state: { kind: "idle" }, echoes },
          effects: [{ type: "dismiss-toast" }],
        };
      }
      if (machine.state.kind === "doubtful") {
        return {
          machine: { ...machine, state: { kind: "idle" }, echoes },
          effects: [],
        };
      }
      return { machine: { ...machine, echoes }, effects: [] };
    }
  }
}
