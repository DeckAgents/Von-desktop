import type { SecretMatch } from "@deckcode/shared/secretScan";
import { msg, T } from "gt-react";
import { ShieldAlertIcon } from "lucide-react";
import { m, type MessageResolver } from "../../../i18n/messages";
import { Button } from "../../ui/button";
import { ComposerBanner } from "../composer/ComposerBanner";
import type { ComposerBannerStackItem } from "../composer/ComposerBannerStack";

export interface SecretScanBannerState {
  readonly matches: ReadonlyArray<SecretMatch>;
  readonly reviewing: boolean;
  readonly confirmingSendAnyway: boolean;
}

export function secretScanBannerItem(
  {
    state,
    onToggleReview,
    onRedactAndContinue,
    onRequestSendAnyway,
    onConfirmSendAnyway,
    onCancel,
  }: {
    readonly state: SecretScanBannerState;
    readonly onToggleReview: () => void;
    readonly onRedactAndContinue: () => void;
    readonly onRequestSendAnyway: () => void;
    readonly onConfirmSendAnyway: () => void;
    readonly onCancel: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  const count = state.matches.length;
  return {
    id: "secret-scan-warning",
    variant: "warning",
    group: "attention",
    icon: <ShieldAlertIcon />,
    title: resolve(msg("Possible secret detected")),
    description: state.confirmingSendAnyway
      ? resolve(
          msg(
            "Confirm sending without redacting? The detected credential will be sent to the model.",
          ),
        )
      : resolve(
          msg(
            "{count, plural, one {{count} potential secret found} other {{count} potential secrets found}}",
            {
              count,
            },
          ),
        ),
    actions: state.confirmingSendAnyway ? (
      <>
        <Button size="xs" variant="destructive" onClick={onConfirmSendAnyway}>
          <T>Confirm send anyway</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={onRedactAndContinue}>
          <T>Redact and continue</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
      </>
    ) : (
      <>
        <Button size="xs" variant="outline" onClick={onToggleReview}>
          {state.reviewing ? <T>Hide review</T> : <T>Review</T>}
        </Button>
        <Button size="xs" variant="default" onClick={onRedactAndContinue}>
          <T>Redact and continue</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={onRequestSendAnyway}>
          <T>Send anyway</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
      </>
    ),
    dismissLabel: resolve(msg("Cancel send")),
    onDismiss: onCancel,
    children: state.reviewing ? (
      <ComposerBanner.Body className="flex flex-col gap-1 pt-1 text-xs text-muted-foreground">
        {state.matches.map((match) => (
          <div key={match.id} className="flex items-center justify-between gap-2 font-mono">
            <span className="truncate">
              {match.label}
              {match.attachmentName ? ` (${match.attachmentName})` : ""}
            </span>
            <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 text-2xs">
              {match.redactedPreview}
            </span>
          </div>
        ))}
      </ComposerBanner.Body>
    ) : undefined,
  };
}
