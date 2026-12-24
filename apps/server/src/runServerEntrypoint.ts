import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@deckcode/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import packageJson from "../package.json" with { type: "json" };
import * as AutomaticPort from "./http/automaticPort.ts";
import { awaitServiceLauncherStop } from "./cloud/serviceLauncherClient.ts";
import * as ServerConfig from "./config.ts";
import { stopOnLauncherLoss } from "./runtime/launcherWatch.ts";
import { extendConnectionAttemptTimeout, keepOutboundFetchOnHttp1 } from "./http/outboundHttp.ts";
import * as DatabaseMaintenance from "./persistence/DatabaseMaintenance.ts";
import * as ProcessRunner from "./runtime/processRunner.ts";
import { parseServerStartupArgs, resolveServerConfig } from "./runtime/serverStartupConfig.ts";

const layerServerRuntime = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer);

const runServerProgram = Effect.fnUntraced(function* (argv: ReadonlyArray<string>) {
  const { runServer } = yield* Effect.promise(() => import("./server.ts"));
  if (argv.includes("--version")) {
    process.stdout.write(`${packageJson.version}\n`);
    return;
  }
  const flags = parseServerStartupArgs(argv);
  const selectAutomaticPort = yield* AutomaticPort.make.pipe(Effect.provide(ProcessRunner.layer));
  const config = yield* resolveServerConfig(flags, {
    rejectRunningServer: true,
    selectAutomaticPort,
  });
  const run = Effect.raceFirst(
    runServer.pipe(Effect.provideService(ServerConfig.ServerConfig, config)),
    awaitServiceLauncherStop().pipe(Effect.andThen(Effect.interrupt)),
  ).pipe(
    // Settings' Reclaim stops the server; repair once the database is closed, before the restart.
    Effect.ensuring(
      DatabaseMaintenance.runRequestedReclaim(config.dbPath).pipe(
        Effect.provide(DatabaseMaintenance.layer),
      ),
    ),
  );
  if (config.mode !== "desktop" || config.desktopBootstrapToken === undefined) return yield* run;
  return yield* stopOnLauncherLoss(run);
});

export function runServerEntrypoint(argv: ReadonlyArray<string> = process.argv.slice(2)): void {
  extendConnectionAttemptTimeout();
  keepOutboundFetchOnHttp1();
  runServerProgram(argv).pipe(Effect.provide(layerServerRuntime), NodeRuntime.runMain);
}
