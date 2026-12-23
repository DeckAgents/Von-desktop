import { vonConnectionAuthHeader, type VonConnectionRegistration } from "../connection/catalog.ts";
import { VonHttpError } from "./errors.ts";
import type {
  VonAgentInfo,
  VonCommandInfo,
  VonConfigEntry,
  VonCredentialEntry,
  VonCursorPage,
  VonFileDiff,
  VonFormInfo,
  VonInboxItem,
  VonIntegrationAttemptStatus,
  VonIntegrationInfo,
  VonIntegrationOAuthAttempt,
  VonJobInfo,
  VonModelInfo,
  VonPermissionRequest,
  VonProjectInfo,
  VonProviderInfo,
  VonServerInfo,
  VonSessionActiveMap,
  VonSessionInfo,
  VonSessionMessage,
  VonSessionRevert,
  VonSessionSearchOutput,
  VonShellOutput,
  VonSkillInfo,
  VonVcsBranch,
  VonVcsInfo,
  VonVcsStatusEntry,
} from "./types.ts";

/**
 * Exact wire shape for `Model.Ref` in `D:\Von CLI\packages\schema\src\model.ts`.
 */
export interface VonModelRefInput {
  readonly id: string;
  readonly providerID: string;
  readonly variant?: string | undefined;
}

export type VonInboxDelivery = "steer" | "queue";

export interface VonPromptFileInput {
  readonly uri: string;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
}

export interface VonCreateSessionInput {
  readonly id?: string | undefined;
  readonly parentID?: string | undefined;
  readonly title?: string | undefined;
  readonly agent?: string | undefined;
  readonly model?: VonModelRefInput | undefined;
  readonly location?:
    | {
        readonly directory: string;
        readonly workspaceID?: string | undefined;
      }
    | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
}

export interface VonUpdateSessionInput {
  readonly title?: string | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly archived?: boolean | undefined;
}

export interface VonSendPromptInput {
  readonly id?: string | undefined;
  readonly text: string;
  readonly files?: ReadonlyArray<VonPromptFileInput> | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly delivery?: VonInboxDelivery | undefined;
  readonly resume?: boolean | undefined;
}

export interface VonForkSessionInput {
  readonly before?: string | undefined;
}

export interface VonCompactSessionInput {
  readonly id?: string | undefined;
  readonly delivery?: VonInboxDelivery | undefined;
}

export interface VonShellCommandInput {
  readonly id?: string | undefined;
  readonly command: string;
}

export interface VonSlashCommandInput {
  readonly name: string;
  readonly text: string;
  readonly files?: ReadonlyArray<VonPromptFileInput> | undefined;
  readonly delivery?: VonInboxDelivery | undefined;
}

export interface VonRevertStageInput {
  readonly messageID: string;
  readonly files?: boolean | undefined;
}

export interface VonCreateWorktreeInput {
  readonly projectID: string;
  readonly from?: string | undefined;
  readonly branch?: string | undefined;
  readonly directory?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * Typed HTTP/SSE client for `von serve --service`; intended to swap cleanly to
 * `@von/client/effect` once linked into `packages/client-runtime`.
 */
export interface VonHttpClientOptions {
  readonly baseUrl: string;
  readonly credential?: string | undefined;
  readonly authHeader?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface VonRequestOptions {
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>> | undefined;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface VonListSessionsQuery {
  readonly limit?: number | undefined;
  readonly order?: "asc" | "desc" | undefined;
  readonly search?: string | undefined;
  readonly parentID?: string | null | undefined;
  readonly archived?: boolean | undefined;
  readonly directory?: string | undefined;
  readonly project?: string | undefined;
  readonly subpath?: string | undefined;
  readonly cursor?: string | undefined;
}

export interface VonSessionMessagesQuery {
  readonly limit?: number | undefined;
  readonly order?: "asc" | "desc" | undefined;
  readonly cursor?: string | undefined;
  readonly type?: string | undefined;
}

export interface VonSessionDiffQuery {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly context?: number | undefined;
}

export interface VonSessionSearchQuery {
  readonly query?: string | undefined;
  readonly project?: string | undefined;
  readonly sessionID?: string | undefined;
  readonly directory?: string | undefined;
  readonly subagents?: boolean | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

export interface VonListJobsQuery {
  readonly sessionID?: string | undefined;
  readonly kind?: "shell" | "subagent" | "image" | "video" | "codemode" | undefined;
  readonly status?: "running" | "completed" | "error" | "cancelled" | undefined;
  readonly descendants?: boolean | undefined;
}

export interface VonShellOutputQuery {
  readonly directory?: string | undefined;
  readonly cursor?: number | undefined;
  readonly limit?: number | undefined;
}

export interface VonHttpClient {
  readonly baseUrl: string;
  readonly authHeader: string | undefined;
  readonly requestRaw: (
    method: string,
    path: string,
    options?: VonRequestOptions,
  ) => Promise<Response>;
  readonly requestJson: <T>(
    method: string,
    path: string,
    options?: VonRequestOptions,
  ) => Promise<T>;
  readonly getServerInfo: (signal?: AbortSignal) => Promise<VonServerInfo>;
  readonly getConfig: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonConfigEntry>>;
  readonly listProjects: (options?: {
    readonly archived?: boolean | undefined;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<ReadonlyArray<VonProjectInfo>>;
  readonly listSessions: (
    query?: VonListSessionsQuery,
    signal?: AbortSignal,
  ) => Promise<VonCursorPage<VonSessionInfo>>;
  readonly getSession: (sessionID: string, signal?: AbortSignal) => Promise<VonSessionInfo>;
  readonly getActiveSessions: (signal?: AbortSignal) => Promise<VonSessionActiveMap>;
  readonly getSessionMessages: (
    sessionID: string,
    query?: VonSessionMessagesQuery,
    signal?: AbortSignal,
  ) => Promise<VonCursorPage<VonSessionMessage>>;
  readonly getAllSessionMessages: (
    sessionID: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonSessionMessage>>;
  readonly getSessionMessage: (
    sessionID: string,
    messageID: string,
    signal?: AbortSignal,
  ) => Promise<VonSessionMessage>;
  readonly getSessionInbox: (
    sessionID: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonInboxItem>>;
  readonly getSessionPermissions: (
    sessionID: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonPermissionRequest>>;
  readonly getSessionForms: (
    sessionID: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonFormInfo>>;
  readonly getSessionFamily: (
    sessionID: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonSessionInfo>>;
  readonly getSessionDiff: (
    sessionID: string,
    query?: VonSessionDiffQuery,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonFileDiff>>;
  readonly searchSessions: (
    query: VonSessionSearchQuery,
    signal?: AbortSignal,
  ) => Promise<VonSessionSearchOutput>;
  readonly listJobs: (
    query?: VonListJobsQuery,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonJobInfo>>;
  readonly getShellOutput: (
    shellID: string,
    query?: VonShellOutputQuery,
    signal?: AbortSignal,
  ) => Promise<VonShellOutput>;
  readonly listProviders: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonProviderInfo>>;
  readonly listModels: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonModelInfo>>;
  readonly listIntegrations: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonIntegrationInfo>>;
  readonly getIntegration: (
    integrationID: string,
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<VonIntegrationInfo>;
  readonly connectIntegrationKey: (
    integrationID: string,
    input: { readonly key: string; readonly label?: string | undefined },
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly startIntegrationOAuth: (
    integrationID: string,
    input: { readonly methodID: string; readonly label?: string | undefined },
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<VonIntegrationOAuthAttempt>;
  readonly getIntegrationOAuthStatus: (
    integrationID: string,
    attemptID: string,
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<VonIntegrationAttemptStatus>;
  readonly completeIntegrationOAuth: (
    integrationID: string,
    attemptID: string,
    code: string,
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly cancelIntegrationOAuth: (
    integrationID: string,
    attemptID: string,
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly listCredentials: (signal?: AbortSignal) => Promise<ReadonlyArray<VonCredentialEntry>>;
  readonly activateCredential: (credentialID: string, signal?: AbortSignal) => Promise<void>;
  readonly deleteCredential: (credentialID: string, signal?: AbortSignal) => Promise<void>;
  readonly listAgents: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonAgentInfo>>;
  readonly listCommands: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonCommandInfo>>;
  readonly listSkills: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonSkillInfo>>;
  readonly getVcsInfo: (directory?: string, signal?: AbortSignal) => Promise<VonVcsInfo>;
  readonly getVcsStatus: (
    directory?: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<VonVcsStatusEntry>>;
  readonly listVcsBranches: (options?: {
    readonly directory?: string | undefined;
    readonly search?: string | undefined;
    readonly limit?: number | undefined;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<ReadonlyArray<VonVcsBranch>>;
  readonly openEventStream: (options?: {
    readonly types?: ReadonlyArray<string> | undefined;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<Response>;
  readonly createSession: (
    input: VonCreateSessionInput,
    signal?: AbortSignal,
  ) => Promise<VonSessionInfo>;
  readonly updateSession: (
    sessionID: string,
    input: VonUpdateSessionInput,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly deleteSession: (sessionID: string, signal?: AbortSignal) => Promise<void>;
  readonly sendPrompt: (
    sessionID: string,
    input: VonSendPromptInput,
    signal?: AbortSignal,
  ) => Promise<VonInboxItem>;
  readonly interruptSession: (
    sessionID: string,
    options?: { readonly resume?: boolean | undefined },
    signal?: AbortSignal,
  ) => Promise<{ readonly interrupted: boolean }>;
  readonly switchSessionModel: (
    sessionID: string,
    model: VonModelRefInput,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly switchSessionAgent: (
    sessionID: string,
    agent: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly forkSession: (
    sessionID: string,
    input?: VonForkSessionInput,
    signal?: AbortSignal,
  ) => Promise<VonSessionInfo>;
  readonly compactSession: (
    sessionID: string,
    input?: VonCompactSessionInput,
    signal?: AbortSignal,
  ) => Promise<VonInboxItem>;
  readonly runSessionShell: (
    sessionID: string,
    input: VonShellCommandInput,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly runSessionCommand: (
    sessionID: string,
    input: VonSlashCommandInput,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly stageSessionRevert: (
    sessionID: string,
    input: VonRevertStageInput,
    signal?: AbortSignal,
  ) => Promise<VonSessionRevert>;
  readonly commitSessionRevert: (sessionID: string, signal?: AbortSignal) => Promise<void>;
  readonly clearSessionRevert: (sessionID: string, signal?: AbortSignal) => Promise<void>;
  readonly updateInboxItem: (
    sessionID: string,
    inboxID: string,
    input: { readonly delivery: VonInboxDelivery },
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly cancelInboxItem: (
    sessionID: string,
    inboxID: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly markSessionViewed: (
    sessionID: string,
    idleMs: number,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly replyPermission: (
    sessionID: string,
    requestID: string,
    input: {
      readonly decision: "once" | "always" | "reject";
      readonly message?: string | undefined;
    },
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly replyForm: (
    sessionID: string,
    formID: string,
    input: {
      readonly answer: Readonly<Record<string, string | number | boolean | ReadonlyArray<string>>>;
    },
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly cancelForm: (
    sessionID: string,
    formID: string,
    message?: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly createWorktree: (
    input: VonCreateWorktreeInput,
    signal?: AbortSignal,
  ) => Promise<{ readonly directory: string }>;
}

const MAX_MESSAGE_PAGES = 50;

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: Readonly<Record<string, string | number | boolean | undefined>>,
): string {
  const url = new URL(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
  if (query !== undefined) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function unwrapData<T>(payload: T | { readonly data: T }): T {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "data" in payload &&
    !Array.isArray(payload)
  ) {
    return payload.data;
  }
  return payload as T;
}

function unwrapArray<T>(
  payload: ReadonlyArray<T> | { readonly data: ReadonlyArray<T> },
): ReadonlyArray<T> {
  if (Array.isArray(payload)) return payload;
  if (
    typeof payload === "object" &&
    payload !== null &&
    "data" in payload &&
    Array.isArray(payload.data)
  ) {
    return payload.data;
  }
  return [];
}

export function createVonHttpClient(options: VonHttpClientOptions): VonHttpClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const authHeader =
    options.authHeader ??
    vonConnectionAuthHeader(
      options.credential !== undefined ? { credential: options.credential } : {},
    );

  const requestRaw = async (
    method: string,
    path: string,
    reqOptions: VonRequestOptions = {},
  ): Promise<Response> => {
    const url = buildUrl(baseUrl, path, reqOptions.query);
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...reqOptions.headers,
    };
    if (authHeader !== undefined) {
      headers.Authorization = authHeader;
    }
    const init: RequestInit = {
      method,
      headers,
      cache: "no-store",
    };
    if (reqOptions.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(reqOptions.body);
    }
    if (reqOptions.signal !== undefined) {
      init.signal = reqOptions.signal;
    }
    const response = await fetchImpl(url, init);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new VonHttpError({
        status: response.status,
        method,
        path,
        body: text,
      });
    }
    return response;
  };

  const requestJson = async <T>(
    method: string,
    path: string,
    reqOptions: VonRequestOptions = {},
  ): Promise<T> => {
    const response = await requestRaw(method, path, reqOptions);
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  };

  const getSessionMessages = async (
    sessionID: string,
    query: VonSessionMessagesQuery = {},
    signal?: AbortSignal,
  ): Promise<VonCursorPage<VonSessionMessage>> => {
    const response = await requestJson<VonCursorPage<VonSessionMessage>>(
      "GET",
      `/api/session/${encodeURIComponent(sessionID)}/message`,
      {
        query: {
          limit: query.limit,
          order: query.order,
          cursor: query.cursor,
          type: query.type,
        },
        signal,
      },
    );
    return {
      data: Array.isArray(response.data) ? response.data : [],
      cursor: response.cursor ?? {},
    };
  };

  return {
    baseUrl,
    authHeader,
    requestRaw,
    requestJson,
    getServerInfo: (signal) => requestJson<VonServerInfo>("GET", "/api/info", { signal }),
    getConfig: async (directory, signal) => {
      const payload = await requestJson<
        ReadonlyArray<VonConfigEntry> | { readonly data: ReadonlyArray<VonConfigEntry> }
      >("GET", "/api/config", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listProjects: async (opts) => {
      const payload = await requestJson<
        ReadonlyArray<VonProjectInfo> | { readonly data: ReadonlyArray<VonProjectInfo> }
      >("GET", "/api/project", {
        query: opts?.archived !== undefined ? { archived: opts.archived } : undefined,
        signal: opts?.signal,
      });
      return unwrapArray(payload);
    },
    listSessions: async (query = {}, signal) => {
      const response = await requestJson<VonCursorPage<VonSessionInfo>>("GET", "/api/session", {
        query: {
          limit: query.limit,
          order: query.order,
          search: query.search,
          parentID: query.parentID === null ? "null" : query.parentID,
          archived: query.archived,
          directory: query.directory,
          project: query.project,
          subpath: query.subpath,
          cursor: query.cursor,
        },
        signal,
      });
      return {
        data: Array.isArray(response.data) ? response.data : [],
        cursor: response.cursor ?? {},
      };
    },
    getSession: async (sessionID, signal) => {
      const payload = await requestJson<{ readonly data: VonSessionInfo } | VonSessionInfo>(
        "GET",
        `/api/session/${encodeURIComponent(sessionID)}`,
        { signal },
      );
      return unwrapData(payload);
    },
    getActiveSessions: async (signal) => {
      const payload = await requestJson<
        { readonly data: VonSessionActiveMap } | VonSessionActiveMap
      >("GET", "/api/session/active", { signal });
      return unwrapData(payload) ?? {};
    },
    getSessionMessages,
    getAllSessionMessages: async (sessionID, signal) => {
      const messages: Array<VonSessionMessage> = [];
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < MAX_MESSAGE_PAGES; pageIndex += 1) {
        const page = await getSessionMessages(
          sessionID,
          cursor !== undefined ? { limit: 200, cursor } : { limit: 200, order: "asc" },
          signal,
        );
        messages.push(...page.data);
        const nextCursor = page.cursor.next;
        if (!nextCursor || page.data.length === 0) break;
        cursor = nextCursor;
      }
      return messages;
    },
    getSessionMessage: async (sessionID, messageID, signal) => {
      const payload = await requestJson<{ readonly data: VonSessionMessage } | VonSessionMessage>(
        "GET",
        `/api/session/${encodeURIComponent(sessionID)}/message/${encodeURIComponent(messageID)}`,
        { signal },
      );
      return unwrapData(payload);
    },
    getSessionInbox: async (sessionID, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonInboxItem> } | ReadonlyArray<VonInboxItem>
      >("GET", `/api/session/${encodeURIComponent(sessionID)}/inbox`, { signal });
      return unwrapArray(payload);
    },
    getSessionPermissions: async (sessionID, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonPermissionRequest> } | ReadonlyArray<VonPermissionRequest>
      >("GET", `/api/session/${encodeURIComponent(sessionID)}/permission`, { signal });
      return unwrapArray(payload);
    },
    getSessionForms: async (sessionID, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonFormInfo> } | ReadonlyArray<VonFormInfo>
      >("GET", `/api/session/${encodeURIComponent(sessionID)}/form`, { signal });
      return unwrapArray(payload);
    },
    getSessionFamily: async (sessionID, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonSessionInfo> } | ReadonlyArray<VonSessionInfo>
      >("GET", `/api/experimental/session/${encodeURIComponent(sessionID)}/family`, { signal });
      return unwrapArray(payload);
    },
    getSessionDiff: async (sessionID, query = {}, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonFileDiff> } | ReadonlyArray<VonFileDiff>
      >("GET", `/api/session/${encodeURIComponent(sessionID)}/diff`, {
        query: {
          from: query.from,
          to: query.to,
          context: query.context,
        },
        signal,
      });
      return unwrapArray(payload);
    },
    searchSessions: async (query, signal) => {
      const payload = await requestJson<
        { readonly data: VonSessionSearchOutput } | VonSessionSearchOutput
      >("GET", "/api/experimental/session/search", {
        query: {
          query: query.query,
          project: query.project,
          sessionID: query.sessionID,
          directory: query.directory,
          subagents: query.subagents,
          limit: query.limit,
          offset: query.offset,
        },
        signal,
      });
      return unwrapData(payload);
    },
    listJobs: async (query = {}, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonJobInfo> } | ReadonlyArray<VonJobInfo>
      >("GET", "/api/experimental/job", {
        query: {
          sessionID: query.sessionID,
          kind: query.kind,
          status: query.status,
          descendants: query.descendants,
        },
        signal,
      });
      return unwrapArray(payload);
    },
    getShellOutput: async (shellID, query = {}, signal) => {
      const payload = await requestJson<{ readonly data: VonShellOutput } | VonShellOutput>(
        "GET",
        `/api/shell/${encodeURIComponent(shellID)}/output`,
        {
          query: {
            directory: query.directory,
            cursor: query.cursor,
            limit: query.limit,
          },
          signal,
        },
      );
      if (
        typeof payload === "object" &&
        payload !== null &&
        "data" in payload &&
        typeof payload.data === "object" &&
        payload.data !== null
      ) {
        return payload.data;
      }
      return payload as VonShellOutput;
    },
    listProviders: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonProviderInfo> } | ReadonlyArray<VonProviderInfo>
      >("GET", "/api/provider", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listModels: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonModelInfo> } | ReadonlyArray<VonModelInfo>
      >("GET", "/api/model", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listAgents: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonAgentInfo> } | ReadonlyArray<VonAgentInfo>
      >("GET", "/api/agent", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listCommands: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonCommandInfo> } | ReadonlyArray<VonCommandInfo>
      >("GET", "/api/command", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listSkills: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonSkillInfo> } | ReadonlyArray<VonSkillInfo>
      >("GET", "/api/skill", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    getVcsInfo: async (directory, signal) => {
      const payload = await requestJson<{ readonly data: VonVcsInfo } | VonVcsInfo>(
        "GET",
        "/api/vcs",
        { query: { directory }, signal },
      );
      return unwrapData(payload);
    },
    getVcsStatus: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonVcsStatusEntry> } | ReadonlyArray<VonVcsStatusEntry>
      >("GET", "/api/vcs/status", { query: { directory }, signal });
      return unwrapArray(payload);
    },
    listVcsBranches: async (opts) => {
      const payload = await requestJson<
        { readonly data: ReadonlyArray<VonVcsBranch> } | ReadonlyArray<VonVcsBranch>
      >("GET", "/api/vcs/branch", {
        query: {
          directory: opts?.directory,
          search: opts?.search,
          limit: opts?.limit,
        },
        signal: opts?.signal,
      });
      return unwrapArray(payload);
    },
    openEventStream: (opts) => {
      const url = new URL(`${baseUrl}/api/event`);
      if (opts?.types !== undefined) {
        for (const type of opts.types) {
          url.searchParams.append("types", type);
        }
      }
      const headers: Record<string, string> = {
        Accept: "text/event-stream",
      };
      if (authHeader !== undefined) {
        headers.Authorization = authHeader;
      }
      const init: RequestInit = {
        method: "GET",
        headers,
        cache: "no-store",
      };
      if (opts?.signal !== undefined) {
        init.signal = opts.signal;
      }
      return fetchImpl(url.toString(), init).then(async (response) => {
        if (!response.ok) {
          const text = await response.text().catch(() => "");
          throw new VonHttpError({
            status: response.status,
            method: "GET",
            path: "/api/event",
            body: text,
          });
        }
        return response;
      });
    },
    createSession: async (input, signal) => {
      const payload = await requestJson<{ readonly data: VonSessionInfo } | VonSessionInfo>(
        "POST",
        "/api/session",
        { body: input, signal },
      );
      return unwrapData(payload);
    },
    updateSession: async (sessionID, input, signal) => {
      await requestJson<void>("PATCH", `/api/session/${encodeURIComponent(sessionID)}`, {
        body: input,
        signal,
      });
    },
    deleteSession: async (sessionID, signal) => {
      await requestJson<void>("DELETE", `/api/session/${encodeURIComponent(sessionID)}`, {
        signal,
      });
    },
    sendPrompt: async (sessionID, input, signal) => {
      const payload = await requestJson<{ readonly data: VonInboxItem } | VonInboxItem>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/prompt`,
        { body: input, signal },
      );
      return unwrapData(payload);
    },
    interruptSession: async (sessionID, opts, signal) => {
      return requestJson<{ readonly interrupted: boolean }>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/interrupt`,
        {
          query: opts?.resume !== undefined ? { resume: opts.resume } : undefined,
          signal,
        },
      );
    },
    switchSessionModel: async (sessionID, model, signal) => {
      await requestJson<void>("POST", `/api/session/${encodeURIComponent(sessionID)}/model`, {
        body: { model },
        signal,
      });
    },
    switchSessionAgent: async (sessionID, agent, signal) => {
      await requestJson<void>("POST", `/api/session/${encodeURIComponent(sessionID)}/agent`, {
        body: { agent },
        signal,
      });
    },
    forkSession: async (sessionID, input = {}, signal) => {
      const payload = await requestJson<{ readonly data: VonSessionInfo } | VonSessionInfo>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/fork`,
        { body: input, signal },
      );
      return unwrapData(payload);
    },
    compactSession: async (sessionID, input = {}, signal) => {
      const payload = await requestJson<{ readonly data: VonInboxItem } | VonInboxItem>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/compact`,
        { body: input, signal },
      );
      return unwrapData(payload);
    },
    runSessionShell: async (sessionID, input, signal) => {
      await requestJson<void>("POST", `/api/session/${encodeURIComponent(sessionID)}/shell`, {
        body: input,
        signal,
      });
    },
    runSessionCommand: async (sessionID, input, signal) => {
      await requestJson<void>("POST", `/api/session/${encodeURIComponent(sessionID)}/command`, {
        body: input,
        signal,
      });
    },
    stageSessionRevert: async (sessionID, input, signal) => {
      const payload = await requestJson<{ readonly data: VonSessionRevert } | VonSessionRevert>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/revert/stage`,
        { body: input, signal },
      );
      return unwrapData(payload);
    },
    commitSessionRevert: async (sessionID, signal) => {
      await requestJson<void>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/revert/commit`,
        { signal },
      );
    },
    clearSessionRevert: async (sessionID, signal) => {
      await requestJson<void>("DELETE", `/api/session/${encodeURIComponent(sessionID)}/revert`, {
        signal,
      });
    },
    updateInboxItem: async (sessionID, inboxID, input, signal) => {
      await requestJson<void>(
        "PATCH",
        `/api/session/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(inboxID)}`,
        { body: input, signal },
      );
    },
    cancelInboxItem: async (sessionID, inboxID, signal) => {
      await requestJson<void>(
        "DELETE",
        `/api/session/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(inboxID)}`,
        { signal },
      );
    },
    markSessionViewed: async (sessionID, idleMs, signal) => {
      await requestJson<void>("POST", `/api/session/${encodeURIComponent(sessionID)}/view`, {
        body: { idle: idleMs },
        signal,
      });
    },
    replyPermission: async (sessionID, requestID, input, signal) => {
      await requestJson<void>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
        { body: input, signal },
      );
    },
    replyForm: async (sessionID, formID, input, signal) => {
      await requestJson<void>(
        "POST",
        `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}/reply`,
        { body: input, signal },
      );
    },
    cancelForm: async (sessionID, formID, message, signal) => {
      await requestJson<void>(
        "DELETE",
        `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}`,
        {
          query: message !== undefined ? { message } : undefined,
          signal,
        },
      );
    },
    createWorktree: async (input, signal) => {
      return requestJson<{ readonly directory: string }>("POST", "/api/worktree", {
        body: input,
        signal,
      });
    },
    listIntegrations: async (directory, signal) => {
      const payload = await requestJson<
        { readonly data?: ReadonlyArray<VonIntegrationInfo> } | ReadonlyArray<VonIntegrationInfo>
      >("GET", "/api/integration", {
        query: directory ? { directory } : undefined,
        signal,
      });
      if (Array.isArray(payload)) return payload;
      return (payload as { readonly data?: ReadonlyArray<VonIntegrationInfo> }).data ?? [];
    },
    getIntegration: async (integrationID, directory, signal) => {
      const payload = await requestJson<
        { readonly data?: VonIntegrationInfo } & Partial<VonIntegrationInfo>
      >("GET", `/api/integration/${encodeURIComponent(integrationID)}`, {
        query: directory ? { directory } : undefined,
        signal,
      });
      return (payload.data ?? payload) as VonIntegrationInfo;
    },
    connectIntegrationKey: async (integrationID, input, directory, signal) => {
      await requestJson<void>(
        "POST",
        `/api/integration/${encodeURIComponent(integrationID)}/connect/key`,
        {
          query: directory ? { directory } : undefined,
          body: input,
          signal,
        },
      );
    },
    startIntegrationOAuth: async (integrationID, input, directory, signal) => {
      const payload = await requestJson<
        { readonly data?: VonIntegrationOAuthAttempt } & Partial<VonIntegrationOAuthAttempt>
      >("POST", `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth`, {
        query: directory ? { directory } : undefined,
        body: input,
        signal,
      });
      return (payload.data ?? payload) as VonIntegrationOAuthAttempt;
    },
    getIntegrationOAuthStatus: async (integrationID, attemptID, directory, signal) => {
      const payload = await requestJson<
        { readonly data?: VonIntegrationAttemptStatus } & Partial<VonIntegrationAttemptStatus>
      >(
        "GET",
        `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${encodeURIComponent(attemptID)}`,
        {
          query: directory ? { directory } : undefined,
          signal,
        },
      );
      return (payload.data ?? payload) as VonIntegrationAttemptStatus;
    },
    completeIntegrationOAuth: async (integrationID, attemptID, code, directory, signal) => {
      await requestJson<void>(
        "POST",
        `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${encodeURIComponent(attemptID)}/complete`,
        {
          query: directory ? { directory } : undefined,
          body: { code },
          signal,
        },
      );
    },
    cancelIntegrationOAuth: async (integrationID, attemptID, directory, signal) => {
      await requestJson<void>(
        "DELETE",
        `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${encodeURIComponent(attemptID)}`,
        {
          query: directory ? { directory } : undefined,
          signal,
        },
      );
    },
    listCredentials: async (signal) => {
      const payload = await requestJson<
        { readonly data?: ReadonlyArray<VonCredentialEntry> } | ReadonlyArray<VonCredentialEntry>
      >("GET", "/api/credential", { signal });
      if (Array.isArray(payload)) return payload;
      return (payload as { readonly data?: ReadonlyArray<VonCredentialEntry> }).data ?? [];
    },
    activateCredential: async (credentialID, signal) => {
      await requestJson<void>(
        "POST",
        `/api/credential/${encodeURIComponent(credentialID)}/activate`,
        { signal },
      );
    },
    deleteCredential: async (credentialID, signal) => {
      await requestJson<void>("DELETE", `/api/credential/${encodeURIComponent(credentialID)}`, {
        signal,
      });
    },
  };
}

export function createVonHttpClientFromRegistration(
  registration: Pick<VonConnectionRegistration, "endpointUrl" | "credential">,
  fetchImpl?: typeof fetch,
): VonHttpClient {
  return createVonHttpClient({
    baseUrl: registration.endpointUrl,
    credential: registration.credential,
    fetchImpl,
  });
}
