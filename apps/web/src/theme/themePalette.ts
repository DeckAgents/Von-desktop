import * as Schema from "effect/Schema";
import "culori/css";
import { converter, parse } from "culori/fn";
import {
  DECK_CODE_DARK_THEME_COLORS,
  DECK_CODE_LIGHT_THEME_COLORS,
  DECK_CODE_THEME,
  THEME_COLOR_ROLES,
  type ThemeAppearance,
  type ThemeColorRole,
  type ThemeColors,
  type ThemeDefinition,
  type ThemeVariants,
} from "@deckcode/shared/themePalettes";
import {
  CONTEXT_CHIP_ACCENTS,
  contextChipColorVariable,
  type ContextChipAccentKind,
} from "../lib/contextChipAccents";
import { applyThemeBackground } from "./themeBackground";
import { applyThemeCss } from "./themeCss";

export { DECK_CODE_THEME, THEME_COLOR_ROLES };
export type { ThemeAppearance, ThemeColorRole, ThemeColors, ThemeDefinition, ThemeVariants };

export const CUSTOM_THEMES_STORAGE_KEY = "deckcode:themes:v1";
export const THEME_FOLLOW_SYSTEM_STORAGE_KEY = "deckcode:theme-follow-system";
export const THEME_APPEARANCE_MODE_STORAGE_KEY = "deckcode:theme-appearance-mode";
export const THEME_HALVES_STORAGE_KEY = "deckcode:theme-halves:v1";
export const ENVIRONMENT_THEMES_STORAGE_KEY = "deckcode:environment-themes:v1";

export const ThemePreference = Schema.String;
export type ThemePreference = typeof ThemePreference.Type;
export type ThemePreferenceMode = ThemeAppearance | "system";
export type ThemeHalves = Readonly<{ light?: string; dark?: string }>;

export const THEME_PREVIEW_ID = "__preview";

export function getThemePreviewAppearance(): ThemeAppearance | null {
  return null;
}

export function getThemePreviewSidebarArtwork(): boolean | null {
  return null;
}

export function subscribeToThemePreview(_listener: () => void): () => void {
  return () => {};
}

export function invalidateCustomThemes(): void {}

export function subscribeToCustomThemes(_listener: () => void): () => void {
  return () => {};
}

/** Migrate any removed theme id to `"system"` so stored preferences resolve cleanly. */
export function canonicalThemePreference(theme: string): string {
  if (theme === "light" || theme === "dark" || theme === "system" || theme === DECK_CODE_THEME.id) {
    return theme;
  }
  return "system";
}

export function getStandardThemeColors(appearance: ThemeAppearance): ThemeColors {
  return appearance === "dark" ? DECK_CODE_DARK_THEME_COLORS : DECK_CODE_LIGHT_THEME_COLORS;
}

export function getThemeDefinition(theme: ThemePreference): ThemeDefinition | null {
  return theme === DECK_CODE_THEME.id ? DECK_CODE_THEME : null;
}

export function themeAllowsSidebarArtwork(_theme: ThemePreference): boolean {
  return false;
}

export function singleAppearanceOf(theme: ThemeDefinition): ThemeAppearance | null {
  const modes = getThemeModes(theme);
  return modes.length === 1 ? (modes[0] ?? null) : null;
}

export function getThemeColorsForMode(
  theme: ThemeDefinition,
  mode: ThemeAppearance,
): ThemeColors | null {
  if (theme.appearance === mode) return theme.colors;
  return theme.variants?.[mode] ?? null;
}

export function getThemeModes(theme: ThemeDefinition): ReadonlyArray<ThemeAppearance> {
  return (["light", "dark"] as const).filter(
    (mode) => theme.appearance === mode || theme.variants?.[mode] !== undefined,
  );
}

export function getThemePreferenceMode(theme: ThemePreference): ThemeAppearance | null {
  if (theme === "light" || theme === "dark") return theme;
  return null;
}

const toOklch = converter("oklch");
const toRgb = converter("rgb");

type ThemeOklchColor = Readonly<{ L: number; C: number; h: number; alpha: number }>;
type ThemeRgbColor = Readonly<{ r: number; g: number; b: number; alpha: number }>;

const THEME_BLACK_FOREGROUND: ThemeRgbColor = { r: 0, g: 0, b: 0, alpha: 1 };
const THEME_WHITE_FOREGROUND: ThemeRgbColor = { r: 1, g: 1, b: 1, alpha: 1 };

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function roundChannel(value: number): number {
  return Math.round(clampUnit(value) * 255);
}

function formatThemeColorNumber(value: number, precision: number): string {
  return Number(value.toFixed(precision)).toString();
}

function parseThemeColor(value: string): { color: ThemeOklchColor; alpha: number } | null {
  const parsed = parse(value.trim());
  if (!parsed) return null;
  const converted = toOklch(parsed);
  if (!converted || !Number.isFinite(converted.l) || !Number.isFinite(converted.c)) return null;
  const alpha = typeof converted.alpha === "number" ? clampUnit(converted.alpha) : 1;
  return {
    color: {
      L: clampUnit(converted.l),
      C: Math.max(0, converted.c),
      h:
        typeof converted.h === "number" && Number.isFinite(converted.h)
          ? ((converted.h % 360) + 360) % 360
          : 0,
      alpha,
    },
    alpha,
  };
}

function themeOklchToRgb(color: ThemeOklchColor, round = true): ThemeRgbColor {
  const rgb = toRgb({ mode: "oklch", l: color.L, c: color.C, h: color.h, alpha: color.alpha });
  const r = clampUnit(rgb?.r ?? 0);
  const g = clampUnit(rgb?.g ?? 0);
  const b = clampUnit(rgb?.b ?? 0);
  return {
    r: round ? roundChannel(r) / 255 : r,
    g: round ? roundChannel(g) / 255 : g,
    b: round ? roundChannel(b) / 255 : b,
    alpha: color.alpha,
  };
}

function themeRgbToHexColor(color: ThemeRgbColor): string {
  const hex = (channel: number) => roundChannel(channel).toString(16).padStart(2, "0");
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

function linearizeSrgbChannel(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function themeRelativeLuminance(color: ThemeRgbColor): number {
  return (
    0.2126 * linearizeSrgbChannel(color.r) +
    0.7152 * linearizeSrgbChannel(color.g) +
    0.0722 * linearizeSrgbChannel(color.b)
  );
}

function themeContrastRatio(foreground: ThemeRgbColor, background: ThemeRgbColor): number {
  const l1 = themeRelativeLuminance(foreground);
  const l2 = themeRelativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixThemeRgbColors(
  base: ThemeRgbColor,
  overlay: ThemeRgbColor,
  alpha: number,
): ThemeRgbColor {
  const weight = clampUnit(alpha);
  return {
    r: base.r * (1 - weight) + overlay.r * weight,
    g: base.g * (1 - weight) + overlay.g * weight,
    b: base.b * (1 - weight) + overlay.b * weight,
    alpha: 1,
  };
}

function solveOklchLightness(
  color: ThemeOklchColor,
  surfaces: ReadonlyArray<ThemeRgbColor>,
  minContrast: number,
  direction: "lighter" | "darker",
): ThemeOklchColor {
  let low = direction === "lighter" ? color.L : 0;
  let high = direction === "lighter" ? 1 : color.L;
  let best = { ...color, L: direction === "lighter" ? 1 : 0 };
  for (let step = 0; step < 18; step += 1) {
    const mid = (low + high) / 2;
    const candidate = { ...color, L: mid };
    const rgb = themeOklchToRgb(candidate);
    const passes = surfaces.every((surface) => themeContrastRatio(rgb, surface) >= minContrast);
    if (passes) {
      best = candidate;
      if (direction === "lighter") high = mid;
      else low = mid;
    } else {
      if (direction === "lighter") low = mid;
      else high = mid;
    }
  }
  return best;
}

export function themeColorToHex(value: string): string | null {
  const parsed = parseThemeColor(value);
  if (!parsed) return null;
  return themeRgbToHexColor(themeOklchToRgb(parsed.color));
}

export function contextChipAccentWithHueOf(
  kind: ContextChipAccentKind,
  color: string,
): string | null {
  const parsed = parseThemeColor(color);
  if (!parsed) return null;
  const { C, h } = parsed.color;
  return `oklch(from var(${contextChipColorVariable(kind)}) l ${formatThemeColorNumber(C, 4)} ${formatThemeColorNumber(h, 2)})`;
}

const CONTEXT_CHIP_CONTRAST = 5;
const CONTEXT_CHIP_MESSAGE_VARIABLE = "--context-chip-message";
const CONTEXT_CHIP_INVALID_VARIABLE = "--context-chip-invalid";

export function contextChipVariables(colors: ThemeColors): Readonly<Record<string, string>> {
  const parsedCanvas = parseThemeColor(colors.canvas);
  const canvas = parsedCanvas ? themeOklchToRgb(parsedCanvas.color, false) : THEME_WHITE_FOREGROUND;
  const onCanvas = (value: string) => {
    const parsed = parseThemeColor(value);
    return parsed
      ? mixThemeRgbColors(canvas, themeOklchToRgb(parsed.color, false), parsed.alpha)
      : canvas;
  };
  const isDark = (color: ThemeRgbColor) => themeRelativeLuminance(color) < 0.179;
  const messageMatchesCanvas = isDark(onCanvas(colors.messageSurface)) === isDark(canvas);
  const surfaces = [canvas, onCanvas(colors.surface), onCanvas(colors.surfaceRaised)];
  if (messageMatchesCanvas) surfaces.push(onCanvas(colors.messageSurface));
  const contrastOnSurfaces = (color: ThemeRgbColor) =>
    Math.min(...surfaces.map((surface) => themeContrastRatio(color, surface)));
  const blackContrast = contrastOnSurfaces(THEME_BLACK_FOREGROUND);
  const whiteContrast = contrastOnSurfaces(THEME_WHITE_FOREGROUND);
  const direction = blackContrast >= whiteContrast ? "darker" : "lighter";
  const minContrast = Math.min(CONTEXT_CHIP_CONTRAST, Math.max(blackContrast, whiteContrast));
  const accents: Array<[string, string]> = [
    ...(Object.entries(CONTEXT_CHIP_ACCENTS) as Array<[ContextChipAccentKind, string]>).map(
      ([kind, accent]): [string, string] => [contextChipColorVariable(kind), accent],
    ),
    [CONTEXT_CHIP_INVALID_VARIABLE, colors.errorForeground],
  ];
  const variables: Record<string, string> = Object.fromEntries(
    accents.flatMap(([variable, accent]) => {
      const parsed = parseThemeColor(accent);
      if (!parsed) return [];
      const solved = solveOklchLightness(parsed.color, surfaces, minContrast, direction);
      return [[variable, themeRgbToHexColor(themeOklchToRgb(solved))]];
    }),
  );
  if (!messageMatchesCanvas) variables[CONTEXT_CHIP_MESSAGE_VARIABLE] = colors.messageForeground;
  return variables;
}

function applyContextChipVariables(root: HTMLElement, colors: ThemeColors): void {
  const variables = contextChipVariables(colors);
  root.style.removeProperty(CONTEXT_CHIP_MESSAGE_VARIABLE);
  root.style.removeProperty(CONTEXT_CHIP_INVALID_VARIABLE);
  for (const [variable, value] of Object.entries(variables)) {
    root.style.setProperty(variable, value);
  }
}

const APP_THEME_VARIABLES: Record<ThemeColorRole, string> = {
  canvas: "--app-theme-canvas",
  chrome: "--app-theme-chrome",
  toolbar: "--app-theme-toolbar",
  toolbarForeground: "--app-theme-toolbar-foreground",
  toolbarBorder: "--app-theme-toolbar-border",
  toolbarControl: "--app-theme-toolbar-control",
  toolbarControlForeground: "--app-theme-toolbar-control-foreground",
  toolbarControlHover: "--app-theme-toolbar-control-hover",
  surface: "--app-theme-surface",
  surfaceRaised: "--app-theme-surface-raised",
  surfaceOverlay: "--app-theme-surface-overlay",
  text: "--app-theme-text",
  textMuted: "--app-theme-text-muted",
  border: "--app-theme-border",
  input: "--app-theme-input",
  focus: "--app-theme-focus",
  accent: "--app-theme-accent",
  accentForeground: "--app-theme-accent-foreground",
  secondary: "--app-theme-secondary",
  secondaryForeground: "--app-theme-secondary-foreground",
  muted: "--app-theme-muted",
  mutedForeground: "--app-theme-muted-foreground",
  placeholder: "--app-theme-placeholder",
  secondaryLabel: "--app-theme-secondary-label",
  iconMuted: "--app-theme-icon-muted",
  error: "--app-theme-error",
  errorForeground: "--app-theme-error-foreground",
  errorSurface: "--app-theme-error-surface",
  warning: "--app-theme-warning",
  warningForeground: "--app-theme-warning-foreground",
  warningSurface: "--app-theme-warning-surface",
  update: "--app-theme-update",
  updateForeground: "--app-theme-update-foreground",
  updateSurface: "--app-theme-update-surface",
  accentSurface: "--app-theme-accent-surface",
  accentSurfaceForeground: "--app-theme-accent-surface-foreground",
  messageSurface: "--app-theme-message-surface",
  messageForeground: "--app-theme-message-foreground",
  messageAction: "--app-theme-message-action",
  messageActionForeground: "--app-theme-message-action-foreground",
  messageActionHover: "--app-theme-message-action-hover",
  codeBackground: "--app-theme-code-background",
  codeForeground: "--app-theme-code-foreground",
  searchMatchBackground: "--app-theme-search-match-background",
  searchMatchForeground: "--app-theme-search-match-foreground",
  searchMatchActiveBackground: "--app-theme-search-match-active-background",
  searchMatchActiveForeground: "--app-theme-search-match-active-foreground",
  sidebar: "--app-theme-sidebar",
  sidebarForeground: "--app-theme-sidebar-foreground",
  sidebarMutedForeground: "--app-theme-sidebar-muted-foreground",
  sidebarControlSurface: "--app-theme-sidebar-control-surface",
  sidebarRowHover: "--app-theme-sidebar-row-hover",
  sidebarRowActive: "--app-theme-sidebar-row-active",
  sidebarRowSelected: "--app-theme-sidebar-row-selected",
  sidebarBorder: "--app-theme-sidebar-border",
  terminalBackground: "--app-theme-terminal-background",
  terminalForeground: "--app-theme-terminal-foreground",
  terminalCursor: "--app-theme-terminal-cursor",
  terminalSelection: "--app-theme-terminal-selection-background",
  terminalScrollbar: "--app-theme-terminal-scrollbar",
  terminalScrollbarHover: "--app-theme-terminal-scrollbar-hover",
};

export function getThemeColorVariable(role: ThemeColorRole): string {
  return APP_THEME_VARIABLES[role];
}

export function applyThemePalette(theme: ThemePreference, appearance?: ThemeAppearance): void {
  if (typeof document === "undefined") return;

  const root = document.documentElement;
  if (!root?.style) return;

  const palette = getThemeDefinition(theme);
  applyThemeCss(palette?.css);
  applyThemeBackground(palette?.id);

  if (palette) {
    root.dataset.themeId = palette.id;
    const mode = appearance ?? palette.appearance;
    const colors = getThemeColorsForMode(palette, mode) ?? palette.colors;
    for (const [role, value] of Object.entries(colors) as Array<[ThemeColorRole, string]>) {
      root.style.setProperty(APP_THEME_VARIABLES[role], value);
    }
    applyContextChipVariables(root, colors);
    return;
  }

  delete root.dataset.themeId;
  for (const variable of Object.values(APP_THEME_VARIABLES)) {
    root.style.removeProperty(variable);
  }
  applyContextChipVariables(root, getStandardThemeColors(appearance ?? "light"));
}

export function resolveThemeAppearance(
  theme: ThemePreference,
  systemDark: boolean,
  followSystem?: boolean,
  appearanceMode?: ThemePreferenceMode,
  _halves?: ThemeHalves | null,
): "light" | "dark" {
  const systemAppearance = systemDark ? "dark" : "light";
  const mode = appearanceMode ?? ((followSystem ?? theme === "system") ? "system" : null);
  if (mode === "system") return systemAppearance;
  if (mode === "light" || mode === "dark") return mode;
  return getThemePreferenceMode(theme) ?? "light";
}

export function resolveDesktopTheme(
  theme: ThemePreference,
  followSystem?: boolean,
  appearanceMode?: ThemePreferenceMode,
  _halves?: ThemeHalves | null,
): "light" | "dark" | "system" {
  const mode = appearanceMode ?? ((followSystem ?? theme === "system") ? "system" : null);
  if (mode === "system" || mode === "light" || mode === "dark") return mode;
  return getThemePreferenceMode(theme) ?? "system";
}

export function isKnownThemePreference(theme: string): boolean {
  return (
    theme === "light" || theme === "dark" || theme === "system" || theme === DECK_CODE_THEME.id
  );
}

export function parseThemeHalves(_raw: string | null): ThemeHalves | null {
  return null;
}

export function resolveThemeHalf(
  theme: ThemePreference,
  _halves: ThemeHalves | null,
  _appearance: ThemeAppearance,
): ThemePreference {
  return theme;
}
