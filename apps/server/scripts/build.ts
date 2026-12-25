#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { DEVELOPMENT_ICON_OVERRIDES } from "../../../scripts/lib/brand-assets.ts";

class ServerBuildCommandExitError extends Schema.TaggedError<
  ServerBuildCommandExitError,
  { readonly brand: unique symbol }
>()("ServerBuildCommandExitError", {
  command: Schema.String,
  args: Schema.Array(Schema.String),
  cwd: Schema.optional(Schema.String),
  exitCode: Schema.Number,
}) {}

class ServerBuildDevelopmentIconSourceMissingError extends Schema.TaggedError<
  ServerBuildDevelopmentIconSourceMissingError,
  { readonly brand: unique symbol }
>()("ServerBuildDevelopmentIconSourceMissingError", { sourcePath: Schema.String }) {}

class ServerBuildDevelopmentIconTargetMissingError extends Schema.TaggedError<
  ServerBuildDevelopmentIconTargetMissingError,
  { readonly brand: unique symbol }
>()("ServerBuildDevelopmentIconTargetMissingError", { targetPath: Schema.String }) {}

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("../../..", import.meta.url))),
);

const runCommand = Effect.fn("runCommand")(function* (command: ChildProcess.StandardCommand) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(command);
  const exitCode = yield* child.exitCode;

  if (exitCode !== 0) {
    return yield* new ServerBuildCommandExitError({
      command: command.command,
      args: command.args.map(String),
      cwd: command.options.cwd,
      exitCode,
    });
  }
});

const applyDevelopmentIconOverrides = Effect.fn("applyDevelopmentIconOverrides")(function* (
  repoRoot: string,
  serverDir: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;

  for (const override of DEVELOPMENT_ICON_OVERRIDES) {
    const sourcePath = path.join(repoRoot, override.sourceRelativePath);
    const targetPath = path.join(serverDir, override.targetRelativePath);

    if (!(yield* fs.exists(sourcePath))) {
      return yield* new ServerBuildDevelopmentIconSourceMissingError({ sourcePath });
    }
    if (!(yield* fs.exists(targetPath))) {
      return yield* new ServerBuildDevelopmentIconTargetMissingError({ targetPath });
    }

    yield* fs.copyFile(sourcePath, targetPath);
  }

  yield* Effect.log("[server-build] Applied development icon overrides to dist/client");
});

const verbose = process.argv.includes("--verbose");

const program = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const repoRoot = yield* RepoRoot;
  const serverDir = path.join(repoRoot, "apps/server");

  yield* Effect.log("[server-build] Running tsdown...");
  yield* runCommand(
    ChildProcess.make(process.execPath, ["--run", "build:bundle"], {
      cwd: serverDir,
      stdout: verbose ? "inherit" : "ignore",
      stderr: "inherit",
      shell: false,
    }),
  );

  const webDist = path.join(repoRoot, "apps/web/dist");
  const clientTarget = path.join(serverDir, "dist/client");

  if (yield* fs.exists(webDist)) {
    yield* fs.copy(webDist, clientTarget);
    yield* applyDevelopmentIconOverrides(repoRoot, serverDir);
    yield* Effect.log("[server-build] Bundled web app into dist/client");
  } else {
    yield* Effect.logWarning("[server-build] Web dist not found. Skipping client bundle.");
  }
});

program.pipe(
  Effect.scoped,
  Effect.provide(Layer.mergeAll(NodeServices.layer, Logger.layer([Logger.consolePretty()]))),
  NodeRuntime.runMain,
);
