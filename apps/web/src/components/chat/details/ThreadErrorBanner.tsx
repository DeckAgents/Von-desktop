import type { OrchestrationV2ProviderFailureClass } from "@deckcode/contracts";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_ADMIN_REQUEST,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@deckcode/shared/usageLimits";
import { msg, T, useGT, Var } from "gt-react";
import { memo, useState } from "react";
import { m } from "../../../i18n/messages";
import { writeTextToClipboard } from "../../../hooks/useCopyToClipboard";
import { Alert, AlertAction, AlertDescription } from "../../ui/alert";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { CircleAlertIcon, XIcon } from "lucide-react";
import { OpenAI } from "../../common/Icons";
import { ChatGptUsageButton } from "../../settings/providers/ChatGptUsageButton";
import { ExpandableText } from "../../settings/layout/ExpandableText";
import { isProviderLimitOrAuthFailure, type FallbackModelOption } from "./threadRecovery.logic";

export function copyAdminRequest() {
  void writeTextToClipboard(CHATGPT_WORKSPACE_ADMIN_REQUEST, {
    target: "admin request",
    unavailableMessage: msg("Clipboard API is unavailable while copying admin request."),
    failureMessage: msg("Failed to copy admin request to the clipboard."),
  }).then(
    () =>
      toastManager.add({
        type: "success",
        title: m(msg("Request copied")),
        description: m(msg("Send it to your workspace admin.")),
      }),
    () => toastManager.add({ type: "error", title: m(msg("Could not copy the request")) }),
  );
}

export function getThreadErrorBannerMessage(error: string): string {
  let payload: unknown;
  try {
    payload = JSON.parse(error);
  } catch {
    return error;
  }
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return error;
  }
  const nestedError = payload.error;
  if (typeof nestedError !== "object" || nestedError === null || !("message" in nestedError)) {
    return error;
  }
  return typeof nestedError.message === "string" && nestedError.message.trim().length > 0
    ? nestedError.message
    : error;
}

export function getThreadErrorBannerKey(
  threadKey: string,
  error: string | null,
  source: string | null = null,
): string | null {
  return error === null ? null : `${threadKey}\u0000${source ?? ""}\u0000${error}`;
}

export function shouldShowThreadErrorBanner(
  threadKey: string,
  error: string | null,
  isDismissed: boolean,
): boolean {
  return getThreadErrorBannerKey(threadKey, error) !== null && !isDismissed;
}

const sessionDismissedThreadErrorBannerKeys = new Set<string>();

export function dismissThreadErrorBannerForSession(bannerKey: string | null): void {
  if (bannerKey !== null) {
    sessionDismissedThreadErrorBannerKeys.add(bannerKey);
  }
}

export function isThreadErrorBannerDismissedForSession(bannerKey: string | null): boolean {
  return bannerKey !== null && sessionDismissedThreadErrorBannerKeys.has(bannerKey);
}

export const ThreadErrorBanner = memo(function ThreadErrorBanner({
  error,
  onDismiss,
  errorClass,
  errorCode,
  currentModelName,
  fallbackModel,
  hasCheckpoint = false,
  onContinueWithFallback,
  onStayOnCurrentModel,
  onOpenProviderSettings,
  onRetryRun,
  onResumeRun,
}: {
  error: string | null;
  errorClass?: OrchestrationV2ProviderFailureClass | null | undefined;
  errorCode?: string | null | undefined;
  currentModelName?: string | null | undefined;
  fallbackModel?: FallbackModelOption | null | undefined;
  hasCheckpoint?: boolean | undefined;
  onContinueWithFallback?: ((fallback: FallbackModelOption) => void) | undefined;
  onStayOnCurrentModel?: (() => void) | undefined;
  onOpenProviderSettings?: (() => void) | undefined;
  onRetryRun?: (() => void) | undefined;
  onResumeRun?: (() => void) | undefined;
  onDismiss?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [stayedOnCurrent, setStayedOnCurrent] = useState(false);
  if (!error) return null;
  const workspaceLimit = errorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;
  const chatGptLimit = workspaceLimit || errorCode === CHATGPT_USAGE_LIMIT_CODE;
  const isLimitOrAuth = isProviderLimitOrAuthFailure({ error, errorClass, errorCode });
  const variant =
    errorClass === "usage_limit" || chatGptLimit || isLimitOrAuth ? "warning" : "error";
  const modelLabel = currentModelName?.trim() || gt("Current model");
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert variant={variant} surface="glass" controlAlignment="first-line" data-variant={variant}>
        {chatGptLimit ? (
          <OpenAI className="size-4 text-foreground!" aria-hidden="true" />
        ) : (
          <CircleAlertIcon />
        )}
        <AlertDescription>
          {chatGptLimit ? (
            <div className="space-y-1">
              <p className="font-medium">
                <T>ChatGPT usage limit reached</T>
              </p>
              {workspaceLimit ? (
                <p>
                  {gt(
                    "You've reached your workspace's limit for using your ChatGPT plan in other apps. Copy a request to ask your workspace admin for increased usage limits.",
                  )}
                </p>
              ) : null}
            </div>
          ) : isLimitOrAuth ? (
            <div className="space-y-1">
              {stayedOnCurrent ? (
                <p className="font-medium">
                  <T>
                    Staying on <Var>{modelLabel}</Var>. You can switch models anytime from the model
                    picker.
                  </T>
                </p>
              ) : fallbackModel ? (
                <p className="font-medium">
                  <T>
                    <Var>{modelLabel}</Var> hit its limit. Continue on{" "}
                    <Var>{fallbackModel.modelName}</Var>?
                  </T>
                </p>
              ) : (
                <p className="font-medium">
                  <T>
                    <Var>{modelLabel}</Var> hit its limit. No alternative model is configured.
                  </T>
                </p>
              )}
              {detailsOpen ? (
                <ExpandableText text={error} collapsedText={getThreadErrorBannerMessage(error)} />
              ) : null}
            </div>
          ) : (
            <div className="space-y-1">
              <p className="font-medium">
                <T>Run stopped unexpectedly</T>
              </p>
              {detailsOpen ? (
                <ExpandableText text={error} collapsedText={getThreadErrorBannerMessage(error)} />
              ) : null}
            </div>
          )}
        </AlertDescription>
        {(chatGptLimit || isLimitOrAuth || onRetryRun || onResumeRun || onDismiss) && (
          <AlertAction>
            {workspaceLimit ? (
              <Button variant="default" size="sm" onClick={copyAdminRequest}>
                <T>Copy request for admin</T>
              </Button>
            ) : chatGptLimit ? (
              <ChatGptUsageButton variant="default" size="sm" />
            ) : isLimitOrAuth ? (
              stayedOnCurrent ? null : fallbackModel && onContinueWithFallback ? (
                <>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => onContinueWithFallback(fallbackModel)}
                  >
                    <T>Continue</T>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setStayedOnCurrent(true);
                      onStayOnCurrentModel?.();
                    }}
                  >
                    <T>Stay</T>
                  </Button>
                </>
              ) : onOpenProviderSettings ? (
                <Button variant="default" size="sm" onClick={onOpenProviderSettings}>
                  <T>Provider settings</T>
                </Button>
              ) : null
            ) : (
              <>
                {onRetryRun ? (
                  <Button variant="default" size="sm" onClick={onRetryRun}>
                    <T>Retry</T>
                  </Button>
                ) : null}
                {hasCheckpoint && onResumeRun ? (
                  <Button variant="outline" size="sm" onClick={onResumeRun}>
                    <T>Resume</T>
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => setDetailsOpen((open) => !open)}>
                  {detailsOpen ? <T>Hide details</T> : <T>View details</T>}
                </Button>
              </>
            )}
            {onDismiss ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt("Dismiss error")}
                onClick={onDismiss}
              >
                <XIcon />
              </Button>
            ) : null}
          </AlertAction>
        )}
      </Alert>
    </div>
  );
});
