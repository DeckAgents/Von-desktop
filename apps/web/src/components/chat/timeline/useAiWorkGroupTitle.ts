import { useEffect, useState } from "react";
import type { EnvironmentId } from "@von/contracts";
import { runAtomCommand } from "@von/client-runtime/state/runtime";
import { serverEnvironment } from "../../../state/server";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import type { WorkLogEntry } from "../../../utils/session-logic";

const MAX_CONTEXT_CHARS = 700;
const aiTitleCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string>>();

/**
 * Compact plain-text summary of a work group's actual actions for the AI title generator.
 */
export function buildWorkGroupSummaryContext(entries: ReadonlyArray<WorkLogEntry>): string {
  const lines: string[] = [];
  for (const entry of entries) {
    const item = entry.projectedItem?.item;
    if (entry.itemType === "reasoning" && entry.detail) {
      const cleaned = entry.detail.replace(/\s+/g, " ").trim().slice(0, 220);
      if (cleaned) lines.push(`thought: ${cleaned}`);
      continue;
    }
    if (item?.type === "web_search" && item.patterns?.length) {
      lines.push(`web search: ${item.patterns.join(", ").slice(0, 140)}`);
      continue;
    }
    if (item?.type === "file_change" && item.fileName) {
      lines.push(`edit file: ${item.fileName}`);
      continue;
    }
    if (item?.type === "file_search" && item.pattern) {
      lines.push(`search files: ${item.pattern.slice(0, 120)}`);
      continue;
    }
    if (item?.type === "command_execution" && item.input) {
      lines.push(`command: ${item.input.replace(/\s+/g, " ").trim().slice(0, 140)}`);
      continue;
    }
    if (entry.label) {
      lines.push(entry.label.slice(0, 120));
    }
  }
  return lines.join("\n").slice(0, MAX_CONTEXT_CHARS);
}

function requestAiTitle(
  environmentId: EnvironmentId,
  cwd: string | undefined,
  summaryContext: string,
): Promise<string> {
  const cacheKey = `${environmentId}:${summaryContext}`;
  const cached = aiTitleCache.get(cacheKey);
  if (cached !== undefined) return Promise.resolve(cached);

  const pending = inFlightRequests.get(cacheKey);
  if (pending) return pending;

  const promise = runAtomCommand(
    appAtomRegistry,
    serverEnvironment.summarizeWorkGroup,
    {
      environmentId,
      input: {
        summaryContext,
        ...(cwd ? { cwd } : {}),
      },
    },
    { reportFailure: false },
  )
    .then((result) => {
      inFlightRequests.delete(cacheKey);
      if (result._tag !== "Success") return "";
      const title = result.value.title.trim();
      if (title) {
        aiTitleCache.set(cacheKey, title);
        if (aiTitleCache.size > 256) {
          const oldest = aiTitleCache.keys().next().value;
          if (oldest !== undefined) aiTitleCache.delete(oldest);
        }
      }
      return title;
    })
    .catch(() => {
      inFlightRequests.delete(cacheKey);
      return "";
    });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

/**
 * Generates a short 2-4 word AI title for a collapsed work group using the server's
 * configured text-generation model, cached per unique group context.
 */
export function useAiWorkGroupTitle({
  enabled,
  environmentId,
  cwd,
  summaryContext,
  mode,
}: {
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly cwd: string | undefined;
  readonly summaryContext: string;
  readonly mode: "live" | "done";
}): string | null {
  const cacheKey = `${environmentId}:${summaryContext}`;
  const cached = enabled && summaryContext ? (aiTitleCache.get(cacheKey) ?? null) : null;
  const [resolved, setResolved] = useState<{ readonly key: string; readonly title: string } | null>(
    null,
  );

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- fetches and caches the AI-generated collapsed work-group title via server RPC
  useEffect(() => {
    if (!enabled || !summaryContext) return;
    if (aiTitleCache.has(cacheKey)) return;
    let cancelled = false;
    const delayMs = mode === "live" ? 1200 : 120;
    const timer = window.setTimeout(() => {
      void requestAiTitle(environmentId, cwd, summaryContext).then((title) => {
        if (!cancelled && title) {
          setResolved({ key: cacheKey, title });
        }
      });
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, environmentId, cwd, summaryContext, mode, cacheKey]);

  if (cached) return cached;
  if (resolved && resolved.key === cacheKey) return resolved.title;
  return null;
}
