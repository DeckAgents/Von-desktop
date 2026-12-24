import type { EnvironmentId, ReviewInboxItem } from "@von/contracts";
import { useSearch } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckIcon,
  GitBranchIcon,
  InboxIcon,
  MessageSquareIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import {
  reviewInboxApprove,
  reviewInboxDiscard,
  reviewInboxList,
  reviewInboxMerge,
  reviewInboxRequestFix,
} from "./reviewInboxState";

type ReviewFilterTab = "waiting" | "all" | "done";

export function NeedsYouPage() {
  const gt = useGT();
  const messages = useMessages();
  const search = useSearch({ strict: false }) as { readonly id?: string };
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentId: EnvironmentId | null =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;

  const listQuery = useEnvironmentQuery(
    environmentId ? reviewInboxList({ environmentId, input: {} }) : null,
    messages,
  );

  const approveCmd = useAtomCommand(reviewInboxApprove, "Approve review");
  const requestFixCmd = useAtomCommand(reviewInboxRequestFix, "Ask for a fix");
  const discardCmd = useAtomCommand(reviewInboxDiscard, "Discard review");
  const mergeCmd = useAtomCommand(reviewInboxMerge, "Merge review");

  const [filterTab, setFilterTab] = useState<ReviewFilterTab>("waiting");
  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(search.id ?? null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [fixComment, setFixComment] = useState("");
  const [discardOpen, setDiscardOpen] = useState(false);
  const [confirmDeleteWorktree, setConfirmDeleteWorktree] = useState(false);
  const [showTestOutput, setShowTestOutput] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const items = listQuery.data?.items ?? [];
  const projects = Array.from(
    new Map(items.map((item) => [item.projectId, item.projectTitle])).entries(),
  );

  const filteredItems = items.filter((item) => {
    if (filterTab === "waiting" && item.status !== "waiting") return false;
    if (filterTab === "done" && item.status !== "approved" && item.status !== "discarded") {
      return false;
    }
    if (projectFilter !== "all" && item.projectId !== projectFilter) return false;
    const needle = searchQuery.trim().toLowerCase();
    if (needle.length > 0) {
      return (
        item.title.toLowerCase().includes(needle) ||
        item.projectTitle.toLowerCase().includes(needle)
      );
    }
    return true;
  });

  const activeItem: ReviewInboxItem | null =
    (selectedId ? items.find((item) => item.reviewId === selectedId) : null) ?? null;

  const handleApprove = async (item: ReviewInboxItem) => {
    if (!environmentId) return;
    setBusy(true);
    setActionMessage(null);
    try {
      await approveCmd({ environmentId, input: { reviewId: item.reviewId } });
      listQuery.refresh();
      setSelectedId(null);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestFix = async (item: ReviewInboxItem) => {
    if (!environmentId || fixComment.trim().length === 0) return;
    setBusy(true);
    setActionMessage(null);
    try {
      await requestFixCmd({
        environmentId,
        input: { reviewId: item.reviewId, comment: fixComment.trim() },
      });
      setFixOpen(false);
      setFixComment("");
      listQuery.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async (item: ReviewInboxItem) => {
    if (!environmentId) return;
    setBusy(true);
    setActionMessage(null);
    try {
      await discardCmd({
        environmentId,
        input: { reviewId: item.reviewId, deleteWorktree: confirmDeleteWorktree },
      });
      setDiscardOpen(false);
      setConfirmDeleteWorktree(false);
      setSelectedId(null);
      listQuery.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async (item: ReviewInboxItem) => {
    if (!environmentId) return;
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await mergeCmd({ environmentId, input: { reviewId: item.reviewId } });
      if (res._tag === "Success") {
        if (!res.value.ok && res.value.message) {
          setActionMessage(res.value.message);
        } else {
          listQuery.refresh();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  // Keyboard flow: J/K move, Enter open, A approve, F ask for a fix, D discard, Esc back.
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- registers page-level keyboard shortcuts for review navigation
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "Escape") {
        if (fixOpen) {
          setFixOpen(false);
        } else if (discardOpen) {
          setDiscardOpen(false);
        } else if (activeItem) {
          setSelectedId(null);
        }
        return;
      }
      if (event.key === "j" || event.key === "J") {
        event.preventDefault();
        setFocusedIndex((prev) => Math.min(Math.max(0, filteredItems.length - 1), prev + 1));
        return;
      }
      if (event.key === "k" || event.key === "K") {
        event.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 1));
        return;
      }
      if (event.key === "Enter" && !activeItem) {
        const candidate = filteredItems[focusedIndex];
        if (candidate) {
          event.preventDefault();
          setSelectedId(candidate.reviewId);
        }
        return;
      }
      const targetItem = activeItem ?? filteredItems[focusedIndex];
      if (!targetItem) return;
      if (event.key === "a" || event.key === "A") {
        event.preventDefault();
        void handleApprove(targetItem);
      } else if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        setSelectedId(targetItem.reviewId);
        setFixOpen(true);
      } else if (event.key === "d" || event.key === "D") {
        event.preventDefault();
        setSelectedId(targetItem.reviewId);
        setDiscardOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!environmentId) {
    return (
      <div className="mx-auto max-w-4xl p-6 text-sm text-muted-foreground">
        <T>Connect an environment to view items needing your review.</T>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {activeItem ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("Back to Needs you")}
              onClick={() => setSelectedId(null)}
            >
              <ArrowLeftIcon />
            </Button>
          ) : (
            <InboxIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          )}
          <h1 className="text-base font-semibold text-foreground">
            <T>Needs you</T>
          </h1>
          <Badge variant="secondary">{listQuery.data?.waitingCount ?? 0}</Badge>
        </div>

        {!activeItem ? (
          <div className="flex flex-wrap items-center gap-2">
            {(["waiting", "all", "done"] as const).map((tab) => (
              <Button
                key={tab}
                size="xs"
                variant={filterTab === tab ? "secondary" : "ghost-muted"}
                onClick={() => setFilterTab(tab)}
              >
                {tab === "waiting" ? gt("Waiting") : tab === "all" ? gt("All") : gt("Done")}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {!activeItem ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-48 flex-1 items-center gap-2 rounded-md border border-border bg-background px-2.5">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={gt("Search by title or project…")}
                aria-label={gt("Search reviews")}
              />
            </div>
            {projects.length > 0 ? (
              <select
                value={projectFilter}
                onChange={(event) => setProjectFilter(event.target.value)}
                aria-label={gt("Filter by project")}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="all">{gt("All projects")}</option>
                {projects.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title || id}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          {listQuery.isPending ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              <T>Loading review inbox…</T>
            </p>
          ) : listQuery.error ? (
            <p className="py-4 text-xs text-destructive">{listQuery.error}</p>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/70 py-14 text-center">
              <InboxIcon className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                <T>Nothing is waiting on you.</T>
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-card">
              {filteredItems.map((item, idx) => (
                <button
                  key={item.reviewId}
                  type="button"
                  onClick={() => setSelectedId(item.reviewId)}
                  className={cn(
                    "flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-accent/50",
                    idx === focusedIndex && "bg-accent/30",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {item.title}
                    </span>
                    <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        {item.filesChanged} {gt("files")} (+{item.additions}/-{item.deletions})
                      </span>
                      {item.costUsd !== null ? <span>${item.costUsd.toFixed(2)}</span> : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{item.projectTitle}</span>
                    {item.model ? <span>· {item.model}</span> : null}
                    {item.branch ? (
                      <span className="inline-flex items-center gap-1">
                        · <GitBranchIcon className="size-3" /> {item.branch}
                      </span>
                    ) : null}
                    <span>
                      ·{" "}
                      {item.testsStatus === "passed"
                        ? gt("Tests passed")
                        : item.testsStatus === "failed"
                          ? gt("Tests failed")
                          : gt("Tests not run")}
                    </span>
                  </div>
                  {item.riskLabels.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {item.riskLabels.map((risk) => (
                        <SharedTooltipTrigger
                          key={risk.kind}
                          render={
                            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-2xs text-foreground" />
                          }
                          label={risk.explanation}
                        >
                          <AlertTriangleIcon className="size-3 text-warning" aria-hidden="true" />
                          {risk.label}
                        </SharedTooltipTrigger>
                      ))}
                    </div>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4 rounded-lg border border-border/70 bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">{activeItem.title}</h2>
              <p className="text-xs text-muted-foreground">
                {activeItem.projectTitle}
                {activeItem.providerKind ? ` · ${activeItem.providerKind}` : ""}
                {activeItem.model ? ` (${activeItem.model})` : ""}
                {activeItem.branch ? ` · ${activeItem.branch}` : ""}
                {` · ${Math.round(activeItem.durationMs / 1000)}s`}
                {activeItem.costUsd !== null ? ` · $${activeItem.costUsd.toFixed(2)}` : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => void handleApprove(activeItem)}
              >
                <CheckIcon className="mr-1 size-3.5" aria-hidden="true" />
                <T>Approve</T>
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => setFixOpen(true)}>
                <MessageSquareIcon className="mr-1 size-3.5" aria-hidden="true" />
                <T>Ask for a fix</T>
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !activeItem.prUrl || activeItem.prChecksStatus !== "passing"}
                title={
                  !activeItem.prUrl
                    ? gt("Merge unavailable: no pull request exists")
                    : activeItem.prChecksStatus !== "passing"
                      ? gt("Merge unavailable: PR checks not passing")
                      : gt("Merge pull request")
                }
                onClick={() => void handleMerge(activeItem)}
              >
                <CheckIcon className="mr-1 size-3.5" aria-hidden="true" />
                <T>Merge</T>
              </Button>
              <Button
                size="xs"
                variant="ghost-destructive"
                disabled={busy}
                onClick={() => setDiscardOpen(true)}
              >
                <Trash2Icon className="mr-1 size-3.5" aria-hidden="true" />
                <T>Discard</T>
              </Button>
            </div>
          </div>

          {actionMessage ? <p className="text-xs text-muted-foreground">{actionMessage}</p> : null}

          {!activeItem.prUrl || activeItem.prChecksStatus !== "passing" ? (
            <p className="text-xs text-muted-foreground">
              {!activeItem.prUrl
                ? gt("Merge is unavailable because no pull request exists for this change.")
                : gt("Merge is unavailable while PR checks are {status}.", {
                    status: activeItem.prChecksStatus,
                  })}
            </p>
          ) : null}

          {activeItem.summary ? (
            <p className="text-sm text-foreground">{activeItem.summary}</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline">
              {activeItem.testsStatus === "passed"
                ? gt("Tests passed")
                : activeItem.testsStatus === "failed"
                  ? gt("Tests failed")
                  : gt("Tests not run")}
            </Badge>
            {activeItem.testsOutput ? (
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => setShowTestOutput((v) => !v)}
              >
                {showTestOutput ? gt("Hide test output") : gt("View test output")}
              </button>
            ) : null}
          </div>

          {showTestOutput && activeItem.testsOutput ? (
            <pre className="max-h-40 overflow-auto rounded bg-muted/50 p-2.5 text-xs text-foreground">
              {activeItem.testsOutput}
            </pre>
          ) : null}

          {activeItem.riskLabels.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {activeItem.riskLabels.map((risk) => (
                <SharedTooltipTrigger
                  key={risk.kind}
                  render={
                    <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-xs text-foreground" />
                  }
                  label={risk.explanation}
                >
                  <AlertTriangleIcon className="size-3.5 text-warning" aria-hidden="true" />
                  {risk.label}
                </SharedTooltipTrigger>
              ))}
            </div>
          ) : null}

          {fixOpen ? (
            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-foreground">
                  <T>Ask for a fix</T>
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt("Close")}
                  onClick={() => setFixOpen(false)}
                >
                  <XIcon />
                </Button>
              </div>
              <Textarea
                value={fixComment}
                onChange={(event) => setFixComment(event.target.value)}
                placeholder={gt("Describe what needs to be fixed…")}
                rows={3}
              />
              <div className="flex justify-end gap-2">
                <Button size="xs" variant="outline" onClick={() => setFixOpen(false)}>
                  <T>Cancel</T>
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={busy || fixComment.trim().length === 0}
                  onClick={() => void handleRequestFix(activeItem)}
                >
                  <T>Send fix request</T>
                </Button>
              </div>
            </div>
          ) : null}

          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              <T>Diff ({activeItem.filesChanged} files)</T>
            </p>
            <pre className="max-h-96 overflow-auto rounded-md border border-border/60 bg-background p-3 font-mono text-xs text-foreground">
              {activeItem.diffPatch || gt("No diff patch recorded.")}
            </pre>
          </div>
        </div>
      )}

      <AlertDialog
        open={discardOpen}
        onOpenChange={(open) => {
          setDiscardOpen(open);
          if (!open) setConfirmDeleteWorktree(false);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Discard this review?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This archives the review item. Your git branch and worktree are kept unless you
                explicitly choose to delete them below.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {activeItem?.worktreePath || activeItem?.branch ? (
            <label className="flex items-center gap-2 px-1 py-2 text-xs text-foreground">
              <Checkbox
                checked={confirmDeleteWorktree}
                onCheckedChange={(checked) => setConfirmDeleteWorktree(checked === true)}
              />
              <span>
                <T>Also delete branch / worktree</T>
              </span>
            </label>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={busy || !activeItem}
              onClick={() => activeItem && void handleDiscard(activeItem)}
            >
              <T>Discard</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
