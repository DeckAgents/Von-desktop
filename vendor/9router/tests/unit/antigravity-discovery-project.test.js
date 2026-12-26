import { beforeEach, describe, expect, it, vi } from "vitest";

const proxyAwareFetch = vi.fn(async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    models: {
      "gemini-4-neon-high": {
        displayName: "Gemini 4 Neon (High)",
        maxTokens: 1048576,
        maxOutputTokens: 65536,
        supportsImages: true,
        supportsThinking: true,
      },
      "internal-debug": {
        displayName: "Internal",
        isInternal: true,
      },
      "gemini-4-argon-disabled": {
        displayName: "Disabled",
      },
      "tab_jump_flash": {
        displayName: "Tab",
      },
    },
  }),
  text: async () => "{}",
}));

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch,
}));

describe("Antigravity live model discovery", () => {
  beforeEach(() => proxyAwareFetch.mockClear());

  it("sends conn.projectId in fetchAvailableModels body and filters internal/disabled models", async () => {
    const { discoverConnectionModels } = await import("../../src/lib/modelCatalog/discovery.js");
    const result = await discoverConnectionModels({
      id: "ag-1",
      provider: "antigravity",
      accessToken: "tok",
      projectId: "aicode-consumers",
    });

    expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
    const [url, init] = proxyAwareFetch.mock.calls[0];
    expect(url).toContain("/v1internal:fetchAvailableModels");
    expect(JSON.parse(init.body)).toEqual({ project: "aicode-consumers" });
    expect(result.models.map((m) => m.id)).toEqual(["gemini-4-neon-high"]);
  });

  it("falls back to providerSpecificData.projectId and omits project when absent", async () => {
    const { discoverConnectionModels } = await import("../../src/lib/modelCatalog/discovery.js");
    await discoverConnectionModels({
      id: "ag-2",
      provider: "antigravity",
      accessToken: "tok",
      providerSpecificData: { projectId: "  my-project  " },
    });
    expect(JSON.parse(proxyAwareFetch.mock.calls[0][1].body)).toEqual({ project: "my-project" });

    proxyAwareFetch.mockClear();
    await discoverConnectionModels({
      id: "ag-3",
      provider: "antigravity",
      accessToken: "tok",
    });
    expect(JSON.parse(proxyAwareFetch.mock.calls[0][1].body)).toEqual({});
  });
});
