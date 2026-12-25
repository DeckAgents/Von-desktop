import { useGT } from "gt-react";
import { cn } from "../../../lib/utils";
import { type ThemeAppearance } from "../../../theme/themePalette";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import {
  STANDARD_THEME_CARDS,
  previewColorsOf,
  type ThemeCardPreviewColors,
  type ThemeMode,
} from "./ThemePreviewCircles";
import { ThemeWireframe } from "./ThemeWireframe";

const ONBOARDING_WIREFRAME_COLORS: Record<ThemeAppearance, ThemeCardPreviewColors> = {
  light: {
    canvas: "#f4f4f6",
    sidebar: "#e9e9ec",
    surface: "#ffffff",
    accentSurface: "#dcdce2",
    accent: "#e6e6eb",
    messageSurface: "#e6e6eb",
    messageAction: "#1c1c1e",
  },
  dark: {
    canvas: "#141415",
    sidebar: "#1b1b1d",
    surface: "#202022",
    accentSurface: "#2c2c30",
    accent: "#232326",
    messageSurface: "#232326",
    messageAction: "#e8e7e2",
  },
};

export function ThemeLibrary({
  appearanceMode,
  setAppearanceMode,
  variant = "default",
}: {
  appearanceMode: ThemeMode;
  setAppearanceMode: (mode: ThemeMode) => boolean;
  resolvedTheme?: ThemeAppearance;
  variant?: "default" | "onboarding";
}) {
  const gt = useGT();
  const isOnboarding = variant === "onboarding";

  const notifyThemeSaveFailure = () => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt("Couldn’t save theme selection"),
        description: gt("Try again."),
      }),
    );
  };

  const setMode = (mode: ThemeMode) => {
    if (!setAppearanceMode(mode)) notifyThemeSaveFailure();
  };

  const standardCard = STANDARD_THEME_CARDS[0]!;
  const wireframeColors = (appearance: ThemeAppearance) =>
    isOnboarding
      ? ONBOARDING_WIREFRAME_COLORS[appearance]
      : (previewColorsOf(standardCard, appearance) ?? standardCard.previews[0]!.colors);

  const renderWireframe = (mode: ThemeMode) => (
    <ThemeWireframe
      className={isOnboarding ? "h-[112px]" : "h-[8.75rem]"}
      diagonal={isOnboarding}
      flush={isOnboarding}
      monochrome={isOnboarding}
      panes={
        mode === "system"
          ? [
              { clip: "left", colors: wireframeColors("light") },
              { clip: "right", colors: wireframeColors("dark") },
            ]
          : [{ colors: wireframeColors(mode === "dark" ? "dark" : "light") }]
      }
    />
  );

  return (
    <div
      aria-label={gt("Appearance mode")}
      className={cn("grid w-full grid-cols-1 gap-3 sm:grid-cols-3", isOnboarding && "gap-3.5")}
      role="group"
    >
      {(["system", "light", "dark"] as const).map((mode) => {
        const isActive = appearanceMode === mode;
        return (
          <button
            aria-label={
              mode === "system"
                ? gt("Follow the system appearance")
                : mode === "light"
                  ? gt("Use light mode")
                  : gt("Use dark mode")
            }
            aria-pressed={isActive}
            className={cn(
              "flex cursor-pointer flex-col items-stretch outline-none transition-all duration-200",
              isOnboarding
                ? cn(
                    "overflow-hidden rounded-xl border p-0 active:scale-[0.98]",
                    isActive
                      ? "border-foreground/60 bg-foreground/5 ring-2 ring-foreground/10"
                      : "border-foreground/15 bg-foreground/[0.03] hover:border-foreground/25 hover:bg-foreground/5",
                  )
                : cn(
                    "gap-1.5 rounded-xl border p-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-7 focus-visible:outline-foreground/60",
                    isActive
                      ? "border-transparent bg-accent/30 ring-2 ring-inset ring-ring"
                      : "border-border/70 bg-card/60 hover:bg-accent/10",
                  ),
            )}
            key={mode}
            onClick={() => setMode(mode)}
            type="button"
          >
            {renderWireframe(mode)}
            <span
              className={cn(
                "flex items-center justify-center font-medium",
                isOnboarding ? "h-9 gap-1.5 border-t border-foreground/10 text-xs" : "text-xs",
                isActive ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {isOnboarding ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full bg-foreground transition-all duration-200",
                    isActive ? "scale-100 opacity-100" : "scale-50 opacity-0",
                  )}
                />
              ) : null}
              <span>
                {mode === "system" ? gt("System") : mode === "light" ? gt("Light") : gt("Dark")}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
