import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  EventId,
  OrchestrationV2ProviderTurn,
  SourceControlWritingStyleSettings,
  WS_METHODS,
} from "./index.ts";

const decodeWritingStyle = Schema.decodeSync(SourceControlWritingStyleSettings);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTurn = Schema.decodeUnknownOption(OrchestrationV2ProviderTurn);

describe("core contracts", () => {
  it("exposes unique WS_METHODS values", () => {
    const values = Object.values(WS_METHODS);
    expect(values.length).toBeGreaterThan(100);
    expect(new Set(values).size).toBe(values.length);
  });

  it("applies defaults for SourceControlWritingStyleSettings", () => {
    expect(decodeWritingStyle({})).toEqual({
      mode: "repo_conventions",
      customInstructions: "",
      followChangeRequestTemplates: true,
    });
  });

  it("round-trips valid EventId and rejects empty IDs", () => {
    expect(decodeEventId("evt-123")).toBe("evt-123");
    expect(() => decodeEventId("")).toThrow();
  });

  it("rejects invalid OrchestrationV2ProviderTurn status", () => {
    expect(decodeTurn({ id: "pt-1", status: "bogus" })._tag).toBe("None");
  });
});
