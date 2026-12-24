import { useGT } from "gt-react";
import { cn } from "../../../lib/utils";
import { type ThemeAppearance } from "../../../theme/themePalette";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { STANDARD_THEME_CARDS, previewColorsOf, type ThemeMode } from "./ThemePreviewCircles";
import { ThemeWireframe } from "./ThemeWireframe";

export function ThemeLibrary({
  appearanceMode,
  setAppearanceMode,
}: {
  appearanceMode: ThemeMode;
  setAppearanceMode: (mode: ThemeMode) => boolean;
  resolvedTheme?: ThemeAppearance;
}) {
  const gt = useGT();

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
    previewColorsOf(standardCard, appearance) ?? standardCard.previews[0]!.colors;

  const renderWireframe = (mode: ThemeMode) => (
    <ThemeWireframe
      className="h-[8.75rem]"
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
    <div aria-label={gt("Appearance mode")} className="grid w-full grid-cols-3 gap-3" role="group">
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
              "flex cursor-pointer flex-col items-stretch gap-1.5 rounded-xl border p-2 outline-none transition-all duration-200 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-7 focus-visible:outline-foreground/60",
              isActive
                ? "border-transparent bg-accent/30 ring-2 ring-inset ring-ring"
                : "border-border/70 bg-card/60 hover:bg-accent/10",
            )}
            key={mode}
            onClick={() => setMode(mode)}
            type="button"
          >
            {renderWireframe(mode)}
            <span
              className={cn(
                "flex items-center justify-center text-xs font-medium",
                isActive ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {mode === "system" ? gt("System") : mode === "light" ? gt("Light") : gt("Dark")}
            </span>
          </button>
        );
      })}
    </div>
  );
}
