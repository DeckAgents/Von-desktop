import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import coverImageUrl from "../../assets/release-notes-cover.jpg";
import coverLightImageUrl from "../../assets/release-notes-cover-light.jpg";
import { APP_VERSION } from "../../theme/branding";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogPopup } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import {
  type ReleaseNotesEntry,
  fetchReleaseNotesForVersion,
  getFallbackReleaseNotes,
  markReleaseNotesSeen,
  shouldShowReleaseNotesForVersion,
} from "./releaseNotes.data";

const OPEN_RELEASE_NOTES_EVENT = "deck:open-release-notes";

export function openReleaseNotesDialog(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_RELEASE_NOTES_EVENT));
}

function GitHubMark({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export interface ReleaseNotesDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly entry: ReleaseNotesEntry;
}

export function ReleaseNotesDialog({ open, onOpenChange, entry }: ReleaseNotesDialogProps) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";

  const handleOpenChangelog = () => {
    const bridge = window.desktopBridge;
    if (bridge?.openExternal) {
      void bridge.openExternal(entry.changelogUrl);
      return;
    }
    window.open(entry.changelogUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        showCloseButton={false}
        className="h-[480px] max-h-full max-w-[680px] overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-foreground/8 px-6 py-4">
          <h2 className="font-display text-xl font-medium tracking-tight text-foreground">
            <T>What's new</T>
          </h2>
          <DialogClose
            aria-label={gt("Close")}
            render={<Button type="button" variant="ghost" size="icon-xs" />}
          >
            <XIcon className="size-4" />
          </DialogClose>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 sm:grid-cols-[250px_1fr]">
          <div className="relative min-h-[180px] overflow-hidden rounded-none border-b border-foreground/8 sm:border-r sm:border-b-0">
            <img
              src={isLight ? coverLightImageUrl : coverImageUrl}
              alt=""
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0 size-full rounded-none object-cover",
                isLight ? "object-[37%_center]" : "object-[38%_center]",
              )}
            />
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-4 px-6 py-5.5">
              {entry.items.map((item) => (
                <div
                  key={item.title}
                  className="flex flex-col gap-1 border-b border-foreground/7 pb-3.5 last:border-b-0 last:pb-0"
                >
                  <h3 className="font-display text-base leading-snug font-medium text-foreground">
                    {item.title}
                  </h3>
                  {item.description ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </ScrollArea>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-foreground/8 px-6 py-3">
          <Button type="button" variant="outline" size="sm" onClick={handleOpenChangelog}>
            <GitHubMark />
            <span>
              <T>Changelog</T>
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            data-slot="dialog-action"
            onClick={() => onOpenChange(false)}
          >
            <T>OK</T>
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function ReleaseNotesCoordinator({ enabled = true }: { readonly enabled?: boolean }) {
  const [manualOpen, setManualOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [entry, setEntry] = useState<ReleaseNotesEntry>(() => getFallbackReleaseNotes(APP_VERSION));
  const open =
    manualOpen ||
    (enabled &&
      !dismissed &&
      (import.meta.env.DEV || shouldShowReleaseNotesForVersion(APP_VERSION)));

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- subscribes to window custom event for opening release notes dialog
  useEffect(() => {
    const handleOpen = () => {
      setManualOpen(true);
    };
    window.addEventListener(OPEN_RELEASE_NOTES_EVENT, handleOpen);
    return () => {
      window.removeEventListener(OPEN_RELEASE_NOTES_EVENT, handleOpen);
    };
  }, []);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- fetches GitHub release notes via AbortController when dialog opens
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetchReleaseNotesForVersion(APP_VERSION, controller.signal).then((resolved) => {
      if (!controller.signal.aborted) {
        setEntry(resolved);
      }
    });
    return () => {
      controller.abort();
    };
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    setManualOpen(nextOpen);
    if (!nextOpen) {
      setDismissed(true);
      if (!import.meta.env.DEV) {
        markReleaseNotesSeen(APP_VERSION);
      }
    }
  };

  return <ReleaseNotesDialog open={open} onOpenChange={handleOpenChange} entry={entry} />;
}
