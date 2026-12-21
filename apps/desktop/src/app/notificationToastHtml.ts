import type { DesktopNotificationKind, DesktopNotificationRequest } from "@deckcode/contracts";
import type * as Electron from "electron";

export const NOTIFICATION_TOAST_ACTION_ORIGIN = "https://notification-toast.invalid";
export const NOTIFICATION_TOAST_WIDTH = 340;
export const NOTIFICATION_TOAST_HEIGHT = 68;
export const NOTIFICATION_TOAST_SHADOW_GUTTER = 16;
export const NOTIFICATION_TOAST_GAP = 8;
export const NOTIFICATION_TOAST_MARGIN = 16;
const MIN_TASKBAR_CLEARANCE = 72;
export const MAX_VISIBLE_DESKTOP_NOTIFICATIONS = 3;

const VON_LOGO_MARK_PATH =
  "M0 0 C0.66 0 1.32 0 2 0 C12.29 0.02 22.15 0.56 32.31 2.19 C33.65 2.35 34.98 2.51 36.31 2.67 C58.21 5.5 79.64 13.36 99.31 23.19 C100.04 23.54 100.77 23.9 101.53 24.26 C118.09 32.35 132.55 43.02 146.31 55.19 C147.23 55.98 148.15 56.78 149.09 57.59 C154.28 62.15 158.88 66.9 163.31 72.19 C164.12 73.1 164.93 74.01 165.77 74.95 C187.18 99.17 202.91 129.47 209.83 161.08 C210.43 163.72 211.13 166.32 211.81 168.94 C218.2 194.45 217.98 222.12 214.59 248.07 C214.32 250.1 214.09 252.14 213.88 254.18 C207.34 310.4 173.44 366.33 129.38 401.23 C106.82 418.6 81.81 432.5 54.31 440.19 C53.39 440.47 52.46 440.75 51.51 441.05 C43.65 443.38 35.61 444.63 27.52 445.85 C25.58 446.15 23.65 446.48 21.72 446.82 C-22.69 453.79 -71.45 444.72 -110.69 423.19 C-111.3 422.85 -111.91 422.52 -112.55 422.17 C-116.64 419.92 -120.67 417.57 -124.69 415.19 C-126.05 414.39 -126.05 414.39 -127.44 413.59 C-143.76 403.71 -159.62 389.96 -171.69 375.19 C-172.65 374.06 -173.61 372.93 -174.57 371.81 C-182.4 362.55 -189.16 352.88 -195.34 342.45 C-196.18 341.04 -197.04 339.62 -197.9 338.22 C-209.56 319.33 -216.78 294.95 -220.69 273.19 C-220.9 272.13 -220.9 272.13 -221.12 271.06 C-223.88 257.35 -224 243.56 -224.06 229.62 C-224.07 228.72 -224.08 227.82 -224.09 226.89 C-224.21 208.58 -222.15 190.88 -217.25 173.21 C-216.64 171.03 -216.07 168.85 -215.5 166.66 C-199.69 107.08 -158.48 56.6 -105.57 25.74 C-73.16 7.53 -36.9 -0.03 0 0 Z M-134.07 80.5 C-136 83.02 -137.85 85.6 -139.69 88.19 C-140.29 89.01 -140.9 89.83 -141.53 90.68 C-154.02 107.94 -164.3 127.24 -171.69 147.19 C-172.05 148.09 -172.42 148.99 -172.8 149.93 C-190.6 195.06 -182.81 254.72 -164.23 298.38 C-163.08 300.99 -161.89 303.59 -160.69 306.19 C-160.29 307.05 -159.9 307.91 -159.49 308.8 C-152.25 324.34 -143.58 338.91 -132.69 352.19 C-131.72 353.43 -131.72 353.43 -130.73 354.7 C-126.67 359.89 -122.45 364.64 -117.69 369.19 C-112.69 374.19 -112.69 374.19 -111.23 375.82 C-87.4 401.52 -51.09 416.48 -17.17 421.8 C-15.01 422.14 -12.85 422.5 -10.7 422.88 C11.25 426.33 33.13 423.72 54.62 418.75 C55.47 418.56 56.31 418.36 57.17 418.17 C62.12 416.95 66.63 415.32 71.23 413.14 C73.43 412.13 75.66 411.31 77.94 410.5 C94.32 403.97 108.64 392.18 121.31 380.19 C122.56 379.02 122.56 379.02 123.84 377.82 C130.1 371.78 135.33 365.31 140.31 358.19 C141.02 357.2 141.73 356.21 142.45 355.19 C175.78 306.22 180.85 243.31 170.94 186.12 C170.56 184.13 170.15 182.15 169.73 180.17 C169.3 178.11 168.9 176.04 168.51 173.97 C165.63 159.57 160.25 143.58 148.31 134.19 C140.79 129.89 133.96 127.02 125.28 127.14 C124.07 127.15 122.85 127.16 121.59 127.18 C120.27 127.19 118.95 127.21 117.59 127.23 C116.21 127.24 114.82 127.25 113.44 127.26 C107.58 127.31 101.73 127.35 95.87 127.43 C75.61 127.71 56.24 127.51 37.31 119.19 C36.35 118.77 35.39 118.35 34.41 117.92 C9.99 106.49 -5.34 84.7 -19.33 62.59 C-25.49 52.98 -32.79 45.01 -42.69 39.19 C-43.42 38.75 -44.15 38.32 -44.91 37.87 C-77.57 21.79 -115.65 57.25 -134.07 80.5 Z";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function dotColorForKind(kind: DesktopNotificationKind, dark: boolean): string {
  switch (kind) {
    case "success":
      return dark ? "#4cc36b" : "#2f9e4c";
    case "warning":
      return dark ? "#e5b53d" : "#c28706";
    case "error":
      return dark ? "#e06c6c" : "#c93b3b";
    case "info":
      return dark ? "#68a3e5" : "#1d6fc2";
  }
}

export function computeNotificationToastBounds(
  workArea: Pick<Electron.Rectangle, "x" | "y" | "width" | "height">,
  stackIndex: number,
  displayBounds?: Pick<Electron.Rectangle, "x" | "y" | "width" | "height">,
): Electron.Rectangle {
  const totalWidth = NOTIFICATION_TOAST_WIDTH + NOTIFICATION_TOAST_SHADOW_GUTTER * 2;
  const totalHeight = NOTIFICATION_TOAST_HEIGHT + NOTIFICATION_TOAST_SHADOW_GUTTER * 2;

  // Custom/floating Windows taskbars (e.g. Windhawk) can sit inside the reported workArea.
  // Guarantee safe clearance above the bottom edge of the display.
  const fullBottom = displayBounds
    ? displayBounds.y + displayBounds.height
    : workArea.y + workArea.height;
  const workAreaBottom = workArea.y + workArea.height;
  const bottomEdge = Math.min(workAreaBottom, fullBottom - MIN_TASKBAR_CLEARANCE);

  const x =
    workArea.x +
    workArea.width -
    totalWidth +
    NOTIFICATION_TOAST_SHADOW_GUTTER -
    NOTIFICATION_TOAST_MARGIN;
  const stackOffset = stackIndex * (NOTIFICATION_TOAST_HEIGHT + NOTIFICATION_TOAST_GAP);
  const y =
    bottomEdge -
    totalHeight +
    NOTIFICATION_TOAST_SHADOW_GUTTER -
    NOTIFICATION_TOAST_MARGIN -
    stackOffset;

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: totalWidth,
    height: totalHeight,
  };
}

export function renderNotificationToastHtml(input: {
  readonly appName: string;
  readonly dark: boolean;
  readonly request: DesktopNotificationRequest;
  readonly durationMs: number | null;
}): string {
  const dotColor = dotColorForKind(input.request.kind, input.dark);
  const palette = input.dark
    ? {
        bg: "#1c1b19",
        hoverBg: "#23221f",
        border: "rgba(250, 249, 245, 0.11)",
        innerHighlight: "rgba(255, 255, 255, 0.055)",
        text: "#f5f4ef",
        muted: "#9a968e",
        subtle: "#747068",
        closeHoverBg: "rgba(250, 249, 245, 0.09)",
        closeHoverText: "#f5f4ef",
        logoBg: "#0a0a09",
        logoFg: "#ffffff",
        logoBorder: "rgba(255, 255, 255, 0.12)",
        shadow: "0 14px 36px -6px rgba(0, 0, 0, 0.72), 0 4px 12px -2px rgba(0, 0, 0, 0.48)",
        progress: "rgba(250, 249, 245, 0.18)",
      }
    : {
        bg: "#fcfcfb",
        hoverBg: "#f5f4f0",
        border: "rgba(29, 29, 31, 0.10)",
        innerHighlight: "rgba(255, 255, 255, 0.95)",
        text: "#1a1917",
        muted: "#6b6862",
        subtle: "#8f8b84",
        closeHoverBg: "rgba(29, 29, 31, 0.07)",
        closeHoverText: "#1a1917",
        logoBg: "#121211",
        logoFg: "#ffffff",
        logoBorder: "rgba(0, 0, 0, 0.08)",
        shadow: "0 14px 34px -8px rgba(0, 0, 0, 0.22), 0 3px 10px -2px rgba(0, 0, 0, 0.10)",
        progress: "rgba(29, 29, 31, 0.14)",
      };

  const title = escapeHtml(input.request.title);
  const body = escapeHtml(input.request.body);
  const appName = escapeHtml(input.appName);
  const progressHtml =
    input.durationMs !== null && input.durationMs > 0
      ? `<div class="progress-bar" style="animation-duration:${Math.round(input.durationMs)}ms"></div>`
      : "";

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
    padding: ${NOTIFICATION_TOAST_SHADOW_GUTTER}px;
    width: 100%;
    height: 100%;
  }
  @keyframes toast-progress {
    from { transform: scaleX(1); }
    to { transform: scaleX(0); }
  }
  .card {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 100%;
    padding: 0 12px 0 14px;
    border-radius: 14px;
    background: ${palette.bg};
    border: 1px solid ${palette.border};
    box-shadow: inset 0 1px 0 ${palette.innerHighlight}, ${palette.shadow};
    color: ${palette.text};
    overflow: hidden;
    transition: background-color 120ms ease;
  }
  .card:hover {
    background: ${palette.hoverBg};
  }
  .hit {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
    height: 100%;
    text-decoration: none;
    color: inherit;
    cursor: pointer;
  }
  .logo-wrap {
    position: relative;
    width: 34px;
    height: 34px;
    flex: none;
  }
  .logo {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: ${palette.logoBg};
    border: 1px solid ${palette.logoBorder};
    color: ${palette.logoFg};
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .logo svg {
    width: 19px;
    height: 19px;
  }
  .status-dot {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 11px;
    height: 11px;
    border-radius: 999px;
    background: ${dotColor};
    border: 2px solid ${palette.bg};
    transition: border-color 120ms ease;
  }
  .card:hover .status-dot {
    border-color: ${palette.hoverBg};
  }
  .copy {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
  }
  .title-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.25;
    color: ${palette.text};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    font-size: 11px;
    font-weight: 500;
    color: ${palette.subtle};
    flex: none;
  }
  .desc {
    font-size: 12px;
    font-weight: 400;
    line-height: 1.3;
    color: ${palette.muted};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .close-btn {
    width: 24px;
    height: 24px;
    border-radius: 7px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: ${palette.subtle};
    text-decoration: none;
    transition: background-color 110ms ease, color 110ms ease;
    cursor: pointer;
    flex: none;
  }
  .close-btn:hover {
    background: ${palette.closeHoverBg};
    color: ${palette.closeHoverText};
  }
  .close-btn svg {
    width: 13px;
    height: 13px;
  }
  .progress-bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: ${palette.progress};
    transform-origin: left center;
    animation-name: toast-progress;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }
  .card:hover .progress-bar {
    animation-play-state: paused;
  }
</style>
</head>
<body>
  <div class="shell">
    <div class="card">
      <a class="hit" href="${NOTIFICATION_TOAST_ACTION_ORIGIN}/click">
        <div class="logo-wrap" aria-hidden="true">
          <div class="logo">
            <svg viewBox="146 170 464 476" fill="none">
              <path d="${VON_LOGO_MARK_PATH}" fill="currentColor" transform="translate(380.6875,180.8125)"/>
            </svg>
          </div>
          <span class="status-dot"></span>
        </div>
        <div class="copy">
          <div class="title-row">
            <span class="title">${title}</span>
            <span class="meta">${appName}</span>
          </div>
          <div class="desc">${body}</div>
        </div>
      </a>
      <a class="close-btn" href="${NOTIFICATION_TOAST_ACTION_ORIGIN}/close" aria-label="Dismiss notification">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </a>
      ${progressHtml}
    </div>
  </div>
</body>
</html>`;
}
