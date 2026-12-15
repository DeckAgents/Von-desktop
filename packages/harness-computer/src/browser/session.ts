import { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import type { SessionID } from "@deckcode/harness-schema/session-id"
import { Duration, Effect } from "effect"
import type * as Scope from "effect/Scope"
import { chromium } from "playwright"
import type { BrowserContext, CDPSession, Page } from "playwright"
import type { Capture, Size } from "../capture.js"
import type { Emit } from "../event.js"
import { ActionError, UnavailableError, type Error, describe } from "../error.js"
import { CURSOR_SCRIPT } from "./cursor.js"
import { REF_ATTRIBUTE, snapshotInPage } from "./snapshot.js"

const VIEWPORT = ComputerEvent.Viewport.make("browser")

export interface Navigation {
  readonly url: string
  readonly title: string
  readonly status: number | undefined
}

export interface Snapshot {
  readonly url: string
  readonly title: string
  readonly tree: string
  readonly count: number
}

export interface Tab {
  readonly index: number
  readonly url: string
  readonly title: string
  readonly active: boolean
}

export interface BrowserSession {
  readonly url: () => string
  readonly title: () => string
  readonly navigate: (url: string) => Effect.Effect<Navigation, Error>
  readonly snapshot: (options?: { readonly limit?: number }) => Effect.Effect<Snapshot, Error>
  readonly click: (input: {
    readonly ref?: string
    readonly x?: number
    readonly y?: number
  }) => Effect.Effect<void, Error>
  readonly type: (input: {
    readonly text: string
    readonly ref?: string
    readonly clear?: boolean
    readonly submit?: boolean
  }) => Effect.Effect<void, Error>
  readonly back: () => Effect.Effect<Navigation, Error>
  readonly forward: () => Effect.Effect<Navigation, Error>
  readonly reload: () => Effect.Effect<Navigation, Error>
  readonly scroll: (input: {
    readonly direction: "up" | "down"
    readonly amount?: number
  }) => Effect.Effect<void, Error>
  readonly pressKey: (key: string) => Effect.Effect<void, Error>
  readonly tabs: (input: {
    readonly action: "list" | "new" | "close" | "select"
    readonly index?: number
  }) => Effect.Effect<readonly Tab[], Error>
  readonly screenshot: () => Effect.Effect<Capture, Error>
}

export interface Options {
  readonly sessionID: SessionID
  readonly emit: Emit
  readonly size: Size
}

const attempt = <A>(action: string, run: () => Promise<A>): Effect.Effect<A, ActionError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new ActionError({ viewport: VIEWPORT, action, cause }) })

const quiet = (run: () => Promise<unknown>) => Effect.promise(() => run().catch(() => undefined))

const CURSOR_SETTLE = Duration.millis(180)
const PAGE_SETTLE = Duration.millis(220)

export const make = (input: Options): Effect.Effect<BrowserSession, Error, Scope.Scope> =>
  Effect.gen(function* () {
    const browser = yield* attempt("launch Chromium", () =>
      chromium.launch({ headless: true, args: ["--disable-dev-shm-usage", "--no-first-run"] }),
    ).pipe(Effect.mapError((error) => new UnavailableError({ viewport: VIEWPORT, reason: describe(error.cause) })))
    yield* Effect.addFinalizer(() => quiet(() => browser.close()))

    const context = yield* attempt("open a browser context", () =>
      browser.newContext({ viewport: input.size, deviceScaleFactor: 1, acceptDownloads: true }),
    )
    yield* Effect.addFinalizer(() => quiet(() => context.close()))
    yield* attempt("install the Deck cursor", () => context.addInitScript({ content: CURSOR_SCRIPT }))

    let current = yield* attempt("open a tab", () => context.newPage())
    let pageTitle = ""
    let screencast: CDPSession | undefined

    const action = (name: string, detail?: string, point?: { readonly x: number; readonly y: number }) =>
      input.emit({
        type: "computer.viewport.action",
        data: {
          sessionID: input.sessionID,
          viewport: VIEWPORT,
          action: name,
          ...(detail ? { detail } : {}),
          ...(point ? { x: point.x, y: point.y } : {}),
        },
      })

    const navigated = () =>
      input.emit({
        type: "computer.viewport.navigated",
        data: {
          sessionID: input.sessionID,
          viewport: VIEWPORT,
          url: current.url(),
          ...(pageTitle ? { title: pageTitle } : {}),
        },
      })

    const stopScreencast = Effect.suspend(() => {
      const active = screencast
      screencast = undefined
      if (!active) return Effect.void
      return quiet(async () => {
        await active.send("Page.stopScreencast").catch(() => undefined)
        await active.detach().catch(() => undefined)
      })
    })

    const startScreencast = (page: Page) =>
      Effect.gen(function* () {
        yield* stopScreencast
        const cdp = yield* attempt("start the live view", () => context.newCDPSession(page))
        cdp.on("Page.screencastFrame", (frame) => {
          input.emit({
            type: "computer.viewport.frame",
            data: {
              sessionID: input.sessionID,
              viewport: VIEWPORT,
              data: frame.data,
              mimeType: "image/jpeg",
              width: Math.round(frame.metadata.deviceWidth),
              height: Math.round(frame.metadata.deviceHeight),
            },
          })
          void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined)
        })
        yield* attempt("start the live view", () =>
          cdp.send("Page.startScreencast", {
            format: "jpeg",
            quality: 62,
            maxWidth: 1280,
            maxHeight: 900,
            everyNthFrame: 2,
          }),
        )
        screencast = cdp
      })

    const cursor = (x: number, y: number, label: string) =>
      attempt("move the Deck cursor", () =>
        current.evaluate((args) => window.__deckAI?.move(args.x, args.y, args.label), { x, y, label }),
      )

    const pulse = (x: number, y: number, label: string) =>
      attempt("show the Deck click", () =>
        current.evaluate((args) => window.__deckAI?.click(args.x, args.y, args.label), { x, y, label }),
      )

    const label = (text: string) => attempt("label the Deck action", () => current.evaluate((value) => window.__deckAI?.type(value), text))

    const point = (target: { readonly ref?: string; readonly x?: number; readonly y?: number }) =>
      Effect.gen(function* () {
        if (target.ref) {
          const locator = current.locator(`[${REF_ATTRIBUTE}="${target.ref}"]`).first()
          yield* attempt(`find ${target.ref}`, () => locator.scrollIntoViewIfNeeded({ timeout: 5_000 }))
          const box = yield* attempt(`measure ${target.ref}`, () => locator.boundingBox())
          if (!box)
            return yield* new ActionError({
              viewport: VIEWPORT,
              action: `measure ${target.ref}`,
              cause: new Error("The element is not visible"),
            })
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        }
        if (typeof target.x === "number" && typeof target.y === "number") return { x: target.x, y: target.y }
        return yield* new ActionError({
          viewport: VIEWPORT,
          action: "locate the click",
          cause: new Error("Provide a snapshot ref or both x and y"),
        })
      })

    const clickAt = (target: { readonly ref?: string; readonly x?: number; readonly y?: number }) =>
      Effect.gen(function* () {
        const spot = yield* point(target)
        yield* cursor(spot.x, spot.y, "click")
        yield* Effect.sleep(CURSOR_SETTLE)
        yield* attempt("click", () => current.mouse.click(spot.x, spot.y))
        yield* pulse(spot.x, spot.y, "click")
        action("click", target.ref, spot)
        yield* Effect.sleep(PAGE_SETTLE)
      })

    const preview = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text)

    yield* startScreencast(current)
    input.emit({
      type: "computer.viewport.started",
      data: { sessionID: input.sessionID, viewport: VIEWPORT },
    })
    navigated()

    const session: BrowserSession = {
      url: () => current.url(),
      title: () => pageTitle,
      navigate: (url) =>
        Effect.gen(function* () {
          const response = yield* attempt(`open ${url}`, () =>
            current.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }),
          )
          pageTitle = yield* attempt("read the page title", () => current.title())
          const result = { url: current.url(), title: pageTitle, status: response?.status() }
          action("navigate", result.url)
          navigated()
          yield* Effect.sleep(PAGE_SETTLE)
          return result
        }),
      back: () =>
        Effect.gen(function* () {
          const response = yield* attempt("go back", () => current.goBack({ waitUntil: "domcontentloaded", timeout: 15_000 }))
          pageTitle = yield* attempt("read the page title", () => current.title())
          const result = { url: current.url(), title: pageTitle, status: response?.status() }
          action("back", result.url)
          navigated()
          yield* Effect.sleep(PAGE_SETTLE)
          return result
        }),
      forward: () =>
        Effect.gen(function* () {
          const response = yield* attempt("go forward", () =>
            current.goForward({ waitUntil: "domcontentloaded", timeout: 15_000 }),
          )
          pageTitle = yield* attempt("read the page title", () => current.title())
          const result = { url: current.url(), title: pageTitle, status: response?.status() }
          action("forward", result.url)
          navigated()
          yield* Effect.sleep(PAGE_SETTLE)
          return result
        }),
      reload: () =>
        Effect.gen(function* () {
          const response = yield* attempt("reload the page", () =>
            current.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }),
          )
          pageTitle = yield* attempt("read the page title", () => current.title())
          const result = { url: current.url(), title: pageTitle, status: response?.status() }
          action("reload", result.url)
          navigated()
          yield* Effect.sleep(PAGE_SETTLE)
          return result
        }),
      snapshot: (options) =>
        Effect.gen(function* () {
          const limit = options?.limit ?? 400
          const result = yield* attempt("read the page", () => current.evaluate(snapshotInPage, { limit }))
          pageTitle = yield* attempt("read the page title", () => current.title())
          return { url: current.url(), title: pageTitle, ...result }
        }),
      click: clickAt,
      type: (typeInput) =>
        Effect.gen(function* () {
          if (typeInput.ref) yield* clickAt({ ref: typeInput.ref })
          if (typeInput.clear) {
            yield* attempt("select field text", () =>
              current.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a"),
            )
            yield* attempt("clear field", () => current.keyboard.press("Backspace"))
          }
          const shown = `type "${preview(typeInput.text)}"`
          yield* label(shown)
          yield* attempt("type", () => current.keyboard.type(typeInput.text, { delay: 12 }))
          if (typeInput.submit) yield* attempt("submit", () => current.keyboard.press("Enter"))
          action("type", preview(typeInput.text))
          yield* Effect.sleep(PAGE_SETTLE)
        }),
      scroll: (scrollInput) =>
        Effect.gen(function* () {
          const size = current.viewportSize() ?? input.size
          const amount = scrollInput.amount ?? 600
          const delta = scrollInput.direction === "down" ? amount : -amount
          yield* attempt("position the pointer", () => current.mouse.move(size.width / 2, size.height / 2))
          yield* cursor(size.width / 2, size.height / 2, `scroll ${scrollInput.direction}`)
          yield* attempt("scroll", () => current.mouse.wheel(0, delta))
          action("scroll", scrollInput.direction)
          yield* Effect.sleep(PAGE_SETTLE)
        }),
      pressKey: (key) =>
        Effect.gen(function* () {
          yield* attempt(`press ${key}`, () => current.keyboard.press(key))
          action("press", key)
          yield* Effect.sleep(PAGE_SETTLE)
        }),
      tabs: (tabsInput) =>
        Effect.gen(function* () {
          const pages = context.pages()
          if (tabsInput.action === "new") {
            current = yield* attempt("open a tab", () => context.newPage())
            yield* startScreencast(current)
            action("new tab")
          }
          if (tabsInput.action === "select") {
            const index = tabsInput.index ?? 0
            const next = pages[index]
            if (!next)
              return yield* new ActionError({
                viewport: VIEWPORT,
                action: `select tab ${index}`,
                cause: new Error(`There is no tab at index ${index}`),
              })
            current = next
            yield* attempt("select a tab", () => next.bringToFront())
            yield* startScreencast(next)
            action("select tab", String(index))
          }
          if (tabsInput.action === "close") {
            const index = tabsInput.index ?? pages.indexOf(current)
            const closing = pages[index]
            if (!closing)
              return yield* new ActionError({
                viewport: VIEWPORT,
                action: `close tab ${index}`,
                cause: new Error(`There is no tab at index ${index}`),
              })
            if (pages.length === 1)
              return yield* new ActionError({
                viewport: VIEWPORT,
                action: `close tab ${index}`,
                cause: new Error("The last tab cannot be closed; navigate it elsewhere instead"),
              })
            yield* attempt("close a tab", () => closing.close())
            if (closing === current) {
              current = context.pages()[0] ?? (yield* attempt("open a tab", () => context.newPage()))
              yield* startScreencast(current)
            }
            action("close tab", String(index))
          }
          return context.pages().map((page, index) => ({
            index,
            url: page.url(),
            title: page === current ? pageTitle : "",
            active: page === current,
          }))
        }),
      screenshot: () =>
        Effect.gen(function* () {
          const buffer = yield* attempt("capture the page", () =>
            current.screenshot({ type: "jpeg", quality: 72 }),
          )
          const size = current.viewportSize() ?? input.size
          return {
            data: buffer.toString("base64"),
            mimeType: "image/jpeg",
            width: size.width,
            height: size.height,
          }
        }),
    }
    return session
  })
