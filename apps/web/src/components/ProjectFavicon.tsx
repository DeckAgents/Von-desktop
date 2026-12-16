import type { EnvironmentProject } from "@deckcode/client-runtime/state/shell";
import { FolderIcon } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "~/lib/utils";

export type ProjectFaviconProject = Pick<
  EnvironmentProject,
  "environmentId" | "workspaceRoot" | "title" | "faviconPath" | "projectIcon"
>;

export function ProjectFavicon(input: {
  project: ProjectFaviconProject;
  className?: string | undefined;
  fallbackIcon?: ComponentType<{ className?: string }>;
}) {
  const Icon = input.fallbackIcon ?? FolderIcon;
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-3.5 shrink-0 text-muted-foreground", input.className)}
    />
  );
}
