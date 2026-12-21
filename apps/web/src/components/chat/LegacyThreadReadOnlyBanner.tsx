import { VON_MIGRATE_DESKTOP_COMMAND } from "@deckcode/client-runtime/von";
import { ArchiveIcon, CheckIcon, CopyIcon } from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { m, type MessageResolver } from "~/i18n/messages";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
  ReadOnlyComposerStatus,
} from "./ReadOnlyComposerBar";

function CopyMigrateCommandButton(props: { readonly command?: string }) {
  const command = props.command ?? VON_MIGRATE_DESKTOP_COMMAND;
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const { copyToClipboard } = useCopyToClipboard({
    target: {
      target: "migration command",
      unavailableMessage: msg("Clipboard API is unavailable while copying migration command."),
      failureMessage: msg("Failed to copy migration command to the clipboard."),
    },
    onCopy: () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
      toastManager.add({
        type: "success",
        title: gt("Migration command copied"),
        description: gt("Run `{command}` to import legacy desktop threads into the Von CLI.", {
          command,
        }),
      });
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: gt("Could not copy migration command"),
        description: error.message,
      });
    },
  });

  return (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(command, undefined)}>
      {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
      {copied ? <T>Copied</T> : <T>Copy command</T>}
    </Button>
  );
}

/**
 * Banner item shown on legacy `statev2.sqlite` threads.
 */
export function legacyThreadReadOnlyBannerItem(
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  return {
    id: "von-legacy-thread-readonly",
    variant: "info",
    group: "environment",
    icon: <ArchiveIcon />,
    title: resolve(msg("Moved to Von CLI: read-only thread")),
    description: (
      <span className="inline-flex items-center gap-1.5">
        <span>
          {resolve(msg("Legacy chats are imported automatically on launch. You can also run"))}
        </span>
        <code className="rounded bg-muted px-1 py-0.5 font-mono text-2xs text-foreground">
          {VON_MIGRATE_DESKTOP_COMMAND}
        </code>
      </span>
    ),
    actions: <CopyMigrateCommandButton />,
  };
}

/**
 * Replaces the composer on legacy `statev2.sqlite` threads so no new messages
 * or approvals mutate them.
 */
export function LegacyThreadReadOnlyBar() {
  return (
    <ReadOnlyComposerBar actions={<CopyMigrateCommandButton />}>
      <ReadOnlyComposerLead>
        <ArchiveIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">
          <T>Read-only legacy thread</T>
        </span>
      </ReadOnlyComposerLead>
      <ReadOnlyComposerStatus>
        <T>Chats have moved to the Von CLI: run</T>{" "}
        <code className="rounded bg-muted px-1 py-0.5 font-mono text-2xs text-foreground">
          {VON_MIGRATE_DESKTOP_COMMAND}
        </code>
      </ReadOnlyComposerStatus>
    </ReadOnlyComposerBar>
  );
}
