// @effect-diagnostics nodeBuiltinImport:off
// Per-turn file snapshot recorder enabling revert/undo of file mutations.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface FileMutationSnapshot {
  readonly filePath: string;
  readonly existedBefore: boolean;
  readonly beforeContent: string | null;
}

export interface TurnSnapshot {
  readonly turnId: string;
  readonly mutations: Array<FileMutationSnapshot>;
}

export class TurnSnapshotManager {
  private readonly turns: Array<TurnSnapshot> = [];
  private active: TurnSnapshot | null = null;
  private seenInTurn = new Set<string>();

  beginTurn(turnId: string): void {
    this.active = { turnId, mutations: [] };
    this.seenInTurn = new Set<string>();
    this.turns.push(this.active);
    if (this.turns.length > 50) this.turns.shift();
  }

  recordBeforeChange(filePath: string): void {
    if (!this.active) return;
    const norm = NodePath.resolve(filePath);
    if (this.seenInTurn.has(norm)) return;
    this.seenInTurn.add(norm);
    try {
      if (NodeFS.existsSync(norm)) {
        const beforeContent = NodeFS.readFileSync(norm, "utf8");
        this.active.mutations.push({ filePath: norm, existedBefore: true, beforeContent });
      } else {
        this.active.mutations.push({ filePath: norm, existedBefore: false, beforeContent: null });
      }
    } catch {
      /* ignore unreadable/binary snapshot errors */
    }
  }

  endTurn(): void {
    this.active = null;
    this.seenInTurn = new Set<string>();
  }

  /** Reverts file changes for the latest `turnCount` turns (or back to `turnId`). */
  revertTo(options: {
    readonly turnId?: string;
    readonly turnCount?: number;
  }): ReadonlyArray<string> {
    const reverted: string[] = [];
    let toUndo: TurnSnapshot[] = [];
    if (options.turnId) {
      const idx = this.turns.findIndex((t) => t.turnId === options.turnId);
      if (idx >= 0) {
        toUndo = this.turns.splice(idx);
      }
    } else {
      const count = options.turnCount ?? 1;
      toUndo = this.turns.splice(Math.max(0, this.turns.length - count));
    }

    for (const turn of toUndo.reverse()) {
      for (const mut of [...turn.mutations].reverse()) {
        try {
          if (!mut.existedBefore) {
            NodeFS.rmSync(mut.filePath, { force: true });
          } else if (mut.beforeContent !== null) {
            NodeFS.mkdirSync(NodePath.dirname(mut.filePath), { recursive: true });
            NodeFS.writeFileSync(mut.filePath, mut.beforeContent, "utf8");
          }
          reverted.push(mut.filePath);
        } catch {
          /* best effort restore */
        }
      }
    }
    return reverted;
  }

  getTurns(): ReadonlyArray<TurnSnapshot> {
    return [...this.turns];
  }
}
