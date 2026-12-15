export * as ComputerTool from "./computer.js"

import { ToolFailure } from "@deckcode/harness-ai/effect"
import type { Context } from "@deckcode/harness-plugin/effect/plugin"
import { Duration, Effect, Option, Schema } from "effect"
import { Computer } from "../../computer.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import type { Context as ToolContext } from "../../tool.js"

const ACTION = "computer"
const RESOURCE = "desktop"
const MAX_TASK_STEPS = 12

const FAST_CAPTURE = { maxWidth: 1024, maxHeight: 768, quality: 7 } as const
const FINAL_CAPTURE = { maxWidth: 1280, maxHeight: 800, quality: 5 } as const

const NOTE =
  "Deck drives its own virtual XFCE desktop in a local container, streamed over noVNC, so the person's screen and mouse stay untouched. Coordinates are desktop pixels. For any multi-step desktop goal, pass `task` to complete the entire workflow autonomously in ONE tool call; otherwise pass `actions` to run explicit batched steps."

const Point = {
  x: Schema.Finite.annotate({ description: "Desktop x in pixels" }),
  y: Schema.Finite.annotate({ description: "Desktop y in pixels" }),
}

const DesktopAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("click"),
    ...Point,
    button: Schema.optionalKey(Schema.Literals(["left", "right", "double"])).annotate({
      description: "Mouse button or double-click, default left",
    }),
  }),
  Schema.Struct({
    action: Schema.Literal("move"),
    ...Point,
  }),
  Schema.Struct({
    action: Schema.Literal("drag"),
    fromX: Point.x,
    fromY: Point.y,
    toX: Schema.Finite.annotate({ description: "Destination x in pixels" }),
    toY: Schema.Finite.annotate({ description: "Destination y in pixels" }),
  }),
  Schema.Struct({
    action: Schema.Literal("scroll"),
    ...Point,
    direction: Schema.Literals(["up", "down"]).annotate({ description: "Direction to scroll" }),
    amount: Schema.optionalKey(Schema.Int).annotate({ description: "Pixels to scroll, default 480" }),
  }),
  Schema.Struct({
    action: Schema.Literal("type"),
    text: Schema.String.annotate({ description: "Text to type into the focused window" }),
  }),
  Schema.Struct({
    action: Schema.Literal("hotkey"),
    keys: Schema.String.annotate({
      description: "xdotool key chord, such as ctrl+c, alt+Tab or Return",
    }),
  }),
  Schema.Struct({
    action: Schema.Literal("launch"),
    command: Schema.String.annotate({
      description: "Shell command to start inside the desktop, such as google-chrome or libreoffice --writer",
    }),
  }),
  Schema.Struct({
    action: Schema.Literal("wait"),
    ms: Schema.optionalKey(Schema.Int).annotate({ description: "Milliseconds to wait, default 300" }),
  }),
])

type DesktopAction = typeof DesktopAction.Type

const ComputerInput = Schema.Struct({
  task: Schema.optionalKey(Schema.String).annotate({
    description:
      "Natural-language desktop goal to complete autonomously in one call (e.g. 'Open the terminal and run uname -a').",
  }),
  command: Schema.optionalKey(Schema.String).annotate({
    description: "Optional shell command to launch in the desktop before the task starts.",
  }),
  actions: Schema.optionalKey(Schema.Array(DesktopAction)).annotate({
    description: "Explicit low-level actions to run in sequence instead of `task`.",
  }),
})

const ComputerOutput = Schema.Struct({
  ok: Schema.optional(Schema.Boolean),
  width: Schema.optional(Schema.Int),
  height: Schema.optional(Schema.Int),
  summary: Schema.optional(Schema.String),
  steps: Schema.optional(Schema.Int),
})

const STEP_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    done: {
      type: "boolean",
      description: "True when the task is complete or cannot proceed further.",
    },
    summary: {
      type: "string",
      description: "When done=true, concise summary of what was accomplished and the current screen state.",
    },
    actions: {
      type: "array",
      description:
        "1 to 3 sequential desktop actions for the current screen when done=false. Batch safe sequences such as click+type+hotkey('Return') or launch+wait.",
      items: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["click", "move", "drag", "scroll", "type", "hotkey", "launch", "wait"],
          },
          x: { type: "number" },
          y: { type: "number" },
          button: { type: "string", enum: ["left", "right", "double"] },
          fromX: { type: "number" },
          fromY: { type: "number" },
          toX: { type: "number" },
          toY: { type: "number" },
          direction: { type: "string", enum: ["up", "down"] },
          amount: { type: "integer" },
          text: { type: "string" },
          keys: { type: "string" },
          command: { type: "string" },
          ms: { type: "integer" },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
  },
  required: ["done"],
  additionalProperties: false,
} as const

interface StepDecision {
  readonly done?: boolean
  readonly summary?: string
  readonly actions?: ReadonlyArray<unknown>
}

const STEP_SYSTEM_PROMPT = [
  "You are an ultra-fast computer-use navigator operating a virtual XFCE desktop.",
  "Given a task and the current desktop screenshot, either:",
  "1) Set done=false and return 1-3 actions to make progress. Coordinates use pixels in the screenshot you see.",
  "   Batch safe sequential actions in one step, such as click a field + type text + hotkey('Return'), or launch an app + wait.",
  "   Prefer launching apps directly with a command, and use hotkey('Return') to submit instead of extra clicks.",
  "2) Set done=true and provide a concise summary as soon as the goal is achieved or cannot proceed.",
].join("\n")

const fastVariant = Effect.fn("ComputerTool.fastVariant")(function* (
  models: Model.Interface,
  ref: Model.Ref | undefined,
) {
  if (ref === undefined || ref.variant !== undefined) return ref
  const info = yield* models.get(ref.providerID, ref.id)
  const pick = (["none", "minimal", "low"] as const).find((id) =>
    info?.variants.some((variant) => variant.id === id),
  )
  if (pick === undefined) return ref
  return Model.Ref.make({ providerID: ref.providerID, id: ref.id, variant: Model.VariantID.make(pick) })
})

const describeStep = (step: DesktopAction): string => {
  switch (step.action) {
    case "click":
      return `click(${step.x},${step.y}${step.button && step.button !== "left" ? `, ${step.button}` : ""})`
    case "move":
      return `move(${step.x},${step.y})`
    case "drag":
      return `drag(${step.fromX},${step.fromY} -> ${step.toX},${step.toY})`
    case "scroll":
      return `scroll(${step.direction} at ${step.x},${step.y})`
    case "type":
      return `type(${JSON.stringify(step.text.length > 80 ? `${step.text.slice(0, 80)}…` : step.text)})`
    case "hotkey":
      return `hotkey(${step.keys})`
    case "launch":
      return `launch(${step.command})`
    case "wait":
      return `wait(${step.ms ?? 300}ms)`
  }
}

export const Plugin = {
  id: "opencode.tool.computer",
  effect: Effect.fn("ComputerTool.Plugin")(function* (ctx: Context) {
    const runtime = yield* Computer.Service
    const permission = yield* Permission.Service
    const sessions = yield* Session.Service
    const models = yield* Model.Service

    const gate = (context: ToolContext) =>
      permission.assert({
        action: ACTION,
        resources: [RESOURCE],
        save: [RESOURCE],
        ...Permission.invocation(context),
      })

    const open = (context: ToolContext) =>
      runtime.awaitActive(context.sessionID).pipe(Effect.andThen(runtime.desktop(context.sessionID)))

    const runAction = (
      session: Computer.DesktopSession,
      action: DesktopAction,
      scale: { readonly x: number; readonly y: number },
    ) => {
      const point = (input: { readonly x: number; readonly y: number }) => ({
        x: Math.round(input.x * scale.x),
        y: Math.round(input.y * scale.y),
      })
      switch (action.action) {
        case "click": {
          const target = point(action)
          if (action.button === "right") return session.rightClick(target)
          if (action.button === "double") return session.doubleClick(target)
          return session.click(target)
        }
        case "move":
          return session.move(point(action))
        case "drag":
          return session.drag(point({ x: action.fromX, y: action.fromY }), point({ x: action.toX, y: action.toY }))
        case "scroll":
          return session.scroll({
            point: point(action),
            direction: action.direction,
            ...(action.amount === undefined ? {} : { amount: action.amount }),
          })
        case "type":
          return session.type(action.text)
        case "hotkey":
          return session.hotkey(action.keys)
        case "launch":
          return session.launch(action.command)
        case "wait":
          return Effect.sleep(Duration.millis(Math.min(5_000, Math.max(50, action.ms ?? 300))))
      }
    }

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: "computer",
          options: { codemode: false },
          description: `Operate Deck's virtual desktop in one single call. ${NOTE}`,
          input: ComputerInput,
          output: ComputerOutput,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context)
              const session = yield* open(context)

              // Mode 1: Natural-language autonomous task in ONE single tool call.
              if (input.task) {
                const parent = yield* sessions.get(context.sessionID)
                const fastModel = yield* fastVariant(models, parent.model)
                const history: string[] = []
                let finalSummary: string | undefined

                if (input.command) {
                  yield* runtime.awaitActive(context.sessionID)
                  yield* session.launch(input.command)
                  history.push(`launch(${input.command})`)
                }

                for (let stepIdx = 0; stepIdx < MAX_TASK_STEPS; stepIdx++) {
                  yield* runtime.awaitActive(context.sessionID)
                  const shot = yield* session.screenshot(FAST_CAPTURE)
                  const sx = shot.width > 0 ? session.size.width / shot.width : 1
                  const sy = shot.height > 0 ? session.size.height / shot.height : 1
                  const scaleNote =
                    shot.width === session.size.width && shot.height === session.size.height
                      ? `Screenshot: ${shot.width}x${shot.height} pixels (1:1 with the desktop).`
                      : `Screenshot: ${shot.width}x${shot.height} pixels, scaled from the ${session.size.width}x${session.size.height} desktop. Give action coordinates in screenshot pixels; they are mapped to desktop pixels automatically.`
                  const prompt = [
                    `Task: ${input.task}`,
                    scaleNote,
                    ...(history.length > 0
                      ? [`Steps taken so far:\n${history.map((h, i) => `${i + 1}. ${h}`).join("\n")}`]
                      : []),
                  ].join("\n\n")

                  const generated = yield* sessions.generate({
                    sessionID: context.sessionID,
                    history: false,
                    system: STEP_SYSTEM_PROMPT,
                    prompt,
                    output: STEP_OUTPUT_SCHEMA,
                    images: [
                      {
                        data: shot.data,
                        mimeType: shot.mimeType,
                        name: shot.mimeType === "image/png" ? "desktop.png" : "desktop.jpg",
                      },
                    ],
                    ...(fastModel !== undefined ? { model: fastModel } : {}),
                  })

                  const decision = (generated.output ?? {}) as StepDecision
                  const decoded = Schema.decodeUnknownOption(Schema.Array(DesktopAction))(decision.actions ?? [])
                  if (decision.done || Option.isNone(decoded) || decoded.value.length === 0) {
                    finalSummary = decision.summary ?? (generated.text || undefined)
                    break
                  }

                  for (const action of decoded.value.slice(0, 3)) {
                    yield* runtime.awaitActive(context.sessionID)
                    yield* runAction(session, action, { x: sx, y: sy })
                    history.push(describeStep(action))
                  }
                }

                return {
                  output: {
                    width: session.size.width,
                    height: session.size.height,
                    summary:
                      finalSummary ??
                      (history.length > 0 ? "Reached the step limit before the task finished." : "No actions taken."),
                    steps: history.length,
                  },
                }
              }

              // Mode 2: Explicit batched actions, returning the final screenshot.
              const actions = input.actions ?? []
              if (input.command) {
                yield* runtime.awaitActive(context.sessionID)
                yield* session.launch(input.command)
              }
              if (actions.length === 0) {
                return { output: { ok: true } }
              }
              for (const action of actions) {
                yield* runtime.awaitActive(context.sessionID)
                yield* runAction(session, action, { x: 1, y: 1 })
              }
              yield* runtime.awaitActive(context.sessionID)
              const shot = yield* session.screenshot(FINAL_CAPTURE)
              return {
                output: { ok: true, width: shot.width, height: shot.height },
                content: [
                  { type: "text" as const, text: `Captured ${shot.width}x${shot.height} of the desktop` },
                  {
                    type: "file" as const,
                    uri: `data:${shot.mimeType};base64,${shot.data}`,
                    mime: shot.mimeType,
                    name: shot.mimeType === "image/png" ? "desktop.png" : "desktop.jpg",
                  },
                ],
                metadata: { width: shot.width, height: shot.height },
              }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: "Computer action failed", error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
