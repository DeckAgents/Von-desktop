import { describe, expect, it } from "vite-plus/test";
import { msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import {
  detailFromError,
  errorDisplayMessage,
  markedTextEnglish,
  messageFromError,
  taggedRequestFailureMessage,
  thrownErrorMessage,
  translatableError,
  withI18nMessage,
} from "./translatable.ts";

const upper = ((s: string | null | undefined) =>
  typeof s === "string" ? s.toUpperCase() : s) as MFunctionType;

describe("translatable error helpers", () => {
  it("resolves marked text and plain strings", () => {
    const marked = msg("File missing");
    expect(markedTextEnglish([marked, "Extra"])).toBe("File missing Extra");
    expect(errorDisplayMessage(translatableError(marked), upper)).toBe("FILE MISSING");
    expect(errorDisplayMessage(new Error("plain"))).toBe("plain");
    expect(errorDisplayMessage(new Error("   "))).toBeNull();
    expect(errorDisplayMessage("not-an-object")).toBeNull();
  });

  it("handles thrownErrorMessage and withI18nMessage", () => {
    expect(thrownErrorMessage("nope")).toBeNull();
    expect(thrownErrorMessage(new Error(""))).toBe("");
    const base = new Error("Denied");
    expect(thrownErrorMessage(withI18nMessage(base, msg("Denied")), upper)).toBe("DENIED");
    expect(detailFromError(base)).toEqual({ detail: "Denied", i18nMessage: [msg("Denied")] });
    expect(messageFromError(new Error("Raw"))).toEqual({ message: "Raw" });
  });

  it("filters taggedRequestFailureMessage strictly by allowed tag", () => {
    const allowed = new Set(["AllowedError"]);
    const ok = { _tag: "AllowedError", message: "Safe copy" };
    const blocked = { _tag: "TransportError", message: "Secret token leak" };
    const blank = { _tag: "AllowedError", message: "   " };

    expect(taggedRequestFailureMessage(ok, allowed, "Fallback")).toBe("Safe copy");
    expect(taggedRequestFailureMessage(blocked, allowed, "Fallback")).toBe("Fallback");
    expect(taggedRequestFailureMessage(blank, allowed, "Fallback")).toBe("Fallback");
    expect(taggedRequestFailureMessage(null, allowed, "Fallback", upper)).toBe("FALLBACK");
  });
});
