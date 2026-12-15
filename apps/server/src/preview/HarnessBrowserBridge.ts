import {
  ProviderInstanceId,
  ThreadId,
  type EnvironmentId,
  type PreviewAutomationOperation,
  type PreviewAutomationSnapshot,
  type PreviewAutomationStatus,
  type PreviewTabId,
} from "@deckcode/contracts";
import {
  ActionError,
  ComputerEvent,
  UnavailableError,
  type Computer,
  type RuntimeEvent,
  type SessionID,
} from "@deckcode/provider-harness/server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import type * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";

const VIEWPORT = ComputerEvent.Viewport.make("browser");
const BROWSER_PROVIDER_ID = ProviderInstanceId.make("harness");

const toActionError = (action: string, cause: unknown) =>
  new ActionError({ viewport: VIEWPORT, action, cause });

const toUnavailableError = (cause: unknown) =>
  new UnavailableError({
    viewport: VIEWPORT,
    reason: cause instanceof Error ? cause.message : String(cause),
  });

const encodeUnknownJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const normalizeAriaRef = (ref: string): string =>
  ref.startsWith("aria-ref=") ? ref : `aria-ref=${ref}`;

export interface HarnessBrowserBridgeDeps {
  readonly broker: PreviewAutomationBroker.PreviewAutomationBroker["Service"];
  readonly environmentId: EnvironmentId;
}

/**
 * Routes `harness-computer` browser-use tool calls (`browser_navigate`, `browser_snapshot`,
 * `browser_click`, `browser_type`, etc.) directly into the thread's existing sidebar Browser
 * via `PreviewAutomationBroker`, instead of launching a separate headless Playwright browser.
 */
export const makeHarnessBrowserSession = Effect.fn("HarnessBrowserBridge.makeSession")(function* (
  deps: HarnessBrowserBridgeDeps,
  input: {
    readonly sessionID: SessionID;
    readonly threadID: string | undefined;
    readonly emit: (event: RuntimeEvent) => void;
  },
): Effect.fn.Return<Computer.BrowserSession, Computer.Error, Scope.Scope> {
  if (!input.threadID) {
    return yield* new UnavailableError({
      viewport: VIEWPORT,
      reason: "No active thread is bound to this browser session.",
    });
  }

  const issuedAt = yield* Clock.currentTimeMillis;
  const scope: McpThreadInvocationScope = {
    environmentId: deps.environmentId,
    capabilities: new Set(["preview"]),
    issuedAt,
    requestNamespace: "harness-computer",
    thread: {
      threadId: ThreadId.make(input.threadID),
      providerSessionId: input.sessionID,
      providerInstanceId: BROWSER_PROVIDER_ID,
    },
    client: undefined,
  };

  let activeTabId: PreviewTabId | undefined;
  let currentUrl = "";
  let currentTitle = "";
  let started = false;

  const emitStarted = () => {
    if (started) return;
    started = true;
    input.emit({
      type: "computer.viewport.started",
      data: {
        sessionID: input.sessionID,
        viewport: VIEWPORT,
        ...(currentUrl ? { url: currentUrl } : {}),
        ...(currentTitle ? { title: currentTitle } : {}),
      },
    });
  };

  const emitNavigated = (url: string, title?: string) => {
    currentUrl = url;
    if (title !== undefined) currentTitle = title;
    emitStarted();
    input.emit({
      type: "computer.viewport.navigated",
      data: {
        sessionID: input.sessionID,
        viewport: VIEWPORT,
        url,
        ...(title ? { title } : {}),
      },
    });
  };

  const emitAction = (
    action: string,
    detail?: string,
    point?: { readonly x: number; readonly y: number },
  ) => {
    emitStarted();
    input.emit({
      type: "computer.viewport.action",
      data: {
        sessionID: input.sessionID,
        viewport: VIEWPORT,
        action,
        ...(detail !== undefined ? { detail } : {}),
        ...(point !== undefined ? { x: point.x, y: point.y } : {}),
      },
    });
  };

  const ensureTab = Effect.fn("HarnessBrowserBridge.ensureTab")(function* () {
    if (activeTabId !== undefined) return activeTabId;
    const status = yield* deps.broker
      .invoke<PreviewAutomationStatus>({
        scope,
        operation: "open",
        input: { open: true, reuseExistingTab: true },
        onTargetTab: (tabId) => {
          if (tabId !== undefined) activeTabId = tabId;
        },
      })
      .pipe(Effect.mapError((error) => toUnavailableError(error)));
    if (status.tabId === null) {
      return yield* toUnavailableError("Preview host did not return a tabId.");
    }
    activeTabId = status.tabId;
    currentUrl = status.url ?? currentUrl;
    currentTitle = status.title ?? currentTitle;
    emitStarted();
    return status.tabId;
  });

  const invokeTab = Effect.fn("HarnessBrowserBridge.invokeTab")(function* <A>(
    operation: PreviewAutomationOperation,
    opInput: unknown,
    actionLabel: string,
  ) {
    const tabId = yield* ensureTab();
    return yield* deps.broker
      .invoke<A>({
        scope,
        operation,
        tabId,
        input: opInput,
      })
      .pipe(Effect.mapError((error) => toActionError(actionLabel, error)));
  });

  const refreshStatus = Effect.fn("HarnessBrowserBridge.refreshStatus")(function* (
    actionLabel: string,
  ) {
    const status = yield* invokeTab<PreviewAutomationStatus>("status", {}, actionLabel);
    if (status.tabId !== null) activeTabId = status.tabId;
    const url = status.url ?? currentUrl;
    const title = status.title ?? currentTitle;
    emitNavigated(url, title);
    return { url, title, status: undefined };
  });

  const navigate = Effect.fn("HarnessBrowserBridge.navigate")(function* (url: string) {
    emitAction("navigate", url);
    const status =
      activeTabId === undefined
        ? yield* deps.broker
            .invoke<PreviewAutomationStatus>({
              scope,
              operation: "open",
              input: { url, open: true, reuseExistingTab: true, readiness: "domContentLoaded" },
              onTargetTab: (tabId) => {
                if (tabId !== undefined) activeTabId = tabId;
              },
            })
            .pipe(Effect.mapError((error) => toActionError("navigate", error)))
        : yield* invokeTab<PreviewAutomationStatus>(
            "navigate",
            { url, readiness: "domContentLoaded" },
            "navigate",
          );
    if (status.tabId !== null) activeTabId = status.tabId;
    const nextUrl = status.url ?? url;
    const nextTitle = status.title ?? "";
    emitNavigated(nextUrl, nextTitle);
    return { url: nextUrl, title: nextTitle, status: undefined };
  });

  const snapshot = Effect.fn("HarnessBrowserBridge.snapshot")(function* (options?: {
    readonly limit?: number;
  }) {
    emitAction("snapshot");
    const snap = yield* invokeTab<PreviewAutomationSnapshot>(
      "snapshot",
      { pixelsRequired: false, fast: true },
      "snapshot",
    );
    const url = snap.url ?? currentUrl;
    const title = snap.title ?? currentTitle;
    currentUrl = url;
    currentTitle = title;
    const encodedTree =
      typeof snap.accessibilityTree === "string"
        ? Option.some(snap.accessibilityTree)
        : snap.accessibilityTree != null
          ? encodeUnknownJson(snap.accessibilityTree)
          : Option.none();
    const rawTree = Option.getOrElse(encodedTree, () => snap.visibleText);
    const lines = rawTree.split("\n");
    const limit = options?.limit ?? 250;
    const tree = lines.length > limit ? lines.slice(0, limit).join("\n") : rawTree;
    const count = (tree.match(/\[ref=/g) ?? []).length;
    return { url, title, tree, count };
  });

  const click = Effect.fn("HarnessBrowserBridge.click")(function* (clickInput: {
    readonly ref?: string;
    readonly x?: number;
    readonly y?: number;
  }) {
    emitAction(
      "click",
      clickInput.ref ??
        (clickInput.x !== undefined ? `${clickInput.x},${clickInput.y}` : undefined),
      clickInput.x !== undefined && clickInput.y !== undefined
        ? { x: clickInput.x, y: clickInput.y }
        : undefined,
    );
    const clickResult = yield* invokeTab<{ readonly url?: string } | undefined>(
      "click",
      clickInput.ref !== undefined
        ? { locator: normalizeAriaRef(clickInput.ref) }
        : { x: clickInput.x, y: clickInput.y },
      "click",
    );
    if (clickResult?.url) currentUrl = clickResult.url;
  });

  const type = Effect.fn("HarnessBrowserBridge.type")(function* (typeInput: {
    readonly text: string;
    readonly ref?: string;
    readonly clear?: boolean;
    readonly submit?: boolean;
  }) {
    emitAction("type", typeInput.ref);
    yield* invokeTab(
      "type",
      {
        text: typeInput.text,
        ...(typeInput.ref !== undefined ? { locator: normalizeAriaRef(typeInput.ref) } : {}),
        ...(typeInput.clear !== undefined ? { clear: typeInput.clear } : {}),
      },
      "type",
    );
    if (typeInput.submit) {
      yield* invokeTab("press", { key: "Enter" }, "pressKey");
    }
  });

  const back = Effect.fn("HarnessBrowserBridge.back")(function* () {
    emitAction("back");
    yield* invokeTab("evaluate", { expression: "window.history.back()" }, "back");
    return yield* refreshStatus("back");
  });

  const forward = Effect.fn("HarnessBrowserBridge.forward")(function* () {
    emitAction("forward");
    yield* invokeTab("evaluate", { expression: "window.history.forward()" }, "forward");
    return yield* refreshStatus("forward");
  });

  const reload = Effect.fn("HarnessBrowserBridge.reload")(function* () {
    emitAction("reload");
    yield* invokeTab("evaluate", { expression: "window.location.reload()" }, "reload");
    return yield* refreshStatus("reload");
  });

  const scroll = Effect.fn("HarnessBrowserBridge.scroll")(function* (scrollInput: {
    readonly direction: "up" | "down";
    readonly amount?: number;
  }) {
    const amount = scrollInput.amount ?? 600;
    emitAction("scroll", scrollInput.direction);
    yield* invokeTab(
      "scroll",
      {
        deltaX: 0,
        deltaY: scrollInput.direction === "down" ? amount : -amount,
      },
      "scroll",
    );
  });

  const pressKey = Effect.fn("HarnessBrowserBridge.pressKey")(function* (key: string) {
    emitAction("pressKey", key);
    yield* invokeTab("press", { key }, "pressKey");
  });

  const tabs = Effect.fn("HarnessBrowserBridge.tabs")(function* (tabsInput: {
    readonly action: "list" | "new" | "close" | "select";
    readonly index?: number;
  }) {
    emitAction("tabs", tabsInput.action);
    if (tabsInput.action === "new") {
      const opened = yield* deps.broker
        .invoke<PreviewAutomationStatus>({
          scope,
          operation: "open",
          input: { open: true, reuseExistingTab: false },
        })
        .pipe(Effect.mapError((error) => toActionError("tabs.new", error)));
      if (opened.tabId !== null) activeTabId = opened.tabId;
    } else if (tabsInput.action === "close") {
      const status = yield* invokeTab<PreviewAutomationStatus>("status", {}, "tabs.close");
      const listed = status.tabs ?? [];
      const target = tabsInput.index !== undefined ? listed[tabsInput.index]?.tabId : activeTabId;
      if (target !== undefined) {
        yield* deps.broker
          .invoke({ scope, operation: "close", tabId: target, input: {} })
          .pipe(Effect.mapError((error) => toActionError("tabs.close", error)));
        if (target === activeTabId) activeTabId = undefined;
      }
    }
    const status = yield* invokeTab<PreviewAutomationStatus>("status", {}, "tabs.list");
    const listed = status.tabs ?? [];
    if (tabsInput.action === "select" && tabsInput.index !== undefined) {
      const picked = listed[tabsInput.index];
      if (picked) {
        activeTabId = picked.tabId;
        yield* deps.broker
          .invoke({
            scope,
            operation: "open",
            tabId: picked.tabId,
            input: { open: true, reuseExistingTab: true },
          })
          .pipe(Effect.mapError((error) => toActionError("tabs.select", error)));
      }
    }
    return listed.map((tab, index) => ({
      index,
      url: tab.url ?? "",
      title: "",
      active: tab.tabId === activeTabId,
    }));
  });

  const screenshot = Effect.fn("HarnessBrowserBridge.screenshot")(function* () {
    emitAction("screenshot");
    const snap = yield* invokeTab<PreviewAutomationSnapshot>(
      "snapshot",
      { pixelsRequired: true },
      "screenshot",
    );
    return {
      data: snap.screenshot.data,
      mimeType: snap.screenshot.mimeType,
      width: snap.screenshot.width,
      height: snap.screenshot.height,
    };
  });

  return {
    url: () => currentUrl,
    title: () => currentTitle,
    navigate,
    snapshot,
    click,
    type,
    back,
    forward,
    reload,
    scroll,
    pressKey,
    tabs,
    screenshot,
  };
});
