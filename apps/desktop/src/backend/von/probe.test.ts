import { describe, expect, it } from "vite-plus/test";

import {
  decide,
  ERR_INCOMPATIBLE_PROTOCOL,
  ERR_START_FAILED,
  normalizeOrigin,
  probeService,
  vonAuthHeader,
  type LocalVonService,
} from "./probe.ts";

function makeService(
  input: Pick<LocalVonService, "state" | "compatible" | "version">,
): LocalVonService {
  return {
    info: {
      url: "http://127.0.0.1:4096",
      pid: 4242,
      ...(input.version !== undefined ? { version: input.version } : {}),
    },
    endpoint: { url: "http://127.0.0.1:4096" },
    ...input,
  };
}

describe("von/probe helpers", () => {
  it("normalizes loopback origins matching sidecar/probe.rs", () => {
    expect(normalizeOrigin("http://0.0.0.0:4096/")).toBe("http://127.0.0.1:4096");
    expect(normalizeOrigin("http://localhost:4096/api")).toBe("http://127.0.0.1:4096");
    expect(normalizeOrigin("http://[::]:4096")).toBe("http://[::1]:4096");
    expect(normalizeOrigin("https://127.0.0.1:8443")).toBe("https://127.0.0.1:8443");
    expect(normalizeOrigin("ftp://127.0.0.1:21")).toBeUndefined();
    expect(normalizeOrigin("")).toBeUndefined();
    expect(normalizeOrigin("not-a-url")).toBeUndefined();
  });

  it("encodes HTTP Basic auth headers with username von", () => {
    expect(vonAuthHeader(undefined)).toBeUndefined();
    expect(vonAuthHeader("")).toBeUndefined();
    expect(vonAuthHeader("secret")).toBe(`Basic ${Buffer.from("von:secret").toString("base64")}`);
  });
});

describe("von/probe decide() decision table", () => {
  it("fails on missing health endpoint unless caller requires a different version", () => {
    const missing = makeService({ version: "2.0.0", state: "ready", compatible: false });
    const noReq = decide(missing, undefined);
    expect(noReq._tag).toBe("fail");
    if (noReq._tag === "fail") {
      expect(noReq.error.message).toBe(ERR_INCOMPATIBLE_PROTOCOL);
      expect(noReq.incompatibleProtocol).toBe(true);
    }

    const sameReq = decide(missing, "2.0.0");
    expect(sameReq._tag).toBe("fail");
    if (sameReq._tag === "fail") {
      expect(sameReq.error.message).toBe(ERR_INCOMPATIBLE_PROTOCOL);
    }

    const matchingPred = decide(missing, (v) => v.startsWith("2."));
    expect(matchingPred._tag).toBe("fail");

    expect(decide(missing, "3.0.0")).toEqual({ _tag: "replace", pty: "handoff" });
    expect(decide(makeService({ state: "ready", compatible: false }), "3.0.0")).toEqual({
      _tag: "replace",
      pty: "handoff",
    });
  });

  it("reuses when ready, waits when starting, and fails when failed", () => {
    expect(decide(makeService({ version: "2.0.0", state: "ready", compatible: true }))).toEqual({
      _tag: "reuse",
    });
    expect(
      decide(makeService({ version: "2.0.0", state: "waiting", compatible: true }), "2.0.0"),
    ).toEqual({ _tag: "wait" });
    const failed = decide(makeService({ version: "2.0.0", state: "failed", compatible: true }));
    expect(failed._tag).toBe("fail");
    if (failed._tag === "fail") {
      expect(failed.error.message).toBe(ERR_START_FAILED);
      expect(failed.incompatibleProtocol).toBe(false);
    }
  });

  it("replaces on version mismatch, handing off terminals only when ready", () => {
    expect(
      decide(makeService({ version: "1.0.0", state: "ready", compatible: true }), "2.0.0"),
    ).toEqual({ _tag: "replace", pty: "handoff" });
    expect(
      decide(makeService({ version: "1.0.0", state: "waiting", compatible: true }), "2.0.0"),
    ).toEqual({ _tag: "replace", pty: "clear" });
    expect(
      decide(makeService({ version: "1.0.0", state: "failed", compatible: true }), "2.0.0"),
    ).toEqual({ _tag: "replace", pty: "clear" });
  });
});

describe("von/probe probeService()", () => {
  const baseInfo = {
    id: "svc-1",
    version: "2.6.1",
    url: "http://0.0.0.0:4096",
    pid: 4242,
    password: "secret",
  };

  it("sends Basic Authorization header to /api/info and returns compatible", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const outcome = await probeService(baseInfo, {
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        return new Response(
          JSON.stringify({
            version: "2.6.1",
            pid: 4242,
            urls: ["http://127.0.0.1:4096"],
            paths: { tmp: "/tmp" },
            capabilities: { persistentPty: true },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    expect(seenUrl).toBe("http://127.0.0.1:4096/api/info");
    expect(seenAuth).toBe(`Basic ${Buffer.from("von:secret").toString("base64")}`);
    expect(outcome._tag).toBe("compatible");
    if (outcome._tag === "compatible") {
      expect(outcome.service.version).toBe("2.6.1");
      expect(outcome.service.endpoint.url).toBe("http://127.0.0.1:4096");
      expect(outcome.service.capabilities).toEqual({ persistentPty: true });
    }
  });

  it("returns incompatible on 404", async () => {
    const outcome = await probeService(baseInfo, {
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(outcome._tag).toBe("incompatible");
    if (outcome._tag === "incompatible") {
      expect(outcome.service.compatible).toBe(false);
    }
  });

  it("returns unauthorized on 401 when auth header was sent", async () => {
    const outcome = await probeService(baseInfo, {
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });
    expect(outcome).toEqual({ _tag: "unauthorized" });
  });

  it("returns non-von-error on unauthenticated 401 or invalid-body 500", async () => {
    const unauth = await probeService(
      { url: "http://127.0.0.1:4096", pid: 4242 },
      { fetchImpl: async () => new Response("nope", { status: 401 }) },
    );
    expect(unauth).toEqual({ _tag: "non-von-error", status: 401 });

    const err500 = await probeService(baseInfo, {
      fetchImpl: async () => new Response("boom", { status: 500 }),
    });
    expect(err500).toEqual({ _tag: "non-von-error", status: 500 });
  });

  it("returns waiting on 503 and failed on valid 500 body", async () => {
    const waiting = await probeService(baseInfo, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ version: "2.6.1", pid: 4242 }), { status: 503 }),
    });
    expect(waiting._tag).toBe("waiting");

    const failed = await probeService(baseInfo, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ version: "2.6.1", pid: 4242 }), { status: 500 }),
    });
    expect(failed._tag).toBe("failed");
  });

  it("returns unreachable on pid or version mismatch and network failure", async () => {
    const wrongPid = await probeService(baseInfo, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ version: "2.6.1", pid: 9999 }), { status: 200 }),
    });
    expect(wrongPid).toEqual({ _tag: "unreachable" });

    const wrongVersion = await probeService(baseInfo, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ version: "1.0.0", pid: 4242 }), { status: 200 }),
    });
    expect(wrongVersion).toEqual({ _tag: "unreachable" });

    const networkErr = await probeService(baseInfo, {
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(networkErr).toEqual({ _tag: "unreachable" });
  });

  it("returns timeout when fetch aborts at timeoutMs", async () => {
    const outcome = await probeService(baseInfo, {
      timeoutMs: 15,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    expect(outcome).toEqual({ _tag: "timeout" });
  });

  it("verifies CORS preflight headers when corsOrigins are specified", async () => {
    const allowed = await probeService(baseInfo, {
      corsOrigins: ["deckcode://app"],
      fetchImpl: async (_input, init) => {
        if (init?.method === "OPTIONS") {
          return new Response(null, {
            status: 204,
            headers: { "access-control-allow-origin": "deckcode://app" },
          });
        }
        return new Response(JSON.stringify({ version: "2.6.1", pid: 4242 }), { status: 200 });
      },
    });
    expect(allowed._tag).toBe("compatible");
    if (allowed._tag === "compatible") {
      expect(allowed.service.corsAllowed).toBe(true);
    }

    const denied = await probeService(baseInfo, {
      corsOrigins: ["deckcode://app"],
      fetchImpl: async (_input, init) => {
        if (init?.method === "OPTIONS") {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ version: "2.6.1", pid: 4242 }), { status: 200 });
      },
    });
    expect(denied._tag).toBe("compatible");
    if (denied._tag === "compatible") {
      expect(denied.service.corsAllowed).toBe(false);
    }
    expect(
      decide(
        denied._tag === "compatible"
          ? denied.service
          : makeService({ state: "ready", compatible: true, version: "2.6.1" }),
      ),
    ).toEqual({
      _tag: "replace",
      pty: "handoff",
    });
  });
});
