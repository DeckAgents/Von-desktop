import { VonConnectionRegistration } from "@deckcode/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as VonServiceClient from "../../backend/von/VonServiceClient.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getVonServiceRegistration = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_VON_SERVICE_REGISTRATION_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(VonConnectionRegistration),
  handler: Effect.fn("desktop.ipc.vonService.getRegistration")(function* () {
    const vonService = yield* VonServiceClient.VonServiceClient;
    return Option.getOrNull(yield* vonService.discover);
  }),
});

export const ensureVonServiceRegistration = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.ENSURE_VON_SERVICE_CHANNEL,
  payload: Schema.Void,
  result: VonConnectionRegistration,
  handler: Effect.fn("desktop.ipc.vonService.ensure")(function* () {
    const vonService = yield* VonServiceClient.VonServiceClient;
    return yield* vonService.ensure;
  }),
});
