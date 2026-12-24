import { DesktopTrayRecentItemSchema } from "@von/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopTray from "../../app/DesktopTray.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  GET_LOGIN_ITEM_SETTINGS_CHANNEL,
  SET_LOGIN_ITEM_SETTINGS_CHANNEL,
  SET_TRAY_RECENT_ITEMS_CHANNEL,
} from "../channels.ts";

export const getLoginItemSettings = DesktopIpc.makeIpcMethod({
  channel: GET_LOGIN_ITEM_SETTINGS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Struct({ openAtLogin: Schema.Boolean }),
  handler: Effect.fn("desktop.ipc.getLoginItemSettings")(function* () {
    const app = yield* ElectronApp.ElectronApp;
    return yield* app.getLoginItemSettings;
  }),
});

export const setLoginItemSettings = DesktopIpc.makeIpcMethod({
  channel: SET_LOGIN_ITEM_SETTINGS_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.setLoginItemSettings")(function* (openAtLogin) {
    const app = yield* ElectronApp.ElectronApp;
    yield* app.setLoginItemSettings(openAtLogin);
  }),
});

export const setTrayRecentItems = DesktopIpc.makeIpcMethod({
  channel: SET_TRAY_RECENT_ITEMS_CHANNEL,
  payload: Schema.Array(DesktopTrayRecentItemSchema),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.setTrayRecentItems")(function* (items) {
    const tray = yield* DesktopTray.DesktopTray;
    yield* tray.setRecentItems(items);
  }),
});
