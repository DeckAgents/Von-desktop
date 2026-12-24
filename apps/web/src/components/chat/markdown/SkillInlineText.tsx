import { collectComposerModelMentions } from "@deckcode/client-runtime/composer-model-mentions";
import type { EnvironmentId, ScopedThreadRef, ServerProviderSkill } from "@deckcode/contracts";
import { formatProviderSkillDisplayName } from "@deckcode/shared/inlineSkills";
import { T, useGT } from "gt-react";
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { matchInlineSkills } from "@deckcode/shared/inlineSkills";

import { useRightPanelStore } from "~/stores/rightPanelStore";
import { SKILL_CHIP_ICON_SVG } from "../../composer/composerInlineChip";
import { ContextChipPopover } from "../../composer/contextChipParts";
import { Button } from "../../ui/button";
import { PopoverClose } from "../../ui/popover";
import { ConnectorChipPopover, SlashCommandChipPopover } from "../composer/ComposerDirectiveChips";
import { ModelMentionChip } from "../model-picker/ModelMentionChip";

const SLASH_COMMAND_PREFIX_PATTERN = /^\/([a-zA-Z0-9:_-]+)(?=\s|$)/;
const CONNECTOR_MENTION_PATTERN = /(?:^|(?<=\s))(Use ([^:\n]+):)(?=\s|$)/g;

export function hasInlineDirectiveChip(text: string): boolean {
  if (SLASH_COMMAND_PREFIX_PATTERN.test(text)) return true;
  CONNECTOR_MENTION_PATTERN.lastIndex = 0;
  return CONNECTOR_MENTION_PATTERN.test(text);
}

function SkillInlineText(props: {
  text: string;
  skills: ReadonlyArray<ServerProviderSkill>;
  threadRef: ScopedThreadRef | undefined;
  environmentId: EnvironmentId | null;
}) {
  const chips: Array<{ start: number; end: number; node: ReactNode }> = [];
  for (const { start, end, skill, rawText } of matchInlineSkills(props.text, props.skills)) {
    chips.push({
      start,
      end,
      node: (
        <SkillChipPopover
          key={`${start}:${skill.name}`}
          label={formatProviderSkillDisplayName(skill)}
          description={skillPopoverDescription(skill)}
          copyMarkdown={rawText}
          onViewInstructions={skillInstructionsOpener(props.threadRef, skill)}
        />
      ),
    });
  }
  for (const mention of collectComposerModelMentions(props.text)) {
    chips.push({
      start: mention.start,
      end: mention.end,
      node: (
        <ModelMentionChip
          key={`${mention.start}:model`}
          environmentId={props.environmentId}
          instanceId={mention.instanceId}
          model={mention.model}
          source={mention.source}
        />
      ),
    });
  }
  const slashMatch = SLASH_COMMAND_PREFIX_PATTERN.exec(props.text);
  if (slashMatch) {
    const command = slashMatch[1]!;
    chips.push({
      start: 0,
      end: slashMatch[0].length,
      node: (
        <SlashCommandChipPopover
          key={`0:slash:${command}`}
          name={command}
          description={null}
          source={slashMatch[0]}
        />
      ),
    });
  }
  for (const match of props.text.matchAll(CONNECTOR_MENTION_PATTERN)) {
    const source = match[1]!;
    const name = match[2]!.trim();
    const start = match.index ?? 0;
    if (!name) continue;
    chips.push({
      start,
      end: start + source.length,
      node: (
        <ConnectorChipPopover
          key={`${start}:connector:${name}`}
          name={name}
          logoUrl={null}
          description={null}
          source={source}
        />
      ),
    });
  }
  if (chips.length === 0) {
    return <>{props.text}</>;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const chip of chips.toSorted((left, right) => left.start - right.start)) {
    if (chip.start < cursor) continue;
    if (chip.start > cursor) {
      nodes.push(props.text.slice(cursor, chip.start));
    }
    nodes.push(chip.node);
    cursor = chip.end;
  }
  if (cursor < props.text.length) {
    nodes.push(props.text.slice(cursor));
  }
  return <>{nodes}</>;
}

export function renderSkillInlineMarkdownChildren(
  children: ReactNode,
  skills: ReadonlyArray<ServerProviderSkill>,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null,
): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      return (
        <SkillInlineText
          text={child}
          skills={skills}
          threadRef={threadRef}
          environmentId={environmentId}
        />
      );
    }
    if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(child)) {
      return child;
    }
    // Streaming characters wrap each grapheme; their prose is not a chip candidate.
    if ((child.props as Record<string, unknown>)["data-chat-markdown-char"] !== undefined) {
      return child;
    }
    // Custom markdown components replace intrinsic types; check their hast tags.
    const markdownTagName = typeof child.type === "string" ? child.type : child.props.node?.tagName;
    if (markdownTagName === "code" || markdownTagName === "a") {
      return child;
    }
    if (!("children" in child.props)) {
      return child;
    }
    return cloneElement(
      child,
      undefined,
      renderSkillInlineMarkdownChildren(child.props.children, skills, threadRef, environmentId),
    );
  });
}

export function skillPopoverDescription(
  skill: Pick<ServerProviderSkill, "description" | "shortDescription">,
) {
  return skill.description?.trim() || skill.shortDescription?.trim() || null;
}

export function skillInstructionsOpener(
  threadRef: ScopedThreadRef | null | undefined,
  skill: Pick<ServerProviderSkill, "path"> | undefined,
) {
  if (!threadRef || !skill?.path) return undefined;
  return () => useRightPanelStore.getState().openFile(threadRef, skill.path);
}

export function SkillChipPopover(props: {
  label: string;
  description: string | null | undefined;
  copyMarkdown?: string | undefined;
  onViewInstructions: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <ContextChipPopover
      kind="skill"
      icon={<SkillChipIcon />}
      label={props.label}
      accessibleLabel={gt("Skill {label}", { label: props.label })}
      copyMarkdown={props.copyMarkdown}
    >
      <div className="space-y-3 p-2 text-sm">
        <p className="font-medium">{props.label}</p>
        <p>{props.description || gt("No description is available for this skill.")}</p>
        {props.onViewInstructions ? (
          <PopoverClose
            render={<Button variant="outline" size="sm" />}
            onClick={props.onViewInstructions}
          >
            <T>View instructions</T>
          </PopoverClose>
        ) : null}
      </div>
    </ContextChipPopover>
  );
}

export function SkillChipIcon() {
  return (
    <span
      aria-hidden="true"
      className="contents"
      dangerouslySetInnerHTML={{ __html: SKILL_CHIP_ICON_SVG }}
    />
  );
}
