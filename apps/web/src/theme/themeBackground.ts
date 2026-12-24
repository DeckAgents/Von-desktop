const THEME_BACKGROUND_VARIABLE = "--theme-background-image";

/** Clears any stale background image variable; Von uses solid canvas colors only. */
export function applyThemeBackground(_themeId: string | undefined): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.removeProperty(THEME_BACKGROUND_VARIABLE);
}

export function startThemeBackground(): () => void {
  return () => {};
}
