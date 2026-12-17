import { MemoryFactId, type MemoryFactView, ProjectId } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  filterMemoryFacts,
  groupWorkMemoryFacts,
  MAX_MEMORY_FACT_DISPLAY_CHARS,
  memoryFactDisplayText,
  memoryFactProvenance,
  memoryLearnedDate,
  personalMemoryFacts,
} from "./memoryFacts.logic";

function fact(
  overrides: Omit<Partial<MemoryFactView>, "factId" | "ownerProjectId"> & {
    factId: string;
    ownerProjectId?: string | null;
  },
): MemoryFactView {
  const { factId, ownerProjectId, ...rest } = overrides;
  return {
    factId: MemoryFactId.make(factId),
    text: "Prefers dark mode",
    scope: "personal",
    ownerProjectId:
      ownerProjectId === undefined || ownerProjectId === null
        ? null
        : ProjectId.make(ownerProjectId),
    containerTitle: null,
    sourceLabel: "chat: Notes",
    learnedAt: "2026-02-03T10:00:00.000Z",
    stale: false,
    ...rest,
  } as MemoryFactView;
}

describe("memory fact display text", () => {
  it("collapses whitespace and keeps ordinary facts intact", () => {
    expect(memoryFactDisplayText("  Prefers   concise\nanswers ")).toBe("Prefers concise answers");
  });

  it("never renders credential-like content, even truncated", () => {
    expect(memoryFactDisplayText("my api_key = sk-1234567890")).toBe(
      "Hidden: this entry looked like a credential or key.",
    );
    expect(memoryFactDisplayText("password: hunter2")).toBe(
      "Hidden: this entry looked like a credential or key.",
    );
  });

  it("truncates over-long facts with an ellipsis", () => {
    const long = "word ".repeat(MAX_MEMORY_FACT_DISPLAY_CHARS);
    const shown = memoryFactDisplayText(long);
    expect(shown.length).toBeLessThanOrEqual(MAX_MEMORY_FACT_DISPLAY_CHARS + 1);
    expect(shown.endsWith("…")).toBe(true);
  });
});

describe("memory fact grouping", () => {
  it("splits personal facts out of the work list", () => {
    const facts = [fact({ factId: "a" }), fact({ factId: "b", scope: "work" })];
    expect(personalMemoryFacts(facts).map((row) => row.factId)).toEqual(["a"]);
  });

  it("groups work facts per container with counts, unknown containers last", () => {
    const facts = [
      fact({ factId: "w1", scope: "work", ownerProjectId: "p2", containerTitle: "Beta" }),
      fact({ factId: "w2", scope: "work", ownerProjectId: "p1", containerTitle: "Alpha" }),
      fact({ factId: "w3", scope: "work", ownerProjectId: null, containerTitle: null }),
    ];
    const groups = groupWorkMemoryFacts(facts);
    expect(groups.map((group) => [group.title, group.facts.length])).toEqual([
      ["Alpha", 1],
      ["Beta", 1],
      ["Unknown notebook", 1],
    ]);
  });

  it("keeps two containers with the same title separate", () => {
    const facts = [
      fact({ factId: "w1", scope: "work", ownerProjectId: "p1", containerTitle: "Same" }),
      fact({ factId: "w2", scope: "work", ownerProjectId: "p2", containerTitle: "Same" }),
    ];
    expect(groupWorkMemoryFacts(facts).length).toBe(2);
  });
});

describe("memory fact provenance", () => {
  it("formats the learned-in label with the date", () => {
    expect(memoryFactProvenance(fact({ factId: "a" }), "Feb 3, 2026")).toBe(
      "learned in chat: Notes · Feb 3, 2026",
    );
  });

  it("formats a UTC date and falls back to the raw value when unparsable", () => {
    expect(memoryLearnedDate("2026-02-03T10:00:00.000Z")).toBe("Feb 3, 2026");
    expect(memoryLearnedDate("not-a-date")).toBe("not-a-date");
  });
});

describe("memory fact filtering", () => {
  it("matches display text, source label, and container title case-insensitively", () => {
    const facts = [
      fact({ factId: "1", text: "Prefers dark mode", sourceLabel: "chat: UI" }),
      fact({
        factId: "2",
        text: "Uses Vitest",
        scope: "work",
        ownerProjectId: "p1",
        containerTitle: "Von",
      }),
      fact({ factId: "3", text: "api_key = supersecretvalue" }),
    ];

    expect(filterMemoryFacts(facts, "").map((row) => row.factId)).toEqual(["1", "2", "3"]);
    expect(filterMemoryFacts(facts, "dark").map((row) => row.factId)).toEqual(["1"]);
    expect(filterMemoryFacts(facts, "von").map((row) => row.factId)).toEqual(["2"]);
    expect(filterMemoryFacts(facts, "chat: ui").map((row) => row.factId)).toEqual(["1"]);
    // Credential-like rows are never matched by their hidden raw secret text.
    expect(filterMemoryFacts(facts, "supersecretvalue")).toEqual([]);
  });
});
