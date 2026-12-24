import type { OrchestrationV2PlanStep } from "@deckcode/contracts";
import { useGT } from "gt-react";
import { CheckCircle2Icon, CircleIcon, ListTodoIcon, Loader2Icon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { ComposerBanner } from "./ComposerBanner";

export const ComposerTasksMenu = memo(function ComposerTasksMenu(props: {
  steps: ReadonlyArray<OrchestrationV2PlanStep>;
  explanation?: string;
  minimized: boolean;
  onToggleMinimized: () => void;
}) {
  const { steps, explanation, minimized, onToggleMinimized } = props;
  const gt = useGT();

  const done = steps.filter((step) => step.status === "completed").length;
  const total = steps.length;
  const current =
    steps.find((step) => step.status === "running") ??
    steps.find((step) => step.status === "pending");

  return (
    <ComposerBanner.Attachment data-composer-tasks-drawer="true">
      <ComposerBanner.Root className="flex min-h-0 flex-col after:shrink-0">
        <ComposerBanner.Row
          render={<button type="button" />}
          aria-label={minimized ? gt("Expand tasks") : gt("Minimize tasks")}
          aria-expanded={!minimized}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onToggleMinimized}
        >
          <ComposerBanner.Icon>
            <ListTodoIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="text-foreground/90">
            {minimized && current
              ? gt("Tasks · {current}", { current: current.text })
              : gt("Tasks", { $context: "noun, agent task list header" })}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <ComposerBanner.Count>
              {done}/{total}
            </ComposerBanner.Count>
            <ComposerBanner.ToggleIcon expanded={!minimized} />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {!minimized ? (
          <ComposerBanner.Scroll className="flex flex-col">
            <ComposerBanner.Children render={<ul role="list" />} aria-label={gt("Agent tasks")}>
              {explanation ? (
                <ComposerBanner.Row render={<li />}>
                  <ComposerBanner.Icon />
                  <ComposerBanner.Content className="whitespace-normal text-muted-foreground">
                    {explanation}
                  </ComposerBanner.Content>
                </ComposerBanner.Row>
              ) : null}
              {steps.map((step) => (
                <ComposerBanner.Row render={<li />} key={`${step.status}:${step.text}`}>
                  <ComposerBanner.Icon>
                    {step.status === "completed" ? (
                      <CheckCircle2Icon className="text-success" />
                    ) : step.status === "running" ? (
                      <Loader2Icon className="animate-spin text-primary" />
                    ) : (
                      <CircleIcon className="text-muted-foreground/60" />
                    )}
                  </ComposerBanner.Icon>
                  <ComposerBanner.Content
                    className={cn(
                      "whitespace-normal",
                      step.status === "completed"
                        ? "text-muted-foreground line-through"
                        : step.status === "running"
                          ? "font-medium text-foreground"
                          : "text-foreground/80",
                    )}
                  >
                    {step.text}
                  </ComposerBanner.Content>
                </ComposerBanner.Row>
              ))}
            </ComposerBanner.Children>
          </ComposerBanner.Scroll>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
});
