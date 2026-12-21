import type { VonHostCompatibilityState } from "@deckcode/client-runtime/von";
import { CircleAlertIcon, CircleArrowUpIcon, RefreshCwIcon } from "lucide-react";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * Reuses the composer banner & outdated-host compatibility pattern when the
 * local managed Von CLI service is missing, unreachable, or version-incompatible.
 * Never silently falls back to a private server or local engine.
 */
export function vonHostCompatibilityBannerItem(
  input: {
    readonly hostState: VonHostCompatibilityState;
    readonly onRetry: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem | null {
  const { hostState, onRetry } = input;
  if (
    hostState.status === "idle" ||
    hostState.status === "connecting" ||
    hostState.status === "ready"
  ) {
    return null;
  }

  if (hostState.status === "incompatible") {
    const versionParts = [
      hostState.currentVersion ? `current: ${hostState.currentVersion}` : null,
      hostState.requiredChannel
        ? `required channel: ${hostState.requiredChannel}`
        : `channel: ${hostState.channel}`,
    ].filter((part): part is string => part !== null);

    return {
      id: "von-host-incompatible",
      variant: "error",
      group: "environment",
      icon: <CircleArrowUpIcon />,
      title: resolve(msg("Von CLI service is incompatible")),
      description: `${hostState.message}${versionParts.length > 0 ? ` (${versionParts.join(", ")})` : ""} ${hostState.detail}`,
      actions: (
        <Button size="xs" variant="outline" onClick={onRetry}>
          <RefreshCwIcon className="size-3" />
          {resolve(msg("Retry"))}
        </Button>
      ),
    };
  }

  if (hostState.status === "missing") {
    const channelHint = hostState.requiredChannel ? ` (channel: ${hostState.requiredChannel})` : "";
    return {
      id: "von-host-missing",
      variant: "warning",
      group: "environment",
      icon: <CircleAlertIcon />,
      title: resolve(msg("Von CLI service unavailable")),
      description: `${hostState.message}${channelHint} ${hostState.detail}`,
      actions: (
        <Button size="xs" variant="outline" onClick={onRetry}>
          <RefreshCwIcon className="size-3" />
          {resolve(msg("Retry"))}
        </Button>
      ),
    };
  }

  return {
    id: "von-host-error",
    variant: "error",
    group: "environment",
    icon: <CircleAlertIcon />,
    title: resolve(msg("Could not connect to Von CLI")),
    description: hostState.detail,
    actions: (
      <Button size="xs" variant="outline" onClick={onRetry}>
        <RefreshCwIcon className="size-3" />
        {resolve(msg("Retry"))}
      </Button>
    ),
  };
}
