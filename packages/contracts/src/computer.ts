import * as Schema from "effect/Schema";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ComputerViewportKind = Schema.Literals(["browser", "desktop"]);
export type ComputerViewportKind = typeof ComputerViewportKind.Type;

export const ComputerControlMode = Schema.Literals(["ai", "paused", "takeover"]);
export type ComputerControlMode = typeof ComputerControlMode.Type;

export const ComputerSubscribeInput = Schema.Struct({
  threadId: ThreadId,
});
export type ComputerSubscribeInput = typeof ComputerSubscribeInput.Type;

export const ComputerViewportEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("started"),
    viewport: ComputerViewportKind,
    url: Schema.optionalKey(Schema.String),
    title: Schema.optionalKey(Schema.String),
    streamURL: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("navigated"),
    viewport: ComputerViewportKind,
    url: Schema.String,
    title: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("action"),
    viewport: ComputerViewportKind,
    action: Schema.String,
    detail: Schema.optionalKey(Schema.String),
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
  }),
  Schema.Struct({
    type: Schema.Literal("frame"),
    viewport: ComputerViewportKind,
    data: Schema.String,
    mimeType: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  }),
  Schema.Struct({
    type: Schema.Literal("stopped"),
    viewport: ComputerViewportKind,
  }),
  Schema.Struct({
    type: Schema.Literal("control"),
    mode: ComputerControlMode,
  }),
]);
export type ComputerViewportEvent = typeof ComputerViewportEvent.Type;

export const ComputerViewportInputAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("navigate"),
    url: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("back"),
  }),
  Schema.Struct({
    type: Schema.Literal("forward"),
  }),
  Schema.Struct({
    type: Schema.Literal("reload"),
  }),
  Schema.Struct({
    type: Schema.Literal("click"),
    x: Schema.Finite,
    y: Schema.Finite,
  }),
  Schema.Struct({
    type: Schema.Literal("type"),
    text: Schema.String,
    submit: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("scroll"),
    direction: Schema.Literals(["up", "down"]),
    amount: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    key: TrimmedNonEmptyString,
  }),
]);
export type ComputerViewportInputAction = typeof ComputerViewportInputAction.Type;

export const ComputerInputPayload = Schema.Struct({
  threadId: ThreadId,
  input: ComputerViewportInputAction,
});
export type ComputerInputPayload = typeof ComputerInputPayload.Type;

export const ComputerSetControlPayload = Schema.Struct({
  threadId: ThreadId,
  mode: ComputerControlMode,
});
export type ComputerSetControlPayload = typeof ComputerSetControlPayload.Type;

export class ComputerRpcError extends Schema.TaggedError<
  ComputerRpcError,
  { readonly brand: unique symbol }
>()("ComputerRpcError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
