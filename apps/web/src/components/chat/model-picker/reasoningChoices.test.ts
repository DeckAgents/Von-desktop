import type { SelectProviderOptionDescriptor } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reasoningChoices } from "./reasoningChoices";

function descriptor(
  options: SelectProviderOptionDescriptor["options"],
  promptInjectedValues?: ReadonlyArray<string>,
): SelectProviderOptionDescriptor {
  return {
    id: "effort",
    label: "Reasoning",
    type: "select",
    options,
    ...(promptInjectedValues ? { promptInjectedValues } : {}),
  };
}

describe("reasoningChoices", () => {
  it("keeps the provider's level order and starts with Default", () => {
    expect(
      reasoningChoices(
        descriptor([
          { id: "default", label: "Default", isDefault: true },
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
          { id: "max", label: "Max" },
        ]),
      ).map((step) => step.id),
    ).toEqual(["default", "low", "medium", "high", "max"]);
  });

  it("reverses levels an agent lists high to low, marked by an off level last", () => {
    expect(
      reasoningChoices(
        descriptor([
          { id: "high", label: "High" },
          { id: "medium", label: "Medium" },
          { id: "low", label: "Low" },
          { id: "off", label: "Off" },
        ]),
      ).map((step) => step.id),
    ).toEqual(["off", "low", "medium", "high"]);
  });

  it("reverses known levels listed high to low even without an off level", () => {
    expect(
      reasoningChoices(
        descriptor([
          { id: "high", label: "High" },
          { id: "medium", label: "Medium" },
          { id: "low", label: "Low" },
        ]),
      ).map((step) => step.id),
    ).toEqual(["low", "medium", "high"]);
  });

  it("keeps a level marked default in its place on the scale", () => {
    expect(
      reasoningChoices(
        descriptor([
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High", isDefault: true },
        ]),
      ).map((step) => step.id),
    ).toEqual(["low", "medium", "high"]);
  });

  it("moves a default listed after the levels to the front and orders the rest", () => {
    expect(
      reasoningChoices(
        descriptor([
          { id: "high", label: "High" },
          { id: "medium", label: "Medium" },
          { id: "default", label: "Default" },
        ]),
      ).map((step) => step.id),
    ).toEqual(["default", "medium", "high"]);
  });

  it("leaves prompt-injected levels out", () => {
    expect(
      reasoningChoices(
        descriptor(
          [
            { id: "default", label: "Default", isDefault: true },
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
            { id: "ultrathink", label: "Ultrathink" },
          ],
          ["ultrathink"],
        ),
      ).map((step) => step.id),
    ).toEqual(["default", "low", "high"]);
  });

  it("offers nothing when only one selectable level exists", () => {
    expect(reasoningChoices(descriptor([{ id: "default", label: "Default" }]))).toHaveLength(1);
  });
});
