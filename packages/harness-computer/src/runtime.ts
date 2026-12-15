import type { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import type { SessionID } from "@deckcode/harness-schema/session-id"
import { Context, Deferred, Effect, Exit, Layer, Queue, Stream } from "effect"
import * as Scope from "effect/Scope"
import * as Browser from "./browser/session.js"
import type { Size } from "./capture.js"
import type { DockerOptions } from "./desktop/docker.js"
import type { E2bOptions } from "./desktop/e2b.js"
import * as Desktop from "./desktop/session.js"
import type { Error } from "./error.js"
import type { Emit, RuntimeEvent } from "./event.js"

type Viewport = ComputerEvent.Viewport

export type ControlMode = "ai" | "paused" | "takeover"

/** A live viewport, as a panel attaching after it opened needs to see it. */
export interface Status {
  readonly viewport: Viewport
  readonly url?: string
  readonly title?: string
  readonly streamURL?: string
}

export interface Interface {
  /** The session's own Chromium context, created on first use. */
  readonly browser: (sessionID: SessionID) => Effect.Effect<Browser.BrowserSession, Error>
  /** The session's own XFCE desktop container, created on first use. */
  readonly desktop: (sessionID: SessionID) => Effect.Effect<Desktop.DesktopSession, Error>
  /** Viewports the session has open right now, without starting any. */
  readonly status: (sessionID: SessionID) => Effect.Effect<ReadonlyArray<Status>>
  /** Current human/AI control state for the session's viewports. */
  readonly control: (sessionID: SessionID) => ControlMode
  /** Pauses or hands control of the AI's viewports to the person watching, and resumes AI actions on "ai". */
  readonly setControl: (sessionID: SessionID, mode: ControlMode) => Effect.Effect<void>
  /** Suspends an AI tool call while a person has paused or taken over the viewport. */
  readonly awaitActive: (sessionID: SessionID) => Effect.Effect<void>
  /** Tears down both viewports and everything they started. */
  readonly release: (sessionID: SessionID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Computer") {}

export type BrowserFactory = (input: Browser.Options) => Effect.Effect<Browser.BrowserSession, Error, Scope.Scope>

export interface Options {
  readonly publish: (event: RuntimeEvent) => Effect.Effect<void>
  readonly viewport?: Size
  readonly desktopBackend?: Desktop.DesktopBackendKind
  readonly docker?: DockerOptions
  readonly e2b?: E2bOptions
  readonly browserFactory?: BrowserFactory | undefined
}

interface Entry {
  readonly scope: Scope.Closeable
  readonly kinds: Set<Viewport>
}

export const make = (options: Options): Effect.Effect<Interface, never, Scope.Scope> =>
  Effect.gen(function* () {
    const queue = yield* Queue.unbounded<RuntimeEvent>()
    yield* Stream.fromQueue(queue).pipe(
      Stream.runForEach((event) => options.publish(event).pipe(Effect.catchCause(() => Effect.void))),
      Effect.forkScoped,
    )

    const entries = new Map<SessionID, Entry>()
    const browsers = new Map<SessionID, Browser.BrowserSession>()
    const desktops = new Map<SessionID, Desktop.DesktopSession>()
    const controls = new Map<SessionID, ControlMode>()
    const resumeWaiters = new Map<SessionID, Deferred.Deferred<void>>()

    const emit: Emit = (event) => {
      Effect.runFork(Queue.offer(queue, event))
    }

    const wakeSession = (sessionID: SessionID) =>
      Effect.gen(function* () {
        const waiter = resumeWaiters.get(sessionID)
        if (!waiter) return
        resumeWaiters.delete(sessionID)
        yield* Deferred.succeed(waiter, undefined)
      })

    const release = (sessionID: SessionID) =>
      Effect.gen(function* () {
        browsers.delete(sessionID)
        desktops.delete(sessionID)
        controls.delete(sessionID)
        yield* wakeSession(sessionID)
        const entry = entries.get(sessionID)
        if (!entry) return
        entries.delete(sessionID)
        for (const viewport of entry.kinds) emit({ type: "computer.viewport.stopped", data: { sessionID, viewport } })
        yield* Scope.close(entry.scope, Exit.void)
      })

    yield* Effect.addFinalizer(() =>
      Effect.forEach(Array.from(entries.values()), (entry) => Scope.close(entry.scope, Exit.void), { discard: true }),
    )

    const acquire = <A, E>(
      sessionID: SessionID,
      kind: Viewport,
      open: (scope: Scope.Closeable) => Effect.Effect<A, E, Scope.Scope>,
    ): Effect.Effect<A, E> =>
      Effect.gen(function* () {
        let entry = entries.get(sessionID)
        if (!entry) {
          entry = { scope: yield* Scope.make(), kinds: new Set() }
          entries.set(sessionID, entry)
        }
        const scope = entry.scope
        const outcome = yield* Effect.exit(open(scope).pipe(Effect.provideService(Scope.Scope, scope)))
        if (Exit.isSuccess(outcome)) {
          entry.kinds.add(kind)
          return outcome.value
        }
        yield* release(sessionID)
        return yield* Effect.failCause(outcome.cause)
      })

    return {
      browser: (sessionID) =>
        Effect.gen(function* () {
          const existing = browsers.get(sessionID)
          if (existing) return existing
          const session = yield* acquire(sessionID, "browser", () =>
            (options.browserFactory ?? Browser.make)({
              sessionID,
              emit,
              size: options.viewport ?? { width: 1280, height: 800 },
            }),
          )
          browsers.set(sessionID, session)
          return session
        }),
      desktop: (sessionID) =>
        Effect.gen(function* () {
          const existing = desktops.get(sessionID)
          if (existing) return existing
          const session = yield* acquire(sessionID, "desktop", () =>
            Desktop.make({
              sessionID,
              emit,
              ...(options.desktopBackend ? { backend: options.desktopBackend } : {}),
              ...(options.docker ? { docker: options.docker } : {}),
              ...(options.e2b ? { e2b: options.e2b } : {}),
            }),
          )
          desktops.set(sessionID, session)
          return session
        }),
      status: (sessionID) =>
        Effect.sync(() => {
          const statuses: Array<Status> = []
          const browser = browsers.get(sessionID)
          if (browser) {
            const title = browser.title()
            statuses.push({
              viewport: "browser",
              url: browser.url(),
              ...(title ? { title } : {}),
            })
          }
          const desktop = desktops.get(sessionID)
          if (desktop) statuses.push({ viewport: "desktop", streamURL: desktop.streamURL })
          return statuses
        }),
      control: (sessionID) => controls.get(sessionID) ?? "ai",
      setControl: (sessionID, mode) =>
        Effect.gen(function* () {
          controls.set(sessionID, mode)
          if (mode === "ai") {
            yield* wakeSession(sessionID)
          }
        }),
      awaitActive: (sessionID) =>
        Effect.gen(function* () {
          while ((controls.get(sessionID) ?? "ai") !== "ai") {
            let waiter = resumeWaiters.get(sessionID)
            if (!waiter) {
              waiter = yield* Deferred.make<void>()
              resumeWaiters.set(sessionID, waiter)
            }
            yield* Deferred.await(waiter)
          }
        }),
      release,
    }
  })

export const layer = (options: Options): Layer.Layer<Service> => Layer.effect(Service, make(options))
