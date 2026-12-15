import { OrchestratorMcpFailure } from "@deckcode/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
];

const BROWSER_ACTION_NOTE =
  "Deck drives its own isolated Chromium with its own blue cursor, so the person's mouse and windows never move.";
const SNAPSHOT_NOTE =
  "Refs come from `browser_snapshot` and stop working after the next navigation or snapshot.";
const DESKTOP_NOTE =
  "Deck drives its own virtual XFCE desktop in a local container, streamed over noVNC, so the person's screen and mouse stay untouched. Coordinates are desktop pixels, the same space as the screenshot.";

const OkResult = Schema.Struct({ ok: Schema.Boolean });
const UrlResult = Schema.Struct({ url: Schema.String });
const ScreenshotPayload = Schema.Struct({
  mimeType: Schema.String,
  data: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
});

const BrowserNavigateTool = Tool.make("browser_navigate", {
  description: `Open a URL in Deck's own browser and wait for the page. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    url: Schema.String.annotate({ description: "Absolute URL to open, including the scheme" }),
  }),
  success: Schema.Struct({
    url: Schema.String,
    title: Schema.String,
    status: Schema.optional(Schema.Int),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Navigate browser")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserSnapshotTool = Tool.make("browser_snapshot", {
  description: `Read the page as a compact accessibility tree with a ref for every control. Call this before clicking or typing, and again after the page changes. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    limit: Schema.optional(
      Schema.Int.annotate({ description: "Maximum entries to return, default 400" }),
    ),
  }),
  success: Schema.Struct({
    url: Schema.String,
    title: Schema.String,
    snapshot: Schema.String,
    refs: Schema.Int,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Snapshot browser page")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserClickTool = Tool.make("browser_click", {
  description: `Click an element by snapshot ref, or a point by x and y. The Deck cursor moves there first, so a person watching sees the click land. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    ref: Schema.optional(
      Schema.String.annotate({ description: `Snapshot ref, such as e12. ${SNAPSHOT_NOTE}` }),
    ),
    x: Schema.optional(
      Schema.Finite.annotate({ description: "Viewport x in CSS pixels, when no ref is given" }),
    ),
    y: Schema.optional(
      Schema.Finite.annotate({ description: "Viewport y in CSS pixels, when no ref is given" }),
    ),
  }),
  success: UrlResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Click browser element")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserTypeTool = Tool.make("browser_type", {
  description: `Type text into the focused field, optionally clicking a snapshot ref first. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    text: Schema.String.annotate({ description: "Text to type into the focused field" }),
    ref: Schema.optional(
      Schema.String.annotate({ description: `Field to click first. ${SNAPSHOT_NOTE}` }),
    ),
    clear: Schema.optional(
      Schema.Boolean.annotate({
        description: "Clear any existing text in the field before typing (fill mode)",
      }),
    ),
    submit: Schema.optional(
      Schema.Boolean.annotate({
        description: "Press Enter after typing, submitting the field's form",
      }),
    ),
  }),
  success: UrlResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Type in browser")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserScrollTool = Tool.make("browser_scroll", {
  description: `Scroll the page at the Deck cursor. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    direction: Schema.Literals(["up", "down"]).annotate({ description: "Direction to scroll" }),
    amount: Schema.optional(Schema.Int.annotate({ description: "Pixels to scroll, default 600" })),
  }),
  success: UrlResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Scroll browser page")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserPressKeyTool = Tool.make("browser_press_key", {
  description: `Press one key or key chord in the page, such as Enter or Control+a. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    key: Schema.String.annotate({
      description: "Playwright key name, such as Enter, Escape, ArrowDown or Control+a",
    }),
  }),
  success: UrlResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Press browser key")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrowserTabsTool = Tool.make("browser_tabs", {
  description: `List, open, select or close the browser's tabs. ${BROWSER_ACTION_NOTE}`,
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "new", "close", "select"]).annotate({
      description: "Operation to perform",
    }),
    index: Schema.optional(
      Schema.Int.annotate({
        description:
          "Tab index for select or close, from the last list. Defaults to the active tab for close",
      }),
    ),
  }),
  success: Schema.Struct({
    tabs: Schema.Array(
      Schema.Struct({
        index: Schema.Int,
        url: Schema.String,
        title: Schema.String,
        active: Schema.Boolean,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Manage browser tabs")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BrowserScreenshotTool = Tool.make("browser_screenshot", {
  description: `Capture the page as an image, attached to the result. Prefer \`browser_snapshot\` for reading and acting; screenshot what only pixels show. ${BROWSER_ACTION_NOTE}`,
  // An empty struct serializes as anyOf [object, array], which some providers reject.
  parameters: Schema.Struct({
    reason: Schema.optional(
      Schema.String.annotate({
        description: "Optional note describing why the screenshot is taken",
      }),
    ),
  }),
  success: Schema.Struct({
    url: Schema.optional(Schema.String),
    screenshot: ScreenshotPayload,
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Screenshot browser")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerClickTool = Tool.make("computer_click", {
  description: `Click, right-click, or double-click a point on the desktop. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    x: Schema.Finite.annotate({ description: "Desktop x in pixels" }),
    y: Schema.Finite.annotate({ description: "Desktop y in pixels" }),
    button: Schema.optional(
      Schema.Literals(["left", "right", "double"]).annotate({
        description: "Mouse button or double-click, default left",
      }),
    ),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Click desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerMoveTool = Tool.make("computer_move", {
  description: `Move the desktop cursor without clicking, to hover or to reveal a tooltip. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    x: Schema.Finite.annotate({ description: "Desktop x in pixels" }),
    y: Schema.Finite.annotate({ description: "Desktop y in pixels" }),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Move desktop cursor")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerDragTool = Tool.make("computer_drag", {
  description: `Press the left button at a point, drag to another and release: selects text, moves windows and files. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    fromX: Schema.Finite.annotate({ description: "Desktop x in pixels" }),
    fromY: Schema.Finite.annotate({ description: "Desktop y in pixels" }),
    toX: Schema.Finite.annotate({ description: "Destination x in pixels" }),
    toY: Schema.Finite.annotate({ description: "Destination y in pixels" }),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Drag on desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerScrollTool = Tool.make("computer_scroll", {
  description: `Scroll the window under a point. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    x: Schema.Finite.annotate({ description: "Desktop x in pixels" }),
    y: Schema.Finite.annotate({ description: "Desktop y in pixels" }),
    direction: Schema.Literals(["up", "down"]).annotate({ description: "Direction to scroll" }),
    amount: Schema.optional(Schema.Int.annotate({ description: "Pixels to scroll, default 480" })),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Scroll desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerTypeTool = Tool.make("computer_type", {
  description: `Type text into the focused window. Click the field first. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    text: Schema.String.annotate({ description: "Text to type into the focused window" }),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Type on desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerHotkeyTool = Tool.make("computer_hotkey", {
  description: `Press a key or chord in the focused window, such as ctrl+c or alt+Tab. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    keys: Schema.String.annotate({
      description: "xdotool key chord, such as ctrl+c, alt+Tab or Return",
    }),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Press desktop hotkey")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerLaunchTool = Tool.make("computer_launch", {
  description: `Start an application inside the desktop, such as a terminal or a browser, without waiting for it to exit. ${DESKTOP_NOTE}`,
  parameters: Schema.Struct({
    command: Schema.String.annotate({
      description:
        "Shell command to start inside the desktop, such as google-chrome or libreoffice --writer",
    }),
  }),
  success: OkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Launch desktop app")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerScreenshotTool = Tool.make("computer_screenshot", {
  description: `Capture the desktop as an image, attached to the result. Call this before acting and after every action that changes the screen. ${DESKTOP_NOTE}`,
  // An empty struct serializes as anyOf [object, array], which some providers reject.
  parameters: Schema.Struct({
    reason: Schema.optional(
      Schema.String.annotate({
        description: "Optional note describing why the screenshot is taken",
      }),
    ),
  }),
  success: Schema.Struct({
    screenshot: ScreenshotPayload,
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Screenshot desktop")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerStandardToolkit = Toolkit.make(
  BrowserNavigateTool,
  BrowserSnapshotTool,
  BrowserClickTool,
  BrowserTypeTool,
  BrowserScrollTool,
  BrowserPressKeyTool,
  BrowserTabsTool,
  ComputerClickTool,
  ComputerMoveTool,
  ComputerDragTool,
  ComputerScrollTool,
  ComputerTypeTool,
  ComputerHotkeyTool,
  ComputerLaunchTool,
);

export const ComputerScreenshotToolkit = Toolkit.make(
  BrowserScreenshotTool,
  ComputerScreenshotTool,
);

export const ComputerToolkit = Toolkit.merge(ComputerStandardToolkit, ComputerScreenshotToolkit);
