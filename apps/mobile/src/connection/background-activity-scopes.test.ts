import { EnvironmentId, WS_METHODS } from "@von/contracts";
import type { EnvironmentRpcSubscriptionObservation } from "@von/client-runtime/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  observeMobileBackgroundActivitySubscription,
  onRetainedMobileBackgroundScopesChange,
  retainedMobileBackgroundScopes,
} from "./background-activity-scopes.ts";

const envId = EnvironmentId.make("env-mobile-test");
const obs = (method: string, input: unknown): EnvironmentRpcSubscriptionObservation =>
  ({ environmentId: envId, method, input }) as EnvironmentRpcSubscriptionObservation;

describe("mobile background activity scopes", () => {
  it.effect("ref-counts retain/release and isolates throwing listeners", () =>
    Effect.gen(function* () {
      let calls = 0;
      const offThrow = onRetainedMobileBackgroundScopesChange(() => {
        throw new Error("boom");
      });
      const offCount = onRetainedMobileBackgroundScopesChange(() => {
        calls += 1;
      });
      try {
        const release1 = yield* observeMobileBackgroundActivitySubscription(
          obs(WS_METHODS.subscribeVcsStatus, { cwd: "/repo" }),
        );
        const release2 = yield* observeMobileBackgroundActivitySubscription(
          obs(WS_METHODS.subscribeVcsStatus, { cwd: "/repo" }),
        );
        expect(retainedMobileBackgroundScopes(envId)).toEqual([
          { type: "vcs-status", cwd: "/repo" },
        ]);
        expect(calls).toBe(1);

        yield* release1;
        expect(retainedMobileBackgroundScopes(envId)).toEqual([
          { type: "vcs-status", cwd: "/repo" },
        ]);

        yield* release2;
        expect(retainedMobileBackgroundScopes(envId)).toEqual([]);
        expect(calls).toBe(2);
      } finally {
        offThrow();
        offCount();
      }
    }),
  );

  it.effect("ignores local-only vcs status subscriptions", () =>
    Effect.gen(function* () {
      const release = yield* observeMobileBackgroundActivitySubscription(
        obs(WS_METHODS.subscribeVcsStatus, { cwd: "/repo", includeRemote: false }),
      );
      expect(retainedMobileBackgroundScopes(envId)).toEqual([]);
      yield* release;
    }),
  );
});
