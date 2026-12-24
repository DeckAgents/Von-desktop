// @effect-diagnostics nodeBuiltinImport:off - Tests verify real files and digests on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@deckcode/contracts";
import * as OpenCodeRuntime from "@deckcode/provider-opencode/server/OpenCodeRuntime";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePathModule from "@effect/platform-node-shared/NodePath";
import { it as effectIt } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../runtime/serverSettings.ts";
import * as ModelManifest from "./ModelManifest.ts";
import * as OpenCodeInstallation from "./OpenCodeInstallation.ts";

const VALID_TEST_SHA = (content: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(content).digest("hex");

function makeProvider(input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly status?: ServerProvider["status"];
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly isLegacy?: boolean;
  }>;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.instanceId,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "2.1.0",
    status: input.status ?? "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: input.models.map((model) => ({
      slug: model.slug,
      name: model.name,
      isCustom: false,
      ...(model.isLegacy ? { isLegacy: true } : {}),
      capabilities: {
        optionDescriptors: [],
        promptInjectedEffortLevels: [],
        reasoningEffortLevels: [],
        supportsFastMode: false,
        supportsThinkingToggle: false,
        contextWindowOptions: [],
      },
    })),
    slashCommands: [],
    skills: [],
  };
}

const makeTempDirScoped = Effect.acquireRelease(
  Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "deck-opencode-test-"))),
  (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
);

const writeFakeExecutable = (filePath: string, contents = "#!/bin/sh\necho opencode 2.2.0\n") =>
  Effect.promise(async () => {
    await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
    await NodeFSP.writeFile(filePath, contents, { mode: 0o755 });
    return filePath;
  });

const writeFile = (filePath: string, contents: string) =>
  Effect.promise(() => NodeFSP.writeFile(filePath, contents));

function makeTestEnvLayer(input: {
  readonly baseDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly httpClient: HttpClient.HttpClient;
  readonly platform: NodeJS.Platform;
}) {
  const mockSpawner = ChildProcessSpawner.make(() =>
    Effect.die(new Error("Unexpected child process spawn in unit test")),
  );
  const mockRuntime = OpenCodeRuntime.OpenCodeRuntime.of({
    runOpenCodeCommand: () =>
      Effect.fail(
        new OpenCodeRuntime.OpenCodeRuntimeError({
          operation: "runOpenCodeCommand",
          detail: "Not mocked",
        }),
      ),
    connectToOpenCodeServer: () =>
      Effect.fail(
        new OpenCodeRuntime.OpenCodeRuntimeError({
          operation: "connectToOpenCodeServer",
          detail: "Not mocked",
        }),
      ),
    createOpenCodeSdkClient: () => {
      throw new Error("Not mocked");
    },
    loadOpenCodeSkills: () => Effect.succeed([]),
  } as unknown as OpenCodeRuntime.OpenCodeRuntime["Service"]);

  const configLayer = Layer.succeed(ServerConfig.ServerConfig, {
    baseDir: input.baseDir,
    stateDir: input.baseDir,
    settingsPath: NodePath.join(input.baseDir, "settings.json"),
  } as unknown as ServerConfig.ServerConfig["Service"]);

  const manifestLayer = Layer.succeed(ModelManifest.ModelManifest, {
    current: Effect.succeed({
      version: 1,
      providers: {},
      compatibility: [],
    } as unknown as Effect.Success<ModelManifest.ModelManifest["Service"]["current"]>),
  } as unknown as ModelManifest.ModelManifest["Service"]);

  const secureRandomLayer = Layer.succeed(
    SecureRandom.SecureRandom,
    SecureRandom.make((size) => NodeCrypto.randomBytes(size)),
  );

  return Layer.mergeAll(
    NodeFileSystem.layer,
    NodePathModule.layer,
    secureRandomLayer,
    configLayer,
    manifestLayer,
    Layer.succeed(HttpClient.HttpClient, input.httpClient),
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, mockSpawner),
    Layer.succeed(OpenCodeRuntime.OpenCodeRuntime, mockRuntime),
    Layer.succeed(HostProcess.Platform, input.platform),
    Layer.succeed(HostProcess.Architecture, "x64"),
    Layer.succeed(HostProcess.Environment, input.env),
    Layer.succeed(HostProcess.HomeDirectory, input.baseDir),
  );
}

describe("OpenCodeInstallation pure helpers", () => {
  it("enforces strict detection order: configured -> path -> bundled -> managed", () => {
    expect(OpenCodeInstallation.OPENCODE_DETECTION_ORDER).toEqual([
      "configured",
      "path",
      "bundled",
      "managed",
    ]);

    expect(
      OpenCodeInstallation.selectDetectedOpenCode({
        managed: "/managed/opencode",
        bundled: "/bundled/opencode",
        path: "/usr/bin/opencode",
        configured: "/custom/opencode",
      }),
    ).toEqual({ source: "configured", value: "/custom/opencode" });

    expect(
      OpenCodeInstallation.selectDetectedOpenCode({
        managed: "/managed/opencode",
        bundled: "/bundled/opencode",
        path: "/usr/bin/opencode",
      }),
    ).toEqual({ source: "path", value: "/usr/bin/opencode" });

    expect(
      OpenCodeInstallation.selectDetectedOpenCode({
        managed: "/managed/opencode",
        bundled: "/bundled/opencode",
      }),
    ).toEqual({ source: "bundled", value: "/bundled/opencode" });

    expect(
      OpenCodeInstallation.selectDetectedOpenCode({
        managed: "/managed/opencode",
      }),
    ).toEqual({ source: "managed", value: "/managed/opencode" });

    expect(OpenCodeInstallation.selectDetectedOpenCode({})).toBeNull();
  });

  it("distinguishes explicit binaryPath overrides from default command names", () => {
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath(undefined)).toBe(false);
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath("")).toBe(false);
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath("opencode")).toBe(false);
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath("opencode.exe")).toBe(false);
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath("/opt/bin/opencode")).toBe(true);
    expect(OpenCodeInstallation.isExplicitOpenCodeBinaryPath("C:\\tools\\opencode.exe")).toBe(true);
  });

  it("resolves bundled OpenCode directory from explicit override, env var, or speech sibling", () => {
    expect(
      OpenCodeInstallation.resolveBundledOpenCodeDirectory(
        {
          [OpenCodeInstallation.BUNDLED_OPENCODE_DIR_ENV]: "/env/opencode",
          [OpenCodeInstallation.BUNDLED_SPEECH_DIR_ENV]: "/res/speech-models",
        },
        "/explicit/opencode",
      ),
    ).toBe("/explicit/opencode");

    expect(
      OpenCodeInstallation.resolveBundledOpenCodeDirectory({
        [OpenCodeInstallation.BUNDLED_OPENCODE_DIR_ENV]: "/env/opencode",
        [OpenCodeInstallation.BUNDLED_SPEECH_DIR_ENV]: "/res/speech-models",
      }),
    ).toBe("/env/opencode");

    expect(
      OpenCodeInstallation.resolveBundledOpenCodeDirectory({
        [OpenCodeInstallation.BUNDLED_SPEECH_DIR_ENV]: "/app/resources/speech-models",
      }),
    ).toBe("/app/resources/opencode");

    expect(
      OpenCodeInstallation.resolveBundledOpenCodeDirectory({
        [OpenCodeInstallation.BUNDLED_SPEECH_DIR_ENV]: "C:\\App\\resources\\speech-models",
      }),
    ).toBe("C:\\App\\resources\\opencode");

    expect(OpenCodeInstallation.resolveBundledOpenCodeDirectory({})).toBeNull();
  });

  it("validates SHA-256 digests and rejects empty or mismatched checksums", () => {
    const payload = new TextEncoder().encode("opencode-binary-payload");
    const validHash = VALID_TEST_SHA(payload);

    expect(OpenCodeInstallation.isValidSha256Hex(validHash)).toBe(true);
    expect(OpenCodeInstallation.isValidSha256Hex("")).toBe(false);
    expect(OpenCodeInstallation.isValidSha256Hex("not-a-hash")).toBe(false);
    expect(OpenCodeInstallation.verifyBytesSha256(payload, validHash)).toBe(true);
    expect(OpenCodeInstallation.verifyBytesSha256(payload, "0".repeat(64))).toBe(false);
    expect(OpenCodeInstallation.verifyBytesSha256(payload, "")).toBe(false);

    expect(OpenCodeInstallation.parseOpenCodeSha256Sidecar(`${validHash}  opencode.exe\n`)).toBe(
      validHash,
    );
    expect(OpenCodeInstallation.parseOpenCodeSha256Sidecar("corrupt")).toBeNull();
  });

  it("builds upstream release assets only when checksum is present and valid", () => {
    const hash = "a".repeat(64);
    const asset = OpenCodeInstallation.buildOpenCodeUpstreamReleaseAsset({
      version: "2.2.0",
      target: "windows-x64",
      archiveExt: "zip",
      checksumsText: `${hash}  opencode-windows-x64.zip\n`,
    });
    expect(asset).toEqual({
      version: "2.2.0",
      target: "windows-x64",
      assetName: "opencode-windows-x64.zip",
      url: "https://github.com/anomalyco/opencode/releases/download/v2.2.0/opencode-windows-x64.zip",
      sha256: hash,
      archiveBytes: null,
    });

    expect(
      OpenCodeInstallation.buildOpenCodeUpstreamReleaseAsset({
        version: "2.2.0",
        target: "windows-x64",
        archiveExt: "zip",
        checksumsText: `${hash}  opencode-linux-x64.tar.gz\n`,
      }),
    ).toBeNull();
  });
});

describe("OpenCodeInstallation service behavior", () => {
  effectIt.effect(
    "resolves in order configured -> PATH -> bundled -> managed and preserves existing installs without network",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const platform = yield* HostProcess.Platform;
          const tmp = yield* makeTempDirScoped;
          const exeName = OpenCodeInstallation.openCodeExecutableName(platform);
          const configuredPath = yield* writeFakeExecutable(
            NodePath.join(tmp, "configured", exeName),
          );
          const pathDir = NodePath.join(tmp, "path-bin");
          const pathBin = yield* writeFakeExecutable(NodePath.join(pathDir, exeName));
          const bundledDir = NodePath.join(tmp, "bundled");
          const bundledBin = yield* writeFakeExecutable(
            NodePath.join(bundledDir, exeName),
            "bundled-bin",
          );
          yield* writeFile(
            `${bundledBin}.sha256`,
            `${VALID_TEST_SHA("bundled-bin")}  ${exeName}\n`,
          );

          const managedDir = NodePath.join(tmp, "tools", "opencode");
          const managedVerDir = NodePath.join(managedDir, "2.1.0");
          const managedBin = yield* writeFakeExecutable(NodePath.join(managedVerDir, exeName));
          yield* writeFile(
            NodePath.join(managedVerDir, ".install-complete.json"),
            `{"version":"2.1.0","target":"windows-x64","sha256":"${"b".repeat(64)}","entrypoint":"${exeName}"}`,
          );
          yield* writeFile(NodePath.join(managedDir, "active.json"), `{"version":"2.1.0"}`);

          let networkCalls = 0;
          const httpClient = HttpClient.make((request) => {
            networkCalls += 1;
            return Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  request,
                  cause: new Error("Network must not be called"),
                }),
              }),
            );
          });

          const envLayer = makeTestEnvLayer({
            baseDir: tmp,
            env: { PATH: pathDir },
            httpClient,
            platform,
          });

          const samePath = (left: string | null | undefined, right: string) =>
            platform === "win32"
              ? (left ?? "").toLowerCase() === right.toLowerCase()
              : left === right;

          const probeBinary = (candidate: string) =>
            Effect.succeed({
              generation: "v2" as const,
              version: samePath(candidate, configuredPath)
                ? "2.4.0"
                : samePath(candidate, pathBin)
                  ? "2.3.0"
                  : samePath(candidate, bundledBin)
                    ? "2.2.0"
                    : "2.1.0",
            });

          yield* Effect.gen(function* () {
            const service = yield* OpenCodeInstallation.makeOpenCodeInstallation({
              baseDir: tmp,
              bundledDirectory: bundledDir,
              probeBinary,
              skipStartupProvision: true,
            });

            // 1. Configured wins over PATH, bundled, and managed
            const r1 = yield* service.resolve(configuredPath);
            expect(r1.source).toBe("configured");
            expect(samePath(r1.executablePath, configuredPath)).toBe(true);
            expect(r1.version).toBe("2.4.0");

            // 2. Without configured override, PATH wins over bundled and managed
            const r2 = yield* service.resolve("opencode");
            expect(r2.source).toBe("path");
            expect(samePath(r2.executablePath, pathBin)).toBe(true);
            expect(r2.version).toBe("2.3.0");

            // Existing PATH install is preserved by start and skips network
            const started = yield* service.start;
            expect(started.phase).toBe("succeeded");
            expect(started.source).toBe("local");
            expect(samePath(started.executablePath, pathBin)).toBe(true);
            expect(networkCalls).toBe(0);

            // 3. Without PATH, bundled wins over managed and skips network
            const r3 = yield* service.resolve("opencode", { PATH: "" });
            expect(r3.source).toBe("bundled");
            expect(samePath(r3.executablePath, bundledBin)).toBe(true);
            expect(r3.version).toBe("2.2.0");

            // 4. Without PATH or bundled, managed wins
            const serviceNoBundle = yield* OpenCodeInstallation.makeOpenCodeInstallation({
              baseDir: tmp,
              bundledDirectory: NodePath.join(tmp, "missing-bundle"),
              probeBinary,
              skipStartupProvision: true,
            });
            const r4 = yield* serviceNoBundle.resolve("opencode", { PATH: "" });
            expect(r4.source).toBe("managed");
            expect(samePath(r4.executablePath, managedBin)).toBe(true);
            expect(r4.version).toBe("2.1.0");
            expect(networkCalls).toBe(0);
          }).pipe(Effect.provide(envLayer));
        }),
      ),
  );

  effectIt.effect("refuses to execute a bundled binary whose SHA-256 sidecar does not match", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const tmp = yield* makeTempDirScoped;
        const exeName = OpenCodeInstallation.openCodeExecutableName(platform);
        const bundledDir = NodePath.join(tmp, "bundled");
        const bundledBin = yield* writeFakeExecutable(
          NodePath.join(bundledDir, exeName),
          "tampered",
        );
        yield* writeFile(`${bundledBin}.sha256`, `${"f".repeat(64)}  ${exeName}\n`);

        const probedPaths: string[] = [];
        const httpClient = HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("offline"),
              }),
            }),
          ),
        );
        const envLayer = makeTestEnvLayer({
          baseDir: tmp,
          env: { PATH: "" },
          httpClient,
          platform,
        });

        yield* Effect.gen(function* () {
          const service = yield* OpenCodeInstallation.makeOpenCodeInstallation({
            baseDir: tmp,
            bundledDirectory: bundledDir,
            probeBinary: (candidate) => {
              probedPaths.push(candidate);
              return Effect.succeed({ generation: "v2" as const, version: "2.2.0" });
            },
            skipStartupProvision: true,
          });

          const resolved = yield* service.tryResolve("opencode", { PATH: "" });
          expect(Option.isNone(resolved)).toBe(true);
          expect(probedPaths).toEqual([]);
        }).pipe(Effect.provide(envLayer));
      }),
    ),
  );

  effectIt.effect(
    "refuses downloaded binaries when checksum verification fails and falls through without throwing a dead end",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const platform = yield* HostProcess.Platform;
          const tmp = yield* makeTempDirScoped;
          const probedPaths: string[] = [];
          const archiveBytes = new TextEncoder().encode("corrupted-archive-bytes");
          const expectedSha = "1".repeat(64);

          const httpClient = HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(archiveBytes, {
                  status: 200,
                  headers: { "content-type": "application/octet-stream" },
                }),
              ),
            ),
          );
          const envLayer = makeTestEnvLayer({
            baseDir: tmp,
            env: { PATH: "" },
            httpClient,
            platform,
          });

          yield* Effect.gen(function* () {
            const service = yield* OpenCodeInstallation.makeOpenCodeInstallation({
              baseDir: tmp,
              bundledDirectory: null,
              releaseAsset: {
                version: "2.2.0",
                target: "windows-x64",
                assetName: "opencode-windows-x64.zip",
                url: "https://example.invalid/opencode-windows-x64.zip",
                sha256: expectedSha,
                archiveBytes: archiveBytes.byteLength,
              },
              probeBinary: (candidate) => {
                probedPaths.push(candidate);
                return Effect.succeed({ generation: "v2" as const, version: "2.2.0" });
              },
              skipStartupProvision: true,
            });

            const available = yield* service.ensureAvailable("opencode", { PATH: "" });
            expect(Option.isNone(available)).toBe(true);
            const finalState = yield* service.state;
            expect(finalState.phase).toBe("failed");
            expect(finalState.message?.toLowerCase()).toContain("sha-256");
            expect(probedPaths).toEqual([]);
          }).pipe(Effect.provide(envLayer));
        }),
      ),
  );

  effectIt.effect("falls through cleanly when offline and no provider binary is available", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const tmp = yield* makeTempDirScoped;
        const httpClient = HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("ENOTFOUND"),
              }),
            }),
          ),
        );
        const envLayer = makeTestEnvLayer({
          baseDir: tmp,
          env: { PATH: "" },
          httpClient,
          platform,
        });

        yield* Effect.gen(function* () {
          const service = yield* OpenCodeInstallation.makeOpenCodeInstallation({
            baseDir: tmp,
            bundledDirectory: null,
            skipStartupProvision: true,
          });

          const available = yield* service.ensureAvailable("opencode", { PATH: "" });
          expect(Option.isNone(available)).toBe(true);
        }).pipe(Effect.provide(envLayer));
      }),
    ),
  );
});

describe("Free engine chain and per-mode default model resolution", () => {
  const openCodeWithFree = makeProvider({
    instanceId: "opencode",
    driver: "opencode",
    models: [
      { slug: "opencode/paid-model", name: "Paid Model" },
      { slug: "opencode/big-pickle-free", name: "Big Pickle Free" },
      { slug: "opencode-go/alpha-free", name: "Alpha Free" },
    ],
  });
  const claudeProvider = makeProvider({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    models: [{ slug: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" }],
  });

  it("identifies free OpenCode models strictly inside OPENCODE gateways", () => {
    expect(ServerSettings.isOpenCodeFreeModelSlug("opencode/big-pickle-free")).toBe(true);
    expect(ServerSettings.isOpenCodeFreeModelSlug("opencode-go/mini-free")).toBe(true);
    expect(ServerSettings.isOpenCodeFreeModelSlug("opencode/gpt-5")).toBe(false);
    expect(ServerSettings.isOpenCodeFreeModelSlug("anthropic/claude-free")).toBe(false);
    expect(ServerSettings.isOpenCodeFreeModelSlug("big-pickle-free")).toBe(false);
  });

  it("resolves prompt chain in order: 1. OpenCode free -> 2. configured provider -> 3. BYOK", () => {
    const step1 = ServerSettings.resolveFreeEngineChain({
      providers: [claudeProvider, openCodeWithFree],
      settings: { defaultModelSelection: null },
    });
    expect(step1).toEqual({
      tier: "free_opencode",
      selection: {
        instanceId: ProviderInstanceId.make("opencode"),
        model: "opencode/big-pickle-free",
      },
    });

    const step2 = ServerSettings.resolveFreeEngineChain({
      providers: [claudeProvider],
      settings: { defaultModelSelection: null },
    });
    expect(step2).toEqual({
      tier: "configured_provider",
      selection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-4-5",
      },
    });

    const step3 = ServerSettings.resolveFreeEngineChain({
      providers: [],
      settings: { defaultModelSelection: null },
    });
    expect(step3).toEqual({ tier: "byok", selection: null });
  });

  effectIt.effect(
    "persists separate chatDefaultModelSelection and codeDefaultModelSelection without sharing defaults",
    () =>
      Effect.gen(function* () {
        const settingsService = yield* ServerSettings.ServerSettingsService;
        const before = yield* settingsService.getSettings;
        expect(before.chatDefaultModelSelection).toBeNull();
        expect(before.codeDefaultModelSelection).toBeNull();

        const updated = yield* ServerSettings.ensurePerModeDefaultModelSelections(settingsService, [
          openCodeWithFree,
          claudeProvider,
        ]);

        expect(updated.chatDefaultModelSelection).toEqual({
          instanceId: ProviderInstanceId.make("opencode"),
          model: "opencode/big-pickle-free",
        });
        expect(updated.codeDefaultModelSelection).toEqual({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-sonnet-4-5",
        });

        // Changing Chat default must not mutate Code default.
        const afterChatEdit = yield* settingsService.updateSettings({
          chatDefaultModelSelection: {
            instanceId: ProviderInstanceId.make("opencode"),
            model: "opencode-go/alpha-free",
          },
        });
        expect(afterChatEdit.chatDefaultModelSelection?.model).toBe("opencode-go/alpha-free");
        expect(afterChatEdit.codeDefaultModelSelection?.model).toBe("claude-sonnet-4-5");

        // Re-running ensurePerModeDefaultModelSelections preserves existing choices.
        const preserved = yield* ServerSettings.ensurePerModeDefaultModelSelections(
          settingsService,
          [openCodeWithFree, claudeProvider],
        );
        expect(preserved.chatDefaultModelSelection?.model).toBe("opencode-go/alpha-free");
        expect(preserved.codeDefaultModelSelection?.model).toBe("claude-sonnet-4-5");
        expect(preserved.chatDefaultModelSelection?.model).not.toBe(
          preserved.codeDefaultModelSelection?.model,
        );
      }).pipe(Effect.provide(ServerSettings.layerTest())),
  );
});
