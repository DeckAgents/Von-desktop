import type { ModelSelection } from "@von/contracts";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";

/**
 * The composer model picker reads as one line: a provider-agnostic model label, with the
 * instance only when more than one instance serves the model. Notebooks hide the rest of the
 * Code composer controls, so the picker is the whole workspace line.
 */
export interface NotebookModelLine {
  /** The model label shown on the row, e.g. `Opus 4.5`. */
  readonly modelLabel: string;
  /** The provider instance label, present only when the model is ambiguous. */
  readonly providerLabel: string | null;
}

export interface NotebookModelLineSources {
  readonly modelLabel: string | null | undefined;
  readonly providerLabel: string | null | undefined;
  /** How many instances offer the selected model; ambiguity shows the instance. */
  readonly instancesForModel: number;
}

export function resolveNotebookModelLine(source: NotebookModelLineSources): NotebookModelLine {
  const modelLabel = source.modelLabel?.trim() ?? "";
  const providerLabel = source.providerLabel?.trim() ?? "";
  return {
    modelLabel: modelLabel.length > 0 ? modelLabel : m(msg("Default model")),
    providerLabel: providerLabel.length > 0 && source.instancesForModel > 1 ? providerLabel : null,
  };
}

export function formatNotebookModelLine(line: NotebookModelLine): string {
  return line.providerLabel === null
    ? line.modelLabel
    : `${line.modelLabel} · ${line.providerLabel}`;
}

/** Reads a formatted line back into its parts; a blank line has no model label. */
export function parseNotebookModelLine(text: string): NotebookModelLine {
  const [modelPart = "", ...rest] = text.split("·");
  const modelLabel = modelPart.trim();
  const providerLabel = rest.join("·").trim();
  return {
    modelLabel,
    providerLabel: providerLabel.length > 0 ? providerLabel : null,
  };
}

/** A selection addresses one provider instance and model; the line keeps only their labels. */
export function notebookModelLineForSelection(
  selection: Pick<ModelSelection, "instanceId" | "model"> | null | undefined,
  labels: NotebookModelLineSources,
): NotebookModelLine {
  if (!selection) return resolveNotebookModelLine(labels);
  return resolveNotebookModelLine({ ...labels, modelLabel: labels.modelLabel ?? selection.model });
}
