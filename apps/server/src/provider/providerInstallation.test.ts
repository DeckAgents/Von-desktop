import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstallState,
} from "@deckcode/contracts";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePathModule from "@effect/platform-node-shared/NodePath";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { describe, expect } from "vite-plus/test";

import * as ServerSettings from "../runtime/serverSettings.ts";
import * as AntigravityInstallation from "./AntigravityInstallation.ts";
import * as CodexInstallation from "./CodexInstallation.ts";
import * as OpenCodeInstallation from "./OpenCodeInstallation.ts";
import * as ProviderInstallation from "./providerInstallation.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

const OPENCODE_ID = ProviderInstanceId.make("opencode");
const OPENCODE_DRIVER = ProviderDriverKind.make("opencode");

function makeIdleState(driver: ProviderDriverKind): ProviderInstallState {
  return {
    driver,
    operationId: null,
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    executablePath: null,
    source: null,
    canRemove: false,
    message: null,
  };
}

const notInstalledResolve = () =>
  Effect.fail(
    new OpenCodeInstallation.OpenCodeInstallationError({
      operation: "resolve",
      detail: "not installed",
    }),
  );

const notInstalledAcquire = () =>
  Effect.fail(
    new OpenCodeInstallation.OpenCodeInstallationError({
      operation: "acquire",
      detail: "not installed",
    }),
  );

const succeedNone = () => Effect.succeedNone;
const succeedUndefined = () => Effect.undefined;

function makeProviderInstallationTestLayer(input: {
  readonly openCodeConfig?: Record<string, unknown>;
  readonly openCodeStartState?: ProviderInstallState;
}) {
  let startCount = 0;
  let cancelCount = 0;
  let removeCount = 0;
  const openCodeState = input.openCodeStartState ?? {
    ...makeIdleState(OPENCODE_DRIVER),
    phase: "succeeded" as const,
    installedVersion: "2.2.0",
    executablePath: "/managed/opencode",
    source: "managed" as const,
  };

  const mockCancel = () =>
    Effect.sync(() => {
      cancelCount += 1;
      return { ...makeIdleState(OPENCODE_DRIVER), phase: "cancelled" as const };
    });

  const mockRemove = () =>
    Effect.sync(() => {
      removeCount += 1;
    });

  const mockOpenCode = OpenCodeInstallation.OpenCodeInstallation.of({
    managedDirectory: "/managed/opencode",
    resolve: notInstalledResolve,
    tryResolve: succeedNone,
    acquire: notInstalledAcquire,
    ensureAvailable: succeedNone,
    compatibility: succeedUndefined,
    start: Effect.sync(() => {
      startCount += 1;
      return openCodeState;
    }),
    cancel: mockCancel,
    state: Effect.succeed(openCodeState),
    changes: Stream.empty,
    checkForUpdate: Effect.void,
    remove: mockRemove,
  });

  const unusedService = (driver: ProviderDriverKind) =>
    ({
      managedDirectory: `/managed/${driver}`,
      resolve: () => Effect.die("unused"),
      acquire: () => Effect.die("unused"),
      compatibility: succeedUndefined,
      start: Effect.die("unused"),
      cancel: () => Effect.die("unused"),
      state: Effect.succeed(makeIdleState(driver)),
      changes: Stream.empty,
      checkForUpdate: Effect.void,
      remove: () => Effect.die("unused"),
    }) as never;

  const mockInstances = ProviderInstanceRegistry.ProviderInstanceRegistry.of({
    getInstance: (id: ProviderInstanceId) =>
      Effect.succeed(
        id === OPENCODE_ID
          ? ({
              instanceId: OPENCODE_ID,
              driverKind: OPENCODE_DRIVER,
              enabled: true,
            } as never)
          : undefined,
      ),
    listInstances: Effect.succeed([
      {
        instanceId: OPENCODE_ID,
        driverKind: OPENCODE_DRIVER,
        enabled: true,
      } as never,
    ]),
  } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

  const mockProviders = ProviderRegistry.ProviderRegistry.of({
    refreshInstance: () => Effect.void,
  } as unknown as ProviderRegistry.ProviderRegistry["Service"]);

  const settingsLayer = ServerSettings.layerTest({
    providerInstances: {
      [OPENCODE_ID]: {
        driver: OPENCODE_DRIVER,
        enabled: true,
        config: input.openCodeConfig ?? {},
      },
    },
  });

  const layer = ProviderInstallation.layerLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeFileSystem.layer,
        NodePathModule.layer,
        settingsLayer,
        Layer.succeed(OpenCodeInstallation.OpenCodeInstallation, mockOpenCode),
        Layer.succeed(
          AntigravityInstallation.AntigravityInstallation,
          unusedService(ProviderDriverKind.make("antigravity")),
        ),
        Layer.succeed(
          CodexInstallation.CodexInstallation,
          unusedService(ProviderDriverKind.make("codex")),
        ),
        Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, mockInstances),
        Layer.succeed(ProviderRegistry.ProviderRegistry, mockProviders),
      ),
    ),
  );

  return {
    layer,
    counts: () => ({ startCount, cancelCount, removeCount }),
  };
}

describe("ProviderInstallation OpenCode wiring", () => {
  effectIt.effect(
    "delegates OpenCode start, cancel, and remove when using the default binaryPath",
    () => {
      const harness = makeProviderInstallationTestLayer({
        openCodeConfig: { binaryPath: "opencode" },
      });

      return Effect.gen(function* () {
        const installation = yield* ProviderInstallation.ProviderInstallation;
        const started = yield* installation.start({ instanceId: OPENCODE_ID });
        expect(started.driver).toBe(OPENCODE_DRIVER);
        expect(started.phase).toBe("succeeded");

        const cancelled = yield* installation.cancel({
          instanceId: OPENCODE_ID,
          operationId: "op-1",
        });
        expect(cancelled.phase).toBe("cancelled");

        yield* installation.remove({ instanceId: OPENCODE_ID });
        expect(harness.counts()).toEqual({ startCount: 1, cancelCount: 1, removeCount: 1 });
      }).pipe(Effect.provide(harness.layer));
    },
  );

  effectIt.effect(
    "refuses managed start when OpenCode is configured with an explicit custom binaryPath",
    () => {
      const harness = makeProviderInstallationTestLayer({
        openCodeConfig: { binaryPath: "/custom/bin/opencode" },
      });

      return Effect.gen(function* () {
        const installation = yield* ProviderInstallation.ProviderInstallation;
        const exit = yield* Effect.exit(installation.start({ instanceId: OPENCODE_ID }));
        expect(exit._tag).toBe("Failure");
        expect(harness.counts().startCount).toBe(0);
      }).pipe(Effect.provide(harness.layer));
    },
  );
});
