import type { ReactNode } from "react";
import type { EnvironmentId } from "@deckcode/contracts";
import { ContextChipLabel } from "../../composer/ContextChip";
import { WorkspaceEntryIcon } from "../workspace/WorkspaceEntryIcon";

export function FileTagChipContent(props: {
  icon?: ReactNode;
  path: string;
  label: string;
  theme: "light" | "dark";
  environmentId?: EnvironmentId | null | undefined;
  cwd?: string | undefined;
}) {
  return (
    <>
      {props.icon ?? (
        <WorkspaceEntryIcon
          path={props.path}
          environmentId={props.environmentId}
          cwd={props.cwd}
          theme={props.theme}
        />
      )}
      <ContextChipLabel>{props.label}</ContextChipLabel>
    </>
  );
}
