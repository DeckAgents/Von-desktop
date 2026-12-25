import type { ProviderOptionDescriptor } from "@von/contracts";
import { isOffReasoningChoice, orderReasoningChoices } from "@von/client-runtime/model-traits";
import { ZapIcon } from "lucide-react";

import type { ComposerControlSize } from "../composer/ComposerControl";

const GLYPH_HEIGHT_SM = 14;
const GLYPH_HEIGHT_XS = 12;
// Bars stop this far above the box's bottom, which puts their flat base on the text baseline.
const BASELINE_INSET = 2;

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

// Older servers offer Ultracode as a level. It changes the workflow, so it keeps its name.
// Max and Ultra sit above the bar scale. Default leaves the level to the agent.
const NAMED_LEVELS = new Set(["ultracode", "max", "default", "ultra"]);
// More bars than this no longer fit the glyph's height in whole pixels.
const MAX_BARS = 7;

/**
 * Maps a reasoning select to bars: one per ordinary level, filled up to the current one, with an
 * off level as none filled. Max, Default, Ultra, prompt-injected and workflow levels keep their names.
 */
export function resolveEffortGlyph(descriptor: SelectDescriptor, current: string | null) {
  const special = new Set([...(descriptor.promptInjectedValues ?? []), ...NAMED_LEVELS]);
  const listed = descriptor.options.filter((option) => !special.has(option.id));
  if (listed.length < 2 || listed.length > MAX_BARS || current === null) return null;
  // ACP agents may list levels high to low; an off level last marks that order.
  const levels = orderReasoningChoices(listed);
  const startsAtOff = isOffReasoningChoice(levels[0]!);
  const count = startsAtOff ? levels.length - 1 : levels.length;
  if (special.has(current)) {
    const label = descriptor.options.find((option) => option.id === current)?.label ?? current;
    return { count, filled: count, special: label, label };
  }
  const index = levels.findIndex((option) => option.id === current);
  if (index < 0) return null;
  return {
    count,
    filled: startsAtOff ? index : index + 1,
    special: null,
    label: levels[index]!.label,
  };
}

/** Bar heights that rise by one whole-pixel step, from about half height up to `maxBar`. */
export function effortBarHeights(count: number, maxBar: number): number[] {
  // Rounding each bar separately mixes 1px and 2px steps, so round the step once.
  const step = Math.max(1, Math.round(maxBar / 2 / Math.max(count - 1, 1)));
  return Array.from({ length: count }, (_, index) => maxBar - (count - 1 - index) * step);
}

/**
 * Rising bars on whole pixels so they stay sharp on 1x displays. Color follows the text.
 * The box is centered like the icons beside it; the bars sit on the text baseline inside it.
 */
export function EffortGlyph(props: { count: number; filled: number; size?: ComposerControlSize }) {
  const height = props.size === "xs" ? GLYPH_HEIGHT_XS : GLYPH_HEIGHT_SM;
  const step = 4;
  const width = step * props.count - 2;
  const maxBar = height - BASELINE_INSET;
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      // Inline size: the composer control CSS forces unsized SVGs to 16px.
      style={{ width, height }}
      className="shrink-0 text-current"
      data-composer-effort-glyph
      // Opts out of the control's negative icon margins, so the row's gaps stay true.
      data-composer-control-icon
    >
      {effortBarHeights(props.count, maxBar).map((barHeight, index) => {
        const x = index * step;
        return (
          <rect
            key={x}
            x={x}
            y={maxBar - barHeight}
            width={2}
            height={barHeight}
            fill="currentColor"
            opacity={index < props.filled ? 1 : 0.4}
          />
        );
      })}
    </svg>
  );
}

/**
 * Maps an effort option onto a 0..4 filled-quadrant count in the 2x2 compute grid.
 * 3-level scales map to 1 / 2 / 4 so High renders as a complete grid with no missing corner.
 */
export function resolveEffortTier(
  descriptor: SelectDescriptor,
  current: string | null,
): { tier: 0 | 1 | 2 | 3 | 4; label: string } | null {
  if (current === null) return null;
  const optionLabel = descriptor.options.find((option) => option.id === current)?.label ?? current;
  const lower = current.toLowerCase();
  if (lower === "default") return { tier: 0, label: optionLabel };
  if (lower === "max" || lower === "ultra" || lower === "ultracode" || lower === "xhigh") {
    return { tier: 4, label: optionLabel };
  }
  const glyph = resolveEffortGlyph(descriptor, current);
  if (!glyph) {
    if (lower === "low" || lower === "minimal") return { tier: 1, label: optionLabel };
    if (lower === "medium" || lower === "med") return { tier: 2, label: optionLabel };
    if (lower === "high") return { tier: 4, label: optionLabel };
    return null;
  }
  if (glyph.special !== null) {
    return { tier: 4, label: glyph.label };
  }
  if (glyph.filled === 0) return { tier: 0, label: glyph.label };
  if (glyph.count <= 2) {
    return { tier: glyph.filled === 1 ? 2 : 4, label: glyph.label };
  }
  if (glyph.count === 3) {
    const hasAboveHigh = descriptor.options.some((option) => {
      const id = option.id.toLowerCase();
      return id === "max" || id === "ultra" || id === "ultracode" || id === "xhigh";
    });
    if (glyph.filled === 1) return { tier: 1, label: glyph.label };
    if (glyph.filled === 2) return { tier: 2, label: glyph.label };
    return { tier: hasAboveHigh ? 3 : 4, label: glyph.label };
  }
  const ratio = glyph.filled / glyph.count;
  const tier = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
  return { tier, label: glyph.label };
}

// Fixed, once-shuffled placement and curated muted hues so the grid feels organic without changing per render.
const EFFORT_GRID_CELLS = [
  { key: "tr", x: 7.8, y: 2, color: "#e07a5f" },
  { key: "bl", x: 2, y: 7.8, color: "#7aa2f7" },
  { key: "br", x: 7.8, y: 7.8, color: "#81b29a" },
  { key: "tl", x: 2, y: 2, color: "#e9c46a" },
] as const;

/**
 * Geometric 2x2 tile grid for effort levels:
 * 0 = all ghosted, 1 = 1 tile, 2 = diagonal pair, 3 = 3 tiles, 4 = complete 2x2 square.
 * Active tiles use fixed curated colors and fade smoothly when the selected effort changes.
 */
export function EffortGeometryGlyph(props: { tier: 0 | 1 | 2 | 3 | 4; size?: number }) {
  const size = props.size ?? 14;
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 14 14"
      style={{ width: size, height: size }}
      className="shrink-0 text-current"
      data-composer-effort-glyph
      data-composer-control-icon
    >
      {EFFORT_GRID_CELLS.map((cell, index) => {
        const active = index < props.tier;
        return (
          <rect
            key={cell.key}
            x={cell.x}
            y={cell.y}
            width={4.2}
            height={4.2}
            rx={1}
            fill={active ? cell.color : "currentColor"}
            className="transition-[fill,opacity] duration-150 ease-out"
            opacity={active ? 1 : 0.16}
          />
        );
      })}
    </svg>
  );
}

/** One bolt for Fast. Ultrafast adds an outlined echo behind it, cut away by the surface color. */
export function FastBolt(props: { ultra: boolean }) {
  if (!props.ultra) {
    return (
      <ZapIcon aria-hidden="true" data-composer-control-icon className="size-3 fill-current" />
    );
  }
  return (
    <span aria-hidden="true" className="relative h-3 w-3.75 shrink-0">
      <ZapIcon className="absolute top-0 left-0.75 size-3" />
      <ZapIcon
        strokeWidth={4}
        className="absolute top-0 left-0 size-3 fill-current stroke-(--chat-composer-glass-surface) [paint-order:stroke]"
      />
    </span>
  );
}
