export * as BrowserTool from "./browser.js"

import { ToolFailure } from "@deckcode/harness-ai/effect"
import type { Context } from "@deckcode/harness-plugin/effect/plugin"
import { Effect, Option, Schema } from "effect"
import { Computer } from "../../computer.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import type { Context as ToolContext } from "../../tool.js"

const ACTION = "browser"
const MAX_TASK_STEPS = 12

const ACTION_NOTE =
  "Drives the shared Browser in the user's sidebar with a visible cursor using their active profile and sessions. For any multi-step web goal, pass `task` (and optional `url`) to complete the entire navigation autonomously in ONE single tool call. When finished, always reply to the user summarizing what you did."

const BrowserAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("navigate"),
    url: Schema.String.annotate({ description: "Absolute URL to open, including scheme" }),
  }),
  Schema.Struct({
    action: Schema.Literal("click"),
    ref: Schema.optionalKey(Schema.String).annotate({ description: "Snapshot ref, e.g. e12" }),
    x: Schema.optionalKey(Schema.Finite).annotate({ description: "Viewport x in CSS px if no ref" }),
    y: Schema.optionalKey(Schema.Finite).annotate({ description: "Viewport y in CSS px if no ref" }),
  }),
  Schema.Struct({
    action: Schema.Literal("type"),
    text: Schema.String.annotate({ description: "Text to type" }),
    ref: Schema.optionalKey(Schema.String).annotate({ description: "Field ref to click first" }),
    clear: Schema.optionalKey(Schema.Boolean).annotate({ description: "Clear existing text first" }),
    submit: Schema.optionalKey(Schema.Boolean).annotate({ description: "Press Enter after typing" }),
  }),
  Schema.Struct({
    action: Schema.Literal("scroll"),
    direction: Schema.Literals(["up", "down"]),
    amount: Schema.optionalKey(Schema.Int).annotate({ description: "Pixels to scroll (default 600)" }),
  }),
  Schema.Struct({
    action: Schema.Literal("press"),
    key: Schema.String.annotate({ description: "Playwright key name, e.g. Enter, Escape, ArrowDown, Control+a" }),
  }),
  Schema.Struct({
    action: Schema.Literal("snapshot"),
    limit: Schema.optionalKey(Schema.Int).annotate({ description: "Max accessibility tree lines (default 200)" }),
  }),
  Schema.Struct({
    action: Schema.Literal("screenshot"),
  }),
  Schema.Struct({
    action: Schema.Literal("tabs"),
    op: Schema.Literals(["list", "new", "close", "select"]),
    index: Schema.optionalKey(Schema.Int).annotate({ description: "Tab index for select/close" }),
  }),
])

type ActionStep = typeof BrowserAction.Type

const BrowserInput = Schema.Struct({
  task: Schema.optionalKey(Schema.String).annotate({
    description:
      "Natural-language browser goal to complete autonomously in one call (e.g. 'Go to youtube.com, search for lofi beats, and play the first video').",
  }),
  url: Schema.optionalKey(Schema.String).annotate({
    description: "Optional starting URL to open right away.",
  }),
  actions: Schema.optionalKey(Schema.Array(BrowserAction)).annotate({
    description: "Optional explicit low-level actions to run in sequence instead of `task`.",
  }),
})

const BrowserOutput = Schema.Struct({
  url: Schema.String,
  title: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  steps: Schema.optional(Schema.Int),
  snapshot: Schema.optional(Schema.String),
  refs: Schema.optional(Schema.Int),
  tabs: Schema.optional(
    Schema.Array(
      Schema.Struct({
        index: Schema.Int,
        url: Schema.String,
        title: Schema.String,
        active: Schema.Boolean,
      }),
    ),
  ),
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
      description: "When done=true, concise summary of what was accomplished and the current page state.",
    },
    actions: {
      type: "array",
      description: "1 to 3 sequential actions on the current page when done=false. Refs only remain valid until the page changes.",
      items: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["navigate", "click", "type", "scroll", "press"] },
          url: { type: "string" },
          ref: { type: "string" },
          x: { type: "number" },
          y: { type: "number" },
          text: { type: "string" },
          clear: { type: "boolean" },
          submit: { type: "boolean" },
          direction: { type: "string", enum: ["up", "down"] },
          amount: { type: "integer" },
          key: { type: "string" },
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
  readonly actions?: ReadonlyArray<ActionStep>
}

const STEP_SYSTEM_PROMPT = [
  "You are an ultra-fast browser navigator operating the user's live sidebar browser.",
  "Given a task and the current page's accessibility tree (with [ref=...] handles), either:",
  "1) Set done=false and return 1-3 actions to make progress (e.g. type into search box with submit=true, or click a link/button by ref).",
  "   Tip: When a task is a search on a known site (e.g. YouTube/Google), you can navigate directly to the search results URL to skip a step.",
  "   Note: Do not batch actions after a click/navigate/submit that changes the page, because refs invalidate after navigation.",
  "2) Set done=true and provide a concise summary as soon as the goal is achieved.",
].join("\n")

const fastVariant = Effect.fn("BrowserTool.fastVariant")(function* (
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

const describeStep = (step: ActionStep): string => {
  switch (step.action) {
    case "navigate":
      return `navigate(${step.url})`
    case "click":
      return `click(${step.ref ?? `${step.x},${step.y}`})`
    case "type":
      return `type(${step.ref ?? "focused"}, ${JSON.stringify(step.text)}${step.submit ? ", submit" : ""})`
    case "scroll":
      return `scroll(${step.direction})`
    case "press":
      return `press(${step.key})`
    case "snapshot":
      return "snapshot()"
    case "screenshot":
      return "screenshot()"
    case "tabs":
      return `tabs(${step.op})`
  }
}

export const Plugin = {
  id: "opencode.tool.browser",
  effect: Effect.fn("BrowserTool.Plugin")(function* (ctx: Context) {
    const runtime = yield* Computer.Service
    const permission = yield* Permission.Service
    const sessions = yield* Session.Service
    const models = yield* Model.Service

    const gate = (context: ToolContext, resource: string) =>
      permission.assert({
        action: ACTION,
        resources: [resource],
        save: Permission.site(resource),
        ...Permission.invocation(context),
      })

    const open = (context: ToolContext) =>
      runtime.awaitActive(context.sessionID).pipe(Effect.andThen(runtime.browser(context.sessionID)))

    const runStep = (
      session: Computer.BrowserSession,
      context: ToolContext,
      step: ActionStep,
      fallbackUrl: string,
    ) =>
      Effect.gen(function* () {
        switch (step.action) {
          case "navigate": {
            yield* gate(context, step.url)
            return yield* session.navigate(step.url)
          }
          case "click": {
            yield* gate(context, session.url() || fallbackUrl)
            yield* session.click(step)
            return undefined
          }
          case "type": {
            yield* gate(context, session.url() || fallbackUrl)
            yield* session.type(step)
            return undefined
          }
          case "scroll": {
            yield* gate(context, session.url() || fallbackUrl)
            yield* session.scroll(step)
            return undefined
          }
          case "press": {
            yield* gate(context, session.url() || fallbackUrl)
            yield* session.pressKey(step.key)
            return undefined
          }
          case "snapshot":
          case "screenshot":
          case "tabs":
            return undefined
        }
      })

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: "browser",
          options: { codemode: false },
          description: `Navigate and interact with Deck's sidebar browser in one single call. ${ACTION_NOTE}`,
          input: BrowserInput,
          output: BrowserOutput,
          execute: (input, context) =>
            Effect.gen(function* () {
              const session = yield* open(context)
              let lastNav: { readonly url: string; readonly title: string } | undefined

              if (input.url) {
                yield* gate(context, input.url)
                const nav = yield* session.navigate(input.url)
                lastNav = { url: nav.url, title: nav.title }
              }

              // Mode 1: Natural-language autonomous task in ONE single tool call.
              if (input.task) {
                const parent = yield* sessions.get(context.sessionID)
                const fastModel = yield* fastVariant(models, parent.model)
                const history: string[] = input.url ? [`navigate(${input.url})`] : []
                let finalSummary: string | undefined
                let lastLoopSnap:
                  | { readonly url: string; readonly title: string; readonly tree: string; readonly count: number }
                  | undefined

                for (let stepIdx = 0; stepIdx < MAX_TASK_STEPS; stepIdx++) {
                  yield* runtime.awaitActive(context.sessionID)
                  const snap = yield* session.snapshot({ limit: 120 })
                  lastLoopSnap = snap
                  const prompt = [
                    `Task: ${input.task}`,
                    `Current URL: ${snap.url || lastNav?.url || session.url()}`,
                    `Title: ${snap.title || lastNav?.title || session.title()}`,
                    ...(history.length > 0 ? [`Steps taken so far:\n${history.map((h, i) => `${i + 1}. ${h}`).join("\n")}`] : []),
                    `Accessibility tree:\n${snap.tree}`,
                  ].join("\n\n")

                  const generated = yield* sessions.generate({
                    sessionID: context.sessionID,
                    history: false,
                    system: STEP_SYSTEM_PROMPT,
                    prompt,
                    output: STEP_OUTPUT_SCHEMA,
                    ...(fastModel !== undefined ? { model: fastModel } : {}),
                  })

                  const decision = (generated.output ?? {}) as StepDecision
                  if (decision.done || !decision.actions || decision.actions.length === 0) {
                    finalSummary = decision.summary ?? (generated.text || undefined)
                    break
                  }

                  for (const action of decision.actions) {
                    yield* runtime.awaitActive(context.sessionID)
                    const nav = yield* runStep(session, context, action, input.url || "about:blank")
                    if (nav) lastNav = { url: nav.url, title: nav.title }
                    lastLoopSnap = undefined
                    history.push(describeStep(action))
                  }
                }

                const finalSnap =
                  lastLoopSnap ??
                  Option.getOrUndefined(yield* session.snapshot({ limit: 120 }).pipe(Effect.option))
                return {
                  output: {
                    url: finalSnap?.url || lastNav?.url || session.url(),
                    title: finalSnap?.title || lastNav?.title || session.title(),
                    ...(finalSummary ? { summary: finalSummary } : {}),
                    steps: history.length,
                    ...(finalSnap ? { snapshot: finalSnap.tree, refs: finalSnap.count } : {}),
                  },
                }
              }

              // Mode 2: Explicit batched actions (or snapshot if empty).
              const actions = input.actions ?? []
              const firstUrl = input.url ?? actions.find((a) => a.action === "navigate")?.url ?? "about:blank"

              if (actions.length === 0) {
                yield* gate(context, session.url() || firstUrl)
                const snap = yield* session.snapshot({ limit: 200 })
                return {
                  output: { url: snap.url, title: snap.title, snapshot: snap.tree, refs: snap.count },
                }
              }

              let lastSnap: { readonly url: string; readonly title: string; readonly tree: string; readonly count: number } | undefined
              let lastShot: { readonly data: string; readonly mimeType: string; readonly width: number; readonly height: number } | undefined
              let lastTabs: ReadonlyArray<{ readonly index: number; readonly url: string; readonly title: string; readonly active: boolean }> | undefined
              let lastAction = ""

              for (const step of actions) {
                lastAction = step.action
                lastSnap = undefined
                lastShot = undefined
                lastTabs = undefined

                if (step.action === "snapshot") {
                  yield* gate(context, session.url() || firstUrl)
                  lastSnap = yield* session.snapshot({ limit: step.limit ?? 200 })
                } else if (step.action === "screenshot") {
                  yield* gate(context, session.url() || firstUrl)
                  lastShot = yield* session.screenshot()
                } else if (step.action === "tabs") {
                  yield* gate(context, session.url() || firstUrl)
                  lastTabs = yield* session.tabs({ action: step.op, index: step.index })
                } else {
                  const nav = yield* runStep(session, context, step, firstUrl)
                  if (nav) lastNav = { url: nav.url, title: nav.title }
                }
              }

              if (lastAction === "screenshot" && lastShot) {
                return {
                  output: { url: session.url(), ...(lastNav?.title ? { title: lastNav.title } : {}) },
                  content: [
                    { type: "text" as const, text: `Captured ${lastShot.width}x${lastShot.height} of ${session.url()}` },
                    {
                      type: "file" as const,
                      uri: `data:${lastShot.mimeType};base64,${lastShot.data}`,
                      mime: lastShot.mimeType,
                      name: "screenshot.jpg",
                    },
                  ],
                  metadata: { url: session.url() },
                }
              }

              if (lastAction === "tabs" && lastTabs) {
                return {
                  output: { url: session.url(), tabs: lastTabs },
                }
              }

              const snap =
                lastSnap ??
                Option.getOrUndefined(yield* session.snapshot({ limit: 200 }).pipe(Effect.option))

              if (snap) {
                return {
                  output: {
                    url: snap.url || lastNav?.url || session.url(),
                    title: snap.title || lastNav?.title || session.title(),
                    snapshot: snap.tree,
                    refs: snap.count,
                  },
                }
              }

              return {
                output: {
                  url: lastNav?.url || session.url(),
                  ...(lastNav?.title ? { title: lastNav.title } : {}),
                },
              }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: "Browser action failed", error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
