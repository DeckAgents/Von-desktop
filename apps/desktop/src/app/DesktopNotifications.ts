import type { DesktopNotificationEvent, DesktopNotificationRequest } from "@von/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { DESKTOP_NOTIFICATION_EVENT_CHANNEL } from "../ipc/channels.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";
import {
  computeNotificationToastBounds,
  MAX_VISIBLE_DESKTOP_NOTIFICATIONS,
  NOTIFICATION_TOAST_ACTION_ORIGIN,
  renderNotificationToastHtml,
} from "./notificationToastHtml.ts";

export class DesktopNotifications extends Context.Service<
  DesktopNotifications,
  {
    readonly show: (
      request: DesktopNotificationRequest,
    ) => Effect.Effect<{ readonly shown: boolean }>;
    readonly close: (tag: string) => Effect.Effect<void>;
    readonly clearAll: () => Effect.Effect<void>;
  }
>()("@von/desktop/app/DesktopNotifications") {}

const { logWarning } = makeComponentLogger("desktop-notifications");

class DesktopNotificationLoadError extends Schema.TaggedError<
  DesktopNotificationLoadError,
  { readonly brand: unique symbol }
>()("DesktopNotificationLoadError", { cause: Schema.Defect() }) {}

const DEFAULT_DURATION_MS = 7_500;
const INTERACTION_DURATION_MS = 12_000;

interface ActiveToastEntry {
  readonly tag: string;
  readonly window: Electron.BrowserWindow;
  dismissFiber: Fiber.Fiber<void, never> | null;
}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const services = yield* Effect.context<never>();
  const runFork = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runForkWith(services)(effect.pipe(Effect.ignoreCause));

  const entries: ActiveToastEntry[] = [];

  const interruptTimer = (entry: ActiveToastEntry) => {
    if (entry.dismissFiber !== null) {
      const fiber = entry.dismissFiber;
      entry.dismissFiber = null;
      runFork(Fiber.interrupt(fiber));
    }
  };

  const emitEvent = (event: DesktopNotificationEvent) => {
    for (const window of Electron.BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue;
      const isToast = entries.some((entry) => entry.window === window);
      if (isToast) continue;
      window.webContents.send(DESKTOP_NOTIFICATION_EVENT_CHANNEL, event);
    }
  };

  const relayout = () => {
    const primary = Electron.screen.getPrimaryDisplay();
    entries.forEach((entry, index) => {
      if (entry.window.isDestroyed()) return;
      entry.window.setBounds(
        computeNotificationToastBounds(primary.workArea, index, primary.bounds),
      );
    });
  };

  const removeEntry = (tag: string, notifyRenderer: boolean) => {
    const index = entries.findIndex((entry) => entry.tag === tag);
    if (index === -1) return;
    const [removed] = entries.splice(index, 1);
    if (!removed) return;
    interruptTimer(removed);
    if (!removed.window.isDestroyed()) {
      removed.window.destroy();
    }
    relayout();
    if (notifyRenderer) emitEvent({ type: "close", tag });
  };

  const clearAllSync = () => {
    while (entries.length > 0) {
      const removed = entries.pop();
      if (!removed) break;
      interruptTimer(removed);
      if (!removed.window.isDestroyed()) removed.window.destroy();
    }
  };

  const show = Effect.fn("desktop.notifications.show")(function* (
    request: DesktopNotificationRequest,
  ) {
    removeEntry(request.tag, false);

    while (entries.length >= MAX_VISIBLE_DESKTOP_NOTIFICATIONS) {
      const oldest = entries[entries.length - 1];
      if (!oldest) break;
      removeEntry(oldest.tag, false);
    }

    const durationMs = request.requireInteraction
      ? null
      : (request.durationMs ??
        (request.kind === "success" ? DEFAULT_DURATION_MS : INTERACTION_DURATION_MS));
    const primary = Electron.screen.getPrimaryDisplay();
    const initialBounds = computeNotificationToastBounds(primary.workArea, 0, primary.bounds);

    const created = yield* electronWindow
      .create(
        {
          ...initialBounds,
          show: false,
          frame: false,
          transparent: true,
          roundedCorners: false,
          backgroundColor: "#00000000",
          hasShadow: false,
          focusable: false,
          resizable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          title: request.title,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            javascript: false,
          },
        },
        { auxiliary: true },
      )
      .pipe(
        Effect.catch((cause) =>
          logWarning("failed to create desktop notification window", { cause }).pipe(
            Effect.as(null),
          ),
        ),
      );

    if (!created) return { shown: false };

    created.setAlwaysOnTop(true, "pop-up-menu");
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === `${NOTIFICATION_TOAST_ACTION_ORIGIN}/click`) {
        removeEntry(request.tag, false);
        emitEvent({ type: "click", tag: request.tag });
      } else if (url === `${NOTIFICATION_TOAST_ACTION_ORIGIN}/close`) {
        removeEntry(request.tag, true);
      }
    });

    const entry: ActiveToastEntry = {
      tag: request.tag,
      window: created,
      dismissFiber: null,
    };

    const scheduleDismiss = (ms: number) => {
      interruptTimer(entry);
      entry.dismissFiber = runFork(
        Effect.sleep(Duration.millis(ms)).pipe(
          Effect.andThen(Effect.sync(() => removeEntry(request.tag, true))),
        ),
      );
    };

    entries.unshift(entry);
    relayout();

    const html = renderNotificationToastHtml({
      appName: environment.branding.baseName,
      dark: Electron.nativeTheme.shouldUseDarkColors,
      request,
      durationMs,
    });

    const loaded = yield* Effect.tryPromise({
      try: () => created.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`),
      catch: (cause) => new DesktopNotificationLoadError({ cause }),
    }).pipe(
      Effect.as(true),
      Effect.catch((cause) =>
        logWarning("failed to load desktop notification html", { cause }).pipe(Effect.as(false)),
      ),
    );

    if (!loaded || created.isDestroyed()) {
      removeEntry(request.tag, false);
      return { shown: false };
    }

    created.showInactive();
    created.once("closed", () => {
      const index = entries.indexOf(entry);
      if (index !== -1) {
        entries.splice(index, 1);
        interruptTimer(entry);
        relayout();
      }
    });
    if (durationMs !== null && durationMs > 0) {
      scheduleDismiss(durationMs);
    }

    return { shown: true };
  });

  yield* Effect.addFinalizer(() => Effect.sync(clearAllSync));

  return DesktopNotifications.of({
    show,
    close: Effect.fn("desktop.notifications.close")(function* (tag) {
      yield* Effect.sync(() => removeEntry(tag, false));
    }),
    clearAll: Effect.fn("desktop.notifications.clearAll")(function* () {
      yield* Effect.sync(clearAllSync);
    }),
  });
});

export const layer = Layer.effect(DesktopNotifications, make);
