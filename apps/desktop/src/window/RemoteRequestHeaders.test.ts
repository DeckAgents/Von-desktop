import { describe, expect, it } from "vite-plus/test";

import {
  stripDesktopOriginHeaders,
  type MainWindowRequestHeaderPolicy,
} from "./RemoteRequestHeaders.ts";

const prodPolicy: MainWindowRequestHeaderPolicy = {
  desktopOrigin: "deckcode://app",
  mainWebContentsId: 1,
  clerkFrontendApiHostname: "clerk.example.com",
  isDevelopment: false,
};

describe("stripDesktopOriginHeaders", () => {
  it("preserves Origin on loopback requests in production for local Von CLI CORS", () => {
    const result = stripDesktopOriginHeaders(prodPolicy, {
      url: "http://127.0.0.1:28900/api/integration",
      webContentsId: 1,
      requestHeaders: {
        Origin: "deckcode://app",
        Authorization: "Basic dGVzdDp0ZXN0",
        "Sec-Fetch-Mode": "cors",
      },
    });
    expect(result).toBeUndefined();

    const localhostResult = stripDesktopOriginHeaders(prodPolicy, {
      url: "http://localhost:28900/api/info",
      webContentsId: 1,
      requestHeaders: { Origin: "deckcode://app" },
    });
    expect(localhostResult).toBeUndefined();
  });

  it("still strips Origin and Sec-Fetch-* on non-loopback remote requests in production", () => {
    const result = stripDesktopOriginHeaders(prodPolicy, {
      url: "https://remote.example.com/api/data",
      webContentsId: 1,
      requestHeaders: {
        Origin: "deckcode://app",
        "Sec-Fetch-Mode": "cors",
        Authorization: "Bearer token",
      },
    });
    expect(result).toEqual({ Authorization: "Bearer token" });
  });

  it("preserves Origin on configured Clerk frontend API hostname", () => {
    const result = stripDesktopOriginHeaders(prodPolicy, {
      url: "https://clerk.example.com/v1/client",
      webContentsId: 1,
      requestHeaders: { Origin: "deckcode://app" },
    });
    expect(result).toBeUndefined();
  });
});
