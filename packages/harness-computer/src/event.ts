import type { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import type { Event } from "@deckcode/harness-schema/event"

/** A viewport update the runtime hands to its publisher, already shaped for its bus definition. */
export type RuntimeEvent =
  | { readonly type: typeof ComputerEvent.Started.type; readonly data: Event.Data<typeof ComputerEvent.Started> }
  | { readonly type: typeof ComputerEvent.Navigated.type; readonly data: Event.Data<typeof ComputerEvent.Navigated> }
  | { readonly type: typeof ComputerEvent.Actioned.type; readonly data: Event.Data<typeof ComputerEvent.Actioned> }
  | { readonly type: typeof ComputerEvent.Frame.type; readonly data: Event.Data<typeof ComputerEvent.Frame> }
  | { readonly type: typeof ComputerEvent.Stopped.type; readonly data: Event.Data<typeof ComputerEvent.Stopped> }

export type Emit = (event: RuntimeEvent) => void
