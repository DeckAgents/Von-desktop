import { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import type { SessionID } from "@deckcode/harness-schema/session-id"
import { Effect } from "effect"
import type * as Scope from "effect/Scope"
import type { Capture, ScreenshotOptions, Size } from "../capture.js"
import type { Emit } from "../event.js"
import type { Error } from "../error.js"
import { create as createDocker, type DockerOptions, type Point } from "./docker.js"
import { create as createE2b, type E2bOptions } from "./e2b.js"

const VIEWPORT = ComputerEvent.Viewport.make("desktop")

export type DesktopBackendKind = "docker" | "e2b"

export interface DesktopSession {
  readonly streamURL: string
  readonly size: Size
  readonly screenshot: (options?: ScreenshotOptions) => Effect.Effect<Capture, Error>
  readonly move: (point: Point) => Effect.Effect<void, Error>
  readonly click: (point: Point) => Effect.Effect<void, Error>
  readonly doubleClick: (point: Point) => Effect.Effect<void, Error>
  readonly rightClick: (point: Point) => Effect.Effect<void, Error>
  readonly drag: (from: Point, to: Point) => Effect.Effect<void, Error>
  readonly scroll: (input: {
    readonly point: Point
    readonly direction: "up" | "down"
    readonly amount?: number
  }) => Effect.Effect<void, Error>
  readonly type: (text: string) => Effect.Effect<void, Error>
  readonly hotkey: (keys: string) => Effect.Effect<void, Error>
  readonly launch: (command: string) => Effect.Effect<void, Error>
}

export interface Options {
  readonly sessionID: SessionID
  readonly emit: Emit
  readonly backend?: DesktopBackendKind
  readonly docker?: DockerOptions
  readonly e2b?: E2bOptions
}

export const make = (input: Options): Effect.Effect<DesktopSession, Error, Scope.Scope> =>
  Effect.gen(function* () {
    const useE2b = input.backend === "e2b" || (input.backend === undefined && process.env.DECK_DESKTOP_BACKEND === "e2b")
    const backend = yield* useE2b ? createE2b(input.e2b) : createDocker(input.docker)
    const emit = input.emit

    const act = (action: string, detail?: string, point?: Point) =>
      emit({
        type: "computer.viewport.action",
        data: {
          sessionID: input.sessionID,
          viewport: VIEWPORT,
          action,
          ...(detail ? { detail } : {}),
          ...(point ? { x: point.x, y: point.y } : {}),
        },
      })

    /** Announces the action before running it, so the live view shows what the AI is doing while it happens. */
    const traced = <A>(name: string, run: Effect.Effect<A, Error>, point?: Point, detail?: string) =>
      Effect.suspend(() => {
        act(name, detail, point)
        return run
      })

    emit({
      type: "computer.viewport.started",
      data: { sessionID: input.sessionID, viewport: VIEWPORT, streamURL: backend.streamURL },
    })

    return {
      streamURL: backend.streamURL,
      size: backend.size,
      screenshot: (options) => backend.screenshot(options),
      move: (point) => traced("move", backend.move(point), point),
      click: (point) => traced("click", backend.click(point), point),
      doubleClick: (point) => traced("double click", backend.doubleClick(point), point),
      rightClick: (point) => traced("right click", backend.rightClick(point), point),
      drag: (from, to) => traced("drag", backend.drag(from, to), to),
      scroll: ({ point, direction, amount }) =>
        traced("scroll", backend.scroll({ point, direction, amount }), point, direction),
      type: (text) => traced("type", backend.type(text), undefined, text.slice(0, 40)),
      hotkey: (keys) => traced("hotkey", backend.hotkey(keys), undefined, keys),
      launch: (command) => traced("launch", backend.launch(command), undefined, command),
    }
  })
