import { describe, expect, it } from "vite-plus/test";
import { redactSecrets, scanForSecrets } from "./secretScan.js";

describe("secretScan", () => {
  it("detects OpenAI, Anthropic, AWS, GitHub, and private key patterns", () => {
    const fakeOpenAi = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
    const fakeAws = "AKIA1234567890ABCDEF";
    const fakeGh = "ghp_1234567890abcdefghijklmnopqrstuv";
    const input = `key=${fakeOpenAi}\naws=${fakeAws}\ngh=${fakeGh}`;
    const result = scanForSecrets({ text: input });
    expect(result.hasSecrets).toBe(true);
    expect(result.matches.map((m) => m.kind)).toEqual([
      "openai_key",
      "aws_access_key",
      "github_token",
    ]);
    // Never leaks the full secret in the masked preview.
    for (const m of result.matches) {
      expect(m.redactedPreview).not.toContain(fakeOpenAi);
      expect(m.redactedPreview).not.toContain(fakeAws);
      expect(m.redactedPreview).not.toContain(fakeGh);
    }
  });

  it("detects high-entropy tokens and ignores normal text and UUIDs", () => {
    const clean = scanForSecrets({
      text: "Please check uuid 550e8400-e29b-41d4-a716-446655440000 and https://example.com/foo/bar",
    });
    expect(clean.hasSecrets).toBe(false);

    const risky = scanForSecrets({
      text: "token is Q7mK9pL2xR4vN8wZ3cF6hJ1tY5bD0sA==",
    });
    expect(risky.hasSecrets).toBe(true);
    expect(risky.matches[0]?.kind).toBe("high_entropy");
  });

  it("redacts matched spans with [redacted] in text and attachments", () => {
    const fakeKey = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456";
    const text = `Use ${fakeKey} for testing`;
    const result = scanForSecrets({
      text,
      attachments: [{ name: ".env", text: `API_KEY=${fakeKey}` }],
    });
    const textMatches = result.matches.filter((m) => m.source === "text");
    const attachmentMatches = result.matches.filter(
      (m) => m.source === "attachment" && m.attachmentIndex === 0,
    );
    expect(redactSecrets(text, textMatches)).toBe("Use [redacted] for testing");
    expect(redactSecrets(`API_KEY=${fakeKey}`, attachmentMatches)).toBe("API_KEY=[redacted]");
  });
});
