import type { EnvironmentId, ProviderInstanceId } from "@von/contracts";
import { useSyncExternalStore } from "react";

const STORAGE_KEY_PREFIX = "von:model-picker-provider-order:";
const EMPTY_ORDER: ReadonlyArray<ProviderInstanceId> = [];

const listeners = new Set<() => void>();
const snapshotCache = new Map<
  string,
  { raw: string | null; parsed: ReadonlyArray<ProviderInstanceId> }
>();

function storageKey(environmentId: EnvironmentId | null): string {
  return `${STORAGE_KEY_PREFIX}${environmentId ?? "default"}`;
}

function readOrder(environmentId: EnvironmentId | null): ReadonlyArray<ProviderInstanceId> {
  if (typeof window === "undefined") return EMPTY_ORDER;
  const key = storageKey(environmentId);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return EMPTY_ORDER;
  }
  const cached = snapshotCache.get(key);
  if (cached && cached.raw === raw) {
    return cached.parsed;
  }
  if (!raw) {
    snapshotCache.set(key, { raw, parsed: EMPTY_ORDER });
    return EMPTY_ORDER;
  }
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = Array.isArray(value)
      ? value.filter((item): item is ProviderInstanceId => typeof item === "string")
      : EMPTY_ORDER;
    snapshotCache.set(key, { raw, parsed });
    return parsed;
  } catch {
    snapshotCache.set(key, { raw, parsed: EMPTY_ORDER });
    return EMPTY_ORDER;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key?.startsWith(STORAGE_KEY_PREFIX)) {
      snapshotCache.delete(event.key);
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function saveProviderPickerOrder(
  environmentId: EnvironmentId | null,
  order: ReadonlyArray<ProviderInstanceId>,
): void {
  if (typeof window === "undefined") return;
  const key = storageKey(environmentId);
  const raw = JSON.stringify(order);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Ignore storage quota/access failures; keep UI responsive.
  }
  snapshotCache.set(key, { raw, parsed: [...order] });
  for (const listener of listeners) {
    listener();
  }
}

export function useProviderPickerOrder(
  environmentId: EnvironmentId | null,
): ReadonlyArray<ProviderInstanceId> {
  return useSyncExternalStore(
    subscribe,
    () => readOrder(environmentId),
    () => EMPTY_ORDER,
  );
}

export function orderProviderEntries<T extends { readonly instanceId: ProviderInstanceId }>(
  entries: ReadonlyArray<T>,
  order: ReadonlyArray<ProviderInstanceId>,
): T[] {
  if (order.length === 0) return [...entries];
  const rank = new Map<ProviderInstanceId, number>();
  for (const [index, instanceId] of order.entries()) {
    rank.set(instanceId, index);
  }
  return [...entries].sort((a, b) => {
    const rankA = rank.get(a.instanceId) ?? Number.POSITIVE_INFINITY;
    const rankB = rank.get(b.instanceId) ?? Number.POSITIVE_INFINITY;
    return rankA - rankB;
  });
}
