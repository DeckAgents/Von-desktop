import { describe, expect, it } from "vite-plus/test";

import { removeSpeechFillerWords } from "./fillerWords.ts";

describe("removeSpeechFillerWords", () => {
  it("strips hesitation fillers and formats cleanly", () => {
    expect(removeSpeechFillerWords("um, uh i think we should ship this today", "en")).toBe(
      "I think we should ship this today.",
    );
  });

  it("removes parenthetical English fillers without breaking normal sentences", () => {
    expect(
      removeSpeechFillerWords("i really like, you know, this approach, like, a lot", "en"),
    ).toBe("I really like, this approach, a lot.");
    expect(removeSpeechFillerWords("you know, i think i like cats", "en")).toBe(
      "I think I like cats.",
    );
  });

  it("collapses accidental word stutters while keeping intentional doubles", () => {
    expect(removeSpeechFillerWords("the the app is is working", "en")).toBe("The app is working.");
    expect(removeSpeechFillerWords("that that was very very fast", "en")).toBe(
      "That that was very very fast.",
    );
  });

  it("applies spoken newline commands and capitalizes new lines", () => {
    expect(
      removeSpeechFillerWords("first point new line second point new paragraph third", "en"),
    ).toBe("First point\nSecond point\n\nThird");
  });

  it("preserves file names, decimals, and correction cues", () => {
    expect(removeSpeechFillerWords("edit fillerWords.ts for version 2.5", "en")).toBe(
      "Edit fillerWords.ts for version 2.5.",
    );
    expect(removeSpeechFillerWords("um ship friday wait no monday", "en", "wait no")).toBe(
      "Ship friday wait no monday.",
    );
  });

  it("handles German and French fillers without adding English rules", () => {
    expect(removeSpeechFillerWords("ähm hallo welt", "de")).toBe("Hallo welt");
    expect(removeSpeechFillerWords("euh bonjour le monde", "fr")).toBe("Bonjour le monde");
  });
});
