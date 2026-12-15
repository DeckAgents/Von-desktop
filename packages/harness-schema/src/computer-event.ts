export * as ComputerEvent from "./computer-event.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"

/** Which surface the AI is driving: its own browser tab strip or a virtual desktop. */
export const Viewport = Schema.Literals(["browser", "desktop"]).annotate({ identifier: "Computer.Viewport" })
export type Viewport = typeof Viewport.Type

export const Action = Schema.Struct({
  action: Schema.String,
  detail: optional(Schema.String),
  /** Last cursor position the AI moved to, in surface pixels. */
  x: optional(Schema.Finite),
  y: optional(Schema.Finite),
}).annotate({ identifier: "Computer.Action" })
export type Action = typeof Action.Type

export const Started = ephemeral({
  type: "computer.viewport.started",
  schema: {
    sessionID: SessionID,
    viewport: Viewport,
    url: optional(Schema.String),
    /** noVNC URL for the desktop backend, absent for browser viewports. */
    streamURL: optional(Schema.String),
  },
})

export const Navigated = ephemeral({
  type: "computer.viewport.navigated",
  schema: {
    sessionID: SessionID,
    viewport: Viewport,
    url: Schema.String,
    title: optional(Schema.String),
  },
})

export const Actioned = ephemeral({
  type: "computer.viewport.action",
  schema: {
    sessionID: SessionID,
    viewport: Viewport,
    action: Schema.String,
    detail: optional(Schema.String),
    x: optional(Schema.Finite),
    y: optional(Schema.Finite),
  },
})

/** One JPEG screencast frame. Frames are ephemeral: nothing replays them. */
export const Frame = ephemeral({
  type: "computer.viewport.frame",
  schema: {
    sessionID: SessionID,
    viewport: Viewport,
    data: Schema.String,
    mimeType: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  },
})

export const Stopped = ephemeral({
  type: "computer.viewport.stopped",
  schema: {
    sessionID: SessionID,
    viewport: Viewport,
  },
})

export const Definitions = inventory(Started, Navigated, Actioned, Frame, Stopped)
