// @effect-diagnostics globalFetch:off -- Plain async localhost probe invoked via Effect.promise from ws.ts.
export interface DetectedLocalProvider {
  readonly kind: "ollama" | "lmstudio";
  readonly label: string;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
}

const LOCAL_PROBE_TIMEOUT_MS = 800;

async function probeLocalProvider(
  kind: DetectedLocalProvider["kind"],
  label: string,
  probeUrl: string,
  baseUrl: string,
  extractItems: (payload: Record<string, unknown>) => ReadonlyArray<unknown>,
  itemKey: string,
): Promise<DetectedLocalProvider | null> {
  try {
    const response = await fetch(probeUrl, {
      method: "GET",
      signal: AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as Record<string, unknown>;
    const models = extractItems(payload)
      .map((item) => {
        const value = (item as Record<string, unknown> | null)?.[itemKey];
        return typeof value === "string" ? value.trim() : "";
      })
      .filter(Boolean);
    return { kind, label, baseUrl, models };
  } catch {
    return null;
  }
}

export async function detectLocalProviders(): Promise<ReadonlyArray<DetectedLocalProvider>> {
  const results = await Promise.all([
    probeLocalProvider(
      "ollama",
      "Ollama",
      "http://127.0.0.1:11434/api/tags",
      "http://127.0.0.1:11434/v1",
      (p) => (Array.isArray(p.models) ? p.models : []),
      "name",
    ),
    probeLocalProvider(
      "lmstudio",
      "LM Studio",
      "http://127.0.0.1:1234/v1/models",
      "http://127.0.0.1:1234/v1",
      (p) => (Array.isArray(p.data) ? p.data : []),
      "id",
    ),
  ]);
  return results.filter((entry): entry is DetectedLocalProvider => entry !== null);
}
