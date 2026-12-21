import { describe, expect, it } from "vite-plus/test";

import {
  computeTrayPopupBounds,
  parseTrayPopupActionUrl,
  renderTrayPopupHtml,
  TRAY_POPUP_ACTION_ORIGIN,
  TRAY_POPUP_HEIGHT,
} from "./trayPopup.ts";

describe("trayPopup", () => {
  it("positions upward from a bottom taskbar icon and clamps within workArea", () => {
    const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
    const trayBounds = { x: 1860, y: 1036, width: 24, height: 40 };
    const bounds = computeTrayPopupBounds(trayBounds, workArea);

    expect(bounds.height).toBe(TRAY_POPUP_HEIGHT + 24);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(workArea.y + workArea.height + 12);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width + 12);
  });

  it("positions downward from a top menu bar icon", () => {
    const workArea = { x: 0, y: 24, width: 1440, height: 876 };
    const trayBounds = { x: 1200, y: 0, width: 28, height: 24 };
    const bounds = computeTrayPopupBounds(trayBounds, workArea);

    expect(bounds.y).toBeGreaterThanOrEqual(workArea.y - 12);
  });

  it("parses valid popup action URLs and rejects invalid ones", () => {
    expect(parseTrayPopupActionUrl(`${TRAY_POPUP_ACTION_ORIGIN}/open-app`)).toEqual({
      type: "open-app",
    });
    expect(parseTrayPopupActionUrl(`${TRAY_POPUP_ACTION_ORIGIN}/new-chat`)).toEqual({
      type: "new-chat",
    });
    expect(parseTrayPopupActionUrl(`${TRAY_POPUP_ACTION_ORIGIN}/new-conversation`)).toEqual({
      type: "new-conversation",
    });
    expect(parseTrayPopupActionUrl(`${TRAY_POPUP_ACTION_ORIGIN}/quit`)).toEqual({
      type: "quit",
    });
    expect(parseTrayPopupActionUrl(`${TRAY_POPUP_ACTION_ORIGIN}/open-item?index=0`)).toBeNull();
    expect(parseTrayPopupActionUrl("https://example.com/open-app")).toBeNull();
  });

  it("renders sharp monochrome branding without stage badge or recent chats", () => {
    const html = renderTrayPopupHtml({
      appName: "Von",
      dark: true,
    });

    expect(html).toContain("Von");
    expect(html).toContain("border-radius: 6px");
    expect(html).not.toContain('class="stage"');
    expect(html).not.toContain("icon-well");
    expect(html).not.toContain("Recent");
  });
});
