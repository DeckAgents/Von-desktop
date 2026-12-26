// @effect-diagnostics nodeBuiltinImport:off globalDate:off
// Per-agent system prompt composer mirroring D:\Opencode\packages\core\src\session\system-prompt.ts

import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import { discoverInstructions, formatInstructionsBlock } from "../config/instructions.ts";

export interface PromptSkillSummary {
  readonly name: string;
  readonly description: string;
}

export interface PromptAgentSummary {
  readonly id: string;
  readonly description: string;
}

export interface BuildSystemPromptInput {
  readonly agentPrompt: string;
  readonly cwd: string;
  readonly mode: "primary" | "subagent";
  readonly planMode?: boolean | undefined;
  readonly skills?: ReadonlyArray<PromptSkillSummary> | undefined;
  readonly subagents?: ReadonlyArray<PromptAgentSummary> | undefined;
  readonly referenceBlock?: string | undefined;
}

function detectGitBranch(cwd: string): string | null {
  try {
    const out = NodeChildProcess.execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    return out.toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

export function buildSystemPrompt(input: BuildSystemPromptInput): string {
  const sections: string[] = [input.agentPrompt.trim()];

  const branch = detectGitBranch(input.cwd);
  const envLines = [
    `<env>`,
    `Working directory: ${input.cwd}`,
    // oxlint-disable-next-line deckcode/no-global-process-runtime -- runtime prompt environment description
    `Platform: ${process.platform} (${NodeOS.arch()})`,
    `Date: ${new Date().toISOString().slice(0, 10)}`,
    branch ? `Git branch: ${branch}` : `Git repository: no`,
    `</env>`,
  ];
  sections.push(envLines.join("\n"));

  sections.push(
    [
      "<tool_guidelines>",
      "- Inspect files and folders with `read`, `glob`, and `grep` instead of shell commands like `Get-Content`, `cat`, or `Select-String`.",
      "- Create and modify files with `write`, `edit`, or `patch` instead of shell redirects or PowerShell here-strings (`@' ... '@`).",
      '- For large new files, write the initial chunk with `write` (`mode: "overwrite"`) and append subsequent chunks with `write` (`mode: "append"`).',
      "- For multiple edits to the same file, either pass `edits: [{ old_string, new_string, replace_all? }, ...]` in one `edit` call or emit multiple `edit` calls on the same file in one turn (same-file mutations run safely in order).",
      "- Omit line-number prefixes (e.g. `12: `) copied from `read` output when specifying `old_string`, `new_string`, or patch lines.",
      "</tool_guidelines>",
    ].join("\n"),
  );

  if (input.planMode) {
    sections.push(
      [
        "<plan_mode>",
        "You are operating in read-only Plan mode. Do NOT modify files or run mutating commands.",
        "Inspect the workspace thoroughly, then present a clear, actionable implementation plan in Markdown.",
        "</plan_mode>",
      ].join("\n"),
    );
  }

  const instructions = discoverInstructions(input.cwd);
  const instructionsBlock = formatInstructionsBlock(instructions);
  if (instructionsBlock) {
    sections.push(instructionsBlock);
  }

  if (input.skills && input.skills.length > 0) {
    const skillLines = input.skills.map((s) => `- ${s.name}: ${s.description}`);
    sections.push(
      [
        "<available_skills>",
        "Use the `skill` tool when a skill is relevant to the task:",
        ...skillLines,
        "</available_skills>",
      ].join("\n"),
    );
  }

  if (input.subagents && input.subagents.length > 0) {
    const agentLines = input.subagents.map((a) => `- ${a.id}: ${a.description}`);
    sections.push(
      [
        "<available_subagents>",
        "You can delegate tasks via the `subagent` tool to:",
        ...agentLines,
        "</available_subagents>",
      ].join("\n"),
    );
  }

  if (input.referenceBlock && input.referenceBlock.trim()) {
    sections.push(input.referenceBlock.trim());
  }

  return sections.filter(Boolean).join("\n\n");
}
