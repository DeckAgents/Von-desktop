import { SessionID } from "@deckcode/harness-schema/session-id"
import { describe, expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit } from "effect"
import * as NodeHttp from "node:http"
import { ComputerRuntime, E2bDesktop, type RuntimeEvent } from "../index.js"

const TEST_HTML = `<!doctype html>
<html>
  <head><title>Deck Computer Test</title></head>
  <body>
    <main>
      <h1>Computer Use Harness</h1>
      <button id="go" style="width:180px;height:48px" onclick="
        const c = document.getElementById('deck-ai-cursor');
        const info = c ? (c.id + ':' + c.dataset.x + ',' + c.dataset.y + ':' + c.dataset.clicks + ':' + c.dataset.action) : 'missing';
        document.getElementById('result').textContent = 'clicked|' + info;
      ">Run Action</button>
      <input id="name" placeholder="Your name" value="stale" />
      <h2 id="result">idle</h2>
    </main>
  </body>
</html>`

function startTestServer() {
  return Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly server: NodeHttp.Server; readonly url: string }>((resolve, reject) => {
          const server = NodeHttp.createServer((_req, res) => {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
            res.end(TEST_HTML)
          })
          server.once("error", reject)
          server.listen(0, "127.0.0.1", () => {
            const addr = server.address()
            if (!addr || typeof addr === "string") {
              reject(new Error("Failed to bind test HTTP server"))
              return
            }
            resolve({ server, url: `http://127.0.0.1:${addr.port}/` })
          })
        }),
    ),
    ({ server }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
          }),
      ),
  )
}

describe("harness-computer integration", () => {
  it.live(
    "drives isolated Chromium with #deck-ai-cursor, snapshots, typing, tabs, and clean release",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { url } = yield* startTestServer()
          const events: Array<RuntimeEvent> = []
          const frameSeen = yield* Deferred.make<void>()
          const stoppedSeen = yield* Deferred.make<void>()
          const runtime = yield* ComputerRuntime.make({
            publish: (event) =>
              Effect.sync(() => {
                events.push(event)
                if (event.type === "computer.viewport.frame") {
                  Deferred.doneUnsafe(frameSeen, Exit.void)
                }
                if (event.type === "computer.viewport.stopped") {
                  Deferred.doneUnsafe(stoppedSeen, Exit.void)
                }
              }),
          })

          const sessionID = SessionID.make("ses_computer_test")
          const browser = yield* runtime.browser(sessionID)

          const nav = yield* browser.navigate(url)
          expect(nav.title).toBe("Deck Computer Test")
          expect(nav.status).toBe(200)

          const first = yield* browser.snapshot()
          const buttonRef = first.tree.match(/button "Run Action" \[ref=(e\d+)\]/)?.[1]
          const inputRef = first.tree.match(/textbox "Your name".*\[ref=(e\d+)\]/)?.[1]
          expect(buttonRef).toBeDefined()
          expect(inputRef).toBeDefined()

          yield* browser.click({ ref: buttonRef! })
          const afterClick = yield* browser.snapshot()
          const resultLine = afterClick.tree.match(/heading "clicked\|deck-ai-cursor:([^"]+)"/)
          expect(resultLine).not.toBeNull()

          yield* browser.type({ ref: inputRef!, text: "Ada Lovelace", clear: true })
          const afterType = yield* browser.snapshot()
          expect(afterType.tree).toContain('value="Ada Lovelace"')

          yield* browser.scroll({ direction: "down", amount: 240 })
          const tabs = yield* browser.tabs({ action: "list" })
          expect(tabs.length).toBe(1)

          const shot = yield* browser.screenshot()
          expect(shot.mimeType).toBe("image/jpeg")
          expect(shot.data.length).toBeGreaterThan(1_000)

          yield* runtime.setControl(sessionID, "paused")
          expect(runtime.control(sessionID)).toBe("paused")
          yield* runtime.setControl(sessionID, "ai")
          expect(runtime.control(sessionID)).toBe("ai")

          yield* Deferred.await(frameSeen).pipe(Effect.timeout("5 seconds"))
          const types = new Set(events.map((event) => event.type))
          expect(types.has("computer.viewport.started")).toBe(true)
          expect(types.has("computer.viewport.navigated")).toBe(true)
          expect(types.has("computer.viewport.action")).toBe(true)
          expect(types.has("computer.viewport.frame")).toBe(true)

          yield* runtime.release(sessionID)
          yield* Deferred.await(stoppedSeen).pipe(Effect.timeout("5 seconds"))
          expect(events.some((event) => event.type === "computer.viewport.stopped")).toBe(true)
        }),
      ),
  )

  it.effect("returns UnavailableError when optional @e2b/desktop is requested without API key", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const previous = process.env.E2B_API_KEY
        delete process.env.E2B_API_KEY
        try {
          const exit = yield* Effect.exit(E2bDesktop.create({}))
          expect(exit._tag).toBe("Failure")
        } finally {
          if (previous !== undefined) process.env.E2B_API_KEY = previous
        }
      }),
    ),
  )
})
