import type { DesktopTrayCommand } from "@deckcode/contracts";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

export const TRAY_POPUP_ACTION_ORIGIN = "https://tray-popup.invalid";
export const TRAY_POPUP_WIDTH = 224;
export const TRAY_POPUP_HEIGHT = 208;
const TRAY_POPUP_SHADOW_GUTTER = 12;
const SCREEN_EDGE_MARGIN = 8;

const VON_LOGO_MARK_PATH =
  "M0 0 C0.66 0 1.32 0 2 0 C12.29 0.02 22.15 0.56 32.31 2.19 C33.65 2.35 34.98 2.51 36.31 2.67 C58.21 5.5 79.64 13.36 99.31 23.19 C100.04 23.54 100.77 23.9 101.53 24.26 C118.09 32.35 132.55 43.02 146.31 55.19 C147.23 55.98 148.15 56.78 149.09 57.59 C154.28 62.15 158.88 66.9 163.31 72.19 C164.12 73.1 164.93 74.01 165.77 74.95 C187.18 99.17 202.91 129.47 209.83 161.08 C210.43 163.72 211.13 166.32 211.81 168.94 C218.2 194.45 217.98 222.12 214.59 248.07 C214.32 250.1 214.09 252.14 213.88 254.18 C207.34 310.4 173.44 366.33 129.38 401.23 C106.82 418.6 81.81 432.5 54.31 440.19 C53.39 440.47 52.46 440.75 51.51 441.05 C43.65 443.38 35.61 444.63 27.52 445.85 C25.58 446.15 23.65 446.48 21.72 446.82 C-22.69 453.79 -71.45 444.72 -110.69 423.19 C-111.3 422.85 -111.91 422.52 -112.55 422.17 C-116.64 419.92 -120.67 417.57 -124.69 415.19 C-126.05 414.39 -126.05 414.39 -127.44 413.59 C-143.76 403.71 -159.62 389.96 -171.69 375.19 C-172.65 374.06 -173.61 372.93 -174.57 371.81 C-182.4 362.55 -189.16 352.88 -195.34 342.45 C-196.18 341.04 -197.04 339.62 -197.9 338.22 C-209.56 319.33 -216.78 294.95 -220.69 273.19 C-220.9 272.13 -220.9 272.13 -221.12 271.06 C-223.88 257.35 -224 243.56 -224.06 229.62 C-224.07 228.72 -224.08 227.82 -224.09 226.89 C-224.21 208.58 -222.15 190.88 -217.25 173.21 C-216.64 171.03 -216.07 168.85 -215.5 166.66 C-199.69 107.08 -158.48 56.6 -105.57 25.74 C-73.16 7.53 -36.9 -0.03 0 0 Z M-134.07 80.5 C-136 83.02 -137.85 85.6 -139.69 88.19 C-140.29 89.01 -140.9 89.83 -141.53 90.68 C-154.02 107.94 -164.3 127.24 -171.69 147.19 C-172.05 148.09 -172.42 148.99 -172.8 149.93 C-190.6 195.06 -182.81 254.72 -164.23 298.38 C-163.08 300.99 -161.89 303.59 -160.69 306.19 C-160.29 307.05 -159.9 307.91 -159.49 308.8 C-152.25 324.34 -143.58 338.91 -132.69 352.19 C-131.72 353.43 -131.72 353.43 -130.73 354.7 C-126.67 359.89 -122.45 364.64 -117.69 369.19 C-112.69 374.19 -112.69 374.19 -111.23 375.82 C-87.4 401.52 -51.09 416.48 -17.17 421.8 C-15.01 422.14 -12.85 422.5 -10.7 422.88 C11.25 426.33 33.13 423.72 54.62 418.75 C55.47 418.56 56.31 418.36 57.17 418.17 C62.12 416.95 66.63 415.32 71.23 413.14 C73.43 412.13 75.66 411.31 77.94 410.5 C94.32 403.97 108.64 392.18 121.31 380.19 C122.56 379.02 122.56 379.02 123.84 377.82 C130.1 371.78 135.33 365.31 140.31 358.19 C141.02 357.2 141.73 356.21 142.45 355.19 C175.78 306.22 180.85 243.31 170.94 186.12 C170.56 184.13 170.15 182.15 169.73 180.17 C169.3 178.11 168.9 176.04 168.51 173.97 C165.63 159.57 160.25 143.58 148.31 134.19 C140.79 129.89 133.96 127.02 125.28 127.14 C124.07 127.15 122.85 127.16 121.59 127.18 C120.27 127.19 118.95 127.21 117.59 127.23 C116.21 127.24 114.82 127.25 113.44 127.26 C107.58 127.31 101.73 127.35 95.87 127.43 C75.61 127.71 56.24 127.51 37.31 119.19 C36.35 118.77 35.39 118.35 34.41 117.92 C9.99 106.49 -5.34 84.7 -19.33 62.59 C-25.49 52.98 -32.79 45.01 -42.69 39.19 C-43.42 38.75 -44.15 38.32 -44.91 37.87 C-77.57 21.79 -115.65 57.25 -134.07 80.5 Z";

export type TrayPopupAction =
  | { readonly type: "open-app" }
  | { readonly type: "quit" }
  | Extract<DesktopTrayCommand, { readonly type: "new-chat" | "new-conversation" }>;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function computeTrayPopupBounds(
  trayBounds: Pick<Electron.Rectangle, "x" | "y" | "width" | "height">,
  workArea: Pick<Electron.Rectangle, "x" | "y" | "width" | "height">,
  cursorPoint?: { readonly x: number; readonly y: number },
): Electron.Rectangle {
  const width = TRAY_POPUP_WIDTH + TRAY_POPUP_SHADOW_GUTTER * 2;
  const height = TRAY_POPUP_HEIGHT + TRAY_POPUP_SHADOW_GUTTER * 2;

  const hasValidTrayBounds = trayBounds.width > 0 && trayBounds.height > 0;
  const anchorX = hasValidTrayBounds
    ? trayBounds.x + trayBounds.width / 2
    : (cursorPoint?.x ?? workArea.x + workArea.width - SCREEN_EDGE_MARGIN);
  const anchorY = hasValidTrayBounds
    ? trayBounds.y
    : (cursorPoint?.y ?? workArea.y + workArea.height - SCREEN_EDGE_MARGIN);
  const anchorBottom = hasValidTrayBounds ? trayBounds.y + trayBounds.height : anchorY;

  let x = Math.round(anchorX - width / 2);
  let y = Math.round(anchorY - height + TRAY_POPUP_SHADOW_GUTTER - 6);

  const workAreaMidY = workArea.y + workArea.height / 2;
  if (anchorY < workAreaMidY) {
    y = Math.round(anchorBottom - TRAY_POPUP_SHADOW_GUTTER + 6);
  }

  const minX = workArea.x + SCREEN_EDGE_MARGIN - TRAY_POPUP_SHADOW_GUTTER;
  const maxX = workArea.x + workArea.width - width + TRAY_POPUP_SHADOW_GUTTER - SCREEN_EDGE_MARGIN;
  const minY = workArea.y + SCREEN_EDGE_MARGIN - TRAY_POPUP_SHADOW_GUTTER;
  const maxY =
    workArea.y + workArea.height - height + TRAY_POPUP_SHADOW_GUTTER - SCREEN_EDGE_MARGIN;

  x = Math.min(Math.max(x, minX), Math.max(minX, maxX));
  y = Math.min(Math.max(y, minY), Math.max(minY, maxY));

  return { x, y, width, height };
}

export function parseTrayPopupActionUrl(rawUrl: string): TrayPopupAction | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== TRAY_POPUP_ACTION_ORIGIN) return null;
  switch (parsed.pathname) {
    case "/open-app":
      return { type: "open-app" };
    case "/new-chat":
      return { type: "new-chat" };
    case "/new-conversation":
      return { type: "new-conversation" };
    case "/quit":
      return { type: "quit" };
    default:
      return null;
  }
}

export function renderTrayPopupHtml(input: {
  readonly appName: string;
  readonly dark: boolean;
}): string {
  const palette = input.dark
    ? {
        bg: "#1c1b19",
        border: "rgba(250, 249, 245, 0.12)",
        innerHighlight: "rgba(255, 255, 255, 0.05)",
        text: "#f5f4ef",
        muted: "#9a968e",
        hover: "rgba(250, 249, 245, 0.07)",
        active: "rgba(250, 249, 245, 0.11)",
        divider: "rgba(250, 249, 245, 0.09)",
        quitHover: "rgba(217, 105, 105, 0.12)",
        quitHoverText: "#ee8f8f",
        shadow: "0 14px 36px -6px rgba(0, 0, 0, 0.72), 0 4px 12px -2px rgba(0, 0, 0, 0.48)",
      }
    : {
        bg: "#fcfcfb",
        border: "rgba(29, 29, 31, 0.11)",
        innerHighlight: "rgba(255, 255, 255, 0.95)",
        text: "#1a1917",
        muted: "#6b6862",
        hover: "rgba(29, 29, 31, 0.055)",
        active: "rgba(29, 29, 31, 0.095)",
        divider: "rgba(29, 29, 31, 0.085)",
        quitHover: "rgba(198, 69, 69, 0.09)",
        quitHoverText: "#b63434",
        shadow: "0 14px 34px -8px rgba(0, 0, 0, 0.22), 0 3px 10px -2px rgba(0, 0, 0, 0.10)",
      };

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    font-family: "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
    user-select: none;
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    padding: ${TRAY_POPUP_SHADOW_GUTTER}px;
    width: 100%;
    height: 100%;
  }
  .panel {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    border-radius: 6px;
    background: ${palette.bg};
    border: 1px solid ${palette.border};
    box-shadow: inset 0 1px 0 ${palette.innerHighlight}, ${palette.shadow};
    color: ${palette.text};
    overflow: hidden;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 13px 14px 11px;
    border-bottom: 1px solid ${palette.divider};
  }
  .logo {
    width: 20px;
    height: 20px;
    color: ${palette.text};
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }
  .logo svg {
    width: 20px;
    height: 20px;
  }
  .brand-name {
    font-family: "Source Serif 4", "Iowan Old Style", Georgia, serif;
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1;
  }
  .section {
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 11px;
    width: 100%;
    height: 36px;
    padding: 0 14px;
    border-radius: 0;
    color: ${palette.text};
    text-decoration: none;
    font-size: 12.5px;
    font-weight: 450;
    transition: background-color 85ms cubic-bezier(0.2, 0.8, 0.2, 1), color 85ms ease;
    cursor: pointer;
    outline: none;
  }
  .row:hover, .row:focus-visible {
    background: ${palette.hover};
  }
  .row:active {
    background: ${palette.active};
  }
  .icon {
    width: 16px;
    height: 16px;
    color: ${palette.muted};
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
    transition: color 85ms ease;
  }
  .row:hover .icon, .row:focus-visible .icon {
    color: ${palette.text};
  }
  .icon svg {
    width: 15px;
    height: 15px;
  }
  .label {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .footer {
    margin-top: auto;
    padding: 4px 0;
    border-top: 1px solid ${palette.divider};
  }
  .row.quit {
    color: ${palette.muted};
    height: 34px;
  }
  .row.quit:hover, .row.quit:focus-visible {
    background: ${palette.quitHover};
    color: ${palette.quitHoverText};
  }
  .row.quit:hover .icon, .row.quit:focus-visible .icon {
    color: ${palette.quitHoverText};
  }
</style>
</head>
<body>
  <div class="shell">
    <div class="panel">
      <div class="header">
        <div class="logo" aria-hidden="true">
          <svg viewBox="146 170 464 476" fill="none">
            <path d="${VON_LOGO_MARK_PATH}" fill="currentColor" transform="translate(380.6875,180.8125)"/>
          </svg>
        </div>
        <span class="brand-name">${escapeHtml(input.appName)}</span>
      </div>

      <div class="section">
        <a class="row" href="${TRAY_POPUP_ACTION_ORIGIN}/open-app">
          <span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></span>
          <span class="label">${escapeHtml(m(msg("Open Von")))}</span>
        </a>
        <a class="row" href="${TRAY_POPUP_ACTION_ORIGIN}/new-chat">
          <span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="12" y1="8" x2="12" y2="14"/><line x1="9" y1="11" x2="15" y2="11"/></svg></span>
          <span class="label">${escapeHtml(m(msg("New chat")))}</span>
        </a>
        <a class="row" href="${TRAY_POPUP_ACTION_ORIGIN}/new-conversation">
          <span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></span>
          <span class="label">${escapeHtml(m(msg("New conversation")))}</span>
        </a>
      </div>

      <div class="footer">
        <a class="row quit" href="${TRAY_POPUP_ACTION_ORIGIN}/quit">
          <span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg></span>
          <span class="label">${escapeHtml(m(msg("Quit Von")))}</span>
        </a>
      </div>
    </div>
  </div>
</body>
</html>`;
}
