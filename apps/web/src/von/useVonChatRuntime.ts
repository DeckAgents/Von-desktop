import {
  acquireSharedVonRpcSession,
  classifyVonHostError,
  isVonEnvironmentId,
  missingVonBridgeState,
  replyVonPermission,
  toVonConnectionRegistration,
  type VonHostCompatibilityState,
  type VonInboxItem,
  type VonIntegrationAttemptStatus,
  type VonIntegrationInfo,
  type VonIntegrationOAuthAttempt,
  type VonPermissionRequest,
  type VonRpcSessionHandle,
} from "@deckcode/client-runtime/von";
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadLaunchInput,
  OrchestrationV2ThreadLaunchResult,
  ProviderApprovalDecision,
  ServerProvider,
  VonServiceRegistrationDto,
} from "@deckcode/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { useEffect, useSyncExternalStore } from "react";

import { setVonPlatformRegistration } from "~/connection/platform";

export interface VonChatRuntimeState {
  readonly enabled: boolean;
  readonly hostState: VonHostCompatibilityState;
  readonly session: VonRpcSessionHandle | null;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
}

const DISABLED_STATE: VonChatRuntimeState = {
  enabled: false,
  hostState: { status: "idle" },
  session: null,
  providerStatuses: [],
};

let runtimeState: VonChatRuntimeState = DISABLED_STATE;
let activeScope: Scope.Closeable | null = null;
let connectGeneration = 0;
let subscriberCount = 0;
let globalSyncStarted = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setRuntimeState(next: VonChatRuntimeState): void {
  runtimeState = next;
  setVonPlatformRegistration(
    next.hostState.status === "ready" ? next.hostState.registration : null,
  );
  emit();
}

function closeActiveSession(): void {
  connectGeneration += 1;
  setVonPlatformRegistration(null);
  const scope = activeScope;
  activeScope = null;
  if (scope !== null) {
    void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
  }
}

async function ensureAndConnect(): Promise<void> {
  closeActiveSession();
  const generation = connectGeneration;
  setRuntimeState({
    enabled: true,
    hostState: { status: "connecting" },
    session: null,
    providerStatuses: [],
  });

  const ensureFn = window.desktopBridge?.ensureVonServiceRegistration;
  if (ensureFn === undefined) {
    if (generation === connectGeneration) {
      setRuntimeState({
        enabled: true,
        hostState: missingVonBridgeState(),
        session: null,
        providerStatuses: [],
      });
    }
    return;
  }

  let dto: VonServiceRegistrationDto;
  try {
    dto = await ensureFn();
  } catch (error) {
    if (generation === connectGeneration) {
      setRuntimeState({
        enabled: true,
        hostState: classifyVonHostError(error),
        session: null,
        providerStatuses: [],
      });
    }
    return;
  }

  if (generation !== connectGeneration) return;

  const registration = toVonConnectionRegistration(dto);
  const scope = Scope.makeUnsafe();
  const sessionExit = await Effect.runPromiseExit(
    acquireSharedVonRpcSession(registration).pipe(Scope.provide(scope)),
  );

  if (Exit.isFailure(sessionExit)) {
    void Effect.runPromise(Scope.close(scope, sessionExit)).catch(() => undefined);
    if (generation === connectGeneration) {
      setRuntimeState({
        enabled: true,
        hostState: classifyVonHostError(Cause.squash(sessionExit.cause), {
          requiredChannel: registration.channel,
        }),
        session: null,
        providerStatuses: [],
      });
    }
    return;
  }

  const session = sessionExit.value;
  if (generation !== connectGeneration) {
    void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
    return;
  }

  const configExit = await Effect.runPromiseExit(session.initialConfig);
  const providerStatuses = Exit.isSuccess(configExit) ? configExit.value.providers : [];

  if (generation !== connectGeneration) {
    void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
    return;
  }

  activeScope = scope;
  setRuntimeState({
    enabled: true,
    hostState: { status: "ready", registration },
    session,
    providerStatuses,
  });

  // Keep provider/model statuses live as Von CLI emits provider.updated / model.updated.
  void Effect.runPromise(
    session.subscribeServerConfig().pipe(
      Stream.runForEach((event) =>
        Effect.sync(() => {
          if (generation !== connectGeneration || activeScope !== scope) return;
          if (event.type !== "snapshot") return;
          setRuntimeState({
            ...runtimeState,
            providerStatuses: event.config.providers,
          });
        }),
      ),
      Scope.provide(scope),
    ),
  ).catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  subscriberCount += 1;
  return () => {
    listeners.delete(listener);
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0 && !globalSyncStarted && runtimeState.enabled) {
      closeActiveSession();
      runtimeState = DISABLED_STATE;
    }
  };
}

function syncFromSettings(): void {
  if (!runtimeState.enabled || runtimeState.hostState.status === "idle") {
    void ensureAndConnect();
  }
}

/**
 * Starts and maintains the managed Von CLI platform registration so
 * `von:<channel>` appears in the environment catalog/sidebar on startup,
 * even before a `ChatView` mounts.
 */
export function startVonChatRuntimeSync(): () => void {
  if (globalSyncStarted) return () => undefined;
  globalSyncStarted = true;
  syncFromSettings();
  return () => {
    globalSyncStarted = false;
    if (subscriberCount === 0 && runtimeState.enabled) {
      closeActiveSession();
      runtimeState = DISABLED_STATE;
    }
  };
}

function getSnapshot(): VonChatRuntimeState {
  return runtimeState;
}

export function retryVonChatConnection(): void {
  if (!runtimeState.enabled) return;
  void ensureAndConnect();
}

export function getVonChatRuntimeSnapshot(): VonChatRuntimeState {
  return runtimeState;
}

/**
 * Route a thread creation / launch through the connected Von CLI session.
 * Rejects instead of falling back to the local desktop engine when unavailable.
 */
export async function launchThreadOnVon(
  input: OrchestrationV2ThreadLaunchInput,
  options?: { readonly projectDirectory?: string | null },
): Promise<OrchestrationV2ThreadLaunchResult> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error(
      runtimeState.hostState.status === "incompatible" ||
        runtimeState.hostState.status === "missing" ||
        runtimeState.hostState.status === "error"
        ? runtimeState.hostState.message
        : "Von CLI service is not connected yet.",
    );
  }
  const projectDirectory = options?.projectDirectory?.trim();
  const launchInput: OrchestrationV2ThreadLaunchInput =
    input.workspaceStrategy.type === "root" && projectDirectory
      ? {
          ...input,
          workspaceStrategy: {
            type: "existing_worktree",
            worktreePath: projectDirectory,
          },
        }
      : input;
  // oxlint-disable-next-line deckcode/no-rpc-permission-bypass -- Routes through the dedicated Von CLI RPC session handle.
  return Effect.runPromise(session.client["orchestration.launchThread"](launchInput));
}

export async function dispatchVonCommand(command: OrchestrationV2Command): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  // oxlint-disable-next-line deckcode/no-rpc-permission-bypass -- Routes through the dedicated Von CLI RPC session handle.
  await Effect.runPromise(session.client["orchestration.dispatchCommand"](command));
}

export async function respondToVonApproval(input: {
  readonly sessionID: string;
  readonly requestID: string;
  readonly decision: ProviderApprovalDecision;
  readonly message?: string | undefined;
}): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await replyVonPermission(session.http, input);
}

export async function listVonPermissions(
  sessionID: string,
): Promise<ReadonlyArray<VonPermissionRequest>> {
  const session = runtimeState.session;
  if (session === null) return [];
  return session.http.getSessionPermissions(sessionID);
}

export async function listVonInbox(sessionID: string): Promise<ReadonlyArray<VonInboxItem>> {
  const session = runtimeState.session;
  if (session === null) return [];
  return session.http.getSessionInbox(sessionID);
}

export async function promoteVonInboxItem(sessionID: string, inboxID: string): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.updateInboxItem(sessionID, inboxID, { delivery: "steer" });
}

export async function cancelVonInboxItem(sessionID: string, inboxID: string): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.cancelInboxItem(sessionID, inboxID);
}

export async function listVonIntegrations(
  directory?: string,
): Promise<ReadonlyArray<VonIntegrationInfo>> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  return session.http.listIntegrations(directory);
}

export async function connectVonIntegrationKey(
  integrationID: string,
  input: { readonly key: string; readonly label?: string | undefined },
  directory?: string,
): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.connectIntegrationKey(integrationID, input, directory);
}

export async function startVonIntegrationOAuth(
  integrationID: string,
  input: { readonly methodID: string; readonly label?: string | undefined },
  directory?: string,
): Promise<VonIntegrationOAuthAttempt> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  return session.http.startIntegrationOAuth(integrationID, input, directory);
}

export async function getVonIntegrationOAuthStatus(
  integrationID: string,
  attemptID: string,
  directory?: string,
): Promise<VonIntegrationAttemptStatus> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  return session.http.getIntegrationOAuthStatus(integrationID, attemptID, directory);
}

export async function completeVonIntegrationOAuth(
  integrationID: string,
  attemptID: string,
  code: string,
  directory?: string,
): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.completeIntegrationOAuth(integrationID, attemptID, code, directory);
}

export async function cancelVonIntegrationOAuth(
  integrationID: string,
  attemptID: string,
  directory?: string,
): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.cancelIntegrationOAuth(integrationID, attemptID, directory);
}

export async function disconnectVonCredential(credentialID: string): Promise<void> {
  const session = runtimeState.session;
  if (session === null) {
    throw new Error("Von CLI service is not connected.");
  }
  await session.http.deleteCredential(credentialID);
}

export function shouldRouteEnvironmentToVon(
  _runChatsOnVonCli: boolean,
  environmentId: string,
): boolean {
  return isVonEnvironmentId(environmentId);
}

/**
 * Connects to the local managed `von serve --service` daemon.
 * Chats always run on the Von CLI service.
 */
export function useVonChatRuntime(): VonChatRuntimeState & { readonly retry: () => void } {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => DISABLED_STATE);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- connects to the managed local Von CLI service daemon on mount when not yet started
  useEffect(() => {
    if (!runtimeState.enabled || runtimeState.hostState.status === "idle") {
      void ensureAndConnect();
    }
  }, []);

  return {
    ...state,
    enabled: true,
    retry: retryVonChatConnection,
  };
}
