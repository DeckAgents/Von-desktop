import type { EnvironmentIssueEntry } from "@von/client-runtime/issue-list";
import { thrownErrorMessage } from "@von/client-runtime/errors";
import { BotIcon, MessageSquareIcon, MoreHorizontalIcon } from "lucide-react";
import { memo, useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { issueEnvironment } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

import {
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowLines,
} from "../pullRequest/PullRequestListRow";
import {
  PullRequestLabelChip,
  PullRequestActorAvatar,
} from "../pullRequest/pullRequestPresentation";
import { IssueStateGlyph, issueTrackerPresentation } from "./issuePresentation";

export type IssueRowTarget = Pick<
  EnvironmentIssueEntry,
  "environmentId" | "projectId" | "tracker" | "host" | "scope" | "key" | "url"
>;

/** The page row in the pull-request list's shape: state glyph, then key and title over meta. */
function IssueRowImpl({
  entry,
  selected,
  showScope,
  showTracker,
  environmentLabel,
  onSelect,
}: {
  entry: EnvironmentIssueEntry;
  selected: boolean;
  /** Only when the list spans more than one scope, where the key alone is ambiguous. */
  showScope: boolean;
  /** Only when the list spans more than one tracker or host. */
  showTracker: boolean;
  /** Names the server this row was read from, where the list spans more than one. */
  environmentLabel?: string | undefined;
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const tracker = issueTrackerPresentation(entry.tracker);
  const gt = useGT();
  const messages = useMessages();
  const sendToAgent = useAtomCommand(issueEnvironment.sendToAgent);
  const [agentState, setAgentState] = useState<
    | { readonly kind: "idle" }
    | { readonly kind: "sending" }
    | { readonly kind: "launched"; readonly branch: string }
    | { readonly kind: "error"; readonly message: string }
  >({ kind: "idle" });

  const handleSendToAgent = () => {
    if (agentState.kind === "sending") return;
    setAgentState({ kind: "sending" });
    void sendToAgent({
      environmentId: entry.environmentId,
      input: {
        projectId: entry.projectId,
        tracker: entry.tracker,
        host: entry.host,
        scope: entry.scope,
        key: entry.key,
        title: entry.title,
        url: entry.url,
      },
    }).then((result) => {
      if (result._tag === "Success") {
        setAgentState({ kind: "launched", branch: result.value.branch });
      } else {
        setAgentState({
          kind: "error",
          message:
            thrownErrorMessage(result.cause, messages) ??
            gt("Could not start agent for this issue."),
        });
      }
    });
  };

  return (
    <div
      className={cn(
        "group/issue-row flex flex-col rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px]",
        selected ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      <div className="flex items-center">
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          onClick={() => onSelect(entry)}
          className={cn(
            PULL_REQUEST_ROW_CLASS,
            "@container/issue-row-meta min-w-0 flex-1 px-3 py-2.5",
          )}
        >
          <IssueStateGlyph state={entry.state} />
          <PullRequestRowLines
            number={<span className={PULL_REQUEST_ROW_NUMBER_CLASS}>{entry.displayKey}</span>}
            title={entry.title}
            status={
              <>
                {entry.assignees.length > 0 ? (
                  <span className="flex items-center -space-x-1">
                    {entry.assignees.slice(0, 3).map((assignee) => (
                      <PullRequestActorAvatar
                        key={assignee.login}
                        actor={assignee}
                        className="ring-1 ring-background"
                      />
                    ))}
                  </span>
                ) : null}
                {entry.commentCount > 0 ? (
                  <span className="inline-flex items-center gap-0.5 tabular-nums">
                    <MessageSquareIcon aria-hidden className="size-3" />
                    {entry.commentCount}
                  </span>
                ) : null}
              </>
            }
            meta={
              <>
                <PullRequestRowAuthor actor={entry.author} />
                {showTracker ? (
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <tracker.Icon aria-hidden className="size-3" />
                    <span className="sr-only">{tracker.providerName}</span>
                  </span>
                ) : null}
                {showScope ? <span className="truncate">{entry.scope}</span> : null}
                {environmentLabel ? <span className="truncate">{environmentLabel}</span> : null}
                {entry.labels.length > 0 ? (
                  <span className="hidden min-w-0 items-center gap-1 @xl/issue-row-meta:flex">
                    {entry.labels.slice(0, 3).map((label, index) => (
                      <PullRequestLabelChip key={label.name} label={label}>
                        {index === 2 && entry.labels.length > 3 ? (
                          <span className="shrink-0">+{entry.labels.length - 3}</span>
                        ) : null}
                      </PullRequestLabelChip>
                    ))}
                  </span>
                ) : null}
              </>
            }
            updatedAt={entry.updatedAt}
          />
        </button>
        <div className="pr-2 opacity-0 transition-opacity group-hover/issue-row:opacity-100 focus-within:opacity-100">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt("Issue actions")}
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={handleSendToAgent} disabled={agentState.kind === "sending"}>
                <BotIcon className="size-3.5" />
                <span>
                  <T>Send to agent</T>
                </span>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {agentState.kind !== "idle" ? (
        <div className="px-3 pb-2 text-xs">
          {agentState.kind === "sending" ? (
            <span className="text-muted-foreground">
              <T>Creating branch and starting agent…</T>
            </span>
          ) : agentState.kind === "launched" ? (
            <span className="text-muted-foreground">
              <T>Agent started on branch</T>{" "}
              <span className="font-mono text-foreground">{agentState.branch}</span>
            </span>
          ) : (
            <span className="text-destructive">{agentState.message}</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export const IssueRow = memo(IssueRowImpl);
