import type {
  GitRefName as GitRefNameSchema,
  OrchestrationV2ThreadFamily,
  OrchestrationV2ThreadLinkMetadata,
  OrchestrationV2ThreadTitles,
  ServerConfig,
  ServerConfigStreamEvent,
  ServerLifecycleStreamEvent,
  SkillSummary,
  ThreadId,
  TrimmedNonEmptyString as TrimmedNonEmptyStringSchema,
  VcsBranchStatus,
  VcsListRefsResult,
  VcsRef,
} from "@deckcode/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

type GitRefName = typeof GitRefNameSchema.Type;
type TrimmedNonEmptyString = typeof TrimmedNonEmptyStringSchema.Type;

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import { createVonCommandDispatcher } from "./commands.ts";
import { vonTransportRpcError, vonUnsupportedRpcError } from "./errors.ts";
import type { VonEventBus } from "./events.ts";
import type { VonHttpClient } from "./http.ts";
import { toNonNegativeInt, toTrimmedNonEmpty } from "./projection.ts";
import {
  fetchArchivedShellSnapshot,
  resolveThreadTitles,
  subscribeVonShell,
  type VonProjectCache,
} from "./shell.ts";
import {
  fetchFullThreadDiff,
  fetchNativeChildWork,
  fetchThreadFamily,
  fetchThreadLinkMetadata,
  fetchThreadSnapshot,
  fetchTurnDiff,
  fetchTurnItem,
  fetchWorktreeThreadIds,
  getEmptyOlderSettledThreadsPage,
  searchVonThread,
  searchVonThreads,
  subscribeVonCommandOutput,
  subscribeVonThread,
} from "./thread.ts";

/**
 * Clean extension seam for WS-5 (write adapter) to plug in `dispatchCommand`,
 * `launchThread`, `forceStopThread`, and other write tags without editing `client.ts`.
 */
export interface VonRpcClientHooks {
  readonly dispatchCommand?: WsRpcProtocolClient["orchestration.dispatchCommand"];
  readonly launchThread?: WsRpcProtocolClient["orchestration.launchThread"];
  readonly forceStopThread?: WsRpcProtocolClient["orchestration.forceStopThread"];
}

export interface CreateVonRpcClientOptions {
  readonly http: VonHttpClient;
  readonly eventBus: VonEventBus;
  readonly projectCache: VonProjectCache;
  readonly getServerConfig: () => Promise<ServerConfig>;
  readonly subscribeServerConfig: () => Stream.Stream<ServerConfigStreamEvent, never>;
  readonly hooks?: VonRpcClientHooks | undefined;
}

const unsupported = (tag: string, detail?: string) =>
  Effect.fail(vonUnsupportedRpcError(tag, detail));

const unsupportedStream = (tag: string, detail?: string) =>
  Stream.fail(vonUnsupportedRpcError(tag, detail));

const wrapPromise = <A>(label: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      vonTransportRpcError(error instanceof Error ? error.message : `${label} failed.`, error),
  });

const wrapStreamError = <A>(label: string, stream: Stream.Stream<A, Error>) =>
  stream.pipe(
    Stream.mapError((error) =>
      vonTransportRpcError(error.message || `${label} stream failed.`, error),
    ),
  );

/**
 * Create an exhaustive `WsRpcProtocolClient` (no `Proxy`) backed by Von HTTP + SSE.
 * Unimplemented tags and missing write hooks return `VonUnsupportedError`.
 */
export function createVonRpcClient(options: CreateVonRpcClientOptions): WsRpcProtocolClient {
  const { http, eventBus, projectCache, hooks } = options;
  const defaultHooks = createVonCommandDispatcher({ http, projectCache });
  const resolvedHooks: VonRpcClientHooks = {
    dispatchCommand: hooks?.dispatchCommand ?? defaultHooks.dispatchCommand,
    launchThread: hooks?.launchThread ?? defaultHooks.launchThread,
    forceStopThread: hooks?.forceStopThread ?? defaultHooks.forceStopThread,
  };
  const knownTitles = new Map<string, string>();

  // Keep a lightweight title cache warm from shell snapshots and rename events.
  eventBus.addListener((busItem) => {
    if (busItem.kind !== "event") return;
    if (busItem.event.type === "session.renamed") {
      const id = busItem.event.data.sessionID;
      const title = busItem.event.data.title;
      if (typeof id === "string" && typeof title === "string") {
        knownTitles.set(id, title);
      }
    } else if (busItem.event.type === "session.deleted") {
      const id = busItem.event.data.sessionID;
      if (typeof id === "string") knownTitles.delete(id);
    }
  });

  type VonRpcClientMap = {
    readonly [K in keyof WsRpcProtocolClient]: (
      input: Parameters<WsRpcProtocolClient[K]>[0],
    ) => unknown;
  };
  // Note: Effect's `RpcClient.Client` methods are generic over call-site options
  // (`{ asQueue?: true; discard?: true }`), so each explicit tag handler below is
  // typed against the full 336-tag key union (`keyof WsRpcProtocolClient`) with
  // strict input types and narrowed cleanly at the return boundary.
  const client: VonRpcClientMap = {
    // agentFeedback (drop)
    "agentFeedback.answerRequest": () => unsupported("agentFeedback.answerRequest"),

    // agentSessions (optional / drop)
    "agentSessions.import": () => unsupported("agentSessions.import"),
    "agentSessions.scan": () => unsupported("agentSessions.scan"),

    // assets / attachments (write / WS-5+6)
    "assets.createUrl": () => unsupported("assets.createUrl"),
    "assets.persistChatAttachments": () => unsupported("assets.persistChatAttachments"),
    "attachments.createUploadUrl": () => unsupported("attachments.createUploadUrl"),
    "attachments.delete": () => unsupported("attachments.delete"),

    // chatDocuments (optional / drop)
    "chatDocuments.delete": () => unsupported("chatDocuments.delete"),
    "chatDocuments.list": () => unsupported("chatDocuments.list"),

    // cloud (host-local)
    "cloud.getRelayClientStatus": () => unsupported("cloud.getRelayClientStatus"),
    "cloud.installRelayClient": () => unsupportedStream("cloud.installRelayClient"),

    // connectors (optional / drop)
    "connectors.capabilities": () => unsupported("connectors.capabilities"),
    "connectors.connect": () => unsupported("connectors.connect"),
    "connectors.disconnect": () => unsupported("connectors.disconnect"),
    "connectors.list": () => unsupported("connectors.list"),
    "connectors.poll": () => unsupported("connectors.poll"),
    "connectors.searchCatalog": () => unsupported("connectors.searchCatalog"),
    "connectors.setApiKey": () => unsupported("connectors.setApiKey"),
    "connectors.setPermission": () => unsupported("connectors.setPermission"),

    // device (host-local)
    "device.action": () => unsupported("device.action"),
    "device.close": () => unsupported("device.close"),
    "device.configure": () => unsupported("device.configure"),
    "device.detail": () => unsupported("device.detail"),
    "device.easAccount": () => unsupported("device.easAccount"),
    "device.list": () => unsupported("device.list"),
    "device.open": () => unsupported("device.open"),
    "device.shutdown": () => unsupported("device.shutdown"),
    "device.simlockIdentity": () => unsupported("device.simlockIdentity"),
    "device.testHost": () => unsupported("device.testHost"),

    // filesystem (chat-optional)
    "filesystem.browse": () => unsupported("filesystem.browse"),
    "filesystem.getMetadata": () => unsupported("filesystem.getMetadata"),

    // git (drop)
    "git.draftChanges": () => unsupported("git.draftChanges"),
    "git.draftReleaseNotes": () => unsupported("git.draftReleaseNotes"),
    "git.predictConflicts": () => unsupported("git.predictConflicts"),
    "git.preparePullRequestThread": () => unsupported("git.preparePullRequestThread"),
    "git.resolvePullRequest": () => unsupported("git.resolvePullRequest"),
    "git.runStackedAction": () => unsupportedStream("git.runStackedAction"),

    // guestShare (drop)
    "guestShare.create": () => unsupported("guestShare.create"),

    // imports (drop)
    "imports.preview": () => unsupported("imports.preview"),
    "imports.scan": () => unsupported("imports.scan"),
    "imports.start": () => unsupported("imports.start"),

    // issues / issueTrackers (drop)
    "issues.candidates": () => unsupported("issues.candidates"),
    "issues.comment": () => unsupported("issues.comment"),
    "issues.comments": () => unsupported("issues.comments"),
    "issues.create": () => unsupported("issues.create"),
    "issues.detail": () => unsupported("issues.detail"),
    "issues.linkedThreads": () => unsupported("issues.linkedThreads"),
    "issues.list": () => unsupported("issues.list"),
    "issues.react": () => unsupported("issues.react"),
    "issues.sendToAgent": () => unsupported("issues.sendToAgent"),
    "issues.setState": () => unsupported("issues.setState"),
    "issues.templates": () => unsupported("issues.templates"),
    "issues.update": () => unsupported("issues.update"),
    "issueTrackers.bindProject": () => unsupported("issueTrackers.bindProject"),
    "issueTrackers.connect": () => unsupported("issueTrackers.connect"),
    "issueTrackers.list": () => unsupported("issueTrackers.list"),

    // mcpApps (chat-optional)
    "mcpApps.callTool": () => unsupported("mcpApps.callTool"),
    "mcpApps.readResource": () => unsupported("mcpApps.readResource"),
    "mcpApps.toolInfo": () => unsupported("mcpApps.toolInfo"),
    "mcpApps.updateModelContext": () => unsupported("mcpApps.updateModelContext"),

    // memory (drop)
    "memory.acceptSuggestion": () => unsupported("memory.acceptSuggestion"),
    "memory.deleteFact": () => unsupported("memory.deleteFact"),
    "memory.exportAll": () => unsupported("memory.exportAll"),
    "memory.forgetEverything": () => unsupported("memory.forgetEverything"),
    "memory.getGuidedProfile": () => unsupported("memory.getGuidedProfile"),
    "memory.getProfile": () => unsupported("memory.getProfile"),
    "memory.getSettings": () => unsupported("memory.getSettings"),
    "memory.listFacts": () => unsupported("memory.listFacts"),
    "memory.listSuggestions": () => unsupported("memory.listSuggestions"),
    "memory.pinFact": () => unsupported("memory.pinFact"),
    "memory.rejectSuggestion": () => unsupported("memory.rejectSuggestion"),
    "memory.saveGuidedProfile": () => unsupported("memory.saveGuidedProfile"),
    "memory.setEnabled": () => unsupported("memory.setEnabled"),
    "memory.subscribeSaved": () => unsupportedStream("memory.subscribeSaved"),
    "memory.updateFact": () => unsupported("memory.updateFact"),
    "memory.updateProfile": () => unsupported("memory.updateProfile"),
    "memory.updateSettings": () => unsupported("memory.updateSettings"),

    // orchestration (24 tags — reads implemented here, writes via WS-5 hooks)
    "orchestration.cancelPostTurnTest": () => unsupported("orchestration.cancelPostTurnTest"),
    "orchestration.dispatchCommand": (input) => resolvedHooks.dispatchCommand!(input),
    "orchestration.forceStopThread": (input) => resolvedHooks.forceStopThread!(input),
    "orchestration.getArchivedShellSnapshot": () =>
      wrapPromise("orchestration.getArchivedShellSnapshot", (signal) =>
        fetchArchivedShellSnapshot(http, signal),
      ),
    "orchestration.getFullThreadDiff": (input) =>
      wrapPromise("orchestration.getFullThreadDiff", (signal) =>
        fetchFullThreadDiff(http, input, signal),
      ),
    "orchestration.getNativeChildWork": (input) =>
      wrapPromise("orchestration.getNativeChildWork", (signal) =>
        fetchNativeChildWork(http, input.threadId, signal),
      ),
    "orchestration.getOlderSettledThreads": (input) =>
      Effect.succeed(getEmptyOlderSettledThreadsPage(input)),
    "orchestration.getThreadFamily": (input) =>
      wrapPromise("orchestration.getThreadFamily", (signal) =>
        fetchThreadFamily(http, input.threadId, signal),
      ),
    "orchestration.getThreadLinkMetadata": (input) =>
      wrapPromise("orchestration.getThreadLinkMetadata", async (signal) => {
        const result: Record<ThreadId, OrchestrationV2ThreadLinkMetadata> = {};
        await Promise.all(
          input.threadIds.map(async (threadId) => {
            const meta = await fetchThreadLinkMetadata(http, threadId, signal);
            if (meta !== null) {
              result[threadId] = meta;
            }
          }),
        );
        return result;
      }),
    "orchestration.getThreadProjection": (input) =>
      wrapPromise("orchestration.getThreadProjection", async (signal) => {
        const bundle = await fetchThreadSnapshot(http, input.threadId, signal);
        return bundle.projection;
      }),
    "orchestration.getThreadTitles": (input) =>
      wrapPromise("orchestration.getThreadTitles", async (signal) => {
        const titles = await resolveThreadTitles(http, input.threadIds, knownTitles, signal);
        for (const [id, title] of Object.entries(titles)) {
          knownTitles.set(id, title);
        }
        return titles as typeof OrchestrationV2ThreadTitles.Type;
      }),
    "orchestration.getTurnDiff": (input) =>
      wrapPromise("orchestration.getTurnDiff", (signal) => fetchTurnDiff(http, input, signal)),
    "orchestration.getTurnItem": (input) =>
      wrapPromise("orchestration.getTurnItem", (signal) =>
        fetchTurnItem(http, input.threadId, input.itemId, signal),
      ),
    "orchestration.getWorkflowScript": () => unsupported("orchestration.getWorkflowScript"),
    "orchestration.getWorktreeThreadIds": (input) =>
      wrapPromise("orchestration.getWorktreeThreadIds", (signal) =>
        fetchWorktreeThreadIds(http, input.worktreePath, signal),
      ),
    "orchestration.launchThread": (input) => resolvedHooks.launchThread!(input),
    "orchestration.searchThread": (input) =>
      wrapPromise("orchestration.searchThread", (signal) => searchVonThread(http, input, signal)),
    "orchestration.searchThreads": (input) =>
      wrapPromise("orchestration.searchThreads", (signal) => searchVonThreads(http, input, signal)),
    "orchestration.searchThreadStream": () => unsupportedStream("orchestration.searchThreadStream"),
    "orchestration.stopWorkflow": () => unsupported("orchestration.stopWorkflow"),
    "orchestration.subscribeCommandOutput": (input) =>
      wrapStreamError(
        "orchestration.subscribeCommandOutput",
        subscribeVonCommandOutput({
          http,
          eventBus,
          threadId: input.threadId,
          itemId: input.itemId,
        }),
      ),
    "orchestration.subscribePromptSuggestion": () =>
      unsupportedStream(
        "orchestration.subscribePromptSuggestion",
        "The Von service does not support prompt suggestions.",
      ),
    "orchestration.subscribeShell": () =>
      wrapStreamError(
        "orchestration.subscribeShell",
        subscribeVonShell({
          http,
          eventBus,
          projectCache,
        }),
      ),
    "orchestration.subscribeThread": (input) =>
      wrapStreamError(
        "orchestration.subscribeThread",
        subscribeVonThread({
          http,
          eventBus,
          threadId: input.threadId,
          afterSequence: input.afterSequence,
        }),
      ),

    // peerLinks (drop)
    "peerLinks.answerRequest": () => unsupported("peerLinks.answerRequest"),
    "peerLinks.link": () => unsupported("peerLinks.link"),
    "peerLinks.list": () => unsupported("peerLinks.list"),
    "peerLinks.names": () => unsupported("peerLinks.names"),
    "peerLinks.pairClient": () => unsupported("peerLinks.pairClient"),
    "peerLinks.pairLink": () => unsupported("peerLinks.pairLink"),
    "peerLinks.subscribeThread": () => unsupportedStream("peerLinks.subscribeThread"),
    "peerLinks.threadHistoryPage": () => unsupported("peerLinks.threadHistoryPage"),
    "peerLinks.threadItem": () => unsupported("peerLinks.threadItem"),
    "peerLinks.unlink": () => unsupported("peerLinks.unlink"),

    // preview (host-local)
    "preview.adjust": () => unsupported("preview.adjust"),
    "preview.clearProfile": () => unsupported("preview.clearProfile"),
    "preview.close": () => unsupported("preview.close"),
    "preview.list": () => unsupported("preview.list"),
    "preview.open": () => unsupported("preview.open"),
    "preview.reportProfiles": () => unsupported("preview.reportProfiles"),
    "preview.reportStatus": () => unsupported("preview.reportStatus"),
    "preview.resize": () => unsupported("preview.resize"),
    "preview.stopLocalServer": () => unsupported("preview.stopLocalServer"),

    // projectClone (drop)
    "projectClone.cancel": () => unsupported("projectClone.cancel"),
    "projectClone.retry": () => unsupported("projectClone.retry"),
    "projectClone.start": () => unsupported("projectClone.start"),

    // projects (writes deferred to WS-5/6; reads mapped where applicable)
    "projects.checkHealth": () => unsupported("projects.checkHealth"),
    "projects.createFromThread": () => unsupported("projects.createFromThread"),
    "projects.createNew": () => unsupported("projects.createNew"),
    "projects.createNotebook": () => unsupported("projects.createNotebook"),
    "projects.ensureDefaultChat": () => unsupported("projects.ensureDefaultChat"),
    "projects.ensureScratch": () => unsupported("projects.ensureScratch"),
    "projects.listEntries": () => unsupported("projects.listEntries"),
    "projects.listIgnoredFiles": () => unsupported("projects.listIgnoredFiles"),
    "projects.mutate": () => unsupported("projects.mutate"),
    "projects.readFile": () => unsupported("projects.readFile"),
    "projects.searchContents": () => unsupported("projects.searchContents"),
    "projects.searchEntries": () => unsupported("projects.searchEntries"),
    "projects.writeFile": () => unsupported("projects.writeFile"),

    // projectUnderstanding (drop)
    "projectUnderstanding.getStatus": () => unsupported("projectUnderstanding.getStatus"),
    "projectUnderstanding.query": () => unsupported("projectUnderstanding.query"),
    "projectUnderstanding.rebuild": () => unsupported("projectUnderstanding.rebuild"),
    "projectUnderstanding.setPaused": () => unsupported("projectUnderstanding.setPaused"),

    // provider (chat-optional / drop)
    "provider.auth.cancel": () => unsupported("provider.auth.cancel"),
    "provider.auth.complete": () => unsupported("provider.auth.complete"),
    "provider.auth.logout": () => unsupported("provider.auth.logout"),
    "provider.auth.removeMethod": () => unsupported("provider.auth.removeMethod"),
    "provider.auth.respond": () => unsupported("provider.auth.respond"),
    "provider.auth.start": () => unsupported("provider.auth.start"),
    "provider.auth.subscribe": () => unsupportedStream("provider.auth.subscribe"),
    "provider.chatgpt.handoff.subscribe": () =>
      unsupportedStream("provider.chatgpt.handoff.subscribe"),
    "provider.chatgpt.import-profile": () => unsupported("provider.chatgpt.import-profile"),
    "provider.chatgpt.reconnect-profile": () => unsupported("provider.chatgpt.reconnect-profile"),
    "provider.consumeResetCredit": () => unsupported("provider.consumeResetCredit"),
    "provider.detectLocal": () => unsupported("provider.detectLocal"),
    "provider.install.cancel": () => unsupported("provider.install.cancel"),
    "provider.install.remove": () => unsupported("provider.install.remove"),
    "provider.install.start": () => unsupported("provider.install.start"),
    "provider.install.subscribe": () => unsupportedStream("provider.install.subscribe"),
    "provider.mcpSignIn.complete": () => unsupported("provider.mcpSignIn.complete"),
    "provider.mcpSignIn.start": () => unsupported("provider.mcpSignIn.start"),
    "provider.uploadFeedback": () => unsupported("provider.uploadFeedback"),

    // pullRequests (drop)
    "pullRequests.activity": () => unsupported("pullRequests.activity"),
    "pullRequests.changeBreakdown": () => unsupported("pullRequests.changeBreakdown"),
    "pullRequests.checks": () => unsupported("pullRequests.checks"),
    "pullRequests.comment": () => unsupported("pullRequests.comment"),
    "pullRequests.detail": () => unsupported("pullRequests.detail"),
    "pullRequests.diffFileContents": () => unsupported("pullRequests.diffFileContents"),
    "pullRequests.filesViewed": () => unsupported("pullRequests.filesViewed"),
    "pullRequests.filterOptions": () => unsupported("pullRequests.filterOptions"),
    "pullRequests.generateReviewGuide": () => unsupported("pullRequests.generateReviewGuide"),
    "pullRequests.invalidate": () => unsupported("pullRequests.invalidate"),
    "pullRequests.labelCandidates": () => unsupported("pullRequests.labelCandidates"),
    "pullRequests.linkedThreads": () => unsupported("pullRequests.linkedThreads"),
    "pullRequests.list": () => unsupported("pullRequests.list"),
    "pullRequests.listStats": () => unsupported("pullRequests.listStats"),
    "pullRequests.preview": () => unsupported("pullRequests.preview"),
    "pullRequests.replyToThread": () => unsupported("pullRequests.replyToThread"),
    "pullRequests.reportState": () => unsupported("pullRequests.reportState"),
    "pullRequests.requestReviewers": () => unsupported("pullRequests.requestReviewers"),
    "pullRequests.reviewerCandidates": () => unsupported("pullRequests.reviewerCandidates"),
    "pullRequests.reviewGuide": () => unsupported("pullRequests.reviewGuide"),
    "pullRequests.routing": () => unsupported("pullRequests.routing"),
    "pullRequests.routingIdentity": () => unsupported("pullRequests.routingIdentity"),
    "pullRequests.runAction": () => unsupported("pullRequests.runAction"),
    "pullRequests.setFilesViewed": () => unsupported("pullRequests.setFilesViewed"),
    "pullRequests.setLabels": () => unsupported("pullRequests.setLabels"),
    "pullRequests.setReaction": () => unsupported("pullRequests.setReaction"),
    "pullRequests.setThreadResolution": () => unsupported("pullRequests.setThreadResolution"),
    "pullRequests.stack": () => unsupported("pullRequests.stack"),
    "pullRequests.submitReview": () => unsupported("pullRequests.submitReview"),
    "pullRequests.subscribeLinkedThreadRefreshes": () =>
      unsupportedStream("pullRequests.subscribeLinkedThreadRefreshes"),
    "pullRequests.subscribeRefreshes": () => unsupportedStream("pullRequests.subscribeRefreshes"),
    "pullRequests.summary": () => unsupported("pullRequests.summary"),
    "pullRequests.threadComments": () => unsupported("pullRequests.threadComments"),
    "pullRequests.update": () => unsupported("pullRequests.update"),
    "pullRequests.updateComment": () => unsupported("pullRequests.updateComment"),

    // research (drop)
    "research.buildPlan": () => unsupported("research.buildPlan"),
    "research.execute": () => unsupported("research.execute"),
    "research.getSearchConfig": () => unsupported("research.getSearchConfig"),
    "research.saveReport": () => unsupported("research.saveReport"),
    "research.setSearchConfig": () => unsupported("research.setSearchConfig"),
    "research.testSearchProvider": () => unsupported("research.testSearchProvider"),

    // review (chat-optional)
    "review.getBranchCommits": () => unsupported("review.getBranchCommits"),
    "review.getDiffFileContents": () => unsupported("review.getDiffFileContents"),
    "review.getDiffPreview": () => unsupported("review.getDiffPreview"),

    // reviewInbox (drop)
    "reviewInbox.approve": () => unsupported("reviewInbox.approve"),
    "reviewInbox.discard": () => unsupported("reviewInbox.discard"),
    "reviewInbox.list": () => unsupported("reviewInbox.list"),
    "reviewInbox.merge": () => unsupported("reviewInbox.merge"),
    "reviewInbox.requestFix": () => unsupported("reviewInbox.requestFix"),

    // safety (drop)
    "safety.clearRecords": () => unsupported("safety.clearRecords"),
    "safety.getState": () => unsupported("safety.getState"),
    "safety.setSafeBox": () => unsupported("safety.setSafeBox"),

    // scheduledTasks (chat-optional / drop)
    "scheduledTasks.delete": () => unsupported("scheduledTasks.delete"),
    "scheduledTasks.getWebhookDelivery": () => unsupported("scheduledTasks.getWebhookDelivery"),
    "scheduledTasks.listWebhookDeliveries": () =>
      unsupported("scheduledTasks.listWebhookDeliveries"),
    "scheduledTasks.rotateWebhookToken": () => unsupported("scheduledTasks.rotateWebhookToken"),
    "scheduledTasks.runNow": () => unsupported("scheduledTasks.runNow"),
    "scheduledTasks.setEnabled": () => unsupported("scheduledTasks.setEnabled"),
    "scheduledTasks.subscribe": () => unsupportedStream("scheduledTasks.subscribe"),
    "scheduledTasks.upsert": () => unsupported("scheduledTasks.upsert"),

    // secrets (chat-optional)
    "secrets.answerRequest": () => unsupported("secrets.answerRequest"),

    // server (probe & getConfig implemented; rest host-local / drop / optional)
    "server.acceptAcpRegistryUrlAuth": () => unsupported("server.acceptAcpRegistryUrlAuth"),
    "server.checkOtlpEndpoint": () => unsupported("server.checkOtlpEndpoint"),
    "server.checkSecretSource": () => unsupported("server.checkSecretSource"),
    "server.commitDesktopUpdate": () => unsupported("server.commitDesktopUpdate"),
    "server.deleteAcpRegistrySession": () => unsupported("server.deleteAcpRegistrySession"),
    "server.disableAcpRegistryProvider": () => unsupported("server.disableAcpRegistryProvider"),
    "server.discoverSourceControl": () => unsupported("server.discoverSourceControl"),
    "server.getConfig": () => wrapPromise("server.getConfig", () => options.getServerConfig()),
    "server.getDatabaseStorage": () => unsupportedStream("server.getDatabaseStorage"),
    "server.getHostResources": () => unsupported("server.getHostResources"),
    "server.getNpmRelease": () => unsupported("server.getNpmRelease"),
    "server.getProcessDiagnostics": () => unsupported("server.getProcessDiagnostics"),
    "server.getProcessResourceHistory": () => unsupported("server.getProcessResourceHistory"),
    "server.getProviderRuntimeModeLimits": () => unsupported("server.getProviderRuntimeModeLimits"),
    "server.getResourceTelemetryHistory": () => unsupported("server.getResourceTelemetryHistory"),
    "server.getSettings": () => unsupported("server.getSettings"),
    "server.getStorageCleanupReport": () => unsupportedStream("server.getStorageCleanupReport"),
    "server.getTraceDiagnostics": () => unsupported("server.getTraceDiagnostics"),
    "server.getUsageSummary": () => unsupported("server.getUsageSummary"),
    "server.importAcpRegistrySession": () => unsupported("server.importAcpRegistrySession"),
    "server.listAcpRegistryProviders": () => unsupported("server.listAcpRegistryProviders"),
    "server.listAcpRegistrySessions": () => unsupported("server.listAcpRegistrySessions"),
    "server.listTextGeneratorModels": () => unsupported("server.listTextGeneratorModels"),
    "server.logoutAcpRegistry": () => unsupported("server.logoutAcpRegistry"),
    "server.prepareAcpRegistryAgent": () => unsupported("server.prepareAcpRegistryAgent"),
    "server.prepareTriage": () => unsupported("server.prepareTriage"),
    "server.probe": () =>
      wrapPromise("server.probe", async (signal) => {
        await http.getServerInfo(signal);
        return {
          serverTime: DateTime.formatIso(DateTime.nowUnsafe()) as NonNullable<
            ServerConfig["serverTime"]
          >,
        };
      }),
    "server.reclaimDatabaseSpace": () => unsupported("server.reclaimDatabaseSpace"),
    "server.refreshProviders": () =>
      wrapPromise("server.refreshProviders", async () => {
        const config = await options.getServerConfig();
        return { providers: config.providers };
      }),
    "server.refreshUsageRates": () => unsupported("server.refreshUsageRates"),
    "server.removeKeybinding": () => unsupported("server.removeKeybinding"),
    "server.reportClientActivity": () => unsupported("server.reportClientActivity"),
    "server.retryResourceTelemetry": () => unsupported("server.retryResourceTelemetry"),
    "server.runStorageCleanup": () => unsupported("server.runStorageCleanup"),
    "server.searchAcpRegistry": () => unsupported("server.searchAcpRegistry"),
    "server.setAcpRegistryProvider": () => unsupported("server.setAcpRegistryProvider"),
    "server.signalProcess": () => unsupported("server.signalProcess"),
    "server.uninstallAcpRegistryManagedBinary": () =>
      unsupported("server.uninstallAcpRegistryManagedBinary"),
    "server.updateProvider": () => unsupported("server.updateProvider"),
    "server.updateServer": () => unsupported("server.updateServer"),
    "server.updateServerWithProgress": () => unsupportedStream("server.updateServerWithProgress"),
    "server.updateSettings": () => unsupported("server.updateSettings"),
    "server.upsertKeybinding": () => unsupported("server.upsertKeybinding"),

    // shell (host-local)
    "shell.openInEditor": () => unsupported("shell.openInEditor"),

    // skills (`skills.list` implemented)
    "skills.create": () => unsupported("skills.create"),
    "skills.delete": () => unsupported("skills.delete"),
    "skills.import": () => unsupported("skills.import"),
    "skills.list": (input) =>
      wrapPromise("skills.list", async (signal) => {
        const list = await http.listSkills(input.projectPath, signal);
        const skills: ReadonlyArray<SkillSummary> = list.map((skill) => ({
          id: toTrimmedNonEmpty(skill.id, skill.name),
          name: toTrimmedNonEmpty(skill.name, skill.id),
          description: skill.description ?? "",
          scope:
            skill.scope === "project"
              ? "project"
              : skill.scope === "builtin"
                ? "builtin"
                : "global",
          source: skill.scope === "builtin" ? "builtin" : "custom",
          enabled: true,
          directory: toTrimmedNonEmpty(skill.path ?? "/", "/"),
          skillFilePath: toTrimmedNonEmpty(skill.path ?? "/SKILL.md", "/SKILL.md"),
          hasScripts: false,
          sourceUrl: null,
          updatedAt: DateTime.formatIso(DateTime.nowUnsafe()),
        }));
        return { skills };
      }),
    "skills.marketplaceList": () => unsupported("skills.marketplaceList"),
    "skills.read": () => unsupported("skills.read"),
    "skills.scanPreview": () => unsupported("skills.scanPreview"),
    "skills.toggle": () => unsupported("skills.toggle"),
    "skills.update": () => unsupported("skills.update"),

    // sourceControl (drop)
    "sourceControl.appAccess": () => unsupported("sourceControl.appAccess"),
    "sourceControl.cloneRepository": () => unsupported("sourceControl.cloneRepository"),
    "sourceControl.lookupRepository": () => unsupported("sourceControl.lookupRepository"),
    "sourceControl.publishRepository": () => unsupported("sourceControl.publishRepository"),
    "sourceControl.signInCancel": () => unsupported("sourceControl.signInCancel"),
    "sourceControl.signInStart": () => unsupported("sourceControl.signInStart"),
    "sourceControl.signInWait": () => unsupported("sourceControl.signInWait"),
    "sourceControl.star": () => unsupported("sourceControl.star"),
    "sourceControl.starred": () => unsupported("sourceControl.starred"),

    // Top-level subscriptions
    subscribeAuthAccess: () => unsupportedStream("subscribeAuthAccess"),
    subscribeDeviceState: () => unsupportedStream("subscribeDeviceState"),
    subscribeDiscoveredLocalServers: () => unsupportedStream("subscribeDiscoveredLocalServers"),
    subscribePreviewEvents: () => unsupportedStream("subscribePreviewEvents"),
    subscribeProjectClones: () => unsupportedStream("subscribeProjectClones"),
    subscribeResourceTelemetry: () => unsupportedStream("subscribeResourceTelemetry"),
    subscribeServerConfig: () => options.subscribeServerConfig(),
    subscribeServerLifecycle: () =>
      Stream.fromEffect(
        wrapPromise("subscribeServerLifecycle", async () => {
          const config = await options.getServerConfig();
          return {
            version: 1 as const,
            sequence: toNonNegativeInt(1),
            type: "ready" as const,
            payload: { at: DateTime.formatIso(DateTime.nowUnsafe()) },
          } as unknown as ServerLifecycleStreamEvent & { readonly _cfg?: typeof config };
        }),
      ),
    subscribeTerminalMetadata: () => unsupportedStream("subscribeTerminalMetadata"),
    subscribeVcsBranch: () => unsupportedStream("subscribeVcsBranch"),
    subscribeVcsStatus: () => unsupportedStream("subscribeVcsStatus"),
    subscribeWorktreeSetup: () => unsupportedStream("subscribeWorktreeSetup"),

    // supabaseAuth (host-local)
    "supabaseAuth.getSession": () => unsupported("supabaseAuth.getSession"),
    "supabaseAuth.saveOnboarding": () => unsupported("supabaseAuth.saveOnboarding"),
    "supabaseAuth.sendEmailOtp": () => unsupported("supabaseAuth.sendEmailOtp"),
    "supabaseAuth.setPassword": () => unsupported("supabaseAuth.setPassword"),
    "supabaseAuth.signInPassword": () => unsupported("supabaseAuth.signInPassword"),
    "supabaseAuth.signOut": () => unsupported("supabaseAuth.signOut"),
    "supabaseAuth.signUp": () => unsupported("supabaseAuth.signUp"),
    "supabaseAuth.startGoogleOAuth": () => unsupported("supabaseAuth.startGoogleOAuth"),
    "supabaseAuth.verifyEmailOtp": () => unsupported("supabaseAuth.verifyEmailOtp"),

    // terminal (chat-optional)
    "terminal.attach": () => unsupportedStream("terminal.attach"),
    "terminal.clear": () => unsupported("terminal.clear"),
    "terminal.close": () => unsupported("terminal.close"),
    "terminal.observe": () => unsupportedStream("terminal.observe"),
    "terminal.open": () => unsupported("terminal.open"),
    "terminal.resize": () => unsupported("terminal.resize"),
    "terminal.write": () => unsupported("terminal.write"),

    // vcs (read endpoints implemented)
    "vcs.createRef": () => unsupported("vcs.createRef"),
    "vcs.createWorktree": () => unsupported("vcs.createWorktree"),
    "vcs.init": () => unsupported("vcs.init"),
    "vcs.listRefs": (input) =>
      wrapPromise("vcs.listRefs", async (signal): Promise<VcsListRefsResult> => {
        const branches = await http.listVcsBranches({
          directory: input.cwd,
          search: input.query,
          limit: input.limit,
          signal,
        });
        const refs: ReadonlyArray<VcsRef> = branches.map((b) => ({
          name: b.name as GitRefName,
          ...(b.isRemote !== undefined ? { isRemote: b.isRemote } : {}),
          ...(b.remoteName !== undefined ? { remoteName: b.remoteName as GitRefName } : {}),
          ...(b.upstreamRef !== undefined ? { upstreamRef: b.upstreamRef as GitRefName } : {}),
          current: b.current === true,
          isDefault: b.isDefault === true,
          worktreePath: b.worktreePath ? (b.worktreePath as TrimmedNonEmptyString) : null,
        }));
        return {
          refs,
          isRepo: true,
          hasPrimaryRemote: refs.some((ref) => ref.isRemote === true),
          nextCursor: null,
          totalCount: toNonNegativeInt(refs.length),
        };
      }),
    "vcs.pull": () => unsupported("vcs.pull"),
    "vcs.refreshBranch": (input) =>
      wrapPromise("vcs.refreshBranch", async (signal): Promise<VcsBranchStatus> => {
        const info = await http.getVcsInfo(input.cwd, signal);
        return {
          refName: typeof info.branch === "string" ? info.branch : null,
          isRepo: info.isRepo !== false,
        };
      }),
    "vcs.refreshStatus": () => unsupported("vcs.refreshStatus"),
    "vcs.removeWorktree": () => unsupported("vcs.removeWorktree"),
    "vcs.switchRef": () => unsupported("vcs.switchRef"),

    // workflows (drop)
    "workflows.about": () => unsupported("workflows.about"),
    "workflows.answer": () => unsupported("workflows.answer"),
    "workflows.cancel": () => unsupported("workflows.cancel"),
    "workflows.counts": () => unsupportedStream("workflows.counts"),
    "workflows.deleteDefinition": () => unsupported("workflows.deleteDefinition"),
    "workflows.get": () => unsupported("workflows.get"),
    "workflows.getDefinition": () => unsupported("workflows.getDefinition"),
    "workflows.resume": () => unsupported("workflows.resume"),
    "workflows.saveDefinition": () => unsupported("workflows.saveDefinition"),
    "workflows.subscribe": () => unsupportedStream("workflows.subscribe"),

    // workspace (drop)
    "workspace.addTaskFolderRepository": () => unsupported("workspace.addTaskFolderRepository"),
    "workspace.approveLayoutCommands": () => unsupported("workspace.approveLayoutCommands"),
    "workspace.layoutCommands": () => unsupported("workspace.layoutCommands"),
    "workspace.listFolders": () => unsupported("workspace.listFolders"),
    "workspace.scanFolders": () => unsupported("workspace.scanFolders"),
    "workspace.taskFolder": () => unsupported("workspace.taskFolder"),

    // worktreeSetup (chat-optional)
    "worktreeSetup.cancel": () => unsupported("worktreeSetup.cancel"),
  };

  return client as unknown as WsRpcProtocolClient;
}

export type { OrchestrationV2ThreadFamily, ThreadId };
