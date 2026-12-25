import { describe, expect, it } from "vite-plus/test";

import { linkRequestFailureMessage } from "./linkRequest.ts";
import { secretRequestFailureMessage } from "./secretRequest.ts";

describe("request failure message filters", () => {
  it("passes allowlisted link request errors and hides unknown errors", () => {
    expect(linkRequestFailureMessage({ _tag: "PeerLinkRequestError", message: "Bad link" })).toBe(
      "Bad link",
    );
    expect(linkRequestFailureMessage({ _tag: "NetworkError", message: "secret-code-123" })).toBe(
      "Could not answer the request. Try again.",
    );
  });

  it("passes allowlisted secret request errors and hides unknown errors", () => {
    expect(secretRequestFailureMessage({ _tag: "SecretRequestError", message: "Expired" })).toBe(
      "Expired",
    );
    expect(
      secretRequestFailureMessage({ _tag: "EncodingError", message: "super-secret-value" }),
    ).toBe("Could not answer the request. Try again.");
  });
});
