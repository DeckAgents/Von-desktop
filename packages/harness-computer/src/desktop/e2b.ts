import type { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import { Effect } from "effect"
import type * as Scope from "effect/Scope"
import type { Size } from "../capture.js"
import { ActionError, UnavailableError, type Error, describe } from "../error.js"
import type { DesktopBackend, Point } from "./docker.js"

const VIEWPORT: ComputerEvent.Viewport = "desktop"

export interface E2bOptions {
  readonly apiKey?: string
  readonly template?: string
  readonly geometry?: Size
  readonly timeoutMs?: number
}

interface E2bSandboxLike {
  getScreenSize?: () => Promise<{ readonly width: number; readonly height: number }>
  stream: {
    start: (options?: { readonly requireAuth?: boolean }) => Promise<void>
    stop: () => Promise<void>
    getAuthKey?: () => Promise<string>
    getUrl: (options?: { readonly authKey?: string }) => string
  }
  screenshot: (format?: "bytes" | "base64") => Promise<Uint8Array | string>
  moveMouse: (x: number, y: number) => Promise<void>
  leftClick: (x?: number, y?: number) => Promise<void>
  doubleClick: (x?: number, y?: number) => Promise<void>
  rightClick: (x?: number, y?: number) => Promise<void>
  drag: (from: [number, number], to: [number, number]) => Promise<void>
  scroll: (direction?: "up" | "down", amount?: number) => Promise<void>
  write: (text: string) => Promise<void>
  press: (key: string | ReadonlyArray<string>) => Promise<void>
  launch?: (application: string) => Promise<void>
  commands?: { run: (command: string, options?: { readonly background?: boolean }) => Promise<unknown> }
  kill: () => Promise<void>
}

interface E2bModuleLike {
  readonly Sandbox: {
    readonly create: (options?: {
      readonly apiKey?: string
      readonly template?: string
      readonly resolution?: [number, number]
      readonly timeoutMs?: number
    }) => Promise<E2bSandboxLike>
  }
}

const attempt = <A>(action: string, run: () => Promise<A>): Effect.Effect<A, ActionError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new ActionError({ viewport: VIEWPORT, action, cause }) })

export const create = (options: E2bOptions = {}): Effect.Effect<DesktopBackend, Error, Scope.Scope> =>
  Effect.gen(function* () {
    const apiKey = options.apiKey ?? process.env.E2B_API_KEY
    if (!apiKey) {
      return yield* new UnavailableError({
        viewport: VIEWPORT,
        reason: "E2B_API_KEY is not configured for @e2b/desktop.",
      })
    }

    const mod = yield* Effect.tryPromise({
      // Dynamic specifier keeps @e2b/desktop optional when using the local Docker backend.
      try: () => import("@e2b/desktop" as string) as Promise<E2bModuleLike>,
      catch: (cause) =>
        new UnavailableError({
          viewport: VIEWPORT,
          reason: `Optional @e2b/desktop package is not installed: ${describe(cause)}`,
        }),
    })

    const geometry = options.geometry ?? { width: 1280, height: 800 }
    const sandbox = yield* Effect.tryPromise({
      try: () =>
        mod.Sandbox.create({
          apiKey,
          ...(options.template ? { template: options.template } : {}),
          resolution: [geometry.width, geometry.height],
          ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        }),
      catch: (cause) =>
        new UnavailableError({
          viewport: VIEWPORT,
          reason: `Failed to start @e2b/desktop sandbox: ${describe(cause)}`,
        }),
    })

    yield* Effect.addFinalizer(() =>
      Effect.promise(() => sandbox.stream.stop().catch(() => undefined)).pipe(
        Effect.andThen(Effect.promise(() => sandbox.kill().catch(() => undefined))),
      ),
    )

    yield* attempt("start desktop stream", async () => {
      await sandbox.stream.start({ requireAuth: true })
    })
    const streamURL = yield* attempt("read desktop stream URL", async () => {
      const authKey = sandbox.stream.getAuthKey ? await sandbox.stream.getAuthKey() : undefined
      return sandbox.stream.getUrl(authKey ? { authKey } : undefined)
    })

    const round = (point: Point): [number, number] => [Math.round(point.x), Math.round(point.y)]

    return {
      streamURL,
      size: geometry,
      screenshot: () =>
        attempt("capture the desktop", async () => {
          const raw = await sandbox.screenshot("bytes")
          const data = typeof raw === "string" ? raw : Buffer.from(raw).toString("base64")
          const size = sandbox.getScreenSize ? await sandbox.getScreenSize().catch(() => geometry) : geometry
          return { data, mimeType: "image/png", width: size.width, height: size.height }
        }),
      move: (point) => attempt("move cursor", () => sandbox.moveMouse(...round(point))),
      click: (point) => attempt("click", () => sandbox.leftClick(...round(point))),
      doubleClick: (point) => attempt("double click", () => sandbox.doubleClick(...round(point))),
      rightClick: (point) => attempt("right click", () => sandbox.rightClick(...round(point))),
      drag: (from, to) => attempt("drag", () => sandbox.drag(round(from), round(to))),
      scroll: ({ point, direction, amount }) =>
        attempt("scroll", async () => {
          await sandbox.moveMouse(...round(point))
          await sandbox.scroll(direction, Math.max(1, Math.round((amount ?? 480) / 120)))
        }),
      type: (text) => attempt("type", () => sandbox.write(text)),
      hotkey: (keys) =>
        attempt("press hotkey", () => {
          const parts = keys
            .split("+")
            .map((part) => part.trim())
            .filter(Boolean)
          return sandbox.press(parts.length > 1 ? parts : (parts[0] ?? keys))
        }),
      launch: (command) =>
        attempt("launch application", async () => {
          if (sandbox.commands) {
            await sandbox.commands.run(command, { background: true })
            return
          }
          if (sandbox.launch) {
            await sandbox.launch(command)
          }
        }),
    }
  })
