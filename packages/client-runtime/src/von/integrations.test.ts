import { describe, expect, test, vi } from "vite-plus/test";
import { createVonHttpClient } from "./http.ts";

describe("VonHttpClient integrations and credentials", () => {
  test("calls exact Von CLI integration and credential endpoints", async () => {
    const calls: Array<{ url: string; method: string; body?: string | undefined }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.endsWith("/api/integration")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "antigravity",
                name: "Antigravity (Google)",
                methods: [
                  { id: "antigravity-google", type: "oauth", label: "Sign in with Google" },
                ],
                connections: [],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/connect/oauth")) {
        return new Response(
          JSON.stringify({
            data: {
              attemptID: "con_123",
              url: "https://accounts.google.com/o/oauth2/auth?x=1",
              instructions: "Paste the code",
              mode: "code",
              time: { created: 1, expires: 2 },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/connect/oauth/con_123")) {
        return new Response(
          JSON.stringify({
            data: { status: "complete", time: { created: 1, expires: 2 } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 204 });
    });

    const client = createVonHttpClient({
      baseUrl: "http://127.0.0.1:28900",
      credential: "secret",
      fetchImpl: mockFetch as typeof fetch,
    });

    const integrations = await client.listIntegrations();
    expect(integrations).toHaveLength(1);
    expect(integrations[0]?.id).toBe("antigravity");

    const attempt = await client.startIntegrationOAuth("antigravity", {
      methodID: "antigravity-google",
    });
    expect(attempt.attemptID).toBe("con_123");
    expect(attempt.mode).toBe("code");

    const status = await client.getIntegrationOAuthStatus("antigravity", "con_123");
    expect(status.status).toBe("complete");

    await client.completeIntegrationOAuth("antigravity", "con_123", "abc-code");
    await client.connectIntegrationKey("xai", { key: "xai-test" });
    await client.deleteCredential("cred_1");

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET http://127.0.0.1:28900/api/integration",
      "POST http://127.0.0.1:28900/api/integration/antigravity/connect/oauth",
      "GET http://127.0.0.1:28900/api/integration/antigravity/connect/oauth/con_123",
      "POST http://127.0.0.1:28900/api/integration/antigravity/connect/oauth/con_123/complete",
      "POST http://127.0.0.1:28900/api/integration/xai/connect/key",
      "DELETE http://127.0.0.1:28900/api/credential/cred_1",
    ]);
  });
});
