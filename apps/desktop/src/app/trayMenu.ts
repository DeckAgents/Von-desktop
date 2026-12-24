import type { DesktopTrayCommand, DesktopTrayRecentItem } from "@von/contracts";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

export const MAX_TRAY_RECENT_ITEMS = 5;
const MAX_TRAY_LABEL_CHARS = 48;

function truncateTrayLabel(title: string): string {
  const collapsed = title.replace(/\s+/g, " ").trim();
  if (!collapsed) return m(msg("Untitled"));
  if (collapsed.length <= MAX_TRAY_LABEL_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_TRAY_LABEL_CHARS - 1).trimEnd()}...`;
}

export function buildTrayMenuTemplate(
  recentItems: ReadonlyArray<DesktopTrayRecentItem>,
  handlers: {
    readonly onCommand: (command: DesktopTrayCommand) => void;
    readonly onQuit: () => void;
  },
): Electron.MenuItemConstructorOptions[] {
  const recentsSection: Electron.MenuItemConstructorOptions[] =
    recentItems.length === 0
      ? [{ label: m(msg("No recent items")), enabled: false }]
      : recentItems.slice(0, MAX_TRAY_RECENT_ITEMS).map((item) => ({
          label: truncateTrayLabel(item.title),
          click: () =>
            handlers.onCommand({
              type: "open-item",
              mode: item.mode,
              environmentId: item.environmentId,
              threadId: item.threadId,
            }),
        }));

  return [
    {
      label: m(msg("New chat")),
      click: () => handlers.onCommand({ type: "new-chat" }),
    },
    {
      label: m(msg("New conversation")),
      click: () => handlers.onCommand({ type: "new-conversation" }),
    },
    { type: "separator" },
    ...recentsSection,
    { type: "separator" },
    {
      label: m(msg("Quit")),
      click: handlers.onQuit,
    },
  ];
}
