import type { DesktopTrayRecentItem } from "@von/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";
import * as DesktopState from "./DesktopState.ts";
import { buildTrayMenuTemplate, MAX_TRAY_RECENT_ITEMS } from "./trayMenu.ts";
import {
  computeTrayPopupBounds,
  parseTrayPopupActionUrl,
  renderTrayPopupHtml,
  type TrayPopupAction,
} from "./trayPopup.ts";

export class DesktopTray extends Context.Service<
  DesktopTray,
  {
    readonly setRecentItems: (items: ReadonlyArray<DesktopTrayRecentItem>) => Effect.Effect<void>;
  }
>()("@von/desktop/app/DesktopTray") {}

const { logWarning: logTrayWarning } = makeComponentLogger("desktop-tray");

class DesktopTrayCreateError extends Schema.TaggedError<
  DesktopTrayCreateError,
  { readonly brand: unique symbol }
>()("DesktopTrayCreateError", { cause: Schema.Defect() }) {}

const resolveTrayIconImage = Effect.fn("desktop.tray.resolveIconImage")(function* (input: {
  readonly platform: NodeJS.Platform;
  readonly candidates: ReadonlyArray<string>;
  readonly existsSync: (filePath: string) => Effect.Effect<boolean>;
}): Effect.fn.Return<Electron.NativeImage> {
  for (const candidate of input.candidates) {
    const exists = yield* input.existsSync(candidate);
    if (!exists) continue;
    const loaded = Electron.nativeImage.createFromPath(candidate);
    if (loaded.isEmpty()) continue;

    // Windows .ico files already carry multi-size frames (16/32/48/256) for crisp DPI scaling.
    if (input.platform === "win32" && candidate.toLowerCase().endsWith(".ico")) {
      return loaded;
    }

    if (input.platform === "win32") {
      const trayImage = Electron.nativeImage.createEmpty();
      trayImage.addRepresentation({
        scaleFactor: 1,
        width: 16,
        height: 16,
        buffer: loaded.resize({ width: 16, height: 16, quality: "best" }).toPNG(),
      });
      trayImage.addRepresentation({
        scaleFactor: 1.5,
        width: 24,
        height: 24,
        buffer: loaded.resize({ width: 24, height: 24, quality: "best" }).toPNG(),
      });
      trayImage.addRepresentation({
        scaleFactor: 2,
        width: 32,
        height: 32,
        buffer: loaded.resize({ width: 32, height: 32, quality: "best" }).toPNG(),
      });
      return trayImage.isEmpty() ? loaded.resize({ width: 32, height: 32 }) : trayImage;
    }

    if (input.platform === "darwin") {
      const macImage = Electron.nativeImage.createEmpty();
      macImage.addRepresentation({
        scaleFactor: 1,
        width: 16,
        height: 16,
        buffer: loaded.resize({ width: 16, height: 16, quality: "best" }).toPNG(),
      });
      macImage.addRepresentation({
        scaleFactor: 2,
        width: 32,
        height: 32,
        buffer: loaded.resize({ width: 32, height: 32, quality: "best" }).toPNG(),
      });
      return macImage.isEmpty() ? loaded.resize({ width: 16, height: 16 }) : macImage;
    }

    return loaded.resize({ width: 22, height: 22, quality: "best" });
  }
  return Electron.nativeImage.createEmpty();
});

const make = Effect.gen(function* () {
  const app = yield* ElectronApp.ElectronApp;
  const assets = yield* DesktopAssets.DesktopAssets;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopState = yield* DesktopState.DesktopState;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const fs = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<never>();
  const runFork = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runForkWith(services)(effect.pipe(Effect.ignoreCause));

  const recentItemsRef = yield* Ref.make<ReadonlyArray<DesktopTrayRecentItem>>([]);
  const iconPaths = yield* assets.iconPaths;
  const candidates: string[] = [];
  if (environment.platform === "win32") {
    if (Option.isSome(iconPaths.ico)) candidates.push(iconPaths.ico.value);
    if (Option.isSome(iconPaths.png)) candidates.push(iconPaths.png.value);
    candidates.push(...environment.resolveResourcePathCandidates("icon.ico"));
    candidates.push(...environment.resolveResourcePathCandidates("icon.png"));
  } else {
    if (Option.isSome(iconPaths.png)) candidates.push(iconPaths.png.value);
    candidates.push(...environment.resolveResourcePathCandidates("icon.png"));
  }
  const uniqueCandidates = [...new Set(candidates)];
  const iconImage = yield* resolveTrayIconImage({
    platform: environment.platform,
    candidates: uniqueCandidates,
    existsSync: (filePath) => fs.exists(filePath).pipe(Effect.orElseSucceed(() => false)),
  });
  if (iconImage.isEmpty()) {
    yield* logTrayWarning("desktop tray icon could not be resolved", {
      platform: environment.platform,
      candidates: uniqueCandidates,
    });
  }

  let tray: Electron.Tray | null = null;
  let popupWindow: Electron.BrowserWindow | null = null;
  let popupDarkTheme: boolean | null = null;
  const lastPopupHiddenAtRef = yield* Ref.make(0);

  const useCustomPopup = environment.platform === "win32" || environment.platform === "darwin";

  const hidePopup = () => {
    if (popupWindow && !popupWindow.isDestroyed() && popupWindow.isVisible()) {
      popupWindow.hide();
      runFork(
        Clock.currentTimeMillis.pipe(Effect.flatMap((now) => Ref.set(lastPopupHiddenAtRef, now))),
      );
    }
  };

  const buildNativeMenu = (items: ReadonlyArray<DesktopTrayRecentItem>) =>
    Electron.Menu.buildFromTemplate(
      buildTrayMenuTemplate(items, {
        onCommand: (command) => runFork(desktopWindow.dispatchTrayCommand(command)),
        onQuit: () => runFork(app.quit),
      }),
    );

  const rebuildNativeMenu = (items: ReadonlyArray<DesktopTrayRecentItem>) => {
    if (!tray || tray.isDestroyed() || useCustomPopup) return;
    tray.setContextMenu(buildNativeMenu(items));
  };

  const handlePopupAction = (action: TrayPopupAction) => {
    hidePopup();
    if (action.type === "open-app") {
      runFork(desktopWindow.activate);
      return;
    }
    if (action.type === "quit") {
      runFork(app.quit);
      return;
    }
    runFork(desktopWindow.dispatchTrayCommand(action));
  };

  const loadPopupContent = Effect.fn("desktop.tray.loadPopupContent")(function* (
    window: Electron.BrowserWindow,
    dark: boolean,
  ) {
    if (popupDarkTheme === dark) return;
    const html = renderTrayPopupHtml({
      appName: environment.branding.baseName,
      dark,
    });
    yield* Effect.tryPromise({
      try: () => window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`),
      catch: (cause) => new DesktopTrayCreateError({ cause }),
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          popupDarkTheme = dark;
        }),
      ),
      Effect.catch((cause) =>
        logTrayWarning("failed to load tray popup content", { cause }).pipe(Effect.asVoid),
      ),
    );
  });

  const ensurePopupWindow = Effect.fn("desktop.tray.ensurePopupWindow")(function* () {
    if (popupWindow && !popupWindow.isDestroyed()) return popupWindow;
    const created = yield* electronWindow.create(
      {
        width: 260,
        height: 240,
        show: false,
        frame: false,
        transparent: true,
        roundedCorners: false,
        backgroundColor: "#00000000",
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        title: environment.displayName,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          javascript: false,
        },
      },
      { auxiliary: true },
    );
    created.setAlwaysOnTop(true, "pop-up-menu");
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const action = parseTrayPopupActionUrl(url);
      if (action) handlePopupAction(action);
    });
    created.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        hidePopup();
      }
    });
    created.on("blur", () => {
      hidePopup();
    });
    created.on("closed", () => {
      if (popupWindow === created) {
        popupWindow = null;
        popupDarkTheme = null;
      }
    });
    popupWindow = created;
    popupDarkTheme = null;
    yield* loadPopupContent(created, Electron.nativeTheme.shouldUseDarkColors);
    return created;
  });

  const togglePopup = Effect.fn("desktop.tray.togglePopup")(function* () {
    if (!tray || tray.isDestroyed()) return;
    if (popupWindow && !popupWindow.isDestroyed() && popupWindow.isVisible()) {
      hidePopup();
      return;
    }
    // Avoid reopening immediately when the blur event from clicking the tray icon just closed it.
    const now = yield* Clock.currentTimeMillis;
    const lastHiddenAt = yield* Ref.get(lastPopupHiddenAtRef);
    if (now - lastHiddenAt < 120) return;

    const window = yield* ensurePopupWindow().pipe(
      Effect.catch((cause) =>
        logTrayWarning("failed to create tray popup window", { cause }).pipe(Effect.as(null)),
      ),
    );
    if (!window) {
      const items = yield* Ref.get(recentItemsRef);
      tray.popUpContextMenu(buildNativeMenu(items));
      return;
    }

    if (popupDarkTheme !== Electron.nativeTheme.shouldUseDarkColors) {
      yield* loadPopupContent(window, Electron.nativeTheme.shouldUseDarkColors);
    }

    const trayBounds = tray.getBounds();
    const cursor = Electron.screen.getCursorScreenPoint();
    const display =
      trayBounds.width > 0 && trayBounds.height > 0
        ? Electron.screen.getDisplayMatching(trayBounds)
        : Electron.screen.getDisplayNearestPoint(cursor);
    const bounds = computeTrayPopupBounds(trayBounds, display.workArea, cursor);

    window.setBounds(bounds);
    if (window.isDestroyed()) return;
    window.show();
    window.focus();
  });

  yield* Effect.acquireRelease(
    Effect.gen(function* () {
      yield* app.whenReady;
      const created = yield* Effect.try({
        try: () => {
          const instance = new Electron.Tray(iconImage);
          instance.setToolTip(environment.displayName);
          return instance;
        },
        catch: (cause) => new DesktopTrayCreateError({ cause }),
      }).pipe(
        Effect.catch((cause) =>
          logTrayWarning("failed to create desktop tray icon", { cause }).pipe(Effect.as(null)),
        ),
      );
      tray = created;
      if (!created) return;
      yield* Ref.set(desktopState.hasTray, true);
      created.on("click", () => {
        hidePopup();
        runFork(desktopWindow.activate);
      });
      if (useCustomPopup) {
        // Pre-warm the popup window so the first and subsequent right-clicks open instantly.
        runFork(
          ensurePopupWindow().pipe(
            Effect.catch((cause) =>
              logTrayWarning("failed to prewarm tray popup window", { cause }).pipe(Effect.asVoid),
            ),
          ),
        );
        const onThemeUpdated = () => {
          if (popupWindow && !popupWindow.isDestroyed()) {
            runFork(loadPopupContent(popupWindow, Electron.nativeTheme.shouldUseDarkColors));
          }
        };
        Electron.nativeTheme.on("updated", onThemeUpdated);
        created.on("right-click", () => {
          runFork(togglePopup());
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            Electron.nativeTheme.removeListener("updated", onThemeUpdated);
          }),
        );
      } else {
        rebuildNativeMenu(yield* Ref.get(recentItemsRef));
      }
    }),
    () =>
      Effect.gen(function* () {
        yield* Ref.set(desktopState.hasTray, false);
        const currentPopup = popupWindow;
        popupWindow = null;
        if (currentPopup && !currentPopup.isDestroyed()) {
          currentPopup.destroy();
        }
        const current = tray;
        tray = null;
        if (current && !current.isDestroyed()) {
          current.destroy();
        }
      }),
  );

  return DesktopTray.of({
    setRecentItems: Effect.fn("desktop.tray.setRecentItems")(function* (items) {
      const bounded = items.slice(0, MAX_TRAY_RECENT_ITEMS);
      yield* Ref.set(recentItemsRef, bounded);
      rebuildNativeMenu(bounded);
    }),
  });
});

export const layer = Layer.effect(DesktopTray, make);
