import { describe, expect, it } from "vite-plus/test";

import {
  createVonEventBus,
  decodeVonEvent,
  SseLineDecoder,
  type VonEventBusItem,
} from "./events.ts";

describe("von/events", () => {
  it("decodes SSE frames across arbitrary chunk boundaries, CRLF, comments, and multi-line data", () => {
    const decoder = new SseLineDecoder();
    const a = decoder.push(": keepalive\r\nid: evt_1\r\nda");
    expect(a).toHaveLength(0);

    const b = decoder.push(
      'ta: {"type":"session.renamed",\r\ndata: "data":{"title":"Hi"}}\r\n\r\n',
    );
    expect(b).toHaveLength(1);
    expect(b[0]?.id).toBe("evt_1");
    expect(b[0]?.data).toBe('{"type":"session.renamed",\n"data":{"title":"Hi"}}');
  });

  it("safely ignores malformed or non-event JSON payloads", () => {
    expect(decodeVonEvent("not json")).toBeNull();
    expect(decodeVonEvent('{"foo":"bar"}')).toBeNull();
    const valid = decodeVonEvent('{"id":"evt_9","type":"unknown.future.event","data":{"x":1}}');
    expect(valid?.type).toBe("unknown.future.event");
    expect(valid?.id).toBe("evt_9");
  });

  it("fans out events, suppresses duplicate durable seqs, and emits resync on gap and reconnect", () => {
    const bus = createVonEventBus({
      http: {
        openEventStream: () => Promise.reject(new Error("not started")),
      },
    });
    const receivedA: Array<VonEventBusItem> = [];
    const receivedB: Array<VonEventBusItem> = [];
    bus.addListener((item) => receivedA.push(item));
    const unsubB = bus.addListener((item) => receivedB.push(item));

    // Initial connected does not trigger reconnect resync.
    bus.dispatchEvent({ id: "evt_c1", type: "server.connected", data: { stream: "s1" } });
    expect(bus.getConnectedStreamId()).toBe("s1");
    expect(receivedA.map((i) => i.kind)).toEqual(["event"]);

    // Contiguous durable sequence.
    bus.dispatchEvent({
      id: "evt_1",
      type: "session.renamed",
      durable: { aggregateID: "ses_1", seq: 1, version: 1 },
      data: { sessionID: "ses_1", title: "A" },
    });
    bus.dispatchEvent({
      id: "evt_2",
      type: "session.renamed",
      durable: { aggregateID: "ses_1", seq: 2, version: 1 },
      data: { sessionID: "ses_1", title: "B" },
    });
    // Duplicate seq=2 is ignored.
    bus.dispatchEvent({
      id: "evt_2_dup",
      type: "session.renamed",
      durable: { aggregateID: "ses_1", seq: 2, version: 1 },
      data: { sessionID: "ses_1", title: "B" },
    });
    expect(bus.getLastDurableSeq("ses_1")).toBe(2);

    unsubB();

    // Gap jump from 2 -> 5 triggers resync before dispatching event 5.
    bus.dispatchEvent({
      id: "evt_5",
      type: "session.renamed",
      durable: { aggregateID: "ses_1", seq: 5, version: 1 },
      data: { sessionID: "ses_1", title: "E" },
    });
    const gapItem = receivedA.find((item) => item.kind === "resync" && item.reason === "gap");
    expect(gapItem).toEqual({
      kind: "resync",
      reason: "gap",
      aggregateID: "ses_1",
      expectedSeq: 3,
      receivedSeq: 5,
    });

    // Subsequent server.connected triggers reconnect resync and resets seq tracking.
    bus.dispatchEvent({ id: "evt_c2", type: "server.connected", data: { stream: "s2" } });
    expect(bus.getConnectedStreamId()).toBe("s2");
    expect(bus.getLastDurableSeq("ses_1")).toBeUndefined();
    expect(receivedA.some((item) => item.kind === "resync" && item.reason === "reconnected")).toBe(
      true,
    );

    // Unsubscribed listener B did not receive gap or reconnect events.
    expect(receivedB).toHaveLength(3);
    expect(bus.getInboundFrames()).toBe(6);
    bus.stop();
  });
});
