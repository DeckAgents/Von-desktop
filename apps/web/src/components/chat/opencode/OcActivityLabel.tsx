import { useLayoutEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { OcInlineSwap } from "./OcInlineSwap";
import { OcOdometer } from "./OcOdometer";

interface ParsedClause {
  id: string;
  count: number | null;
  noun: string;
  raw: string;
}

interface ParsedCar {
  id: string;
  verb: string | null;
  clauses: ParsedClause[];
}

const LEADING_VERB_RE =
  /^(Edited|Ran|Read|Explored|Searched|Used|Started|Finished|Stopped|Updated|Loaded|Checked|Created|Deleted|Reading|Running|Editing|Searching|Using|Thinking|Thought|Exploring)\s+(.+)$/i;
const COUNT_CLAUSE_RE = /^(\d+)\s+(.+)$/;

function parseActivityCars(label: string): ParsedCar[] {
  const segments = label
    .split(/\s*[·•]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return [];

  return segments.map((segment, segIdx) => {
    const verbMatch = LEADING_VERB_RE.exec(segment);
    const verb = verbMatch ? verbMatch[1]! : null;
    const body = verbMatch ? verbMatch[2]! : segment;
    const parts = body
      .split(/,\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const clauses: ParsedClause[] = parts.map((part, partIdx) => {
      const countMatch = COUNT_CLAUSE_RE.exec(part);
      if (countMatch) {
        const count = Number.parseInt(countMatch[1]!, 10);
        const noun = countMatch[2]!;
        return {
          // Key by slot position so count/noun updates animate smoothly through OcOdometer & OcInlineSwap.
          id: `clause-${segIdx}-${partIdx}`,
          count: Number.isFinite(count) ? count : null,
          noun,
          raw: part,
        };
      }
      return {
        id: `raw-${segIdx}-${partIdx}`,
        count: null,
        noun: part,
        raw: part,
      };
    });

    return {
      // Key by segment index so verb changes (e.g. Searching -> Running) animate smoothly in place.
      id: `car-${segIdx}`,
      verb,
      clauses,
    };
  });
}

/** Self-verbed train-car activity label with odometer counts and suffix extension. */
export function OcActivityLabel({
  slotKey,
  label,
  animate = false,
  className,
}: {
  slotKey: string;
  label: string;
  animate?: boolean;
  className?: string;
}) {
  const cars = parseActivityCars(label);
  const rootRef = useRef<HTMLSpanElement>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- toggles OpenCode's 14px trailing fade mask only when the label actually overflows
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = () => {
      if (el.scrollWidth > el.clientWidth + 1) el.setAttribute("data-overflow", "true");
      else el.removeAttribute("data-overflow");
    };
    sync();
    return observeResize(el, sync);
  }, []);

  if (cars.length === 0) return null;

  return (
    <span
      ref={rootRef}
      className={cn("oc-truncate-fade inline-flex min-w-0 items-center gap-0", className)}
    >
      {cars.map((car, carIdx) => (
        <span key={car.id} className="oc-car">
          {carIdx > 0 ? (
            <span aria-hidden className="oc-text-icon mx-1.5 inline-flex items-center">
              <span className="size-0.5 rounded-full bg-current" />
            </span>
          ) : null}
          {car.verb ? (
            <span className="oc-text-muted me-1.5">
              {animate ? (
                <OcInlineSwap
                  slotKey={`${slotKey}:${car.id}:verb`}
                  text={car.verb}
                  extend={false}
                />
              ) : (
                car.verb
              )}
            </span>
          ) : null}
          {car.clauses.map((clause, clauseIdx) => (
            <span key={clause.id} className="oc-text-ink inline-flex items-center">
              {clauseIdx > 0 ? <span className="oc-text-muted me-1">,</span> : null}
              {clause.count !== null ? (
                <>
                  <OcOdometer
                    slotKey={`${slotKey}:${car.id}:${clause.id}:n`}
                    value={clause.count}
                    animate={animate}
                    className="me-1"
                  />
                  {animate ? (
                    <OcInlineSwap
                      slotKey={`${slotKey}:${car.id}:${clause.id}:u`}
                      text={clause.noun}
                      extend
                    />
                  ) : (
                    <span>{clause.noun}</span>
                  )}
                </>
              ) : animate ? (
                <OcInlineSwap
                  slotKey={`${slotKey}:${car.id}:raw-${clauseIdx}`}
                  text={clause.raw}
                  extend={false}
                />
              ) : (
                <span>{clause.raw}</span>
              )}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}
