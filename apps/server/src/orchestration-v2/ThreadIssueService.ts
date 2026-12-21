/**
 * Issues linked to threads: the link and unlink commands the server's own surfaces (MCP) go
 * through. A link records how the tracker named the issue when it was made; nothing refreshes
 * it, and opening the issue reads its live state.
 *
 * @module orchestration-v2/ThreadIssueService
 */
import {
  CommandId,
  threadIssueKeysEqual,
  type IssueLinkedThreadsResult,
  type IssueOperationError,
  type IssueRef,
  type ProjectId,
  type ThreadId,
  type ThreadIssueKey,
  type ThreadIssueLinkSource,
} from "@deckcode/contracts";
import { parseBranchIssueRefs } from "@deckcode/shared/branchLinkParser";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as IssueService from "../issue/IssueService.ts";
import { listLinkedIssueThreads } from "../issue/linkedThreads.ts";
import * as Orchestrator from "./Orchestrator.ts";

export interface LinkThreadIssueInput {
  readonly threadId: ThreadId;
  readonly ref: IssueRef & { readonly host: string };
  readonly url: string;
  readonly displayKey: string;
  readonly title: string;
  readonly source: ThreadIssueLinkSource;
}

export interface UnlinkThreadIssueInput {
  readonly threadId: ThreadId;
  readonly key: ThreadIssueKey;
}

export class ThreadIssueService extends Context.Service<
  ThreadIssueService,
  {
    /** Linking a linked issue is a no-op. */
    readonly link: (
      input: LinkThreadIssueInput,
    ) => Effect.Effect<{ readonly alreadyLinked: boolean }, Orchestrator.OrchestratorV2Error>;
    readonly unlink: (
      input: UnlinkThreadIssueInput,
    ) => Effect.Effect<{ readonly wasLinked: boolean }, Orchestrator.OrchestratorV2Error>;
    /** Every thread the issue is linked to, most recently active first. */
    readonly linkedThreads: (
      key: ThreadIssueKey,
    ) => Effect.Effect<IssueLinkedThreadsResult, IssueOperationError>;
    readonly autoLinkFromBranch: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly branch: string;
    }) => Effect.Effect<void>;
  }
>()("deck/orchestration-v2/ThreadIssueService") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const issuesOption = yield* Effect.serviceOption(IssueService.IssueService);

  const commandId = (tag: string, threadId: ThreadId) =>
    random.uuidV4().pipe(
      Effect.orDie,
      Effect.map((uuid) => CommandId.make(`server:thread-issue-${tag}:${threadId}:${uuid}`)),
    );

  const isLinked = (threadId: ThreadId, key: ThreadIssueKey) =>
    orchestrator
      .getThreadShell(threadId)
      .pipe(
        Effect.map(
          (thread) => thread?.issues?.some((link) => threadIssueKeysEqual(link, key)) === true,
        ),
      );

  const link: ThreadIssueService["Service"]["link"] = Effect.fn("ThreadIssueService.link")(
    function* (input) {
      if (yield* isLinked(input.threadId, input.ref)) return { alreadyLinked: true };
      yield* orchestrator.dispatch({
        type: "thread.issue.link",
        commandId: yield* commandId("link", input.threadId),
        threadId: input.threadId,
        tracker: input.ref.tracker,
        host: input.ref.host,
        scope: input.ref.scope,
        key: input.ref.key,
        projectId: input.ref.projectId,
        url: input.url,
        displayKey: input.displayKey,
        title: input.title,
        source: input.source,
      });
      return { alreadyLinked: false };
    },
  );

  const unlink: ThreadIssueService["Service"]["unlink"] = Effect.fn("ThreadIssueService.unlink")(
    function* (input) {
      if (!(yield* isLinked(input.threadId, input.key))) return { wasLinked: false };
      yield* orchestrator.dispatch({
        type: "thread.issue.unlink",
        commandId: yield* commandId("unlink", input.threadId),
        threadId: input.threadId,
        tracker: input.key.tracker,
        host: input.key.host,
        scope: input.key.scope,
        key: input.key.key,
      });
      return { wasLinked: true };
    },
  );

  const linkedThreads: ThreadIssueService["Service"]["linkedThreads"] = (key) =>
    listLinkedIssueThreads(key).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const autoLinkFromBranch: ThreadIssueService["Service"]["autoLinkFromBranch"] = Effect.fn(
    "ThreadIssueService.autoLinkFromBranch",
  )(function* ({ threadId, projectId, branch }) {
    if (Option.isNone(issuesOption)) return;
    const refs = parseBranchIssueRefs(branch);
    if (refs.allKeys.length === 0) return;

    const thread = yield* orchestrator
      .getThreadShell(threadId)
      .pipe(Effect.orElseSucceed(() => null));
    const existing = thread?.issues ?? [];
    if (existing.some((item) => item.source === "manual")) {
      // Never override a manual link.
      return;
    }

    const listResult = yield* issuesOption.value
      .list({ projectId, state: "all", limit: 50 })
      .pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (!listResult) return;

    const trackerSet = new Set(refs.trackerKeys.map((k) => k.toUpperCase()));
    const numericSet = new Set(refs.numericIds);

    for (const entry of listResult.entries) {
      const normalizedKey = entry.key.replace(/^#/, "").toUpperCase();
      const normalizedDisplay = entry.displayKey.replace(/^#/, "").toUpperCase();
      const matches =
        trackerSet.has(normalizedKey) ||
        trackerSet.has(normalizedDisplay) ||
        numericSet.has(normalizedKey) ||
        numericSet.has(normalizedDisplay);
      if (!matches) continue;

      const ref = {
        projectId: entry.projectId,
        tracker: entry.tracker,
        host: entry.host,
        scope: entry.scope,
        key: entry.key,
      };
      if (existing.some((item) => threadIssueKeysEqual(item, ref))) continue;

      yield* link({
        threadId,
        ref,
        url: entry.url,
        displayKey: entry.displayKey,
        title: entry.title,
        source: "agent",
      }).pipe(Effect.ignore);
    }
  });

  return ThreadIssueService.of({ link, unlink, linkedThreads, autoLinkFromBranch });
});

export const layer = Layer.effect(ThreadIssueService, make);
