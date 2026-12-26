// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off
// Constructs @von/opencode-loop HostServices from available Von server services.

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { TrimmedString } from "@von/contracts";
import type { HostServices } from "@von/opencode-loop/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { NineRouterService } from "../provider/NineRouterService.ts";
import { ServerSettingsService } from "../runtime/serverSettings.ts";
import { ThreadSearch } from "./ThreadSearch.ts";

export interface LoopAutomationsHost {
  readonly listAutomations: NonNullable<HostServices["listAutomations"]>;
  readonly runAutomationNow: NonNullable<HostServices["runAutomationNow"]>;
  readonly setAutomationEnabled: NonNullable<HostServices["setAutomationEnabled"]>;
}

/**
 * Late-binding bridge so lower-level ProviderAdapterRegistry can expose scheduled-task tools
 * without importing ScheduledTaskService (which depends on Orchestrator -> ProviderAdapterRegistry).
 */
export class LoopAutomationsBridge extends Context.Service<
  LoopAutomationsBridge,
  {
    readonly get: () => LoopAutomationsHost | undefined;
    readonly set: (host: LoopAutomationsHost | undefined) => void;
  }
>()("von/orchestration-v2/makeLoopHostServices/LoopAutomationsBridge") {
  static readonly layer: Layer.Layer<LoopAutomationsBridge> = Layer.sync(
    LoopAutomationsBridge,
    () => {
      let current: LoopAutomationsHost | undefined;
      return LoopAutomationsBridge.of({
        get: () => current,
        set: (host) => {
          current = host;
        },
      });
    },
  );
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/?(p|div|br|li|h[1-6]|tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isBlockedPrivateHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local")
    );
  } catch {
    return true;
  }
}

export const buildLoopHostServices = Effect.gen(function* () {
  const ctx = yield* Effect.context<never>();
  const run = Effect.runPromiseWith(ctx);
  const configOpt = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const settingsOpt = yield* Effect.serviceOption(ServerSettingsService);
  const nineRouterOpt = yield* Effect.serviceOption(NineRouterService);
  const gitWorkflowOpt = yield* Effect.serviceOption(GitWorkflowService);
  const automationsBridgeOpt = yield* Effect.serviceOption(LoopAutomationsBridge);
  const searchOpt = yield* Effect.serviceOption(ThreadSearch);

  const host: HostServices = {
    ...(Option.isSome(configOpt) ? { stateDir: configOpt.value.stateDir } : {}),
    getLoopCapabilities: async () => {
      if (Option.isNone(settingsOpt)) return undefined;
      const settings = await run(
        settingsOpt.value.getSettings.pipe(Effect.orElseSucceed(() => undefined)),
      );
      return settings?.loopCapabilities;
    },
    ...(Option.isSome(nineRouterOpt)
      ? {
          listModels: async (input) => {
            const res = await run(
              nineRouterOpt.value.listModels({
                ...(input?.kind ? { kind: input.kind } : {}),
                ...(input?.refresh ? { refresh: input.refresh } : {}),
              }),
            );
            return res.models.map((m) => m.id);
          },
          webSearch: async ({ query, maxResults }) => {
            const res = await run(
              nineRouterOpt.value.callRouterApi("/v1/search", {
                method: "POST",
                body: { query, max_results: maxResults ?? 8 },
                timeoutMs: 25_000,
              }),
            );
            const results = Array.isArray(res["results"])
              ? res["results"]
              : Array.isArray(res["data"])
                ? res["data"]
                : [];
            if (results.length === 0) return JSON.stringify(res, null, 2).slice(0, 8000);
            return results
              .map((item, idx) => {
                const rec = (item && typeof item === "object" ? item : {}) as Record<
                  string,
                  unknown
                >;
                const title = typeof rec["title"] === "string" ? rec["title"] : `Result ${idx + 1}`;
                const url = typeof rec["url"] === "string" ? rec["url"] : "";
                const snippet =
                  typeof rec["snippet"] === "string"
                    ? rec["snippet"]
                    : typeof rec["content"] === "string"
                      ? rec["content"]
                      : "";
                return `${idx + 1}. ${title}\n   ${url}\n   ${snippet}`.trim();
              })
              .join("\n\n");
          },
          webFetch: async ({ url, format, signal }) => {
            if (isBlockedPrivateHost(url)) {
              throw new Error("webfetch refuses local/loopback addresses for security.");
            }
            const routerRes = await run(
              nineRouterOpt.value
                .callRouterApi("/v1/web/fetch", {
                  method: "POST",
                  body: { url, format: format ?? "markdown" },
                  timeoutMs: 25_000,
                })
                .pipe(
                  Effect.map((data) => ({ ok: true as const, data })),
                  Effect.orElseSucceed(() => ({ ok: false as const })),
                ),
            );
            if (routerRes.ok) {
              const content =
                typeof routerRes.data["content"] === "string"
                  ? routerRes.data["content"]
                  : typeof routerRes.data["markdown"] === "string"
                    ? routerRes.data["markdown"]
                    : JSON.stringify(routerRes.data, null, 2);
              return content.slice(0, 24_000);
            }
            const response = await fetch(url, {
              headers: { "user-agent": "Von-OpenCode-Loop/1.0" },
              signal: signal ?? AbortSignal.timeout(20_000),
            });
            if (!response.ok) {
              throw new Error(`HTTP ${response.status} fetching ${url}`);
            }
            const body = await response.text();
            return (format === "html" ? body : stripHtmlToText(body)).slice(0, 24_000);
          },
          generateImage: async ({ prompt, model, size, cwd, outputPath }) => {
            const payload: Record<string, unknown> = { prompt };
            if (model) payload["model"] = model;
            if (size) payload["size"] = size;
            const res = await run(
              nineRouterOpt.value.callRouterApi("/v1/images/generations", {
                method: "POST",
                body: payload,
                timeoutMs: 90_000,
              }),
            );
            const dataArr = Array.isArray(res["data"]) ? res["data"] : [];
            const first =
              dataArr[0] && typeof dataArr[0] === "object"
                ? (dataArr[0] as Record<string, unknown>)
                : {};
            const targetPath = outputPath
              ? NodePath.isAbsolute(outputPath)
                ? outputPath
                : NodePath.resolve(cwd, outputPath)
              : NodePath.resolve(cwd, `generated-image-${Date.now()}.png`);
            if (typeof first["b64_json"] === "string") {
              await NodeFSP.mkdir(NodePath.dirname(targetPath), { recursive: true });
              await NodeFSP.writeFile(targetPath, Buffer.from(first["b64_json"], "base64"));
              return `Saved generated image to ${targetPath}`;
            }
            if (typeof first["url"] === "string") {
              return `Generated image URL: ${first["url"]}`;
            }
            return JSON.stringify(res, null, 2).slice(0, 4000);
          },
          generateVideo: async ({ prompt, model }) => {
            const payload: Record<string, unknown> = { prompt };
            if (model) payload["model"] = model;
            const res = await run(
              nineRouterOpt.value.callRouterApi("/v1/videos/generations", {
                method: "POST",
                body: payload,
                timeoutMs: 120_000,
              }),
            );
            return JSON.stringify(res, null, 2).slice(0, 4000);
          },
        }
      : {}),
    worktreeStatus: async ({ cwd }) => {
      let branch: string | null = null;
      try {
        branch =
          NodeChildProcess.execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
            cwd,
            timeout: 2000,
            stdio: ["ignore", "pipe", "ignore"],
            windowsHide: true,
          })
            .toString("utf8")
            .trim() || null;
      } catch {
        branch = null;
      }
      return { branch, worktreePath: cwd };
    },
    ...(Option.isSome(gitWorkflowOpt)
      ? {
          worktreeListRefs: async ({ cwd, limit }) => {
            const res = await run(
              gitWorkflowOpt.value.listRefs({
                cwd,
                limit: limit ?? 50,
              }),
            );
            return res.refs.map((r) => r.name);
          },
        }
      : {}),
    ...(Option.isSome(automationsBridgeOpt)
      ? {
          listAutomations: async () => {
            const bridge = automationsBridgeOpt.value.get();
            if (!bridge) {
              throw new Error("Scheduled task service is not initialized yet.");
            }
            return bridge.listAutomations();
          },
          runAutomationNow: async (id) => {
            const bridge = automationsBridgeOpt.value.get();
            if (!bridge) {
              throw new Error("Scheduled task service is not initialized yet.");
            }
            return bridge.runAutomationNow(id);
          },
          setAutomationEnabled: async (id, enabled) => {
            const bridge = automationsBridgeOpt.value.get();
            if (!bridge) {
              throw new Error("Scheduled task service is not initialized yet.");
            }
            return bridge.setAutomationEnabled(id, enabled);
          },
        }
      : {}),
    ...(Option.isSome(searchOpt)
      ? {
          searchThreads: async (query, limit) => {
            const trimmed = query.trim();
            if (trimmed.length < 2) return [];
            const res = await run(
              searchOpt.value.search({
                query: TrimmedString.make(trimmed.slice(0, 200)),
                limit: Math.min(50, Math.max(1, limit ?? 10)),
              }),
            );
            return res.matches.map((m) => ({
              threadId: String(m.threadId),
              title: `${m.source} match`,
              snippet: m.snippet,
            }));
          },
        }
      : {}),
  };

  return host;
});
