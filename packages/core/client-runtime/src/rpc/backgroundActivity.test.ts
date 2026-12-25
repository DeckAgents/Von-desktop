import { EnvironmentId, ThreadId, WS_METHODS } from "@von/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  backgroundActivityScopeKey,
  backgroundScopeForSubscription,
  type EnvironmentRpcSubscriptionObservation,
} from "./index.ts";

const envId = EnvironmentId.make("env-1");

describe("backgroundActivityScopeKey", () => {
  it("builds distinct keys per environment and scope payload", () => {
    expect(backgroundActivityScopeKey(envId, { type: "diagnostics" })).not.toBe(
      backgroundActivityScopeKey(envId, { type: "server-config" }),
    );
    expect(backgroundActivityScopeKey(envId, { type: "provider-status" })).toBe(
      JSON.stringify([envId, "provider-status", null]),
    );
    expect(
      backgroundActivityScopeKey(envId, { type: "thread", threadId: ThreadId.make("t-1") }),
    ).toBe(JSON.stringify([envId, "thread", "t-1"]));
  });
});

describe("backgroundScopeForSubscription", () => {
  it("maps telemetry and remote vcs subscriptions only", () => {
    const makeObs = (method: string, input: unknown): EnvironmentRpcSubscriptionObservation =>
      ({ environmentId: envId, method, input }) as EnvironmentRpcSubscriptionObservation;

    expect(
      backgroundScopeForSubscription(makeObs(WS_METHODS.subscribeResourceTelemetry, {})),
    ).toEqual({ type: "diagnostics" });
    expect(
      backgroundScopeForSubscription(makeObs(WS_METHODS.subscribeVcsStatus, { cwd: "/repo" })),
    ).toEqual({ type: "vcs-status", cwd: "/repo" });
    expect(
      backgroundScopeForSubscription(
        makeObs(WS_METHODS.subscribeVcsStatus, { cwd: "/repo", includeRemote: false }),
      ),
    ).toBeNull();
    expect(backgroundScopeForSubscription(makeObs(WS_METHODS.subscribeVcsStatus, {}))).toBeNull();
    expect(backgroundScopeForSubscription(makeObs("other.method", {}))).toBeNull();
  });
});
