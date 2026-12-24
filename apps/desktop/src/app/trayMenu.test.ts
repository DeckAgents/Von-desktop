import type { DesktopTrayCommand, DesktopTrayRecentItem } from "@von/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildTrayMenuTemplate } from "./trayMenu.ts";

describe("buildTrayMenuTemplate", () => {
  it("builds New chat, New conversation, empty recents placeholder, and Quit", () => {
    const commands: DesktopTrayCommand[] = [];
    let quitCount = 0;
    const menu = buildTrayMenuTemplate([], {
      onCommand: (command) => commands.push(command),
      onQuit: () => {
        quitCount += 1;
      },
    });
    expect(menu.map((item) => item.label ?? item.type)).toEqual([
      "New chat",
      "New conversation",
      "separator",
      "No recent items",
      "separator",
      "Quit",
    ]);
    expect(menu[3]?.enabled).toBe(false);
    (menu[0]?.click as (() => void) | undefined)?.();
    (menu[1]?.click as (() => void) | undefined)?.();
    (menu[5]?.click as (() => void) | undefined)?.();
    expect(commands).toEqual([{ type: "new-chat" }, { type: "new-conversation" }]);
    expect(quitCount).toBe(1);
  });

  it("caps recent items at 5 and dispatches open-item with mode", () => {
    const commands: DesktopTrayCommand[] = [];
    const recents: DesktopTrayRecentItem[] = Array.from({ length: 7 }, (_, i) => ({
      title: `Item ${i + 1}`,
      mode: i % 2 === 0 ? "chat" : "code",
      environmentId: "env-1",
      threadId: `t-${i + 1}`,
    }));
    const menu = buildTrayMenuTemplate(recents, {
      onCommand: (command) => commands.push(command),
      onQuit: () => undefined,
    });
    const recentLabels = menu.slice(3, 8).map((item) => item.label);
    expect(recentLabels).toEqual(["Item 1", "Item 2", "Item 3", "Item 4", "Item 5"]);
    (menu[4]?.click as (() => void) | undefined)?.();
    expect(commands).toEqual([
      {
        type: "open-item",
        mode: "code",
        environmentId: "env-1",
        threadId: "t-2",
      },
    ]);
  });
});
