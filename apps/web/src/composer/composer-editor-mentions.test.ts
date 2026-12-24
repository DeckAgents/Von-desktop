import { describe, expect, it } from "vite-plus/test";

import { splitPromptIntoComposerSegments } from "./composer-editor-mentions";
import { buildTiptapContent } from "./composer-rich-text-doc";

describe("composer slash command and connector inline tokens", () => {
  it("parses leading slash commands only when followed by whitespace", () => {
    expect(splitPromptIntoComposerSegments("/goal hihdia\nadihdi")).toEqual([
      { type: "slash-command", command: "goal", source: "/goal" },
      { type: "text", text: " hihdia\nadihdi" },
    ]);

    expect(splitPromptIntoComposerSegments("/go")).toEqual([{ type: "text", text: "/go" }]);
    expect(splitPromptIntoComposerSegments("hello /goal there")).toEqual([
      { type: "text", text: "hello /goal there" },
    ]);
  });

  it("parses connector directives and combined slash + connector prompts", () => {
    expect(splitPromptIntoComposerSegments("/goal Use Google Drive: summarize")).toEqual([
      { type: "slash-command", command: "goal", source: "/goal" },
      { type: "text", text: " " },
      { type: "connector", name: "Google Drive", source: "Use Google Drive:" },
      { type: "text", text: " summarize" },
    ]);
  });

  it("only builds chip atoms for known slash commands and connectors", () => {
    const content = buildTiptapContent("/goal Use Linear: check /unknown ", () => null, {
      slashCommandFor: (name) =>
        name === "goal" ? { name: "goal", description: "Run until goal" } : null,
      connectorFor: (name) =>
        name === "Linear"
          ? { id: "conn-1", name: "Linear", logoUrl: null, description: "Linear plugin" }
          : null,
    });

    expect(content).toEqual([
      {
        type: "paragraph",
        content: [
          {
            type: "composer-slash-command",
            attrs: {
              commandName: "goal",
              commandDescription: "Run until goal",
              source: "/goal",
            },
          },
          { type: "text", text: " " },
          {
            type: "composer-connector",
            attrs: {
              connectorId: "conn-1",
              connectorName: "Linear",
              connectorLogoUrl: null,
              connectorDescription: "Linear plugin",
              source: "Use Linear:",
            },
          },
          { type: "text", text: " check /unknown " },
        ],
      },
    ]);

    const fallback = buildTiptapContent("/unknown Use Unknown: test", () => null, {
      slashCommandFor: () => null,
      connectorFor: () => null,
    });

    expect(fallback).toEqual([
      {
        type: "paragraph",
        content: [{ type: "text", text: "/unknown Use Unknown: test" }],
      },
    ]);
  });
});
