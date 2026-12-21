import type { EnvironmentId, ThreadId } from "@deckcode/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useSyncExternalStore } from "react";

import { orchestrationEnvironment } from "../../state/orchestration";
import { useAtomCommand } from "../../state/use-atom-command";

interface CachedGroupTitle {
  readonly title: string;
  readonly itemCount: number;
  readonly active: boolean;
  readonly signature: string;
}

const LIVE_DEBOUNCE_MS = 350;
const SETTLED_DEBOUNCE_MS = 120;
const MIN_ITEMS_TO_SUMMARIZE = 2;
const REFRESH_STEP_DELTA = 3;
const RETRY_COOLDOWN_MS = 15_000;
const MAX_CLIENT_CACHE = 400;
const COMMAND_OPTIONS = { reportFailure: false, reportDefect: false } as const;

const titleCache = new Map<string, CachedGroupTitle>();
const inflightSignatures = new Set<string>();
const failedAtBySignature = new Map<string, number>();
const pendingTimersByKey = new Map<string, { signature: string; timer: number }>();
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setCached(key: string, entry: CachedGroupTitle) {
  if (titleCache.has(key)) titleCache.delete(key);
  titleCache.set(key, entry);
  if (titleCache.size > MAX_CLIENT_CACHE) {
    const oldest = titleCache.keys().next().value;
    if (oldest !== undefined) titleCache.delete(oldest);
  }
  notifyListeners();
}

function isCoolingDown(signature: string): boolean {
  const failedAt = failedAtBySignature.get(signature);
  if (failedAt === undefined) return false;
  if (Date.now() - failedAt >= RETRY_COOLDOWN_MS) {
    failedAtBySignature.delete(signature);
    return false;
  }
  return true;
}

function shouldFetch(
  existing: CachedGroupTitle | undefined,
  signature: string,
  itemCount: number,
  active: boolean,
): boolean {
  if (itemCount < MIN_ITEMS_TO_SUMMARIZE) return false;
  if (inflightSignatures.has(signature) || isCoolingDown(signature)) return false;
  if (existing === undefined) return true;
  if (existing.signature === signature) return false;
  // Always refresh once when transitioning from live to settled.
  if (existing.active && !active) return true;
  // While live, avoid thrashing on every single file read.
  return itemCount - existing.itemCount >= REFRESH_STEP_DELTA;
}

/**
 * Fetches and caches an AI-generated 2–6 word activity label describing what a work
 * group is actually doing (via the server's configured text generation provider).
 */
export function useAiWorkGroupTitle(input: {
  readonly environmentId: EnvironmentId | undefined;
  readonly threadId: ThreadId | undefined;
  readonly groupKey: string;
  readonly active: boolean;
  readonly items: ReadonlyArray<string>;
}): string | null {
  const summarize = useAtomCommand(orchestrationEnvironment.summarizeWorkGroup, COMMAND_OPTIONS);

  const cacheKey =
    input.environmentId && input.threadId
      ? `${input.environmentId}\0${input.threadId}\0${input.groupKey}`
      : "";
  const itemsSerialized =
    input.items.length >= MIN_ITEMS_TO_SUMMARIZE ? input.items.join("\n") : "";
  const signature =
    cacheKey && itemsSerialized
      ? `${input.groupKey}\0${input.active ? "live" : "done"}\0${itemsSerialized}`
      : "";
  const itemCount = input.items.length;

  const cached = useSyncExternalStore(
    subscribe,
    () => (cacheKey ? (titleCache.get(cacheKey)?.title ?? null) : null),
    () => null,
  );

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- debounces background RPC requests keyed by stable content signature outside render
  useEffect(() => {
    if (!input.environmentId || !input.threadId || !cacheKey || !signature || !itemsSerialized) {
      return;
    }
    const existing = titleCache.get(cacheKey);
    if (!shouldFetch(existing, signature, itemCount, input.active)) return;

    // Never cancel an active debounce timer when a parent merely re-renders with the same signature.
    const alreadyPending = pendingTimersByKey.get(cacheKey);
    if (alreadyPending?.signature === signature) return;
    if (alreadyPending !== undefined) {
      window.clearTimeout(alreadyPending.timer);
      pendingTimersByKey.delete(cacheKey);
    }

    const environmentId = input.environmentId;
    const threadId = input.threadId;
    const groupKey = input.groupKey;
    const active = input.active;
    const items = itemsSerialized.split("\n");
    const previousTitle = existing?.title;
    const delayMs = active ? LIVE_DEBOUNCE_MS : SETTLED_DEBOUNCE_MS;

    const timer = window.setTimeout(() => {
      pendingTimersByKey.delete(cacheKey);
      if (inflightSignatures.has(signature) || isCoolingDown(signature)) return;
      inflightSignatures.add(signature);

      void summarize({
        environmentId,
        input: {
          threadId,
          groupKey,
          active,
          items,
          ...(previousTitle ? { previousTitle } : {}),
        },
      })
        .then((result) => {
          const title = AsyncResult.isSuccess(result) ? result.value.title?.trim() || null : null;
          if (title !== null) {
            failedAtBySignature.delete(signature);
            setCached(cacheKey, { title, itemCount, active, signature });
          } else {
            failedAtBySignature.set(signature, Date.now());
          }
        })
        .catch(() => {
          failedAtBySignature.set(signature, Date.now());
        })
        .finally(() => {
          inflightSignatures.delete(signature);
        });
    }, delayMs);

    pendingTimersByKey.set(cacheKey, { signature, timer });
  }, [
    cacheKey,
    input.active,
    input.environmentId,
    input.groupKey,
    input.threadId,
    itemCount,
    itemsSerialized,
    signature,
    summarize,
  ]);

  return cached;
}
