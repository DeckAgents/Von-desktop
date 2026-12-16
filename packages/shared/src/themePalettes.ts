export const BUILT_IN_THEME_IDS = ["deck-code"] as const;

export const MOBILE_DEFAULT_THEME_ID = "deck-code";

export const MOBILE_THEME_IDS = [MOBILE_DEFAULT_THEME_ID] as const;

/** Reserve appearance keywords and the built-in id so custom themes cannot capture stored preferences. */
export const RESERVED_THEME_IDS: ReadonlySet<string> = new Set([
  "system",
  "light",
  "dark",
  ...BUILT_IN_THEME_IDS,
]);

/** The mobile default id is valid in saved themes but cannot be published because web/desktop cannot resolve it. */
export const UNPUBLISHABLE_THEME_IDS: ReadonlySet<string> = new Set([
  ...RESERVED_THEME_IDS,
  MOBILE_DEFAULT_THEME_ID,
]);

export type BuiltInThemeId = (typeof BUILT_IN_THEME_IDS)[number];
export type MobileThemeId = (typeof MOBILE_THEME_IDS)[number];
export type ThemeAppearance = "light" | "dark";

export const THEME_COLOR_ROLES = [
  "canvas",
  "chrome",
  "toolbar",
  "toolbarForeground",
  "toolbarBorder",
  "toolbarControl",
  "toolbarControlForeground",
  "toolbarControlHover",
  "surface",
  "surfaceRaised",
  "surfaceOverlay",
  "text",
  "textMuted",
  "border",
  "input",
  "focus",
  "accent",
  "accentForeground",
  "secondary",
  "secondaryForeground",
  "muted",
  "mutedForeground",
  "placeholder",
  "secondaryLabel",
  "iconMuted",
  "error",
  "errorForeground",
  "errorSurface",
  "warning",
  "warningForeground",
  "warningSurface",
  "update",
  "updateForeground",
  "updateSurface",
  "accentSurface",
  "accentSurfaceForeground",
  "messageSurface",
  "messageForeground",
  "messageAction",
  "messageActionForeground",
  "messageActionHover",
  "codeBackground",
  "codeForeground",
  "searchMatchBackground",
  "searchMatchForeground",
  "searchMatchActiveBackground",
  "searchMatchActiveForeground",
  "sidebar",
  "sidebarForeground",
  "sidebarMutedForeground",
  "sidebarControlSurface",
  "sidebarRowHover",
  "sidebarRowActive",
  "sidebarRowSelected",
  "sidebarBorder",
  "terminalBackground",
  "terminalForeground",
  "terminalCursor",
  "terminalSelection",
  "terminalScrollbar",
  "terminalScrollbarHover",
] as const;

export type ThemeColorRole = (typeof THEME_COLOR_ROLES)[number];
export type ThemeColors = Readonly<Record<ThemeColorRole, string>>;
export type ThemeVariants = Readonly<Partial<Record<ThemeAppearance, ThemeColors>>>;
export type ThemeDefinition = Readonly<{
  id: string;
  label: string;
  appearance: ThemeAppearance;
  colors: ThemeColors;
  variants?: ThemeVariants;
  collection?: Readonly<{ id: string; label: string }>;
  sidebarArtwork?: boolean;
  managed?: boolean;
  /** Custom styles for web and desktop. */
  css?: string;
}>;

export const DECK_CODE_LIGHT_THEME_COLORS: ThemeColors = {
  canvas: "#faf9f5",
  chrome: "#f5f0e8",
  toolbar: "#f5f0e8",
  toolbarForeground: "#3d3d3a",
  toolbarBorder: "#e6dfd8",
  toolbarControl: "#efe9de",
  toolbarControlForeground: "#3d3d3a",
  toolbarControlHover: "#e8e0d2",
  surface: "#faf9f5",
  surfaceRaised: "#efe9de",
  surfaceOverlay: "#faf9f5",
  text: "#141413",
  textMuted: "#6c6a64",
  border: "#e6dfd8",
  input: "#e6dfd8",
  focus: "oklch(0.488 0.217 264)",
  accent: "oklch(0.488 0.217 264)",
  accentForeground: "#ffffff",
  secondary: "#f5f0e8",
  secondaryForeground: "#3d3d3a",
  muted: "#f5f0e8",
  mutedForeground: "#6c6a64",
  placeholder: "#8e8b82",
  secondaryLabel: "#8e8b82",
  iconMuted: "#8e8b82",
  error: "#c64545",
  errorForeground: "#a33636",
  errorSurface: "color-mix(in srgb, #c64545 8%, transparent)",
  warning: "#d4a017",
  warningForeground: "#8a6a0f",
  warningSurface: "color-mix(in srgb, #d4a017 10%, transparent)",
  update: "#5db8a6",
  updateForeground: "#3f8d7e",
  updateSurface: "color-mix(in srgb, #5db8a6 10%, transparent)",
  accentSurface: "color-mix(in srgb, oklch(0.488 0.217 264) 10%, #faf9f5)",
  accentSurfaceForeground: "#1b4ed8",
  messageSurface: "#f5f0e8",
  messageForeground: "#141413",
  messageAction: "#3d3d3a",
  messageActionForeground: "#3d3d3a",
  messageActionHover: "#141413",
  codeBackground: "#f5f0e8",
  codeForeground: "#141413",
  searchMatchBackground: "color-mix(in srgb, #e8a55a 32%, #faf9f5)",
  searchMatchForeground: "#141413",
  searchMatchActiveBackground: "color-mix(in srgb, #e8a55a 58%, #faf9f5)",
  searchMatchActiveForeground: "#141413",
  sidebar: "#f5f0e8",
  sidebarForeground: "#3d3d3a",
  sidebarMutedForeground: "#6c6a64",
  sidebarControlSurface: "#efe9de",
  sidebarRowHover: "#efe9de",
  sidebarRowActive: "#e8e0d2",
  sidebarRowSelected: "#e8e0d2",
  sidebarBorder: "#e6dfd8",
  terminalBackground: "#faf9f5",
  terminalForeground: "#141413",
  terminalCursor: "#3f8d7e",
  terminalSelection: "color-mix(in srgb, #5db8a6 30%, transparent)",
  terminalScrollbar: "#c9c2b8",
  terminalScrollbarHover: "#a8a29a",
};

export const DECK_CODE_DARK_THEME_COLORS: ThemeColors = {
  canvas: "#181715",
  chrome: "#1f1e1b",
  toolbar: "#1f1e1b",
  toolbarForeground: "#faf9f5",
  toolbarBorder: "rgba(250, 249, 245, 0.10)",
  toolbarControl: "#252320",
  toolbarControlForeground: "#faf9f5",
  toolbarControlHover: "#2a2825",
  surface: "#1f1e1b",
  surfaceRaised: "#252320",
  surfaceOverlay: "#252320",
  text: "#faf9f5",
  textMuted: "#a09d96",
  border: "rgba(250, 249, 245, 0.12)",
  input: "#3a3733",
  focus: "oklch(0.571 0.21 264)",
  accent: "oklch(0.571 0.21 264)",
  accentForeground: "#ffffff",
  secondary: "#252320",
  secondaryForeground: "#faf9f5",
  muted: "#252320",
  mutedForeground: "#a09d96",
  placeholder: "#8e8b82",
  secondaryLabel: "#8e8b82",
  iconMuted: "#a09d96",
  error: "#d96969",
  errorForeground: "#e58b8b",
  errorSurface: "color-mix(in srgb, #c64545 18%, transparent)",
  warning: "#e0b23c",
  warningForeground: "#e8c46a",
  warningSurface: "color-mix(in srgb, #d4a017 18%, transparent)",
  update: "#5db8a6",
  updateForeground: "#8fd3c6",
  updateSurface: "color-mix(in srgb, #5db8a6 16%, transparent)",
  accentSurface: "color-mix(in srgb, oklch(0.571 0.21 264) 18%, #1f1e1b)",
  accentSurfaceForeground: "#93b4ff",
  messageSurface: "#252320",
  messageForeground: "#faf9f5",
  messageAction: "#a09d96",
  messageActionForeground: "#a09d96",
  messageActionHover: "#faf9f5",
  codeBackground: "#141312",
  codeForeground: "#faf9f5",
  searchMatchBackground: "color-mix(in srgb, #e8a55a 34%, #1f1e1b)",
  searchMatchForeground: "#141413",
  searchMatchActiveBackground: "color-mix(in srgb, #e8a55a 60%, #1f1e1b)",
  searchMatchActiveForeground: "#141413",
  sidebar: "#1f1e1b",
  sidebarForeground: "#faf9f5",
  sidebarMutedForeground: "#a09d96",
  sidebarControlSurface: "#252320",
  sidebarRowHover: "#2a2825",
  sidebarRowActive: "#302d29",
  sidebarRowSelected: "#35322d",
  sidebarBorder: "rgba(250, 249, 245, 0.10)",
  terminalBackground: "#141312",
  terminalForeground: "#faf9f5",
  terminalCursor: "#5db8a6",
  terminalSelection: "color-mix(in srgb, #5db8a6 30%, transparent)",
  terminalScrollbar: "#3a3733",
  terminalScrollbarHover: "#55514a",
};

export const DECK_CODE_THEME: ThemeDefinition = {
  id: "deck-code",
  label: "Deck Code",
  appearance: "light",
  colors: DECK_CODE_LIGHT_THEME_COLORS,
  variants: {
    dark: DECK_CODE_DARK_THEME_COLORS,
  },
};

export const BUILT_IN_THEMES: ReadonlyArray<ThemeDefinition> = [DECK_CODE_THEME];

export function getThemeColorsForAppearance(
  theme: ThemeDefinition,
  appearance: ThemeAppearance,
): ThemeColors | null {
  if (theme.appearance === appearance) return theme.colors;
  return theme.variants?.[appearance] ?? null;
}
