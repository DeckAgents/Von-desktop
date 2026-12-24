import type {
  EnvironmentId,
  OrchestrationV2ProviderFailureClass,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@deckcode/contracts";
import type { Dispatch, SetStateAction } from "react";
import {
  dismissProviderStatusBannerForSession,
  ProviderStatusBanner,
} from "../model-picker/ProviderStatusBanner";
import { dismissThreadErrorBannerForSession, ThreadErrorBanner } from "../details/ThreadErrorBanner";
import type { FallbackModelOption } from "../details/threadRecovery.logic";

/**
 * The banners pinned above the timeline. The dismiss handlers are built here from plain
 * values, so a ChatView render that changes neither banner leaves both cached.
 */
export function ChatBannerLane(props: {
  environmentId: EnvironmentId;
  providerStatus: ServerProvider | null;
  providerStatusDismissalKey: string | null;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  threadId: ThreadId;
  threadError: string | null;
  threadErrorClass: OrchestrationV2ProviderFailureClass | null | undefined;
  threadErrorCode: string | null | undefined;
  threadErrorBannerKey: string | null;
  currentModelName?: string | null | undefined;
  fallbackModel?: FallbackModelOption | null | undefined;
  hasCheckpoint?: boolean | undefined;
  onContinueWithFallback?: ((fallback: FallbackModelOption) => void) | undefined;
  onOpenProviderSettings?: (() => void) | undefined;
  onRetryRun?: (() => void) | undefined;
  onResumeRun?: (() => void) | undefined;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
}) {
  const {
    providerStatus,
    providerStatusDismissalKey,
    onOpenProviderSetup,
    threadId,
    threadError,
    threadErrorClass,
    threadErrorCode,
    threadErrorBannerKey,
    setThreadError,
    setThreadErrorBannerDismissTick,
  } = props;
  return (
    <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col">
      <ProviderStatusBanner
        environmentId={props.environmentId}
        status={providerStatus}
        onDismiss={() => dismissProviderStatusBannerForSession(providerStatusDismissalKey)}
        onOpenProviderSetup={onOpenProviderSetup}
      />
      <ThreadErrorBanner
        error={threadError}
        errorClass={threadErrorClass}
        errorCode={threadErrorCode}
        currentModelName={props.currentModelName}
        fallbackModel={props.fallbackModel}
        hasCheckpoint={props.hasCheckpoint}
        onContinueWithFallback={props.onContinueWithFallback}
        onOpenProviderSettings={props.onOpenProviderSettings}
        onRetryRun={props.onRetryRun}
        onResumeRun={props.onResumeRun}
        onDismiss={() => {
          setThreadError(threadId, null);
          dismissThreadErrorBannerForSession(threadErrorBannerKey);
          setThreadErrorBannerDismissTick((tick) => tick + 1);
        }}
      />
    </div>
  );
}
