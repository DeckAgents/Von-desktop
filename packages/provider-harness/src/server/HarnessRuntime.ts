// @effect-diagnostics nodeBuiltinImport:off - Required for synchronous workspace/database directory setup inside Layer.effect.
import {
  AI,
  AIError,
  AssistantMessage,
  FinishDetails,
  ToolCallPart,
  ToolResultPart,
  Usage,
  type LLMRequest,
  type StreamEvent,
  type StreamOptions,
  type TextResponse,
} from "@deckcode/harness-ai/effect";
import { App } from "@deckcode/harness-core/app";
import { BlobStore } from "@deckcode/harness-core/blob-store";
import { Bus } from "@deckcode/harness-core/bus";
import { CodeModeApi } from "@deckcode/harness-core/codemode/api";
import { ServerHandoff } from "@deckcode/harness-core/codemode/handoff-signal";
import { CodeModeSnapshotFile } from "@deckcode/harness-core/codemode/snapshot-file";
import { Computer } from "@deckcode/harness-core/computer";
import { Credential } from "@deckcode/harness-core/credential";
import { Database } from "@deckcode/harness-core/database/database";
import { AppNodeBuilder } from "@deckcode/harness-core/effect/app-node-builder";
import {
  AIHttpClient,
  aiClient,
  aiHttpClient,
} from "@deckcode/harness-core/effect/app-node-platform";
import { EnvSecret } from "@deckcode/harness-core/env-secret";
import { WorkspaceConnector } from "@deckcode/harness-core/environment/workspace-connector";
import { Environments } from "@deckcode/harness-core/environments";
import { EventLogger } from "@deckcode/harness-core/event-logger";
import { FileWatch } from "@deckcode/harness-core/filesystem/file-watch";
import { FileSystemSearch } from "@deckcode/harness-core/filesystem/search";
import { Watcher } from "@deckcode/harness-core/filesystem/watcher";
import { Instance } from "@deckcode/harness-core/instance/service";
import { Integration } from "@deckcode/harness-core/integration";
import { Job } from "@deckcode/harness-core/job";
import { KV } from "@deckcode/harness-core/kv";
import { Location } from "@deckcode/harness-core/location";
import { LocationActivity } from "@deckcode/harness-core/location-activity";
import { LocationServiceMap } from "@deckcode/harness-core/location-service-map";
import type { LocationServices } from "@deckcode/harness-core/location-services";
import { Identity } from "@deckcode/harness-core/machine/identity";
import { Machines } from "@deckcode/harness-core/machine/machines";
import { Model } from "@deckcode/harness-core/model";
import { ModelsDev } from "@deckcode/harness-core/models-dev";
import { PermissionSaved } from "@deckcode/harness-core/permission/saved";
import { PersistentPty } from "@deckcode/harness-core/persistent-pty";
import { Plugin } from "@deckcode/harness-core/plugin";
import { SdkPlugins } from "@deckcode/harness-core/plugin/sdk";
import { Project } from "@deckcode/harness-core/project";
import { Provider } from "@deckcode/harness-core/provider";
import { AbsolutePath } from "@deckcode/harness-core/schema";
import { Session } from "@deckcode/harness-core/session";
import { SessionExecution } from "@deckcode/harness-core/session/execution";
import { SessionRestart } from "@deckcode/harness-core/session/execution/restart";
import { SessionInbox } from "@deckcode/harness-core/session/inbox";
import { InstructionEntry } from "@deckcode/harness-core/session/instruction-entry";
import { SessionStore } from "@deckcode/harness-core/session/store";
import { SessionTransfer } from "@deckcode/harness-core/session/transfer";
import { Shell } from "@deckcode/harness-core/shell";
import { Variant } from "@deckcode/harness-core/variant";
import { WellKnown } from "@deckcode/harness-core/wellknown";
import { Workspace } from "@deckcode/harness-core/workspace";
import { Worktree } from "@deckcode/harness-core/worktree";
import { define } from "@deckcode/harness-plugin/effect/plugin";
import { makeGlobalNode } from "@deckcode/harness-util/effect/app-node";
import {
  fetchLayer,
  httpClient,
  httpFetch,
  type Fetch,
} from "@deckcode/harness-util/effect/app-node-platform";
import { LayerNode } from "@deckcode/harness-util/effect/layer-node";
import { FSUtil } from "@deckcode/harness-util/fs-util";
import { Global } from "@deckcode/harness-util/global";
import type {
  CustomModelSetting,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderModel,
} from "@deckcode/contracts";
import type { Event as HarnessEvent } from "@deckcode/harness-schema/event";
import { ComputerEvent } from "@deckcode/harness-schema/computer-event";
import { Deleted } from "@deckcode/harness-schema/session-event";
import { SessionID } from "@deckcode/harness-schema/session-id";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

class CodeModeUnavailableError extends Schema.TaggedError<
  CodeModeUnavailableError,
  { readonly brand: unique symbol }
>()("CodeModeUnavailableError", {
  message: Schema.String,
}) {}

const applicationServiceNodes = [
  App.node,
  CodeModeApi.node,
  ServerHandoff.node,
  CodeModeSnapshotFile.node,
  Global.node,
  FSUtil.node,
  Database.node,
  KV.node,
  Bus.node,
  Computer.node,
  PersistentPty.node,
  Shell.daemonNode,
  EventLogger.node,
  httpClient,
  Job.node,
  Project.node,
  Project.sweepNode,
  Worktree.node,
  Session.node,
  SessionExecution.node,
  SessionStore.node,
  SessionInbox.node,
  SessionRestart.node,
  SessionTransfer.node,
  Instance.node,
  InstructionEntry.node,
  SdkPlugins.node,
  PermissionSaved.node,
  Credential.node,
  EnvSecret.node,
  WellKnown.node,
  LocationServiceMap.node,
  LocationActivity.node,
  BlobStore.node,
  Workspace.node,
  Environments.node,
  Machines.node,
  Identity.node,
  FileWatch.node,
  aiClient,
] as const;

const applicationServices = LayerNode.group(applicationServiceNodes);

export interface HarnessCredentialConfig {
  readonly type: "key" | "oauth";
  readonly token: string;
}

export interface HarnessModelTransportContext {
  readonly harnessProviderId: string;
  readonly modelId: string;
  readonly request: LLMRequest;
  readonly options?: StreamOptions | undefined;
}

export type HarnessModelTransport = (
  ctx: HarnessModelTransportContext,
) => Stream.Stream<StreamEvent, AIError>;

export interface HarnessWrappedModelOverride {
  readonly apiModelId?: string | undefined;
  readonly packageName?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly contextWindow?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly reasoningVariants?: ReadonlyArray<string> | undefined;
}

export interface HarnessProviderRegistration {
  readonly harnessProviderId: string;
  readonly baseProviderId: string;
  readonly name: string;
  readonly packageName: string;
  readonly apiKey?: string | undefined;
  readonly credential?: HarnessCredentialConfig | undefined;
  readonly baseUrl?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
  readonly explicitModelId?: string | undefined;
  readonly customModels?: ReadonlyArray<CustomModelSetting> | undefined;
  readonly catalogModels?: ReadonlyArray<ServerProviderModel> | undefined;
  readonly modelOverrides?: Readonly<Record<string, HarnessWrappedModelOverride>> | undefined;
  readonly transport?: HarnessModelTransport | undefined;
  readonly enabled: boolean;
}

export interface WrappedProviderRegistration {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly harnessProviderId?: string | undefined;
  readonly baseProviderId: string;
  readonly name: string;
  readonly packageName: string;
  readonly apiKey?: string | undefined;
  readonly credential?: HarnessCredentialConfig | undefined;
  readonly baseUrl?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
  readonly models?: ReadonlyArray<ServerProviderModel> | undefined;
  readonly modelOverrides?: Readonly<Record<string, HarnessWrappedModelOverride>> | undefined;
  readonly explicitModelId?: string | undefined;
  readonly customModels?: ReadonlyArray<CustomModelSetting> | undefined;
  readonly transport?: HarnessModelTransport | undefined;
  readonly enabled: boolean;
}

/** One update from the AI's browser or desktop, shaped for a live viewport client. */
export type ComputerViewportUpdate =
  | {
      readonly type: "started";
      readonly viewport: ComputerEvent.Viewport;
      readonly url?: string;
      readonly title?: string;
      readonly streamURL?: string;
    }
  | {
      readonly type: "navigated";
      readonly viewport: ComputerEvent.Viewport;
      readonly url: string;
      readonly title?: string;
    }
  | {
      readonly type: "action";
      readonly viewport: ComputerEvent.Viewport;
      readonly action: string;
      readonly detail?: string;
      readonly x?: number;
      readonly y?: number;
    }
  | {
      readonly type: "frame";
      readonly viewport: ComputerEvent.Viewport;
      readonly data: string;
      readonly mimeType: string;
      readonly width: number;
      readonly height: number;
    }
  | { readonly type: "stopped"; readonly viewport: ComputerEvent.Viewport }
  | { readonly type: "control"; readonly mode: Computer.ControlMode };

/** What a person can do to the AI's browser from the live viewport. */
export type ComputerViewportInput =
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "back" }
  | { readonly type: "forward" }
  | { readonly type: "reload" }
  | { readonly type: "click"; readonly x: number; readonly y: number }
  | { readonly type: "type"; readonly text: string; readonly submit?: boolean }
  | { readonly type: "scroll"; readonly direction: "up" | "down"; readonly amount?: number }
  | { readonly type: "key"; readonly key: string };

const toViewportUpdate = (event: HarnessEvent.Payload): ComputerViewportUpdate | null => {
  switch (event.type) {
    case ComputerEvent.Started.type: {
      const data = event.data as (typeof ComputerEvent.Started.Type)["data"];
      return {
        type: "started",
        viewport: data.viewport,
        ...(data.url !== undefined ? { url: data.url } : {}),
        ...(data.streamURL !== undefined ? { streamURL: data.streamURL } : {}),
      };
    }
    case ComputerEvent.Navigated.type: {
      const data = event.data as (typeof ComputerEvent.Navigated.Type)["data"];
      return {
        type: "navigated",
        viewport: data.viewport,
        url: data.url,
        ...(data.title !== undefined ? { title: data.title } : {}),
      };
    }
    case ComputerEvent.Actioned.type: {
      const data = event.data as (typeof ComputerEvent.Actioned.Type)["data"];
      return {
        type: "action",
        viewport: data.viewport,
        action: data.action,
        ...(data.detail !== undefined ? { detail: data.detail } : {}),
        ...(data.x !== undefined ? { x: data.x } : {}),
        ...(data.y !== undefined ? { y: data.y } : {}),
      };
    }
    case ComputerEvent.Frame.type: {
      const data = event.data as (typeof ComputerEvent.Frame.Type)["data"];
      return {
        type: "frame",
        viewport: data.viewport,
        data: data.data,
        mimeType: data.mimeType,
        width: data.width,
        height: data.height,
      };
    }
    case ComputerEvent.Stopped.type: {
      const data = event.data as (typeof ComputerEvent.Stopped.Type)["data"];
      return { type: "stopped", viewport: data.viewport };
    }
    default:
      return null;
  }
};

const REASONING_OPTION_IDS = new Set([
  "reasoning",
  "reasoningEffort",
  "effort",
  "thinking",
  "variant",
  "thought_level",
]);

const IGNORED_REASONING_VALUES = new Set(["", "default", "__default__", "auto"]);

function parseContextTokens(raw: string): number | undefined {
  const normalized = raw.trim().toLowerCase().replaceAll("_", "").replaceAll(",", "");
  if (!normalized) return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*([km])?$/u.exec(normalized);
  if (!match) return undefined;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const unit = match[2];
  if (unit === "m") return Math.round(num * 1_000_000);
  if (unit === "k") return Math.round(num * 1_000);
  return Math.round(num);
}

function parseContextWindow(
  model: ServerProviderModel,
  override?: HarnessWrappedModelOverride,
): number | undefined {
  if (override?.contextWindow !== undefined && override.contextWindow > 0) {
    return override.contextWindow;
  }
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const contextDescriptor = descriptors.find(
    (descriptor) =>
      descriptor.type === "select" &&
      (descriptor.id === "contextWindow" || descriptor.id === "context"),
  );
  if (!contextDescriptor || contextDescriptor.type !== "select") return undefined;
  const preferred =
    contextDescriptor.options.find((option) => option.id === contextDescriptor.currentValue) ??
    contextDescriptor.options.find((option) => option.isDefault) ??
    contextDescriptor.options.reduce<(typeof contextDescriptor.options)[number] | undefined>(
      (best, option) => {
        const bestTokens = best ? (parseContextTokens(best.id) ?? 0) : 0;
        const optionTokens = parseContextTokens(option.id) ?? 0;
        return optionTokens > bestTokens ? option : best;
      },
      undefined,
    );
  return preferred ? parseContextTokens(preferred.id) : undefined;
}

function extractReasoningVariants(
  model: ServerProviderModel,
  override?: HarnessWrappedModelOverride,
): ReadonlyArray<string> {
  if (override?.reasoningVariants !== undefined) {
    return override.reasoningVariants;
  }
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const descriptor = descriptors.find(
    (item) =>
      item.type === "select" && (item.role === "reasoning" || REASONING_OPTION_IDS.has(item.id)),
  );
  if (!descriptor || descriptor.type !== "select") return [];
  const promptInjected = new Set(descriptor.promptInjectedValues ?? []);
  const values: Array<string> = [];
  for (const option of descriptor.options) {
    const id = option.id.trim();
    if (IGNORED_REASONING_VALUES.has(id) || promptInjected.has(id)) continue;
    if (!values.includes(id)) values.push(id);
  }
  return values;
}

function registrationFingerprint(reg: HarnessProviderRegistration): string {
  const { transport: _transport, ...serializable } = reg;
  return JSON.stringify(serializable) ?? "";
}

function wrapAIServiceWithTransports(
  base: AI.Interface,
  transports: ReadonlyMap<string, HarnessModelTransport>,
  preferBase: boolean,
): AI.Interface {
  const resolveTransport = (request: LLMRequest): HarnessModelTransport | undefined =>
    preferBase ? undefined : transports.get(String(request.model.provider));

  const stream: AI.Interface["stream"] = (request, options) => {
    const transport = resolveTransport(request);
    if (!transport) return base.stream(request, options);
    return transport({
      harnessProviderId: String(request.model.provider),
      modelId: String(request.model.id),
      request,
      options,
    });
  };

  const generate: AI.Interface["generate"] = Effect.fn("HarnessRuntime.AI.generate")(
    function* (request, options) {
      const transport = resolveTransport(request);
      if (!transport) return yield* base.generate(request, options);

      const slots: Array<
        | { readonly kind: "text" | "reasoning"; readonly id: string; chunks: Array<string> }
        | { readonly kind: "part"; readonly part: AssistantMessage["content"][number] }
      > = [];
      const textById = new Map<
        string,
        { readonly kind: "text"; readonly id: string; chunks: Array<string> }
      >();
      const reasoningById = new Map<
        string,
        { readonly kind: "reasoning"; readonly id: string; chunks: Array<string> }
      >();
      let usage: Usage | undefined;
      let finish: FinishDetails | undefined;

      yield* stream(request, options).pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (event.type === "raw") return;
            if ("usage" in event && event.usage !== undefined) {
              usage = event.usage;
            }
            switch (event.type) {
              case "text-start": {
                if (!textById.has(event.id)) {
                  const slot = { kind: "text" as const, id: event.id, chunks: [] };
                  textById.set(event.id, slot);
                  slots.push(slot);
                }
                break;
              }
              case "text-delta": {
                let slot = textById.get(event.id);
                if (!slot) {
                  slot = { kind: "text" as const, id: event.id, chunks: [] };
                  textById.set(event.id, slot);
                  slots.push(slot);
                }
                if (event.text.length > 0) slot.chunks.push(event.text);
                break;
              }
              case "text-end": {
                if (event.text !== undefined) {
                  let slot = textById.get(event.id);
                  if (!slot) {
                    slot = { kind: "text" as const, id: event.id, chunks: [] };
                    textById.set(event.id, slot);
                    slots.push(slot);
                  }
                  slot.chunks.length = 0;
                  slot.chunks.push(event.text);
                }
                break;
              }
              case "reasoning-start": {
                if (!reasoningById.has(event.id)) {
                  const slot = { kind: "reasoning" as const, id: event.id, chunks: [] };
                  reasoningById.set(event.id, slot);
                  slots.push(slot);
                }
                break;
              }
              case "reasoning-delta": {
                let slot = reasoningById.get(event.id);
                if (!slot) {
                  slot = { kind: "reasoning" as const, id: event.id, chunks: [] };
                  reasoningById.set(event.id, slot);
                  slots.push(slot);
                }
                if (event.text.length > 0) slot.chunks.push(event.text);
                break;
              }
              case "reasoning-end": {
                if (event.text !== undefined) {
                  let slot = reasoningById.get(event.id);
                  if (!slot) {
                    slot = { kind: "reasoning" as const, id: event.id, chunks: [] };
                    reasoningById.set(event.id, slot);
                    slots.push(slot);
                  }
                  slot.chunks.length = 0;
                  slot.chunks.push(event.text);
                }
                break;
              }
              case "tool-call":
                slots.push({
                  kind: "part",
                  part: ToolCallPart.make({
                    id: event.id,
                    name: event.name,
                    namespace: event.namespace,
                    input: event.input,
                    ...(event.providerExecuted !== undefined
                      ? { providerExecuted: event.providerExecuted }
                      : {}),
                    ...(event.native !== undefined ? { native: event.native } : {}),
                  }),
                });
                break;
              case "tool-result":
                slots.push({
                  kind: "part",
                  part: ToolResultPart.make({
                    id: event.id,
                    name: event.name,
                    namespace: event.namespace,
                    result: event.result,
                    ...(event.providerExecuted !== undefined
                      ? { providerExecuted: event.providerExecuted }
                      : {}),
                    ...(event.native !== undefined ? { native: event.native } : {}),
                  }),
                });
                break;
              case "finish":
                finish = {
                  reason: event.reason,
                  ...(event.detail !== undefined ? { detail: event.detail } : {}),
                  ...(event.raw !== undefined ? { raw: event.raw } : {}),
                };
                break;
            }
          }),
        ),
      );

      if (finish === undefined) {
        return yield* new AIError({
          reason: new AIError.Incomplete({
            message: "Model stream ended without a finish event",
            finish: { reason: "unknown" },
          }),
        });
      }

      const content: Array<AssistantMessage["content"][number]> = slots.map((slot) =>
        slot.kind === "part" ? slot.part : { type: slot.kind, text: slot.chunks.join("") },
      );

      return {
        message: new AssistantMessage({ role: "assistant", content }),
        ...(usage !== undefined ? { usage } : {}),
        finish,
      } satisfies TextResponse;
    },
  );

  return {
    ...base,
    stream,
    generate,
  };
}

export type HarnessComputerBrowserFactory = (
  input: Computer.BrowserOptions & { readonly threadID: string | undefined },
) => Effect.Effect<Computer.BrowserSession, Computer.Error, Scope.Scope>;

export interface HarnessRuntimeOptions {
  readonly stateDir: string;
  readonly dbPath?: string | undefined;
  readonly disableFileWatcher?: boolean | undefined;
  readonly fetchModelsDev?: boolean | undefined;
  readonly fetch?: Fetch | undefined;
  readonly aiLayer?: Layer.Layer<AI.Service> | undefined;
  readonly overrideTransportsWithAiLayer?: boolean | undefined;
  readonly browserFactory?: HarnessComputerBrowserFactory | undefined;
}

export interface HarnessRuntimeService {
  readonly stateDir: string;
  readonly sessions: Session.Interface;
  readonly bus: Bus.Interface;
  readonly computer: Computer.Interface;
  readonly credentials: Credential.Interface;
  readonly locations: LocationServiceMap.Interface;
  readonly withLocation: <A, E>(
    cwd: string,
    effect: Effect.Effect<A, E, LocationServices>,
  ) => Effect.Effect<A, E>;
  readonly registerProviderConfig: (
    registration: HarnessProviderRegistration,
  ) => Effect.Effect<void>;
  readonly registerWrappedProvider: (
    registration: WrappedProviderRegistration,
  ) => Effect.Effect<string>;
  readonly listModels: (
    harnessProviderId: string,
    cwd?: string,
  ) => Effect.Effect<ReadonlyArray<Model.Info>>;
  readonly listProviders: (cwd?: string) => Effect.Effect<ReadonlyArray<Provider.Info>>;
  /** Associates a harness session with the app thread that owns it, so the web can follow its viewports. */
  readonly bindComputerSession: (sessionID: string, threadID: string) => void;
  /** Returns the computer session bound to a thread, binding a synthetic `ses_mcp_` session when needed. */
  readonly ensureComputerSession: (threadID: string) => SessionID;
  /** Live browser and desktop updates for a thread, with the viewports already open. */
  readonly computerViewport: (threadID: string) => Stream.Stream<ComputerViewportUpdate>;
  /** Drives the thread's AI browser on behalf of a person watching it. */
  readonly computerInput: (
    threadID: string,
    input: ComputerViewportInput,
  ) => Effect.Effect<void, Computer.Error>;
  /** Pauses, resumes, or hands direct control of the AI's viewports to the viewer. */
  readonly computerSetControl: (
    threadID: string,
    mode: Computer.ControlMode,
  ) => Effect.Effect<void>;
}

export class HarnessRuntime extends Context.Service<HarnessRuntime, HarnessRuntimeService>()(
  "@deckcode/provider-harness/server/HarnessRuntime",
) {
  static layer = (options: HarnessRuntimeOptions): Layer.Layer<HarnessRuntime> =>
    Layer.effect(
      HarnessRuntime,
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        const resolvedStateDir = NodePath.resolve(options.stateDir);
        const resolvedDbPath = options.dbPath ?? NodePath.join(resolvedStateDir, "harness.db");
        if (resolvedDbPath !== ":memory:") {
          NodeFS.mkdirSync(NodePath.dirname(resolvedDbPath), { recursive: true });
        }
        const harnessRoot = NodePath.join(resolvedStateDir, "harness");
        const dirs = {
          home: resolvedStateDir,
          data: NodePath.join(harnessRoot, "data"),
          cache: NodePath.join(harnessRoot, "cache"),
          config: NodePath.join(harnessRoot, "config"),
          state: NodePath.join(harnessRoot, "state"),
          tmp: NodePath.join(harnessRoot, "tmp"),
          bin: NodePath.join(harnessRoot, "bin"),
          log: NodePath.join(harnessRoot, "log"),
          repos: NodePath.join(harnessRoot, "repos"),
        } as const;
        for (const dir of Object.values(dirs)) {
          NodeFS.mkdirSync(dir, { recursive: true });
        }

        const transports = new Map<string, HarnessModelTransport>();
        const preferAiLayer = options.overrideTransportsWithAiLayer === true;

        const wrappedAiNode = options.aiLayer
          ? makeGlobalNode({
              service: AI.Service,
              layer: Layer.effect(
                AI.Service,
                Effect.map(AI.Service, (base) =>
                  wrapAIServiceWithTransports(base, transports, preferAiLayer),
                ),
              ).pipe(Layer.provide(options.aiLayer)),
              deps: [],
            })
          : makeGlobalNode({
              service: AI.Service,
              layer: Layer.effect(
                AI.Service,
                Effect.map(AI.Service, (base) =>
                  wrapAIServiceWithTransports(base, transports, false),
                ),
              ).pipe(
                Layer.provide(
                  AI.layer.pipe(
                    Layer.provide(
                      Layer.effect(HttpClient.HttpClient, Effect.service(AIHttpClient)),
                    ),
                  ),
                ),
              ),
              deps: [aiHttpClient],
            });

        const computerThreads = new Map<string, string>();
        const threadComputers = new Map<string, string>();
        const resolveThreadIdForSession = (sessionID: string): string | undefined => {
          const direct = computerThreads.get(sessionID);
          if (direct !== undefined) return direct;
          return sessionID.startsWith("ses_mcp_") ? sessionID.slice("ses_mcp_".length) : undefined;
        };

        const watchEnabled = options.disableFileWatcher === false;
        const replacements: LayerNode.Replacements = [
          ...(options.browserFactory
            ? [
                Computer.node.replace(
                  Computer.configured({
                    browserFactory: (input) =>
                      options.browserFactory!({
                        ...input,
                        threadID: resolveThreadIdForSession(input.sessionID),
                      }),
                  }),
                ),
              ]
            : []),
          CodeModeApi.node.replace(
            Layer.succeed(
              CodeModeApi.Service,
              CodeModeApi.Service.of({
                fetch: Effect.fn("CodeModeApi.Service.fetch")(function* () {
                  return yield* new CodeModeUnavailableError({
                    message: "CodeMode HTTP API is unavailable in embedded mode.",
                  });
                }),
              }),
            ),
          ),
          Global.node.replace(Global.layerWith(dirs)),
          Database.node.replace(Database.configured({ path: resolvedDbPath })),
          WorkspaceConnector.node.replace(Workspace.connectorNode),
          Bus.node.replace(Bus.configured({ persist: false })),
          ModelsDev.node.replace(ModelsDev.configured({ fetch: options.fetchModelsDev ?? false })),
          Watcher.node.replace(Watcher.configured({ enabled: watchEnabled })),
          FileWatch.node.replace(FileWatch.configured({ enabled: watchEnabled })),
          FileSystemSearch.node.replace(FileSystemSearch.configured({ fff: false })),
          App.node.replace(App.configured({ name: "deck-code", channel: "desktop" })),
          httpFetch.replace(fetchLayer(options.fetch)),
          aiClient.replace(wrappedAiNode),
        ];

        const coreLayer = AppNodeBuilder.build(applicationServices, replacements).pipe(
          Layer.provide(FetchHttpClient.layer),
        );
        const coreContext = yield* Layer.buildWithScope(coreLayer, scope).pipe(Effect.orDie);

        const sessions = Context.get(coreContext, Session.Service);
        const bus = Context.get(coreContext, Bus.Service);
        const computer = Context.get(coreContext, Computer.Service);
        const credentials = Context.get(coreContext, Credential.Service);
        const locations = Context.get(coreContext, LocationServiceMap.Service);
        const sdkPlugins = Context.get(coreContext, SdkPlugins.Service);

        // Threads name viewports; harness sessions own them. Both directions stay small and
        // outlive turns, since a panel can attach long after the AI opened its browser.
        const forgetComputerSession = (sessionID: string) => {
          const threadID = computerThreads.get(sessionID);
          if (threadID === undefined) return;
          computerThreads.delete(sessionID);
          if (threadComputers.get(threadID) === sessionID) threadComputers.delete(threadID);
        };
        const bindComputerSession: HarnessRuntimeService["bindComputerSession"] = (
          sessionID,
          threadID,
        ) => {
          computerThreads.set(sessionID, threadID);
          threadComputers.set(threadID, sessionID);
        };
        const decodeSessionId = Schema.decodeUnknownOption(SessionID);
        const ensureComputerSession: HarnessRuntimeService["ensureComputerSession"] = (
          threadID,
        ) => {
          const existing = threadComputers.get(threadID);
          if (existing !== undefined) {
            const parsed = decodeSessionId(existing);
            if (Option.isSome(parsed)) return parsed.value;
          }
          const sessionID = SessionID.make(`ses_mcp_${threadID}`);
          bindComputerSession(sessionID, threadID);
          return sessionID;
        };
        yield* bus.subscribe(Deleted).pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => forgetComputerSession(event.data.sessionID)),
          ),
          Effect.forkScoped,
        );

        const computerControlListeners = new Map<
          string,
          Set<(mode: Computer.ControlMode) => void>
        >();
        const notifyComputerControl = (threadID: string, mode: Computer.ControlMode) => {
          const listeners = computerControlListeners.get(threadID);
          if (!listeners) return;
          for (const listener of listeners) listener(mode);
        };

        const computerViewport: HarnessRuntimeService["computerViewport"] = (threadID) => {
          const sessionID = threadComputers.get(threadID);
          const current =
            sessionID === undefined
              ? Stream.empty
              : Stream.concat(
                  Stream.fromEffect(computer.status(SessionID.make(sessionID))).pipe(
                    Stream.flattenIterable,
                    Stream.map((status): ComputerViewportUpdate => ({
                      type: "started",
                      ...status,
                    })),
                  ),
                  Stream.succeed<ComputerViewportUpdate>({
                    type: "control",
                    mode: computer.control(SessionID.make(sessionID)),
                  }),
                );
          const live = bus.subscribe().pipe(
            Stream.filter((event) => {
              const raw = event.data as { readonly sessionID?: unknown } | null | undefined;
              return (
                typeof raw?.sessionID === "string" &&
                computerThreads.get(raw.sessionID) === threadID
              );
            }),
            Stream.map(toViewportUpdate),
            Stream.filter((update): update is ComputerViewportUpdate => update !== null),
          );
          const controlStream = Stream.callback<ComputerViewportUpdate>((queue) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                let listeners = computerControlListeners.get(threadID);
                if (!listeners) {
                  listeners = new Set();
                  computerControlListeners.set(threadID, listeners);
                }
                const listener = (mode: Computer.ControlMode) => {
                  void Queue.offerUnsafe(queue, { type: "control", mode });
                };
                listeners.add(listener);
                return () => {
                  listeners.delete(listener);
                  if (listeners.size === 0) computerControlListeners.delete(threadID);
                };
              }),
              (cleanup) => Effect.sync(cleanup),
            ),
          );
          return Stream.concat(current, Stream.merge(live, controlStream));
        };

        const computerInput: HarnessRuntimeService["computerInput"] = Effect.fn(
          "HarnessRuntime.computerInput",
        )(function* (threadID, input) {
          const sessionID = threadComputers.get(threadID);
          if (sessionID === undefined) {
            return yield* new Computer.UnavailableError({
              viewport: "browser",
              reason: "This thread has not opened a browser.",
            });
          }
          const browser = yield* computer.browser(SessionID.make(sessionID));
          switch (input.type) {
            case "navigate":
              return yield* browser.navigate(input.url).pipe(Effect.asVoid);
            case "back":
              return yield* browser.back().pipe(Effect.asVoid);
            case "forward":
              return yield* browser.forward().pipe(Effect.asVoid);
            case "reload":
              return yield* browser.reload().pipe(Effect.asVoid);
            case "click":
              return yield* browser.click({ x: input.x, y: input.y });
            case "type":
              return yield* browser.type({ text: input.text, submit: input.submit ?? false });
            case "scroll":
              return yield* browser.scroll({
                direction: input.direction,
                ...(input.amount !== undefined ? { amount: input.amount } : {}),
              });
            case "key":
              return yield* browser.pressKey(input.key);
          }
        });

        const computerSetControl: HarnessRuntimeService["computerSetControl"] = Effect.fn(
          "HarnessRuntime.computerSetControl",
        )(function* (threadID, mode) {
          const sessionID = threadComputers.get(threadID);
          if (sessionID === undefined) return;
          yield* computer.setControl(SessionID.make(sessionID), mode);
          notifyComputerControl(threadID, mode);
        });

        const registrations = new Map<string, HarnessProviderRegistration>();
        const lastApplied = new Map<
          string,
          { readonly fingerprint: string; readonly transport: HarnessModelTransport | undefined }
        >();
        const reloaders = new Set<() => Effect.Effect<void>>();

        yield* sdkPlugins.register(
          define({
            id: "deckcode.harness.providers",
            effect: Effect.fn("DeckCodeHarnessProvidersPlugin")(function* (ctx) {
              const reload = () =>
                ctx.integration
                  .reload()
                  .pipe(Effect.andThen(ctx.provider.reload()), Effect.andThen(ctx.model.reload()));
              reloaders.add(reload);
              yield* Scope.addFinalizer(
                yield* Scope.Scope,
                Effect.sync(() => {
                  reloaders.delete(reload);
                }),
              );

              yield* ctx.integration.transform((integrations) => {
                for (const reg of registrations.values()) {
                  const integrationID = reg.harnessProviderId;
                  if (!integrations.get(integrationID)) {
                    integrations.method.update({
                      integrationID,
                      method: { type: "key", label: "API Key" },
                    });
                    integrations.update(integrationID, (item) => {
                      item.name = reg.name;
                    });
                  }
                }
              });

              yield* ctx.provider.transform((providers) => {
                for (const reg of registrations.values()) {
                  const targetID = Provider.ID.make(reg.harnessProviderId);
                  const usesCustomTransport = reg.transport !== undefined;
                  const effectivePackage = usesCustomTransport
                    ? "@opencode/ai/providers/openai-compatible"
                    : reg.packageName;
                  const effectiveCanonical = usesCustomTransport
                    ? targetID
                    : Provider.ID.make(reg.baseProviderId);
                  const effectiveBaseUrl =
                    reg.baseUrl ??
                    (usesCustomTransport ? "https://harness-transport.local/v1" : undefined);
                  const baseRecord = providers.get(Provider.ID.make(reg.baseProviderId));

                  if (!providers.get(targetID)) {
                    if (baseRecord && !usesCustomTransport) {
                      providers.add({
                        info: {
                          ...structuredClone(baseRecord.provider),
                          id: targetID,
                          canonical: effectiveCanonical,
                          integrationID: Integration.ID.make(reg.harnessProviderId),
                          name: reg.name,
                          activation: reg.enabled ? "enabled" : "disabled",
                          package: effectivePackage,
                        },
                        models: Array.from(baseRecord.models.values()),
                      });
                    } else {
                      providers.add({
                        info: {
                          id: targetID,
                          canonical: effectiveCanonical,
                          integrationID: Integration.ID.make(reg.harnessProviderId),
                          name: reg.name,
                          activation: reg.enabled ? "enabled" : "disabled",
                          package: effectivePackage,
                        },
                        models: [],
                      });
                    }
                  }

                  providers.update(targetID, (provider) => {
                    provider.name = reg.name;
                    provider.activation = reg.enabled ? "enabled" : "disabled";
                    provider.integrationID = Integration.ID.make(reg.harnessProviderId);
                    provider.canonical = effectiveCanonical;
                    provider.package = effectivePackage;
                    if (reg.settings !== undefined || effectiveBaseUrl !== undefined) {
                      const nextSettings: Record<string, unknown> = usesCustomTransport
                        ? {}
                        : { ...provider.settings };
                      if (reg.settings) {
                        for (const [key, value] of Object.entries(reg.settings)) {
                          if (value !== undefined) nextSettings[key] = value;
                        }
                      }
                      if (effectiveBaseUrl) {
                        nextSettings.baseURL = effectiveBaseUrl;
                      }
                      provider.settings = nextSettings as Provider.Settings;
                    }
                    if (reg.headers && Object.keys(reg.headers).length > 0) {
                      provider.headers = Provider.mergeHeaders(provider.headers, reg.headers);
                    }
                  });

                  if (effectiveBaseUrl) {
                    for (const [modelID, model] of providers.get(targetID)?.models ?? []) {
                      if (model.settings?.baseURL !== undefined) {
                        providers.models.update(targetID, modelID, (draft) => {
                          if (draft.settings) {
                            delete draft.settings.baseURL;
                          }
                        });
                      }
                    }
                  }

                  for (const catalogModel of reg.catalogModels ?? []) {
                    const candidateIds = [catalogModel.slug, ...(catalogModel.aliases ?? [])];
                    for (const rawId of candidateIds) {
                      const trimmed = rawId.trim();
                      if (!trimmed) continue;
                      const id = Model.ID.make(trimmed);
                      const override =
                        reg.modelOverrides?.[trimmed] ?? reg.modelOverrides?.[catalogModel.slug];
                      const apiModelId = override?.apiModelId?.trim() || catalogModel.slug.trim();
                      const modelPackage = override?.packageName ?? effectivePackage;
                      const modelBaseUrl = override?.baseUrl ?? effectiveBaseUrl;
                      const baseMatch =
                        !usesCustomTransport && !override?.packageName
                          ? (baseRecord?.models.get(Model.ID.make(apiModelId)) ??
                            baseRecord?.models.get(Model.ID.make(catalogModel.slug.trim())))
                          : undefined;
                      const contextWindow = parseContextWindow(catalogModel, override);
                      const reasoningVariants = extractReasoningVariants(catalogModel, override);

                      providers.models.update(targetID, id, (draft) => {
                        if (baseMatch) {
                          if (baseMatch.family !== undefined) draft.family = baseMatch.family;
                          const capabilities: {
                            tools: boolean;
                            freeform?: Array<"lark" | "regex" | "text">;
                            input: Array<string>;
                            output: Array<string>;
                            temperature?: boolean;
                          } = {
                            tools: baseMatch.capabilities.tools,
                            input: [...baseMatch.capabilities.input],
                            output: [...baseMatch.capabilities.output],
                            ...(baseMatch.capabilities.temperature !== undefined
                              ? { temperature: baseMatch.capabilities.temperature }
                              : {}),
                            ...(baseMatch.capabilities.freeform !== undefined
                              ? { freeform: [...baseMatch.capabilities.freeform] }
                              : {}),
                          };
                          draft.capabilities = capabilities;
                          if (baseMatch.compatibility !== undefined) {
                            draft.compatibility = structuredClone(baseMatch.compatibility);
                          }
                          draft.cost = baseMatch.cost.map((tier) => structuredClone(tier));
                          draft.limit = structuredClone(baseMatch.limit);
                          draft.variants = baseMatch.variants.map((variant) =>
                            structuredClone(variant),
                          );
                        }
                        draft.name = catalogModel.name.trim() || trimmed;
                        draft.modelID = Model.ID.make(apiModelId);
                        draft.package = modelPackage;
                        draft.canonical = effectiveCanonical;
                        draft.enabled = true;
                        draft.status = "active";
                        draft.capabilities = {
                          ...draft.capabilities,
                          tools: true,
                          input:
                            draft.capabilities.input.length > 0
                              ? draft.capabilities.input
                              : ["text", "image"],
                          output:
                            draft.capabilities.output.length > 0
                              ? draft.capabilities.output
                              : ["text"],
                        };
                        if (contextWindow !== undefined || override?.outputTokens !== undefined) {
                          draft.limit = {
                            ...draft.limit,
                            ...(contextWindow !== undefined ? { context: contextWindow } : {}),
                            ...(override?.outputTokens !== undefined
                              ? { output: override.outputTokens }
                              : {}),
                          };
                        }
                        if (modelBaseUrl) {
                          draft.settings = { ...draft.settings, baseURL: modelBaseUrl };
                        }
                        if (override?.headers && Object.keys(override.headers).length > 0) {
                          draft.headers = Provider.mergeHeaders(draft.headers, override.headers);
                        }
                        if (reasoningVariants.length > 0) {
                          const resolved = Variant.resolve(draft as Model.Info, [
                            { type: "effort", values: reasoningVariants },
                          ]);
                          draft.variants =
                            resolved.length > 0
                              ? resolved.map((variant) => structuredClone(variant))
                              : reasoningVariants.map((variant) => ({
                                  id: Model.VariantID.make(variant),
                                }));
                        }
                      });
                    }
                  }

                  const addCustomModel = (slug: string, name?: string) => {
                    const trimmed = slug.trim();
                    if (!trimmed) return;
                    const id = Model.ID.make(trimmed);
                    const override = reg.modelOverrides?.[trimmed];
                    const apiModelId = override?.apiModelId?.trim() || trimmed;
                    const modelPackage = override?.packageName ?? effectivePackage;
                    const modelBaseUrl = override?.baseUrl ?? effectiveBaseUrl;
                    providers.models.update(targetID, id, (draft) => {
                      draft.name = name?.trim() || trimmed;
                      draft.modelID = Model.ID.make(apiModelId);
                      draft.package = modelPackage;
                      draft.canonical = effectiveCanonical;
                      draft.enabled = true;
                      draft.status = "active";
                      draft.capabilities = {
                        ...draft.capabilities,
                        tools: true,
                        input:
                          draft.capabilities.input.length > 0
                            ? draft.capabilities.input
                            : ["text", "image"],
                        output:
                          draft.capabilities.output.length > 0
                            ? draft.capabilities.output
                            : ["text"],
                      };
                      if (
                        override?.contextWindow !== undefined ||
                        override?.outputTokens !== undefined
                      ) {
                        draft.limit = {
                          ...draft.limit,
                          ...(override.contextWindow !== undefined
                            ? { context: override.contextWindow }
                            : {}),
                          ...(override.outputTokens !== undefined
                            ? { output: override.outputTokens }
                            : {}),
                        };
                      }
                      if (modelBaseUrl) {
                        draft.settings = { ...draft.settings, baseURL: modelBaseUrl };
                      }
                      if (override?.headers && Object.keys(override.headers).length > 0) {
                        draft.headers = Provider.mergeHeaders(draft.headers, override.headers);
                      }
                      if (override?.reasoningVariants && override.reasoningVariants.length > 0) {
                        const resolved = Variant.resolve(draft as Model.Info, [
                          { type: "effort", values: override.reasoningVariants },
                        ]);
                        draft.variants =
                          resolved.length > 0
                            ? resolved.map((variant) => structuredClone(variant))
                            : override.reasoningVariants.map((variant) => ({
                                id: Model.VariantID.make(variant),
                              }));
                      }
                    });
                  };

                  if (reg.explicitModelId) {
                    addCustomModel(reg.explicitModelId);
                  }
                  for (const custom of reg.customModels ?? []) {
                    if (typeof custom === "string") {
                      addCustomModel(custom);
                    } else {
                      addCustomModel(custom.slug, custom.name);
                    }
                  }
                }
              });

              yield* ctx.model.transform((models) => {
                for (const reg of registrations.values()) {
                  if (!reg.enabled) continue;
                  const targetID = Provider.ID.make(reg.harnessProviderId);
                  const ensureIds = new Set<string>();
                  if (reg.explicitModelId?.trim()) {
                    ensureIds.add(reg.explicitModelId.trim());
                  }
                  for (const catalogModel of reg.catalogModels ?? []) {
                    const slug = catalogModel.slug.trim();
                    if (slug) ensureIds.add(slug);
                    for (const alias of catalogModel.aliases ?? []) {
                      const trimmedAlias = alias.trim();
                      if (trimmedAlias) ensureIds.add(trimmedAlias);
                    }
                  }
                  for (const custom of reg.customModels ?? []) {
                    const slug = (typeof custom === "string" ? custom : custom.slug).trim();
                    if (slug) ensureIds.add(slug);
                  }
                  for (const model of models.list(targetID)) {
                    if (ensureIds.has(String(model.id))) {
                      models.update(targetID, model.id, (draft) => {
                        draft.enabled = true;
                      });
                    }
                  }
                }
              });
            }),
          }),
        );

        const withLocation: HarnessRuntimeService["withLocation"] = (cwd, effect) => {
          const ref = Location.Ref.make({ directory: AbsolutePath.make(NodePath.resolve(cwd)) });
          return Effect.scoped(
            locations.contextEffect(ref).pipe(Effect.flatMap((ctx) => Effect.provide(effect, ctx))),
          ).pipe(Effect.orDie);
        };

        const registerProviderConfig: HarnessRuntimeService["registerProviderConfig"] = Effect.fn(
          "HarnessRuntime.registerProviderConfig",
        )(function* (reg) {
          const fingerprint = registrationFingerprint(reg);
          const previous = lastApplied.get(reg.harnessProviderId);
          if (
            previous !== undefined &&
            previous.fingerprint === fingerprint &&
            previous.transport === reg.transport
          ) {
            return;
          }

          registrations.set(reg.harnessProviderId, reg);
          if (reg.transport) {
            transports.set(reg.harnessProviderId, reg.transport);
          } else {
            transports.delete(reg.harnessProviderId);
          }

          const integrationID = Integration.ID.make(reg.harnessProviderId);
          const existing = yield* credentials.list(integrationID);
          const desiredCredential = reg.credential
            ? reg.credential.token.trim().length > 0
              ? { type: reg.credential.type, token: reg.credential.token.trim() }
              : undefined
            : reg.apiKey?.trim()
              ? { type: "key" as const, token: reg.apiKey.trim() }
              : undefined;

          const desiredValue =
            desiredCredential === undefined
              ? undefined
              : desiredCredential.type === "oauth"
                ? Credential.OAuth.make({
                    type: "oauth",
                    methodID: Integration.MethodID.make("deck-wrapped-oauth"),
                    access: desiredCredential.token,
                    refresh: "",
                    expires: 0,
                  })
                : Credential.Key.make({
                    type: "key",
                    key: desiredCredential.token,
                  });

          if (desiredValue !== undefined && desiredCredential !== undefined) {
            const first = existing[0];
            if (existing.length === 1 && first && first.value.type === desiredValue.type) {
              const currentToken =
                first.value.type === "oauth"
                  ? first.value.access
                  : first.value.type === "key"
                    ? first.value.key
                    : "";
              if (currentToken !== desiredCredential.token) {
                yield* credentials.update(first.id, { value: desiredValue });
              }
            } else {
              for (const item of existing) {
                yield* credentials.remove(item.id);
              }
              yield* credentials.create({
                integrationID,
                value: desiredValue,
                label: "default",
                activate: true,
              });
            }
          } else {
            for (const item of existing) {
              yield* credentials.remove(item.id);
            }
          }

          lastApplied.set(reg.harnessProviderId, { fingerprint, transport: reg.transport });

          yield* Effect.forEach(Array.from(reloaders), (reload) => reload(), {
            discard: true,
          });
        });

        const registerWrappedProvider: HarnessRuntimeService["registerWrappedProvider"] = Effect.fn(
          "HarnessRuntime.registerWrappedProvider",
        )(function* (reg) {
          const harnessProviderId = reg.harnessProviderId ?? `deck-wrapped-${reg.instanceId}`;
          yield* registerProviderConfig({
            harnessProviderId,
            baseProviderId: reg.baseProviderId,
            name: reg.name,
            packageName: reg.packageName,
            apiKey: reg.apiKey,
            credential: reg.credential,
            baseUrl: reg.baseUrl,
            headers: reg.headers,
            settings: reg.settings,
            catalogModels: reg.models,
            modelOverrides: reg.modelOverrides,
            explicitModelId: reg.explicitModelId,
            customModels: reg.customModels,
            transport: reg.transport,
            enabled: reg.enabled,
          });
          return harnessProviderId;
        });

        const listModels: HarnessRuntimeService["listModels"] = Effect.fn(
          "HarnessRuntime.listModels",
        )(function* (harnessProviderId, cwd) {
          return yield* withLocation(
            cwd ?? resolvedStateDir,
            Effect.gen(function* () {
              yield* Plugin.awaitActivation;
              const models = yield* Model.Service;
              const all = yield* models.available();
              return all.filter((model) => String(model.providerID) === harnessProviderId);
            }),
          );
        });

        const listProviders: HarnessRuntimeService["listProviders"] = Effect.fn(
          "HarnessRuntime.listProviders",
        )(function* (cwd) {
          return yield* withLocation(
            cwd ?? resolvedStateDir,
            Effect.gen(function* () {
              yield* Plugin.awaitActivation;
              const providers = yield* Provider.Service;
              return yield* providers.available();
            }),
          );
        });

        return HarnessRuntime.of({
          stateDir: resolvedStateDir,
          sessions,
          bus,
          computer,
          credentials,
          locations,
          withLocation,
          registerProviderConfig,
          registerWrappedProvider,
          listModels,
          listProviders,
          bindComputerSession,
          ensureComputerSession,
          computerViewport,
          computerInput,
          computerSetControl,
        });
      }),
    );
}
