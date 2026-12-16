import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
} from "@deckcode/contracts";
import type { StreamEvent } from "@deckcode/harness-ai/effect";
import type {
  ProviderAdapterV2,
  ProviderAdapterV2Event,
} from "@deckcode/provider-core/server/ProviderAdapter";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { makeDelegatedModelTransport } from "./delegatedTransport.ts";

describe("makeDelegatedModelTransport", () => {
  it.live("streams assistant text deltas live before turn.terminal", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const eventQueue = yield* Queue.unbounded<ProviderAdapterV2Event>();
        const driver = ProviderDriverKind.make("antigravity");
        const instanceId = ProviderInstanceId.make("antigravity");
        const threadId = ThreadId.make("t-1");
        const providerThreadId = ProviderThreadId.make("pt-1");
        const providerTurnId = ProviderTurnId.make("turn-1");
        const messageId = MessageId.make("msg-1");

        const fakeAdapter = {
          driverKind: driver,
          capabilities: {} as never,
          openSession: () =>
            Effect.succeed({
              driverKind: driver,
              events: Stream.fromQueue(eventQueue),
              ensureThread: () =>
                Effect.succeed({
                  id: providerThreadId,
                  driver,
                  providerInstanceId: instanceId,
                  providerSessionId: ProviderSessionId.make("ps-1"),
                  appThreadId: threadId,
                  ownerNodeId: null,
                  nativeThreadRef: null,
                  nativeConversationHeadRef: null,
                  status: "idle" as const,
                  firstRunOrdinal: null,
                  lastRunOrdinal: null,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                }),
              startTurn: () =>
                Effect.sync(() => {
                  Queue.offerUnsafe(eventQueue, {
                    type: "message.updated",
                    driver,
                    message: {
                      id: messageId,
                      threadId,
                      runId: RunId.make("run-1"),
                      nodeId: NodeId.make("node-1"),
                      role: "assistant",
                      text: "Hello ",
                      attachments: [],
                      streaming: true,
                      createdBy: "agent",
                      creationSource: "provider",
                      createdAt: now,
                      updatedAt: now,
                    },
                  });
                  Queue.offerUnsafe(eventQueue, {
                    type: "message.updated",
                    driver,
                    message: {
                      id: messageId,
                      threadId,
                      runId: RunId.make("run-1"),
                      nodeId: NodeId.make("node-1"),
                      role: "assistant",
                      text: "Hello world!",
                      attachments: [],
                      streaming: false,
                      createdBy: "agent",
                      creationSource: "provider",
                      createdAt: now,
                      updatedAt: now,
                    },
                  });
                  Queue.offerUnsafe(eventQueue, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId,
                    providerTurnId,
                    runOrdinal: 1 as never,
                    status: "completed",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.void,
            }),
        } as unknown as ProviderAdapterV2["Service"];

        const transport = makeDelegatedModelTransport({
          adapter: fakeAdapter,
          instanceId,
          driverKind: driver,
          defaultModel: "gemini-2.5-pro",
          resolveCwd: () => process.cwd(),
        });

        const events = yield* transport({
          harnessProviderId: "deck-wrapped-antigravity",
          modelId: "gemini-2.5-pro",
          request: {
            model: {
              kind: "language",
              provider: "deck-wrapped-antigravity",
              id: "gemini-2.5-pro",
              auth: { type: "none" },
            } as never,
            system: [],
            tools: [],
            messages: [],
          },
        }).pipe(Stream.runCollect);
        const deltas = events
          .filter((e): e is Extract<StreamEvent, { type: "text-delta" }> => e.type === "text-delta")
          .map((e) => e.text);

        expect(deltas).toEqual(["Hello ", "world!"]);
        expect(events.some((e) => e.type === "text-start")).toBe(true);
        expect(events.some((e) => e.type === "text-end")).toBe(true);
        expect(events.some((e) => e.type === "finish")).toBe(true);
      }),
    ),
  );
});
