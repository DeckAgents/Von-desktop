import { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import { Schema } from "effect"

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("Computer.Unavailable", {
  viewport: ComputerEvent.Viewport,
  reason: Schema.String,
}) {
  override get message() {
    return `The ${this.viewport} viewport is unavailable: ${this.reason}`
  }
}

export class ActionError extends Schema.TaggedError<ActionError>()("Computer.Action", {
  viewport: ComputerEvent.Viewport,
  action: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message() {
    const detail = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `The ${this.viewport} viewport could not ${this.action}: ${detail}`
  }
}

export type Error = UnavailableError | ActionError

export const describe = (cause: unknown) => {
  const message = cause instanceof Error ? cause.message : String(cause)
  return message.split("\n")[0] ?? message
}
