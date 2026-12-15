// TODO: Keep additional network capabilities inside Schema and Protocol as the client grows; /effect must never import
// Core or Server. Preserve these datatype exports so internal model reorganizations do not require caller migrations.
import type { Effect } from "effect"
import type { OpenCode } from "./client.js"

export * from "./generated/index.js"
export { OpenCode } from "./client.js"
export type {
  AgentApi,
  AppApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcClient,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export { Agent } from "@deckcode/harness-schema/agent"
export { Command } from "@deckcode/harness-schema/command"
export { Config } from "@deckcode/harness-schema/config"
export { Credential } from "@deckcode/harness-schema/credential"
export { Event } from "@deckcode/harness-schema/event"
export { EventLog } from "@deckcode/harness-schema/event-log"
export { FileSystem } from "@deckcode/harness-schema/filesystem"
export { Form } from "@deckcode/harness-schema/form"
export { Integration } from "@deckcode/harness-schema/integration"
export { Location } from "@deckcode/harness-schema/location"
export { Model } from "@deckcode/harness-schema/model"
export { Permission } from "@deckcode/harness-schema/permission"
export { PermissionSaved } from "@deckcode/harness-schema/permission-saved"
export { Project } from "@deckcode/harness-schema/project"
export { Worktree } from "@deckcode/harness-schema/worktree"
export { Vcs } from "@deckcode/harness-schema/vcs"
export { Provider } from "@deckcode/harness-schema/provider"
export { Pty } from "@deckcode/harness-schema/pty"
export { Question } from "@deckcode/harness-schema/question"
export { Reference } from "@deckcode/harness-schema/reference"
export { WebSearch } from "@deckcode/harness-schema/websearch"
export { AbsolutePath, RelativePath } from "@deckcode/harness-schema/schema"
export { Session } from "@deckcode/harness-schema/session"
export { SessionInbox } from "@deckcode/harness-schema/session-inbox"
export { SessionMessage } from "@deckcode/harness-schema/session-message"
export { Skill } from "@deckcode/harness-schema/skill"
export { Prompt } from "@deckcode/harness-schema/prompt"
export { PromptInput } from "@deckcode/harness-schema/prompt-input"
export type { OpenCodeEvent } from "@deckcode/harness-protocol/groups/event"
export type OpenCodeClient = Effect.Success<ReturnType<typeof OpenCode.make>>
