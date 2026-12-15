import { OrchestratorMcpFailure } from "@deckcode/contracts";
import type { HarnessRuntimeService } from "@deckcode/provider-harness/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  ComputerScreenshotToolkit,
  ComputerStandardToolkit,
  type ComputerToolkit,
} from "./tools.ts";

const isOrchestratorMcpFailure = Schema.is(OrchestratorMcpFailure);

const computerUnavailableError = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "Computer runtime is unavailable on this server.",
  });

const mapComputerError = (toolName: string) => (error: unknown) =>
  isOrchestratorMcpFailure(error)
    ? error
    : new OrchestratorMcpFailure({
        code: "orchestration_error",
        message:
          typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof error.message === "string" &&
          error.message.trim().length > 0
            ? error.message
            : `${toolName} failed.`,
      });

const openBrowser = Effect.fn("ComputerMcpHandlers.openBrowser")(function* (
  runtimeOption: Option.Option<HarnessRuntimeService>,
  toolName: string,
) {
  if (Option.isNone(runtimeOption)) {
    return yield* computerUnavailableError();
  }
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadScope = yield* McpInvocationContext.requireThreadScope(scope, toolName);
  const runtime = runtimeOption.value;
  const sessionID = runtime.ensureComputerSession(String(threadScope.thread.threadId));
  yield* runtime.computer.awaitActive(sessionID);
  return yield* runtime.computer.browser(sessionID);
});

const openDesktop = Effect.fn("ComputerMcpHandlers.openDesktop")(function* (
  runtimeOption: Option.Option<HarnessRuntimeService>,
  toolName: string,
) {
  if (Option.isNone(runtimeOption)) {
    return yield* computerUnavailableError();
  }
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadScope = yield* McpInvocationContext.requireThreadScope(scope, toolName);
  const runtime = runtimeOption.value;
  const sessionID = runtime.ensureComputerSession(String(threadScope.thread.threadId));
  yield* runtime.computer.awaitActive(sessionID);
  return yield* runtime.computer.desktop(sessionID);
});

function makeHandlers(runtimeOption: Option.Option<HarnessRuntimeService>) {
  return {
    browser_navigate: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_navigate");
        const nav = yield* browser.navigate(input.url);
        return {
          url: nav.url,
          title: nav.title,
          ...(nav.status === undefined ? {} : { status: nav.status }),
        };
      }).pipe(Effect.mapError(mapComputerError("browser_navigate"))),
    ),
    browser_snapshot: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_snapshot");
        const snapshot = yield* browser.snapshot(
          input.limit === undefined ? undefined : { limit: input.limit },
        );
        return {
          url: snapshot.url,
          title: snapshot.title,
          snapshot: snapshot.tree,
          refs: snapshot.count,
        };
      }).pipe(Effect.mapError(mapComputerError("browser_snapshot"))),
    ),
    browser_click: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_click");
        yield* browser.click({
          ...(input.ref !== undefined ? { ref: input.ref } : {}),
          ...(input.x !== undefined ? { x: input.x } : {}),
          ...(input.y !== undefined ? { y: input.y } : {}),
        });
        return { url: browser.url() };
      }).pipe(Effect.mapError(mapComputerError("browser_click"))),
    ),
    browser_type: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_type");
        yield* browser.type({
          text: input.text,
          ...(input.ref !== undefined ? { ref: input.ref } : {}),
          ...(input.clear !== undefined ? { clear: input.clear } : {}),
          ...(input.submit !== undefined ? { submit: input.submit } : {}),
        });
        return { url: browser.url() };
      }).pipe(Effect.mapError(mapComputerError("browser_type"))),
    ),
    browser_scroll: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_scroll");
        yield* browser.scroll({
          direction: input.direction,
          ...(input.amount !== undefined ? { amount: input.amount } : {}),
        });
        return { url: browser.url() };
      }).pipe(Effect.mapError(mapComputerError("browser_scroll"))),
    ),
    browser_press_key: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_press_key");
        yield* browser.pressKey(input.key);
        return { url: browser.url() };
      }).pipe(Effect.mapError(mapComputerError("browser_press_key"))),
    ),
    browser_tabs: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_tabs");
        const tabs = yield* browser.tabs({
          action: input.action,
          ...(input.index !== undefined ? { index: input.index } : {}),
        });
        return { tabs: [...tabs] };
      }).pipe(Effect.mapError(mapComputerError("browser_tabs"))),
    ),
    browser_screenshot: McpToolAccess.actsAsCaller(() =>
      Effect.gen(function* () {
        const browser = yield* openBrowser(runtimeOption, "browser_screenshot");
        const shot = yield* browser.screenshot();
        return {
          url: browser.url(),
          screenshot: {
            mimeType: shot.mimeType,
            data: shot.data,
            width: shot.width,
            height: shot.height,
          },
        };
      }).pipe(Effect.mapError(mapComputerError("browser_screenshot"))),
    ),
    computer_click: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_click");
        const point = { x: input.x, y: input.y };
        if (input.button === "right") {
          yield* desktop.rightClick(point);
        } else if (input.button === "double") {
          yield* desktop.doubleClick(point);
        } else {
          yield* desktop.click(point);
        }
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_click"))),
    ),
    computer_move: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_move");
        yield* desktop.move({ x: input.x, y: input.y });
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_move"))),
    ),
    computer_drag: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_drag");
        yield* desktop.drag({ x: input.fromX, y: input.fromY }, { x: input.toX, y: input.toY });
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_drag"))),
    ),
    computer_scroll: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_scroll");
        yield* desktop.scroll({
          point: { x: input.x, y: input.y },
          direction: input.direction,
          ...(input.amount === undefined ? {} : { amount: input.amount }),
        });
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_scroll"))),
    ),
    computer_type: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_type");
        yield* desktop.type(input.text);
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_type"))),
    ),
    computer_hotkey: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_hotkey");
        yield* desktop.hotkey(input.keys);
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_hotkey"))),
    ),
    computer_launch: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_launch");
        yield* desktop.launch(input.command);
        return { ok: true };
      }).pipe(Effect.mapError(mapComputerError("computer_launch"))),
    ),
    computer_screenshot: McpToolAccess.actsAsCaller(() =>
      Effect.gen(function* () {
        const desktop = yield* openDesktop(runtimeOption, "computer_screenshot");
        const shot = yield* desktop.screenshot();
        return {
          screenshot: {
            mimeType: shot.mimeType,
            data: shot.data,
            width: shot.width,
            height: shot.height,
          },
        };
      }).pipe(Effect.mapError(mapComputerError("computer_screenshot"))),
    ),
  } satisfies McpToolAccess.Handlers<typeof ComputerToolkit.tools>;
}

export function makeLayerStandard(runtime: Option.Option<HarnessRuntimeService>) {
  const {
    browser_screenshot: _browserScreenshot,
    computer_screenshot: _computerScreenshot,
    ...standard
  } = makeHandlers(runtime);
  return McpToolAccess.toLayer(ComputerStandardToolkit, standard);
}

export function makeLayerScreenshot(runtime: Option.Option<HarnessRuntimeService>) {
  const { browser_screenshot, computer_screenshot } = makeHandlers(runtime);
  return McpToolAccess.toLayer(ComputerScreenshotToolkit, {
    browser_screenshot,
    computer_screenshot,
  });
}
