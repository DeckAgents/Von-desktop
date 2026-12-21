import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type { VonHttpClient } from "./http.ts";
import type { VonEventDurableEnvelope, VonLocationRef, VonSseEvent } from "./types.ts";

export type VonEventResyncReason = "connected" | "reconnected" | "gap" | "stream-error";

export type VonEventBusItem =
  | {
      readonly kind: "event";
      readonly event: VonSseEvent;
    }
  | {
      readonly kind: "resync";
      readonly reason: VonEventResyncReason;
      readonly aggregateID?: string;
      readonly expectedSeq?: number;
      readonly receivedSeq?: number;
      readonly error?: unknown;
    };

export interface ParsedSseFrame {
  readonly id?: string;
  readonly event?: string;
  readonly data: string;
}

/**
 * Incremental SSE frame parser handling `\r\n`, `\n`, multi-line `data:`,
 * comments (`:`), and arbitrary TCP/stream chunk boundaries.
 */
export class SseLineDecoder {
  private buffer = "";
  private dataLines: Array<string> = [];
  private currentId: string | undefined;
  private currentEvent: string | undefined;

  push(chunk: string): Array<ParsedSseFrame> {
    this.buffer += chunk;
    const frames: Array<ParsedSseFrame> = [];

    for (;;) {
      const newlineIndex = this.buffer.indexOf("\n");
      if (newlineIndex === -1) break;
      const rawLine = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

      if (line.length === 0) {
        const frame = this.flushFrame();
        if (frame !== null) frames.push(frame);
        continue;
      }

      if (line.startsWith(":")) continue;

      const colonIndex = line.indexOf(":");
      const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
      const rawValue = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
      const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;

      if (field === "data") {
        this.dataLines.push(value);
      } else if (field === "id") {
        this.currentId = value;
      } else if (field === "event") {
        this.currentEvent = value;
      }
    }

    return frames;
  }

  private flushFrame(): ParsedSseFrame | null {
    if (this.dataLines.length === 0) {
      this.currentId = undefined;
      this.currentEvent = undefined;
      return null;
    }
    const frame: ParsedSseFrame = {
      ...(this.currentId !== undefined ? { id: this.currentId } : {}),
      ...(this.currentEvent !== undefined ? { event: this.currentEvent } : {}),
      data: this.dataLines.join("\n"),
    };
    this.dataLines = [];
    this.currentId = undefined;
    this.currentEvent = undefined;
    return frame;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDurableEnvelope(value: unknown): VonEventDurableEnvelope | undefined {
  if (!isRecord(value)) return undefined;
  const aggregateID = value.aggregateID;
  const seq = value.seq;
  const version = value.version;
  if (
    typeof aggregateID !== "string" ||
    typeof seq !== "number" ||
    !Number.isFinite(seq) ||
    typeof version !== "number" ||
    !Number.isFinite(version)
  ) {
    return undefined;
  }
  return { aggregateID, seq, version };
}

function parseLocationRef(value: unknown): VonLocationRef | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.directory !== "string") return undefined;
  return {
    directory: value.directory,
    ...(typeof value.workspaceID === "string" ? { workspaceID: value.workspaceID } : {}),
  };
}

/**
 * Safely decode an SSE JSON payload into a `VonSseEvent`.
 * Malformed payloads return `null` so unknown/corrupt frames never crash the stream.
 */
export function decodeVonEvent(raw: string, fallbackId?: string): VonSseEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const type = parsed.type;
  if (typeof type !== "string" || type.length === 0) return null;
  const id =
    typeof parsed.id === "string"
      ? parsed.id
      : (fallbackId ?? `evt_unknown_${DateTime.toEpochMillis(DateTime.nowUnsafe())}`);
  const data = isRecord(parsed.data) ? parsed.data : {};
  const durable = parseDurableEnvelope(parsed.durable);
  const location = parseLocationRef(parsed.location);
  const metadata = isRecord(parsed.metadata) ? parsed.metadata : undefined;
  const created =
    typeof parsed.created === "number" && Number.isFinite(parsed.created)
      ? parsed.created
      : undefined;

  return {
    id,
    type,
    data,
    ...(created !== undefined ? { created } : {}),
    ...(durable !== undefined ? { durable } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

/**
 * Read decoded `VonSseEvent` values from a Fetch `Response` whose body is `text/event-stream`.
 */
export async function readVonEventResponse(
  response: Response,
  onEvent: (event: VonSseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const body = response.body;
  if (body === null) return;
  const reader = body.getReader();
  const textDecoder = new TextDecoder();
  const sseDecoder = new SseLineDecoder();

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    for (;;) {
      if (signal?.aborted) break;
      const chunk = await reader.read();
      if (chunk.done) break;
      const text = textDecoder.decode(chunk.value, { stream: true });
      const frames = sseDecoder.push(text);
      for (const frame of frames) {
        const event = decodeVonEvent(frame.data, frame.id);
        if (event !== null) {
          onEvent(event);
        }
      }
    }
    const tail = textDecoder.decode();
    if (tail.length > 0) {
      const frames = sseDecoder.push(tail);
      for (const frame of frames) {
        const event = decodeVonEvent(frame.data, frame.id);
        if (event !== null) {
          onEvent(event);
        }
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

export interface VonEventBusOptions {
  readonly http: Pick<VonHttpClient, "openEventStream">;
  readonly reconnectDelayMs?: number;
  readonly maxReconnectDelayMs?: number;
  readonly autoStart?: boolean;
}

export type VonEventBusListener = (item: VonEventBusItem) => void;

export interface VonEventBus {
  readonly start: () => void;
  readonly stop: () => void;
  readonly addListener: (listener: VonEventBusListener) => () => void;
  readonly subscribe: (
    filter?: (item: VonEventBusItem) => boolean,
  ) => Stream.Stream<VonEventBusItem>;
  readonly getInboundFrames: () => number;
  readonly getConnectedStreamId: () => string | undefined;
  readonly getLastDurableSeq: (aggregateID: string) => number | undefined;
  readonly resetDurableSeq: (aggregateID?: string) => void;
  /** Test / internal seam for injecting a decoded event through the exact gap-detection and fan-out path. */
  readonly dispatchEvent: (event: VonSseEvent) => void;
  /** Test / internal seam for triggering a resync notification. */
  readonly dispatchResync: (reason: VonEventResyncReason, error?: unknown) => void;
}

const DEFAULT_RECONNECT_DELAY_MS = 250;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 5_000;

/**
 * Shared `/api/event` SSE subscription per connection. Fans out decoded events
 * and emits `resync` (`gap` / `reconnected`) on sequence jumps or reconnects.
 */
export function createVonEventBus(options: VonEventBusOptions): VonEventBus {
  const listeners = new Set<VonEventBusListener>();
  const lastSeqByAggregate = new Map<string, number>();
  const initialDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
  const maxDelayMs = options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;

  let started = false;
  let stopped = false;
  let abortController: AbortController | null = null;
  let inboundFrames = 0;
  let hasConnectedOnce = false;
  let connectedStreamId: string | undefined;

  const notify = (item: VonEventBusItem) => {
    for (const listener of listeners) {
      try {
        listener(item);
      } catch {
        // Isolate subscriber faults so one failing view never breaks the shared feed.
      }
    }
  };

  const dispatchResync = (reason: VonEventResyncReason, error?: unknown) => {
    notify({
      kind: "resync",
      reason,
      ...(error !== undefined ? { error } : {}),
    });
  };

  const dispatchEvent = (event: VonSseEvent) => {
    inboundFrames += 1;

    if (event.type === "server.connected") {
      const streamId = typeof event.data.stream === "string" ? event.data.stream : undefined;
      connectedStreamId = streamId;
      const reason: VonEventResyncReason = hasConnectedOnce ? "reconnected" : "connected";
      hasConnectedOnce = true;
      // Only broadcast reconnect resync after the initial connection; initial
      // subscribers already fetch a fresh snapshot when attaching.
      if (reason === "reconnected") {
        lastSeqByAggregate.clear();
        notify({ kind: "resync", reason: "reconnected" });
      }
      notify({ kind: "event", event });
      return;
    }

    if (event.durable !== undefined) {
      const { aggregateID, seq } = event.durable;
      const previousSeq = lastSeqByAggregate.get(aggregateID);
      if (previousSeq !== undefined && seq <= previousSeq) {
        // Duplicate or replayed durable event already seen.
        return;
      }
      if (previousSeq !== undefined && seq > previousSeq + 1) {
        notify({
          kind: "resync",
          reason: "gap",
          aggregateID,
          expectedSeq: previousSeq + 1,
          receivedSeq: seq,
        });
      }
      lastSeqByAggregate.set(aggregateID, seq);
    }

    notify({ kind: "event", event });
  };

  const runLoop = async () => {
    let delayMs = initialDelayMs;
    while (!stopped) {
      const controller = new AbortController();
      abortController = controller;
      try {
        const response = await options.http.openEventStream({ signal: controller.signal });
        delayMs = initialDelayMs;
        await readVonEventResponse(response, dispatchEvent, controller.signal);
        if (stopped || controller.signal.aborted) break;
        dispatchResync("stream-error");
      } catch (error) {
        if (stopped || controller.signal.aborted) break;
        dispatchResync("stream-error", error);
      } finally {
        if (abortController === controller) {
          abortController = null;
        }
      }
      if (stopped) break;
      await sleepAbortable(delayMs, controller.signal);
      delayMs = Math.min(delayMs * 2, maxDelayMs);
    }
  };

  const start = () => {
    if (started || stopped) return;
    started = true;
    void runLoop();
  };

  const stop = () => {
    stopped = true;
    abortController?.abort();
    abortController = null;
    listeners.clear();
  };

  const addListener = (listener: VonEventBusListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    start,
    stop,
    addListener,
    subscribe: (filter) => makeCallbackStream(addListener, filter),
    getInboundFrames: () => inboundFrames,
    getConnectedStreamId: () => connectedStreamId,
    getLastDurableSeq: (aggregateID) => lastSeqByAggregate.get(aggregateID),
    resetDurableSeq: (aggregateID) => {
      if (aggregateID === undefined) {
        lastSeqByAggregate.clear();
        return;
      }
      lastSeqByAggregate.delete(aggregateID);
    },
    dispatchEvent,
    dispatchResync,
  };
}

function makeCallbackStream(
  addListener: (listener: VonEventBusListener) => () => void,
  filter?: (item: VonEventBusItem) => boolean,
): Stream.Stream<VonEventBusItem> {
  return Stream.callback<VonEventBusItem>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        addListener((item) => {
          if (filter !== undefined && !filter(item)) return;
          Queue.offerUnsafe(queue, item);
        }),
      ),
      (remove) => Effect.sync(remove),
    ),
  );
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return Effect.runPromise(
    Effect.callback<void>((resume) => {
      if (signal.aborted) {
        resume(Effect.void);
        return;
      }
      const onAbort = () => resume(Effect.void);
      signal.addEventListener("abort", onAbort, { once: true });
      return Effect.sync(() => signal.removeEventListener("abort", onAbort));
    }).pipe(
      Effect.timeoutOrElse({
        duration: ms,
        orElse: () => Effect.void,
      }),
    ),
  );
}
