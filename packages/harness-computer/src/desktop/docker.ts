import type { ComputerEvent } from "@deckcode/harness-schema/computer-event"
import { Duration, Effect, Schedule } from "effect"
import type * as Scope from "effect/Scope"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import * as NodeFSUrl from "node:url"
import * as NodePath from "node:path"
import type { Capture, ScreenshotOptions, Size } from "../capture.js"
import { ActionError, UnavailableError, type Error, describe } from "../error.js"

const VIEWPORT: ComputerEvent.Viewport = "desktop"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface DockerOptions {
  readonly image?: string
  readonly display?: string
  readonly geometry?: Size
  readonly readiness?: Duration.Input
}

export interface DesktopBackend {
  readonly streamURL: string
  readonly size: Size
  readonly screenshot: (options?: ScreenshotOptions) => Effect.Effect<Capture, Error>
  readonly move: (point: Point) => Effect.Effect<void, Error>
  readonly click: (point: Point) => Effect.Effect<void, Error>
  readonly doubleClick: (point: Point) => Effect.Effect<void, Error>
  readonly rightClick: (point: Point) => Effect.Effect<void, Error>
  readonly drag: (from: Point, to: Point) => Effect.Effect<void, Error>
  readonly scroll: (input: {
    readonly point: Point
    readonly direction: "up" | "down"
    readonly amount?: number
  }) => Effect.Effect<void, Error>
  readonly type: (text: string) => Effect.Effect<void, Error>
  readonly hotkey: (keys: string) => Effect.Effect<void, Error>
  readonly launch: (command: string) => Effect.Effect<void, Error>
}

export const DEFAULT_IMAGE = "deckcode/desktop:latest"
export const DEFAULT_GEOMETRY: Size = { width: 1280, height: 800 }

const collect = (args: readonly string[]): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const child = spawn("docker", [...args], { windowsHide: true })
    const out = new Array<Buffer>()
    const err = new Array<Buffer>()
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk))
    child.once("error", reject)
    child.once("close", (code) => {
      if (code === 0) return resolve(Buffer.concat(out))
      reject(new Error(Buffer.concat(err).toString("utf8").trim() || `docker exited with code ${code}`))
    })
  })

/** Docker image built from `packages/harness-computer/desktop/Dockerfile`. */
export const buildImage = (tag = DEFAULT_IMAGE) =>
  Effect.tryPromise({
    try: () =>
      collect(["build", "-t", tag, NodePath.join(NodePath.dirname(NodeFSUrl.fileURLToPath(import.meta.url)), "../../desktop")]),
    catch: (cause) => new ActionError({ viewport: VIEWPORT, action: "build the desktop image", cause }),
  })

const run = (args: readonly string[]) =>
  Effect.tryPromise({
    try: () => collect(args).then((output) => output.toString("utf8").trim()),
    catch: (cause) => new ActionError({ viewport: VIEWPORT, action: `docker ${args[0] ?? ""}`, cause }),
  })

const freePort = Effect.tryPromise({
  try: () =>
    new Promise<number>((resolve, reject) => {
      const server = createServer()
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        const port = typeof address === "object" && address ? address.port : 0
        server.close(() => (port > 0 ? resolve(port) : reject(new Error("No free port"))))
      })
    }),
  catch: (cause) => new ActionError({ viewport: VIEWPORT, action: "reserve a port", cause }),
})

const probe = (url: string) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response
    },
    catch: (cause) => new ActionError({ viewport: VIEWPORT, action: "probe noVNC", cause }),
  })

export const create = (options: DockerOptions = {}): Effect.Effect<DesktopBackend, Error, Scope.Scope> =>
  Effect.gen(function* () {
    const image = options.image ?? DEFAULT_IMAGE
    const display = options.display ?? ":1"
    const geometry = options.geometry ?? DEFAULT_GEOMETRY
    const port = yield* freePort

    const container = yield* run([
      "run",
      "-d",
      "--rm",
      "--shm-size=1g",
      "-p",
      `127.0.0.1:${port}:6080`,
      "-e",
      `DECK_GEOMETRY=${geometry.width}x${geometry.height}`,
      image,
    ]).pipe(
      Effect.mapError(
        (error) =>
          new UnavailableError({
            viewport: VIEWPORT,
            reason: `${describe(error.cause)} (is Docker running, and is ${image} built?)`,
          }),
      ),
    )

    const remove = () => run(["rm", "-f", container]).pipe(Effect.catch(() => Effect.void))
    yield* Effect.addFinalizer(remove)

    const streamURL = `http://127.0.0.1:${port}/vnc.html?autoconnect=1&resize=scale&reconnect=1&path=websockify`
    yield* probe(streamURL).pipe(
      Effect.retry({
        schedule: Schedule.spaced(Duration.seconds(1)).pipe(
          Schedule.upTo({ duration: options.readiness ?? Duration.seconds(90) }),
        ),
      }),
      Effect.mapError(
        (error) =>
          new UnavailableError({
            viewport: VIEWPORT,
            reason: `noVNC never answered at ${streamURL}: ${describe(error.cause)}`,
          }),
      ),
    )

    const xdo = (...args: readonly string[]) =>
      run(["exec", container, "env", `DISPLAY=${display}`, "xdotool", ...args])

    const at = (point: Point) => [String(Math.round(point.x)), String(Math.round(point.y))]

    return {
      streamURL,
      size: geometry,
      screenshot: (options) => {
        const maxWidth = options?.maxWidth ?? geometry.width
        const maxHeight = options?.maxHeight ?? geometry.height
        const factor = Math.min(1, maxWidth / geometry.width, maxHeight / geometry.height)
        const width = Math.max(2, Math.floor((geometry.width * factor) / 2) * 2)
        const height = Math.max(2, Math.floor((geometry.height * factor) / 2) * 2)
        const scaled = width !== geometry.width || height !== geometry.height
        const quality = Math.min(31, Math.max(2, Math.round(options?.quality ?? 4)))
        return Effect.tryPromise({
          try: () =>
            collect([
              "exec",
              container,
              "ffmpeg",
              "-loglevel",
              "error",
              "-f",
              "x11grab",
              "-video_size",
              `${geometry.width}x${geometry.height}`,
              "-i",
              `${display}.0`,
              "-frames:v",
              "1",
              ...(scaled ? ["-vf", `scale=${width}:${height}`] : []),
              "-q:v",
              String(quality),
              "-f",
              "mjpeg",
              "pipe:1",
            ]),
          catch: (cause) => new ActionError({ viewport: VIEWPORT, action: "capture the desktop", cause }),
        }).pipe(
          Effect.map((bytes) => ({
            data: bytes.toString("base64"),
            mimeType: "image/jpeg",
            width,
            height,
          })),
        )
      },
      move: (point) => xdo("mousemove", ...at(point)).pipe(Effect.asVoid),
      click: (point) => xdo("mousemove", ...at(point), "click", "1").pipe(Effect.asVoid),
      doubleClick: (point) => xdo("mousemove", ...at(point), "click", "--repeat", "2", "1").pipe(Effect.asVoid),
      rightClick: (point) => xdo("mousemove", ...at(point), "click", "3").pipe(Effect.asVoid),
      drag: (from, to) =>
        xdo("mousemove", ...at(from), "mousedown", "1", "mousemove", ...at(to), "mouseup", "1").pipe(
          Effect.asVoid,
        ),
      scroll: ({ point, direction, amount }) =>
        xdo(
          "mousemove",
          ...at(point),
          "click",
          "--repeat",
          String(Math.max(1, Math.round((amount ?? 480) / 120))),
          direction === "down" ? "5" : "4",
        ).pipe(Effect.asVoid),
      type: (text) => xdo("type", "--delay", "0", "--clearmodifiers", "--", text).pipe(Effect.asVoid),
      hotkey: (keys) => xdo("key", "--clearmodifiers", keys).pipe(Effect.asVoid),
      launch: (command) =>
        Effect.sync(() => {
          spawn("docker", ["exec", "-d", container, "bash", "-lc", command], {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }).unref()
        }),
    }
  })
