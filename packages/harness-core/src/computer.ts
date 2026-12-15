export * as Computer from "./computer.js"

import { Browser, ComputerRuntime, Desktop } from "@deckcode/harness-computer"
import type { RuntimeEvent } from "@deckcode/harness-computer"
import { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import { Deleted } from "@deckcode/harness-schema/session-event"
import { makeGlobalNode } from "@deckcode/harness-util/effect/app-node"
import { Effect, Layer, Stream } from "effect"
import { Bus } from "./bus.js"

export const Service = ComputerRuntime.Service
export type Interface = ComputerRuntime.Interface
export type { ControlMode, Error, Status } from "@deckcode/harness-computer"
export { ActionError, UnavailableError } from "@deckcode/harness-computer"
export type { RuntimeEvent }
export type BrowserSession = Browser.BrowserSession
export type BrowserOptions = Browser.Options
export type BrowserFactory = ComputerRuntime.BrowserFactory
export type DesktopSession = Desktop.DesktopSession

/** Bridges one runtime update onto the bus, which is where the web app and other providers read it. */
export const publish = (bus: Bus.Interface, event: RuntimeEvent): Effect.Effect<void> => {
  switch (event.type) {
    case "computer.viewport.started":
      return bus.publish(ComputerEvent.Started, event.data).pipe(Effect.asVoid)
    case "computer.viewport.navigated":
      return bus.publish(ComputerEvent.Navigated, event.data).pipe(Effect.asVoid)
    case "computer.viewport.action":
      return bus.publish(ComputerEvent.Actioned, event.data).pipe(Effect.asVoid)
    case "computer.viewport.frame":
      return bus.publish(ComputerEvent.Frame, event.data).pipe(Effect.asVoid)
    case "computer.viewport.stopped":
      return bus.publish(ComputerEvent.Stopped, event.data).pipe(Effect.asVoid)
  }
}

export const configured = (options?: { readonly browserFactory?: ComputerRuntime.BrowserFactory | undefined }) =>
  makeGlobalNode({
    service: Service,
    deps: [Bus.node],
    layer: Layer.effect(
      Service,
      Effect.gen(function* () {
        const bus = yield* Bus.Service
        const runtime = yield* ComputerRuntime.make({
          publish: (event) => publish(bus, event),
          ...(options?.browserFactory ? { browserFactory: options.browserFactory } : {}),
        })
        // A browser or container outlives no session that started it.
        yield* bus.subscribe(Deleted).pipe(
          Stream.runForEach((event) => runtime.release(event.data.sessionID)),
          Effect.forkScoped,
        )
        return runtime
      }),
    ),
  })

export const node = configured()
