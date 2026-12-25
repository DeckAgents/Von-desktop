import { describe, expect, it } from "vite-plus/test";
import {
  REVERT_DOUBT_MS,
  REVERT_TIMEOUT_MS,
  createSessionRevertMachine,
  shouldRestoreDraftOnRollback,
  stepSessionRevert,
  type RevertOperation,
} from "./sessionRevertMachine";

function makeRewind(
  messageId = "m1",
  draft = "old draft",
  restored = "rewound prompt",
): RevertOperation<string> {
  return {
    kind: "rewind",
    messageId,
    prior: null,
    draft,
    restored,
    rollback: {
      revert: null,
      draft,
      left: restored,
      toastId: "toast-1",
    },
  };
}

describe("sessionRevertMachine", () => {
  it("runs one rewind at a time and settles to restored on success", () => {
    const init = createSessionRevertMachine<string>();
    const s1 = stepSessionRevert(init, { type: "requested", operation: makeRewind(), now: 100 });
    expect(s1.machine.state.kind).toBe("running");
    expect(s1.effects).toHaveLength(1);
    expect(s1.effects[0]?.type).toBe("run");

    // Second request while running is ignored.
    const dup = stepSessionRevert(s1.machine, {
      type: "requested",
      operation: makeRewind("m2"),
      now: 200,
    });
    expect(dup.effects).toHaveLength(0);

    const s2 = stepSessionRevert(s1.machine, { type: "succeeded", attempt: 1 });
    expect(s2.machine.state.kind).toBe("restored");
    if (s2.machine.state.kind === "restored") {
      expect(s2.machine.state.boundary).toBe("m1");
    }
  });

  it("rolls back into doubtful on failure and lands late if server later reports boundary", () => {
    const s1 = stepSessionRevert(createSessionRevertMachine<string>(), {
      type: "requested",
      operation: makeRewind("m1", "before", "prompt"),
      now: 0,
    });
    const failed = stepSessionRevert(s1.machine, {
      type: "failed",
      attempt: 1,
      why: "network",
      now: 1000,
    });
    expect(failed.machine.state.kind).toBe("doubtful");
    expect(failed.effects).toEqual([
      {
        type: "undo",
        rollback:
          makeRewind("m1", "before", "prompt").kind === "rewind"
            ? { revert: null, draft: "before", left: "prompt", toastId: "toast-1" }
            : null,
        why: "network",
      },
    ]);

    const landed = stepSessionRevert(failed.machine, { type: "reported", boundary: "m1" });
    expect(landed.machine.state.kind).toBe("restored");
    expect(landed.effects).toEqual([
      {
        type: "land",
        attempt: 1,
        boundary: "m1",
        rolledBack: "before",
        restored: "prompt",
      },
    ]);
  });

  it("stays reverted if failure happens after the stream already echoed the boundary", () => {
    const s1 = stepSessionRevert(createSessionRevertMachine<string>(), {
      type: "requested",
      operation: makeRewind("m1"),
      now: 0,
    });
    const echoed = stepSessionRevert(s1.machine, { type: "reported", boundary: "m1" });
    const failed = stepSessionRevert(echoed.machine, {
      type: "failed",
      attempt: 1,
      why: "lost ack",
      now: 500,
    });
    expect(failed.machine.state.kind).toBe("restored");
    expect(failed.effects).toHaveLength(0);
  });

  it("times out after 30s and clears doubt after 60s", () => {
    const s1 = stepSessionRevert(createSessionRevertMachine<string>(), {
      type: "requested",
      operation: makeRewind("m1"),
      now: 0,
    });
    const beforeDue = stepSessionRevert(s1.machine, { type: "due", now: REVERT_TIMEOUT_MS - 1 });
    expect(beforeDue.machine.state.kind).toBe("running");

    const timedOut = stepSessionRevert(s1.machine, { type: "due", now: REVERT_TIMEOUT_MS });
    expect(timedOut.machine.state.kind).toBe("doubtful");
    expect(timedOut.effects[0]?.type).toBe("undo");

    const cleared = stepSessionRevert(timedOut.machine, {
      type: "due",
      now: REVERT_TIMEOUT_MS + REVERT_DOUBT_MS,
    });
    expect(cleared.machine.state.kind).toBe("idle");
  });

  it("allows toast Undo even before the initial rewind ack returns", () => {
    const s1 = stepSessionRevert(createSessionRevertMachine<string>(), {
      type: "requested",
      operation: makeRewind("m1", "draft-before", "prompt-restored"),
      now: 0,
    });
    const undone = stepSessionRevert(s1.machine, {
      type: "toast-undo",
      attempt: 1,
      now: 100,
      rollback: { revert: "m1", draft: "prompt-restored", left: "prompt-restored", toastId: null },
    });
    expect(undone.machine.state.kind).toBe("running");
    expect(undone.effects[0]).toEqual({ type: "restore-draft", draft: "draft-before" });
    expect(undone.effects[1]?.type).toBe("run");

    // Late success of attempt 1 must be ignored.
    const lateAck = stepSessionRevert(undone.machine, { type: "succeeded", attempt: 1 });
    expect(lateAck.machine.state.kind).toBe("running");
  });

  it("guards composer draft rollback when user typed new text while waiting", () => {
    expect(shouldRestoreDraftOnRollback("prompt", "prompt")).toBe(true);
    expect(shouldRestoreDraftOnRollback("prompt edited", "prompt")).toBe(false);
    expect(shouldRestoreDraftOnRollback("prompt", null)).toBe(false);
  });
});
