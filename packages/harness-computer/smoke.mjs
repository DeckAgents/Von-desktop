import { Effect } from "effect"
import { ComputerRuntime } from "./dist/index.js"

const HTML =
  "data:text/html,<title>Deck Smoke</title><h1>Hello</h1><button onclick=\"document.title='clicked'\">Press me</button><input placeholder='Name'>"

const events = []
const check = (label, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`)
  if (!ok) process.exitCode = 1
}

const program = Effect.gen(function* () {
  const runtime = yield* ComputerRuntime.make({
    publish: (event) => Effect.sync(() => events.push(event.type)),
  })
  const browser = yield* runtime.browser("ses_smoke")

  yield* browser.navigate(HTML)
  const first = yield* browser.snapshot()
  console.log(first.tree)
  const button = first.tree.match(/button .*\[ref=(e\d+)\]/)?.[1]
  const textbox = first.tree.match(/textbox .*\[ref=(e\d+)\]/)?.[1]
  check("snapshot found a button ref", !!button)
  check("snapshot found a textbox ref", !!textbox)

  yield* browser.click({ ref: button })
  const afterClick = yield* browser.snapshot()
  check("click ran page script", afterClick.title === "clicked")

  yield* browser.type({ ref: textbox, text: "Ada" })
  const afterType = yield* browser.snapshot()
  check("typing reached the field", afterType.tree.includes('value="Ada"'))

  const shot = yield* browser.screenshot()
  check("screenshot has pixels", shot.data.length > 2_000)
  check("screenshot is jpeg", shot.mimeType === "image/jpeg")

  yield* Effect.sleep("600 millis")
  const kinds = [...new Set(events)]
  console.log(kinds.join(", "))
  check("emitted started", kinds.includes("computer.viewport.started"))
  check("emitted navigated", kinds.includes("computer.viewport.navigated"))
  check("emitted action", kinds.includes("computer.viewport.action"))
  check("emitted frames", kinds.includes("computer.viewport.frame"))

  yield* runtime.release("ses_smoke")
  check("released stops the viewport", events.includes("computer.viewport.stopped"))
})

Effect.runPromise(Effect.scoped(program)).then(
  () => console.log(process.exitCode ? "FAILED" : "OK"),
  (error) => {
    console.error("FAILED", error)
    process.exitCode = 1
  },
)
