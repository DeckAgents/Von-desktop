import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { detectLocalProviders } from "./LocalProviderDetect.ts";

describe("detectLocalProviders", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns detected Ollama and LM Studio endpoints with trimmed model names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("11434")) {
          return new Response(
            JSON.stringify({ models: [{ name: " llama3 " }, { name: "" }, {}] }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ data: [{ id: "qwen2.5" }] }), { status: 200 });
      }),
    );

    await expect(detectLocalProviders()).resolves.toEqual([
      {
        kind: "ollama",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["llama3"],
      },
      {
        kind: "lmstudio",
        label: "LM Studio",
        baseUrl: "http://127.0.0.1:1234/v1",
        models: ["qwen2.5"],
      },
    ]);
  });

  it("returns an empty list when endpoints fail or respond non-OK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("11434")) return new Response("down", { status: 503 });
        throw new Error("ECONNREFUSED");
      }),
    );
    await expect(detectLocalProviders()).resolves.toEqual([]);
  });
});
