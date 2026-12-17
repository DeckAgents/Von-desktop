import { layer } from "@effect/vitest";
import {
  type ApplicationProjectEvent,
  type ApplicationStoredEvent,
  EventId,
  type ExtractedMemoryFact,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  ProjectId,
  RunId,
  ThreadId,
} from "@deckcode/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { describe, expect, it as vitestIt } from "vite-plus/test";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ChatMemoryExtractor from "./ChatMemoryExtractor.ts";
import * as ChatMemoryStore from "./ChatMemoryStore.ts";

describe("container memory scope coercion", () => {
  const workFact: ExtractedMemoryFact = {
    text: "We use pnpm in this project.",
    scope: "work",
    kind: "convention",
    importance: 2,
  };
  const personalFact: ExtractedMemoryFact = {
    text: "I prefer short answers.",
    scope: "personal",
    kind: "preference",
    importance: 2,
  };

  vitestIt("coerces work facts to personal in the default chat container", () => {
    expect(
      ChatMemoryExtractor.scopeExtractedFactForContainer(workFact, { isDefaultChat: true }),
    ).toEqual({
      ...workFact,
      scope: "personal",
    });
    expect(
      ChatMemoryExtractor.scopeExtractedFactForContainer(personalFact, { isDefaultChat: true }),
    ).toEqual(personalFact);
    expect(
      ChatMemoryExtractor.coerceFactsForContainer([workFact, personalFact], {
        isDefaultChat: true,
      }),
    ).toEqual([{ ...workFact, scope: "personal" }, personalFact]);
  });

  vitestIt("preserves work and personal scopes for notebooks and code projects", () => {
    expect(
      ChatMemoryExtractor.scopeExtractedFactForContainer(workFact, { isDefaultChat: false }),
    ).toEqual(workFact);
    expect(
      ChatMemoryExtractor.coerceFactsForContainer([workFact, personalFact], {
        isDefaultChat: false,
      }),
    ).toEqual([workFact, personalFact]);
  });
});

interface StubThreadFixture {
  readonly thread: {
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly deletedAt: string | null;
  };
  readonly messages: ReadonlyMap<
    MessageId,
    { readonly text: string; readonly createdBy: "user" | "system" }
  >;
}

const makeStubProjectionStore = (fixtures: ReadonlyMap<ThreadId, StubThreadFixture>) =>
  Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    findThread: (threadId: ThreadId) => {
      const fixture = fixtures.get(threadId);
      if (fixture === undefined) return Effect.succeed(null);
      return Effect.succeed(fixture.thread as unknown as OrchestrationV2AppThread);
    },
    getThreadRecords: (
      threadId: ThreadId,
      _fields: ReadonlyArray<unknown>,
      filter?: { readonly messageIds?: ReadonlyArray<MessageId> },
    ) => {
      const fixture = fixtures.get(threadId);
      const ids = filter?.messageIds ?? [];
      const messages = ids.flatMap((id: MessageId) => {
        const message = fixture?.messages.get(id);
        return message === undefined
          ? []
          : [
              {
                id,
                text: message.text,
                createdBy: message.createdBy,
              } as unknown as OrchestrationV2ConversationMessage,
            ];
      });
      return Effect.succeed({ messages } as unknown as ReturnType<
        ProjectionStore.ProjectionStoreV2["Service"]["getThreadRecords"]
      > extends Effect.Effect<infer A, unknown, unknown>
        ? A
        : never);
    },
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);

const makeStubOrchestrator = Layer.succeed(Orchestrator.OrchestratorV2, {
  streamDomainEvents: Stream.empty,
} as unknown as Orchestrator.OrchestratorV2["Service"]);

const makeTestLayer = Layer.mergeAll(
  ChatMemoryStore.layer,
  ProjectStore.layer,
  OrchestrationEventStore.layer,
).pipe(Layer.provideMerge(Sqlite.layerMemory));

layer(makeTestLayer, { buildPerTest: true })("chat memory extractor container scoping", (it) => {
  const NOW = DateTime.makeUnsafe("2026-06-01T00:00:00Z");
  const CREATED_AT = DateTime.formatIso(NOW);

  const DEFAULT_CHAT_PROJECT = ProjectId.make("proj-default-chats");
  const NOTEBOOK_A = ProjectId.make("proj-notebook-a");
  const NOTEBOOK_B = ProjectId.make("proj-notebook-b");
  const CODE_PROJECT = ProjectId.make("proj-code-app");

  const insertContainer = Effect.fn("insertContainer")(function* (input: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly kind: "chat" | "code";
    readonly isDefaultChat: boolean;
  }) {
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const event: ApplicationProjectEvent = {
      sequence: 1,
      eventId: EventId.make(`evt-create-${input.projectId}`),
      aggregateKind: "project",
      aggregateId: input.projectId,
      type: "project.created",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      occurredAt: CREATED_AT,
      metadata: {},
      payload: {
        projectId: input.projectId,
        title: input.title,
        kind: input.kind,
        isDefaultChat: input.isDefaultChat,
        workspaceRoot: `/Documents/Von/${input.title}`,
        defaultModelSelection: null,
        defaultThreadEnvMode: input.kind === "chat" ? "local" : null,
        scripts: [],
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      },
    };
    yield* projectStore.apply(event);
    yield* sql`
      UPDATE projection_projects
      SET kind = ${input.kind}, is_default_chat = ${input.isDefaultChat ? 1 : 0}
      WHERE project_id = ${input.projectId}
    `;
  });

  it.effect(
    "coerces every extracted fact in the default chat container to personal with null ownerProjectId",
    () =>
      Effect.gen(function* () {
        yield* insertContainer({
          projectId: DEFAULT_CHAT_PROJECT,
          title: "Chats",
          kind: "chat",
          isDefaultChat: true,
        });

        const threadId = ThreadId.make("thread-default-1");
        const messageId = MessageId.make("msg-default-1");
        const runId = RunId.make("run-default-1");
        const fixtures = new Map<ThreadId, StubThreadFixture>([
          [
            threadId,
            {
              thread: {
                id: threadId,
                projectId: DEFAULT_CHAT_PROJECT,
                title: "Quick chat",
                deletedAt: null,
              },
              messages: new Map([
                [
                  messageId,
                  {
                    text: "We use pnpm in this project. Our client wants weekly reports. I prefer short answers.",
                    createdBy: "user",
                  },
                ],
              ]),
            },
          ],
        ]);

        const published: Array<ApplicationStoredEvent> = [];
        const baseEventStore = yield* OrchestrationEventStore.OrchestrationEventStore;
        const publishCommitted = Effect.fn("recordingEventStore.publishCommitted")(function* (
          events: ReadonlyArray<ApplicationStoredEvent>,
        ) {
          published.push(...events);
          return yield* baseEventStore.publishCommitted(events);
        });
        const recordingEventStore = Layer.succeed(OrchestrationEventStore.OrchestrationEventStore, {
          ...baseEventStore,
          publishCommitted,
        });

        const extractor = yield* ChatMemoryExtractor.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              makeStubOrchestrator,
              makeStubProjectionStore(fixtures),
              recordingEventStore,
            ),
          ),
        );

        yield* extractor.capture(threadId, runId, messageId);

        const store = yield* ChatMemoryStore.ChatMemoryStore;
        const allFacts = yield* store.listFacts();
        const workFacts = yield* store.listFacts({ scope: "work" });

        expect(allFacts).toHaveLength(3);
        expect(workFacts).toHaveLength(0);
        for (const fact of allFacts) {
          expect(fact.scope).toBe("personal");
          expect(fact.ownerProjectId).toBeNull();
        }
        expect(allFacts.map((fact) => fact.text)).toEqual(
          expect.arrayContaining([
            "We use pnpm in this project.",
            "Our client wants weekly reports.",
            "I prefer short answers.",
          ]),
        );

        const savedEvents = published.filter(
          (
            event,
          ): event is Extract<
            ApplicationProjectEvent,
            { readonly type: "project.memory-fact-saved" }
          > => "type" in event && event.type === "project.memory-fact-saved",
        );
        expect(savedEvents).toHaveLength(3);
        for (const event of savedEvents) {
          expect(event.payload.scope).toBe("personal");
        }
      }),
  );

  it.effect(
    "keeps work facts owned by a regular notebook alongside personal facts and isolates retrieval",
    () =>
      Effect.gen(function* () {
        yield* insertContainer({
          projectId: DEFAULT_CHAT_PROJECT,
          title: "Chats",
          kind: "chat",
          isDefaultChat: true,
        });
        yield* insertContainer({
          projectId: NOTEBOOK_A,
          title: "Notebook A",
          kind: "chat",
          isDefaultChat: false,
        });
        yield* insertContainer({
          projectId: NOTEBOOK_B,
          title: "Notebook B",
          kind: "chat",
          isDefaultChat: false,
        });
        yield* insertContainer({
          projectId: CODE_PROJECT,
          title: "Code App",
          kind: "code",
          isDefaultChat: false,
        });

        const threadNotebookA = ThreadId.make("thread-notebook-a");
        const msgNotebookA = MessageId.make("msg-notebook-a");
        const threadCode = ThreadId.make("thread-code");
        const msgCode = MessageId.make("msg-code");
        const threadDefault = ThreadId.make("thread-default-2");
        const msgDefault = MessageId.make("msg-default-2");

        const fixtures = new Map<ThreadId, StubThreadFixture>([
          [
            threadNotebookA,
            {
              thread: {
                id: threadNotebookA,
                projectId: NOTEBOOK_A,
                title: "Budget plan",
                deletedAt: null,
              },
              messages: new Map([
                [
                  msgNotebookA,
                  {
                    text: "We decided to cap Q3 travel at five thousand. I prefer bullet points.",
                    createdBy: "user",
                  },
                ],
              ]),
            },
          ],
          [
            threadCode,
            {
              thread: {
                id: threadCode,
                projectId: CODE_PROJECT,
                title: "Build setup",
                deletedAt: null,
              },
              messages: new Map([
                [
                  msgCode,
                  {
                    text: "We deploy on Tuesdays in this repository.",
                    createdBy: "user",
                  },
                ],
              ]),
            },
          ],
          [
            threadDefault,
            {
              thread: {
                id: threadDefault,
                projectId: DEFAULT_CHAT_PROJECT,
                title: "Loose chat",
                deletedAt: null,
              },
              messages: new Map([
                [
                  msgDefault,
                  {
                    text: "We always prefer morning meetings.",
                    createdBy: "user",
                  },
                ],
              ]),
            },
          ],
        ]);

        const extractor = yield* ChatMemoryExtractor.make.pipe(
          Effect.provide(Layer.mergeAll(makeStubOrchestrator, makeStubProjectionStore(fixtures))),
        );

        yield* extractor.capture(threadNotebookA, RunId.make("run-a"), msgNotebookA);
        yield* extractor.capture(threadCode, RunId.make("run-code"), msgCode);
        yield* extractor.capture(threadDefault, RunId.make("run-default"), msgDefault);

        const store = yield* ChatMemoryStore.ChatMemoryStore;
        const notebookAWork = yield* store.listFacts({
          scope: "work",
          ownerProjectId: NOTEBOOK_A,
        });
        const defaultWork = yield* store.listFacts({
          scope: "work",
          ownerProjectId: DEFAULT_CHAT_PROJECT,
        });
        const personalFacts = yield* store.listFacts({ scope: "personal" });

        expect(notebookAWork).toHaveLength(1);
        expect(notebookAWork[0]!.text).toBe("We decided to cap Q3 travel at five thousand.");
        expect(notebookAWork[0]!.ownerProjectId).toBe(NOTEBOOK_A);
        expect(defaultWork).toHaveLength(0);
        expect(personalFacts.map((fact) => fact.text)).toEqual(
          expect.arrayContaining(["I prefer bullet points.", "We always prefer morning meetings."]),
        );
        expect(personalFacts.every((fact) => fact.ownerProjectId === null)).toBe(true);

        // Retrieval isolation: default container gets personal facts only, never work facts.
        const inDefault = yield* store.recallBlock({ projectId: DEFAULT_CHAT_PROJECT });
        expect(inDefault).toContain("I prefer bullet points.");
        expect(inDefault).toContain("We always prefer morning meetings.");
        expect(inDefault).not.toContain("We decided to cap Q3 travel at five thousand.");
        expect(inDefault).not.toContain("We deploy on Tuesdays in this repository.");

        // Notebook A gets personal facts plus its own work fact, never code project work facts.
        const inNotebookA = yield* store.recallBlock({ projectId: NOTEBOOK_A });
        expect(inNotebookA).toContain("I prefer bullet points.");
        expect(inNotebookA).toContain("We decided to cap Q3 travel at five thousand.");
        expect(inNotebookA).not.toContain("We deploy on Tuesdays in this repository.");

        // Notebook B gets personal facts only; Notebook A and code work facts never cross over.
        const inNotebookB = yield* store.recallBlock({ projectId: NOTEBOOK_B });
        expect(inNotebookB).toContain("I prefer bullet points.");
        expect(inNotebookB).not.toContain("We decided to cap Q3 travel at five thousand.");
        expect(inNotebookB).not.toContain("We deploy on Tuesdays in this repository.");
      }),
  );
});
