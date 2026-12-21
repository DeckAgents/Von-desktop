// @effect-diagnostics globalFetch:off -- Local Ollama/LM Studio probe runs outside the Effect runtime.
export interface DetectedLocalProvider {
  readonly kind: "ollama" | "lmstudio";
  readonly label: string;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
}

const LOCAL_PROBE_TIMEOUT_MS = 800;

async function probeOllama(): Promise<DetectedLocalProvider | null> {
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags", {
      method: "GET",
      signal: AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      models?: ReadonlyArray<{ name?: string }>;
    };
    const models = (payload.models ?? [])
      .map((m) => (typeof m.name === "string" ? m.name.trim() : ""))
      .filter((name) => name.length > 0);
    return {
      kind: "ollama",
      label: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      models,
    };
  } catch {
    return null;
  }
}

async function probeLmStudio(): Promise<DetectedLocalProvider | null> {
  try {
    const response = await fetch("http://127.0.0.1:1234/v1/models", {
      method: "GET",
      signal: AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      data?: ReadonlyArray<{ id?: string }>;
    };
    const models = (payload.data ?? [])
      .map((m) => (typeof m.id === "string" ? m.id.trim() : ""))
      .filter((id) => id.length > 0);
    return {
      kind: "lmstudio",
      label: "LM Studio",
      baseUrl: "http://127.0.0.1:1234/v1",
      models,
    };
  } catch {
    return null;
  }
}

export async function detectLocalProviders(): Promise<ReadonlyArray<DetectedLocalProvider>> {
  const [ollama, lmstudio] = await Promise.all([probeOllama(), probeLmStudio()]);
  const detected: Array<DetectedLocalProvider> = [];
  if (ollama) detected.push(ollama);
  if (lmstudio) detected.push(lmstudio);
  return detected;
}
