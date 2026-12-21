import { DesktopNotificationRequestSchema } from "@deckcode/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopNotifications from "../../app/DesktopNotifications.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  CLOSE_DESKTOP_NOTIFICATION_CHANNEL,
  SHOW_DESKTOP_NOTIFICATION_CHANNEL,
} from "../channels.ts";

export const showDesktopNotification = DesktopIpc.makeIpcMethod({
  channel: SHOW_DESKTOP_NOTIFICATION_CHANNEL,
  payload: DesktopNotificationRequestSchema,
  result: Schema.Struct({ shown: Schema.Boolean }),
  handler: Effect.fn("desktop.ipc.showDesktopNotification")(function* (request) {
    const notifications = yield* DesktopNotifications.DesktopNotifications;
    return yield* notifications.show(request);
  }),
});

export const closeDesktopNotification = DesktopIpc.makeIpcMethod({
  channel: CLOSE_DESKTOP_NOTIFICATION_CHANNEL,
  payload: Schema.String,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.closeDesktopNotification")(function* (tag) {
    const notifications = yield* DesktopNotifications.DesktopNotifications;
    yield* notifications.close(tag);
  }),
});
