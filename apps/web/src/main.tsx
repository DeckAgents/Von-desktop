import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/google-sans";
import "@fontsource-variable/google-sans/wght-italic.css";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/source-serif-4";
import "./index.css";

import { trackKeyboardLayout } from "./utils/keyboardLayout";
import { hasCloudPublicConfig } from "./cloud/publicConfig";
import { isElectron } from "./env";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

const stopTrackingKeyboardLayout = trackKeyboardLayout();
import.meta.hot?.dispose(stopTrackingKeyboardLayout);

const router = startAppServices();

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

const app = <AppRoot router={router} />;

// Split by runtime to keep Clerk out of local startup and clerk-js out of browser builds.
const managedAuthShellModule =
  clerkPublishableKey && hasCloudPublicConfig()
    ? isElectron
      ? import("./components/clerk/ElectronManagedAuthShell")
      : import("./components/clerk/BrowserManagedAuthShell")
    : null;

export const startup = Promise.all([
  managedAuthShellModule?.then((module) => module.default) ?? null,
  // Chained so settings have usually hydrated; English resolves without a chunk load.
  router.load().then(whenLocaleReady),
])
  .then(([ManagedAuthShell]) => {
    // Route chunk failures resolve router.load() and surface later through the error boundary.
    if (chunkLoadState.reloadScheduled) return;
    const rootEl = document.getElementById("root") as HTMLElement;
    const bootShell = document.getElementById("boot-shell");

    if (bootShell) {
      bootShell.style.position = "fixed";
      bootShell.style.inset = "0";
      bootShell.style.zIndex = "9999";
      bootShell.style.pointerEvents = "none";
      bootShell.style.transition = "opacity 380ms cubic-bezier(0.22, 1, 0.36, 1)";
      document.body.appendChild(bootShell);

      rootEl.style.opacity = "0";
      rootEl.style.transition = "opacity 380ms cubic-bezier(0.22, 1, 0.36, 1)";
    }

    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        {ManagedAuthShell && clerkPublishableKey ? (
          <ManagedAuthShell publishableKey={clerkPublishableKey}>{app}</ManagedAuthShell>
        ) : (
          app
        )}
      </React.StrictMode>,
    );

    if (bootShell) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          bootShell.style.opacity = "0";
          rootEl.style.opacity = "1";
          window.setTimeout(() => {
            bootShell.remove();
            rootEl.style.removeProperty("opacity");
            rootEl.style.removeProperty("transition");
          }, 400);
        });
      });
    }
  })
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    throw error;
  });
