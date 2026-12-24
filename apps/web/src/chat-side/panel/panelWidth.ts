import { CHAT_SIDE_PANEL_WIDTH_STORAGE_KEY, DEFAULT_PANEL_WIDTH } from "@von/contracts";

/**
 * The document panel's width is global: one client-wide value at
 * `deckcode.chatSide.panelWidth`, clamped to the contract's bounds and persisted when a drag
 * ends. Storage is injectable so the persistence rules stay unit-testable without a DOM.
 */
export const PANEL_WIDTH_MIN = 320;
export const PANEL_WIDTH_MAX = 720;

export interface WidthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): WidthStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage can be unavailable (privacy mode, embedded webviews); the width then only
    // lasts the session.
    return null;
  }
}

export function clampPanelWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PANEL_WIDTH;
  return Math.max(PANEL_WIDTH_MIN, Math.min(PANEL_WIDTH_MAX, Math.round(value)));
}

export function readStoredPanelWidth(storage: WidthStorage | null = defaultStorage()): number {
  if (storage === null) return DEFAULT_PANEL_WIDTH;
  try {
    const raw = storage.getItem(CHAT_SIDE_PANEL_WIDTH_STORAGE_KEY);
    if (raw === null) return DEFAULT_PANEL_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampPanelWidth(parsed) : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

export function persistPanelWidth(
  width: number,
  storage: WidthStorage | null = defaultStorage(),
): void {
  const clamped = clampPanelWidth(width);
  if (storage === null) return;
  try {
    storage.setItem(CHAT_SIDE_PANEL_WIDTH_STORAGE_KEY, String(clamped));
  } catch {
    // Keep the session width even when the write is refused.
  }
}
