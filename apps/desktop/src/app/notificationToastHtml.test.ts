import { describe, expect, it } from "vite-plus/test";

import {
  computeNotificationToastBounds,
  NOTIFICATION_TOAST_ACTION_ORIGIN,
  NOTIFICATION_TOAST_SHADOW_GUTTER,
  renderNotificationToastHtml,
} from "./notificationToastHtml.ts";

describe("notificationToastHtml", () => {
  it("stacks notification cards upward above the taskbar", () => {
    const displayBounds = { x: 0, y: 0, width: 1920, height: 1080 };
    const workArea = { x: 0, y: 0, width: 1920, height: 1080 };
    const first = computeNotificationToastBounds(workArea, 0, displayBounds);
    const second = computeNotificationToastBounds(workArea, 1, displayBounds);

    expect(second.y).toBeLessThan(first.y);
    expect(first.x).toBe(second.x);
    expect(first.y + first.height - NOTIFICATION_TOAST_SHADOW_GUTTER).toBeLessThanOrEqual(
      displayBounds.height - 72,
    );
  });

  it("renders escaped copy, status dot, clickable card, and progress bar", () => {
    const html = renderNotificationToastHtml({
      appName: "Von",
      dark: true,
      request: {
        tag: "abc",
        title: "Thread <b>done</b>",
        body: "Fix <img src=x>",
        kind: "success",
      },
      durationMs: 7500,
    });

    expect(html).toContain(`${NOTIFICATION_TOAST_ACTION_ORIGIN}/click`);
    expect(html).toContain(`${NOTIFICATION_TOAST_ACTION_ORIGIN}/close`);
    expect(html).toContain("status-dot");
    expect(html).toContain("7500ms");
    expect(html).not.toContain("<b>done</b>");
    expect(html).not.toContain("<img src=x>");
  });
});
