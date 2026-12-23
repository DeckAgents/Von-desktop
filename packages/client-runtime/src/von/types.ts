/**
 * Wire interfaces mirroring Von's public HTTP + SSE contracts; replace with
 * `@von/client/effect` and `@von/schema` once linked.
 */

export interface VonServerInfo {
  readonly version: string;
  readonly pid: number;
  readonly hostname?: string;
  readonly urls: ReadonlyArray<string>;
  readonly paths: {
    readonly tmp: string;
  };
  readonly capabilities?: {
    readonly persistentPty?: boolean;
  };
}

export interface VonConfigEntry {
  readonly path?: string;
  readonly scope?: string;
  readonly data?: Record<string, unknown>;
}

export interface VonLocationRef {
  readonly directory: string;
  readonly workspaceID?: string;
}

export interface VonProjectInfo {
  readonly id: string;
  readonly canonical: string;
  readonly vcs?: string;
  readonly name?: string;
  readonly icon?: {
    readonly url?: string;
    readonly override?: string;
    readonly color?: string;
  };
  readonly commands?: {
    readonly start?: string;
  };
  readonly time: {
    readonly created: number;
    readonly updated: number;
    readonly active: number;
    readonly archived?: number;
  };
  readonly sandboxes: ReadonlyArray<string>;
}

export interface VonModelRef {
  readonly providerID: string;
  readonly id: string;
  readonly variant?: string;
}

export interface VonTokenUsage {
  readonly input?: number;
  readonly output?: number;
  readonly reasoning?: number;
  readonly cache?: {
    readonly read?: number;
    readonly write?: number;
  };
}

export interface VonSessionRevert {
  readonly messageID: string;
  readonly snapshot?: string;
  readonly diff?: string;
}

export interface VonSessionInfo {
  readonly id: string;
  readonly parentID?: string;
  readonly fork?: {
    readonly sessionID: string;
    readonly boundary?: unknown;
  };
  readonly projectID: string;
  readonly agent?: string;
  readonly model?: VonModelRef;
  readonly cost?: number;
  readonly tokens?: VonTokenUsage;
  readonly outcome?: "succeeded" | "failed" | "interrupted";
  readonly time: {
    readonly created: number | string;
    readonly updated: number | string;
    readonly busy?: number | string;
    readonly idle?: number | string;
    readonly viewed?: number | string;
    readonly archived?: number | string;
  };
  readonly title?: string;
  readonly location: VonLocationRef;
  readonly subpath?: string;
  readonly metadata?: Record<string, unknown>;
  readonly permissions?: ReadonlyArray<VonPermissionRule>;
  readonly revert?: VonSessionRevert;
}

export interface VonPermissionRule {
  readonly action: string;
  readonly resource: string;
  readonly effect: "allow" | "deny" | "ask";
}

export type VonSessionActiveMap = Record<string, { readonly type: "running" }>;

export interface VonStructuredError {
  readonly type: string;
  readonly message: string;
  readonly status?: number;
  readonly response?: { readonly body: string };
  readonly retryAfterMs?: number;
}

export type VonToolContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: string; readonly [key: string]: unknown };

export type VonToolState =
  | { readonly status: "streaming"; readonly input: string }
  | {
      readonly status: "running";
      readonly input: Record<string, unknown>;
      readonly metadata: Record<string, unknown>;
      readonly data?: unknown;
    }
  | {
      readonly status: "completed";
      readonly input: Record<string, unknown>;
      readonly content: ReadonlyArray<VonToolContentPart>;
      readonly metadata?: Record<string, unknown>;
    }
  | {
      readonly status: "error";
      readonly input: Record<string, unknown>;
      readonly error: VonStructuredError;
      readonly content?: ReadonlyArray<VonToolContentPart>;
      readonly metadata?: Record<string, unknown>;
    };

export interface VonAssistantTextPart {
  readonly type: "text";
  readonly text: string;
  readonly native?: Record<string, unknown>;
}

export interface VonAssistantReasoningPart {
  readonly type: "reasoning";
  readonly text: string;
  readonly native?: Record<string, unknown>;
  readonly time?: {
    readonly created: number | string;
    readonly completed?: number | string;
  };
}

export interface VonAssistantToolPart {
  readonly type: "tool";
  readonly id: string;
  readonly name: string;
  readonly executed?: boolean;
  readonly native?: Record<string, unknown>;
  readonly state: VonToolState;
  readonly time: {
    readonly created: number | string;
    readonly ran?: number | string;
    readonly completed?: number | string;
  };
}

export type VonAssistantContentPart =
  | VonAssistantTextPart
  | VonAssistantReasoningPart
  | VonAssistantToolPart
  | { readonly type: string; readonly [key: string]: unknown };

export interface VonPromptFileAttachment {
  readonly name?: string;
  readonly mime?: string;
  readonly url?: string;
  readonly path?: string;
  readonly data?: string;
}

export interface VonSessionMessageBase {
  readonly id: string;
  readonly metadata?: Record<string, unknown>;
  readonly time: { readonly created: number | string };
}

export interface VonUserMessage extends VonSessionMessageBase {
  readonly type: "user";
  readonly text: string;
  readonly files?: ReadonlyArray<VonPromptFileAttachment>;
  readonly agents?: ReadonlyArray<unknown>;
  readonly skills?: ReadonlyArray<unknown>;
}

export interface VonSyntheticMessage extends VonSessionMessageBase {
  readonly type: "synthetic";
  readonly text: string;
  readonly description?: string;
}

export interface VonSystemMessage extends VonSessionMessageBase {
  readonly type: "system";
  readonly text: string;
  readonly description?: string;
}

export interface VonSkillMessage extends VonSessionMessageBase {
  readonly type: "skill";
  readonly skill: string;
  readonly name: string;
  readonly text: string;
}

export interface VonShellOutput {
  readonly text?: string;
  readonly data?: string;
  readonly cursor?: number;
  readonly next?: number;
  readonly truncated?: boolean;
  readonly eof?: boolean;
  readonly size?: number;
}

export interface VonShellMessage extends VonSessionMessageBase {
  readonly type: "shell";
  readonly shellID: string;
  readonly command: string;
  readonly status: string;
  readonly exit?: number;
  readonly output?: VonShellOutput;
  readonly time: {
    readonly created: number | string;
    readonly completed?: number | string;
  };
}

export interface VonAssistantMessage extends VonSessionMessageBase {
  readonly type: "assistant";
  readonly agent: string;
  readonly model: VonModelRef;
  readonly credentialID?: string;
  readonly content: ReadonlyArray<VonAssistantContentPart>;
  readonly finish?: string;
  readonly rawFinish?: string;
  readonly cost?: number;
  readonly tokens?: VonTokenUsage;
  readonly error?: VonStructuredError;
  readonly retry?: {
    readonly attempt: number;
    readonly at: number | string;
    readonly error: VonStructuredError;
  };
  readonly time: {
    readonly created: number | string;
    readonly firstToken?: number | string;
    readonly streamed?: number | string;
    readonly completed?: number | string;
  };
}

export type VonCompactionMessage =
  | (VonSessionMessageBase & {
      readonly type: "compaction";
      readonly status: "running";
      readonly reason: "auto" | "manual";
      readonly summary: string;
    })
  | (VonSessionMessageBase & {
      readonly type: "compaction";
      readonly status: "completed";
      readonly reason: "auto" | "manual";
      readonly model?: VonModelRef;
      readonly summary: string;
      readonly cost?: number;
      readonly tokens?: VonTokenUsage;
    })
  | (VonSessionMessageBase & {
      readonly type: "compaction";
      readonly status: "failed";
      readonly reason: "auto" | "manual";
      readonly error: VonStructuredError;
      readonly cost?: number;
      readonly tokens?: VonTokenUsage;
    });

export interface VonIdleMessage extends VonSessionMessageBase {
  readonly type: "idle";
  readonly outcome: "succeeded" | "failed" | "interrupted";
  readonly error?: VonStructuredError;
}

export interface VonSwitchedMessage extends VonSessionMessageBase {
  readonly type: "agent-switched" | "model-switched" | "location-switched";
  readonly [key: string]: unknown;
}

export interface VonUnknownMessage extends VonSessionMessageBase {
  readonly type: string;
  readonly [key: string]: unknown;
}

export type VonSessionMessage =
  | VonUserMessage
  | VonSyntheticMessage
  | VonSystemMessage
  | VonSkillMessage
  | VonShellMessage
  | VonAssistantMessage
  | VonCompactionMessage
  | VonIdleMessage
  | VonSwitchedMessage
  | VonUnknownMessage;

export type VonInboxItem =
  | {
      readonly id: string;
      readonly sessionID: string;
      readonly type: "user";
      readonly delivery: "steer" | "queue";
      readonly time: { readonly created: number | string };
      readonly payload: {
        readonly text: string;
        readonly files?: ReadonlyArray<VonPromptFileAttachment>;
        readonly metadata?: Record<string, unknown>;
      };
    }
  | {
      readonly id: string;
      readonly sessionID: string;
      readonly type: "synthetic";
      readonly delivery: "steer" | "queue";
      readonly time: { readonly created: number | string };
      readonly payload: {
        readonly text: string;
        readonly description?: string;
        readonly metadata?: Record<string, unknown>;
      };
    }
  | {
      readonly id: string;
      readonly sessionID: string;
      readonly type: "compaction";
      readonly delivery: "steer" | "queue";
      readonly time: { readonly created: number | string };
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly id: string;
      readonly sessionID: string;
      readonly type: "move";
      readonly delivery: "steer" | "queue";
      readonly time: { readonly created: number | string };
      readonly payload: {
        readonly location: VonLocationRef;
        readonly projectID: string;
        readonly subpath?: string;
      };
    };

export interface VonPermissionRequest {
  readonly id: string;
  readonly sessionID: string;
  readonly action: string;
  readonly resources: ReadonlyArray<string>;
  readonly save?: ReadonlyArray<string>;
  readonly metadata?: Record<string, unknown>;
  readonly source?: {
    readonly type: "tool";
    readonly messageID: string;
    readonly id: string;
  };
  readonly message?: string;
}

export interface VonFormOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

export interface VonFormField {
  readonly key: string;
  readonly type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  readonly title?: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly hidden?: boolean;
  readonly options?: ReadonlyArray<VonFormOption>;
  readonly custom?: boolean;
  readonly default?: unknown;
  readonly url?: string;
}

export interface VonFormInfo {
  readonly id: string;
  readonly sessionID: string;
  readonly title: string;
  readonly metadata?: Record<string, unknown>;
  readonly fields: ReadonlyArray<VonFormField>;
}

export interface VonFileDiff {
  readonly file: string;
  readonly patch: string;
  readonly additions: number;
  readonly deletions: number;
  readonly status: "added" | "deleted" | "modified";
  readonly more?: true;
}

export interface VonJobInfo {
  readonly id: string;
  readonly sessionID: string;
  readonly kind: "shell" | "subagent" | "image" | "video" | "codemode";
  readonly status: "running" | "completed" | "error" | "cancelled";
  readonly title?: string;
  readonly time: {
    readonly started: number;
    readonly completed?: number;
  };
  readonly progress?: {
    readonly progress?: number;
    readonly total?: number;
    readonly message?: string;
    readonly phase?: string;
    readonly etaSeconds?: number;
    readonly previews?: ReadonlyArray<string>;
  };
  readonly childSessionID?: string;
  readonly agent?: string;
  readonly description?: string;
  readonly shellID?: string;
  readonly command?: string;
  readonly path?: string;
  readonly model?: string;
}

export interface VonSessionSearchSummary {
  readonly sessionID: string;
  readonly title: string;
  readonly directory: string;
  readonly created: string;
  readonly updated: string;
  readonly parentID?: string;
}

export interface VonSessionSearchMatch {
  readonly messageID?: string;
  readonly type: string;
  readonly time: string;
  readonly snippet: string;
}

export interface VonSessionSearchResult extends VonSessionSearchSummary {
  readonly matches: ReadonlyArray<VonSessionSearchMatch>;
}

export interface VonSessionSearchOutput {
  readonly next?: number | null;
  readonly results?: ReadonlyArray<VonSessionSearchResult>;
  readonly sessions?: ReadonlyArray<VonSessionSearchSummary>;
}

export interface VonProviderInfo {
  readonly id: string;
  readonly name?: string;
  readonly models?: ReadonlyArray<VonModelInfo> | Record<string, VonModelInfo>;
  readonly [key: string]: unknown;
}

export interface VonModelInfo {
  readonly id: string;
  readonly providerID?: string;
  readonly name?: string;
  readonly type?: string;
  readonly default?: boolean;
  readonly capabilities?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface VonAgentInfo {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly [key: string]: unknown;
}

export interface VonCommandInfo {
  readonly name: string;
  readonly description?: string;
  readonly [key: string]: unknown;
}

export interface VonSkillInfo {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly path?: string;
  readonly scope?: string;
  readonly [key: string]: unknown;
}

export interface VonVcsInfo {
  readonly branch?: string | null;
  readonly defaultBranch?: string | null;
  readonly isRepo?: boolean;
  readonly [key: string]: unknown;
}

export interface VonVcsStatusEntry {
  readonly path: string;
  readonly status?: string;
  readonly [key: string]: unknown;
}

export interface VonVcsBranch {
  readonly name: string;
  readonly current?: boolean;
  readonly isDefault?: boolean;
  readonly isRemote?: boolean;
  readonly remoteName?: string;
  readonly upstreamRef?: string;
  readonly worktreePath?: string | null;
}

export interface VonEventDurableEnvelope {
  readonly aggregateID: string;
  readonly seq: number;
  readonly version: number;
}

export interface VonSseEvent {
  readonly id: string;
  readonly type: string;
  readonly created?: number;
  readonly durable?: VonEventDurableEnvelope;
  readonly location?: VonLocationRef;
  readonly metadata?: Record<string, unknown>;
  readonly data: Record<string, unknown>;
}

export interface VonCursorPage<T> {
  readonly data: ReadonlyArray<T>;
  readonly cursor: {
    readonly previous?: string;
    readonly next?: string;
  };
}

export type VonIntegrationMethod =
  | {
      readonly id: string;
      readonly type: "oauth";
      readonly label: string;
    }
  | {
      readonly id: string;
      readonly type: "command";
      readonly label: string;
      readonly command: ReadonlyArray<string>;
    }
  | {
      readonly type: "key";
      readonly label?: string;
    }
  | {
      readonly type: "env";
      readonly names: ReadonlyArray<string>;
    }
  | {
      readonly type: string;
      readonly [key: string]: unknown;
    };

export interface VonIntegrationConnection {
  readonly type: string;
  readonly id?: string;
  readonly label?: string;
  readonly active?: boolean;
  readonly [key: string]: unknown;
}

export interface VonIntegrationInfo {
  readonly id: string;
  readonly name: string;
  readonly metadata?: Record<string, unknown>;
  readonly methods: ReadonlyArray<VonIntegrationMethod>;
  readonly connections: ReadonlyArray<VonIntegrationConnection>;
}

export interface VonIntegrationAttemptTime {
  readonly created: number;
  readonly expires: number;
}

export interface VonIntegrationOAuthAttempt {
  readonly attemptID: string;
  readonly url: string;
  readonly instructions: string;
  readonly mode: "auto" | "code";
  readonly paste?: true;
  readonly notice?: string;
  readonly time: VonIntegrationAttemptTime;
}

export type VonIntegrationAttemptStatus =
  | { readonly status: "pending"; readonly time: VonIntegrationAttemptTime }
  | { readonly status: "complete"; readonly time: VonIntegrationAttemptTime }
  | {
      readonly status: "failed";
      readonly message: string;
      readonly time: VonIntegrationAttemptTime;
    }
  | { readonly status: "expired"; readonly time: VonIntegrationAttemptTime };

export interface VonCredentialEntry {
  readonly id: string;
  readonly integrationID: string;
  readonly label?: string;
  readonly active?: boolean;
  readonly value?: Record<string, unknown>;
  readonly [key: string]: unknown;
}
