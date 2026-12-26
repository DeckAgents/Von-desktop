import { SettingsGroup } from "../layout/SettingsGroup";
import { AuthSettingsWriteScope, AuthProvidersManageScope } from "@von/contracts";
import { useEnvironmentScope, readEnvironmentScope } from "../../../state/session";
import { useAtomValue } from "@effect/atom-react";
import { connectionErrorText, connectionStatusTitle } from "@von/client-runtime/connection";
import { errorDisplayMessage, thrownErrorMessage } from "@von/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@von/client-runtime/state/runtime";
import {
  type AcpRegistrySearchAgent,
  defaultInstanceIdForDriver,
  type EnvironmentId,
  type AcpRegistryUrlAuthAction,
  isManagedDriverAllowed,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  type ProjectId,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  type ServerProvider,
  resolveEnvironmentMachineKind,
  resolveProjectProviderInstanceEnabled,
  resolveProviderInstanceEnabled,
} from "@von/contracts";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@von/contracts/settings";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  UnplugIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { msg, T, useGT, useMessages } from "gt-react";
import { m as resolveNow, type MessageResolver } from "../../../i18n/messages";

import { isDesktopLocalConnectionTarget } from "../../../connection/desktopLocal";
import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
  useUpdateEnvironmentSettings,
  useUpdateEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { ensureLocalApi } from "../../../localApi";
import { EnvironmentMachineIcon } from "../../project/EnvironmentMachineIcon";
import { cn } from "../../../lib/utils";
import { resolveAppModelSelectionState } from "../../../models/modelSelection";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../../state/environments";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../../state/server";
import { useEnvironmentSessionState } from "../../../state/session";
import { useProjects } from "../../../state/entities";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  ConnectionStatusDot,
  connectionPhaseDotClassName,
  connectionPhasePingClassName,
} from "../../project/ConnectionStatusDot";
import {
  isProviderSettingsUpdateCandidate,
  isProviderUpdateActive,
  type ProviderSettingsUpdateCandidate,
} from "../../system/ProviderUpdateLaunchNotification.logic";
import { Button } from "../../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../ui/empty";
import { ScrollArea } from "../../ui/scroll-area";
import { SlidingHoverContainer } from "../../ui/sliding-hover-highlight";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { ProviderConnectPanel } from "./ProviderConnectPanel";
import { isConfiguredAcpRegistryAgent } from "./AddProviderInstanceDialog.logic";
import { AcpRegistryAgentIcon } from "./AcpRegistryIcon";
import { useAcpRegistrySearch } from "./AcpRegistrySearchStep";
import { useManagedPolicy } from "~/state/managedPolicy";
import { ExpandableText } from "../layout/ExpandableText";
import { buildProviderInstanceUpdatePatch } from "../layout/SettingsPanels.logic";
import { ProviderInstanceCard } from "./ProviderInstanceCard";
import { providerAuthLabel } from "./providerStatus";
import { ProviderInstanceIcon } from "../../chat/model-picker/ProviderInstanceIcon";
import { useSecretSources } from "../security/SecretSourceInput";
import { ProviderSetupSection, readAntigravityAuthMethod } from "./ProviderSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { CodexSetupSection, CodexManagedRuntimeFields } from "./CodexSetupSection";
import { readCodexSetupMode } from "./CodexSetupSection.logic";
import { providerClients } from "./providerDriverMeta";
import { useSearchableSetting } from "../layout/settingsSearch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../layout/settingsLayout";
import { NativeAiLoopRow } from "../diagnostics/LabsSettingsPanel";
import { NineRouterProvidersPanel } from "./NineRouterProvidersPanel";
import { useScopedSettings } from "../layout/useScopedSettings";
import { useSettingsScope } from "../layout/SettingsScopeContext";
import {
  buildProviderEnvironmentOptions,
  buildProviderInstanceOverridePatch,
  classifyProviderEnvironmentAccess,
  type ProviderEnvironmentAccess,
  type ProviderOperateAccess,
  resolveRemoteOperateAccess,
  resolveSelectedProviderEnvironmentId,
} from "./ProviderSettingsPanel.logic";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

function providerInstanceName(instance: ProviderInstanceConfig): string {
  return (
    instance.displayName?.trim() ||
    providerClients.get(instance.driver)?.label ||
    String(instance.driver)
  );
}

async function confirmProviderInstanceRemoval(
  question: string,
  consequence = "",
): Promise<boolean> {
  const message = `${question}\n${resolveNow(msg("Its saved settings, including any custom binary path, will be removed."))}${consequence}`;
  const confirmed = await settlePromise(() =>
    ensureLocalApi().dialogs.confirm(message, { variant: "destructive" }),
  );
  return confirmed._tag === "Success" && confirmed.value;
}

function modelListChanges(current: ReadonlyArray<string>, next: ReadonlyArray<string>) {
  const currentSet = new Set(current);
  const nextSet = new Set(next.map((model) => model.trim()).filter(Boolean));
  return [...new Set([...currentSet, ...nextSet])]
    .filter((model) => currentSet.has(model) !== nextSet.has(model))
    .map((model) => ({ model, selected: nextSet.has(model) }));
}

function providerConfigString(config: unknown, key: string): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

const PROVIDER_SETTINGS = providerClients.definitions.map((definition) => ({
  provider: definition.driverKind,
  hasDefaultInstance: definition.hasDefaultInstance !== false,
}));

function configuredBinaryPath(config: unknown): string {
  if (config === null || typeof config !== "object" || !("binaryPath" in config)) return "";
  return typeof config.binaryPath === "string" ? config.binaryPath.trim() : "";
}

const DECK_CONNECT_NAME = "Von Connect";

function providerEnvironmentDetail(
  environment: EnvironmentPresentation,
  resolve: MessageResolver,
): string {
  if (environment.entry.target._tag === "PrimaryConnectionTarget")
    return resolve(msg("Primary device"));
  if (environment.relayManaged) return DECK_CONNECT_NAME;
  if (environment.entry.target._tag === "SshConnectionTarget") return "SSH";
  if (isDesktopLocalConnectionTarget(environment.entry.target)) return resolve(msg("Local device"));
  return environment.displayUrl ?? resolve(msg("Remote device"));
}

const providerCardHeightClassName =
  "@min-[48rem]/providers:h-[min(44rem,calc(100dvh-11rem))] @min-[48rem]/providers:min-h-[32rem]";

function ProviderSettingsPlaceholder({
  deviceTabs,
  icon,
  title,
  description,
  children,
}: {
  readonly deviceTabs?: ReactNode;
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly children?: ReactNode;
}) {
  const searchableSetting = useSearchableSetting();
  return (
    <SettingsSection {...searchableSetting("providers")} variant="plain">
      {deviceTabs ? (
        <div className="flex min-h-11 min-w-0 items-center px-3 sm:px-4">{deviceTabs}</div>
      ) : null}
      <SettingsGroup
        divided={false}
        className={cn(
          providerCardHeightClassName,
          "scrollbar-gutter-both flex overflow-x-hidden overflow-y-auto",
        )}
      >
        <Empty>
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>{title}</EmptyTitle>
            <EmptyDescription>{description}</EmptyDescription>
          </EmptyHeader>
          {children ? <EmptyContent className="max-w-xl">{children}</EmptyContent> : null}
        </Empty>
      </SettingsGroup>
    </SettingsSection>
  );
}

function EnvironmentUnavailablePlaceholder({
  environment,
  access,
  deviceTabs,
}: {
  readonly environment: EnvironmentPresentation;
  readonly access: Exclude<ProviderEnvironmentAccess, { kind: "editable" | "read-only" }>;
  readonly deviceTabs?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const isLoading = access.kind === "loading";
  const title = isLoading
    ? gt("Loading provider settings")
    : access.kind === "error"
      ? gt("Could not connect to this device")
      : gt("Provider settings are unavailable");
  const description = isLoading
    ? access.reason === "permissions"
      ? gt("Checking what this session is allowed to change.")
      : gt("Waiting for {environment}''s configuration.", { environment: environment.label })
    : connectionStatusTitle(environment.connection, m);
  const error = isLoading ? null : connectionErrorText(environment.connection, m);
  // Wedged devices can remain here indefinitely; a spinner would continuously repaint.
  return (
    <ProviderSettingsPlaceholder
      deviceTabs={deviceTabs}
      icon={
        <EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(environment.serverConfig)} />
      }
      title={title}
      description={description}
    >
      {error ? (
        <ExpandableText
          key={environment.environmentId}
          text={error}
          className="w-full text-left font-mono text-xs leading-relaxed text-muted-foreground"
        />
      ) : null}
    </ProviderSettingsPlaceholder>
  );
}

interface ProviderSettingsTarget {
  readonly environmentId?: EnvironmentId;
  readonly instanceId?: ProviderInstanceId;
  readonly scoped?: boolean;
  readonly environmentIds?: readonly EnvironmentId[];
  readonly projectIds?: readonly ProjectId[];
}

export function ProviderSettingsPanel(target: ProviderSettingsTarget) {
  const gt = useGT();
  const { environment } = useSettingsScope();
  const scopedSettings = useScopedSettings();
  const awaitingConfig = environment !== null && environment.serverConfig === null;
  const loopEnabled =
    (environment?.serverConfig?.settings.nativeAiLoopEnabled ??
      scopedSettings.nativeAiLoopEnabled) === true;
  if (awaitingConfig) {
    return (
      <SettingsPageContainer className="@container/providers gap-8">
        <div className="flex items-center justify-center py-12">
          <Spinner tone="muted" size="sm" />
        </div>
      </SettingsPageContainer>
    );
  }
  return (
    <SettingsPageContainer className="@container/providers gap-8">
      {target.instanceId === undefined ? (
        <SettingsSection id="experimental-ai-loop" title={gt("Experimental")}>
          <NativeAiLoopRow />
        </SettingsSection>
      ) : null}
      {loopEnabled ? (
        <NineRouterProvidersPanel
          initialInstanceId={target.instanceId ? String(target.instanceId) : undefined}
        />
      ) : (
        <ProviderSettingsPanelContent
          key={`${target.environmentId ?? ""}:${target.instanceId ?? ""}`}
          {...target}
        />
      )}
    </SettingsPageContainer>
  );
}

function ProviderSettingsPanelContent(target: ProviderSettingsTarget) {
  const gt = useGT();
  const m = useMessages();
  const { environments, isReady } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const options = buildProviderEnvironmentOptions(
    environments,
    primaryEnvironmentId,
    target.environmentIds,
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    target.environmentId ?? primaryEnvironmentId,
  );
  const targetEnvironmentMissing =
    target.environmentId !== undefined &&
    selectedEnvironmentId === target.environmentId &&
    !options.some((environment) => environment.environmentId === target.environmentId);
  const effectiveEnvironmentId =
    target.scoped || targetEnvironmentMissing
      ? target.environmentId
      : resolveSelectedProviderEnvironmentId(options, selectedEnvironmentId, primaryEnvironmentId);
  const selectedEnvironment =
    options.find((environment) => environment.environmentId === effectiveEnvironmentId) ?? null;
  const onlyPrimaryDevice =
    options.length === 1 && options[0]?.entry.target._tag === "PrimaryConnectionTarget";
  const deviceTabs =
    !target.scoped && !onlyPrimaryDevice && options.length > 0 ? (
      <ScrollArea radius="none" hideScrollbars scrollFade className="h-11 min-w-0 flex-1">
        <ToggleGroup
          aria-label={gt("Devices")}
          variant="segmented"
          className="my-2"
          value={effectiveEnvironmentId ? [effectiveEnvironmentId] : []}
          onValueChange={(next) => {
            const environment = options.find((option) => option.environmentId === next[0]);
            if (environment) setSelectedEnvironmentId(environment.environmentId);
          }}
        >
          {options.map((environment) => {
            const machine = resolveEnvironmentMachineKind(environment.serverConfig);
            const detail = providerEnvironmentDetail(environment, m);
            const statusText = connectionStatusTitle(environment.connection, m);
            return (
              <SharedTooltipTrigger
                key={environment.environmentId}
                render={
                  <Toggle value={environment.environmentId}>
                    <EnvironmentMachineIcon
                      kind={machine}
                      className="size-3.5 shrink-0"
                      aria-hidden
                    />
                    <span className="max-w-40 truncate">{environment.label}</span>
                    {environment.connection.phase !== "connected" ? (
                      <ConnectionStatusDot
                        dotClassName={connectionPhaseDotClassName(environment.connection.phase)}
                        pingClassName={connectionPhasePingClassName(environment.connection.phase)}
                      />
                    ) : null}
                    <span className="sr-only">
                      {detail}, {statusText}
                    </span>
                  </Toggle>
                }
                label={
                  <>
                    {detail} · {statusText}
                  </>
                }
              />
            );
          })}
        </ToggleGroup>
      </ScrollArea>
    ) : null;

  return (
    <>
      {targetEnvironmentMissing ? (
        <ProviderSettingsPlaceholder
          deviceTabs={deviceTabs}
          icon={<EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(null)} />}
          title={gt("Device unavailable")}
          description={gt(
            "Reconnect this device to set up its provider, or select another device.",
          )}
        />
      ) : null}
      {options.length === 0 && !targetEnvironmentMissing ? (
        <ProviderSettingsPlaceholder
          icon={<EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(null)} />}
          title={isReady ? gt("No connected devices") : gt("Loading devices")}
          description={
            isReady
              ? gt("Connect an execution environment before configuring providers.")
              : gt("Reading connected execution environments.")
          }
        />
      ) : null}

      {selectedEnvironment ? (
        <RemoteSessionGatedProviderSettings
          key={selectedEnvironment.environmentId}
          environment={selectedEnvironment}
          deviceTabs={deviceTabs}
          targetInstanceId={
            target.environmentId === undefined ||
            selectedEnvironment.environmentId === target.environmentId
              ? target.instanceId
              : undefined
          }
          projectIds={target.projectIds ?? []}
        />
      ) : null}
    </>
  );
}

function RemoteSessionGatedProviderSettings({
  environment,
  deviceTabs,
  targetInstanceId,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds: readonly ProjectId[];
}) {
  const sessionState = useEnvironmentSessionState(environment.environmentId);
  const operateAccess = resolveRemoteOperateAccess({
    session: sessionState.data,
    isPending: sessionState.isPending,
    hasError: sessionState.hasError,
  });
  return (
    <AccessGatedProviderSettings
      environment={environment}
      operateAccess={operateAccess}
      deviceTabs={deviceTabs}
      targetInstanceId={targetInstanceId}
      projectIds={projectIds}
    />
  );
}

function AccessGatedProviderSettings({
  environment,
  operateAccess,
  deviceTabs,
  targetInstanceId,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly operateAccess: ProviderOperateAccess;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds: readonly ProjectId[];
}) {
  const access = classifyProviderEnvironmentAccess({
    connectionPhase: environment.connection.phase,
    hasServerConfig: environment.serverConfig !== null,
    operateAccess,
  });
  if (access.kind !== "editable" && access.kind !== "read-only") {
    return (
      <EnvironmentUnavailablePlaceholder
        environment={environment}
        access={access}
        deviceTabs={deviceTabs}
      />
    );
  }
  return (
    <EnvironmentProviderSettings
      environmentId={environment.environmentId}
      environmentLabel={environment.label}
      readOnly={access.kind === "read-only"}
      deviceTabs={deviceTabs}
      targetInstanceId={targetInstanceId}
      projectIds={projectIds}
    />
  );
}

const NO_PROJECT_IDS: readonly ProjectId[] = [];
const NO_FAVORITES: UnifiedSettings["favorites"] = [];

export function EnvironmentProviderSettings({
  environmentId,
  environmentLabel,
  readOnly = false,
  deviceTabs,
  targetInstanceId,
  projectIds = NO_PROJECT_IDS,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds?: readonly ProjectId[];
  readonly readOnly?: boolean;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  // A policy that allows no provider leaves nothing to add.
  const canAddProvider =
    !readOnly && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const updateModelPreferences = useUpdateEnvironmentModelPreferences(environmentId);
  const toggleModelFavorite = useToggleEnvironmentModelFavorite(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  // Hide overrides on older servers that silently ignore providerInstances patches.
  const supportsProjectProviderOverrides = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.projectProviderInstanceOverrides === true,
  );
  const refreshServerProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, {
    reportFailure: false,
  });
  const uninstallAcpRegistryManagedBinary = useAtomCommand(
    serverEnvironment.uninstallAcpRegistryManagedBinary,
    { reportFailure: false },
  );
  const acceptAcpRegistryUrlAuth = useAtomCommand(serverEnvironment.acceptAcpRegistryUrlAuth, {
    reportFailure: false,
  });
  const logoutProviderAuth = useAtomCommand(serverEnvironment.logoutProviderAuth, {
    reportFailure: false,
  });
  const detectLocalProviders = useAtomCommand(serverEnvironment.detectLocalProviders, {
    reportFailure: false,
  });
  const [detectedLocalProviders, setDetectedLocalProviders] = useState<
    ReadonlyArray<{
      readonly kind: "ollama" | "lmstudio";
      readonly label: string;
      readonly baseUrl: string;
      readonly models: ReadonlyArray<string>;
    }>
  >([]);
  const [dismissedLocalKinds, setDismissedLocalKinds] = useState<ReadonlySet<string>>(() => {
    try {
      const raw = window.localStorage.getItem("deck:dismissed-local-providers");
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
    } catch {
      return new Set();
    }
  });
  const [addingLocalKind, setAddingLocalKind] = useState<string | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- probes localhost Ollama/LM Studio once when provider settings open
  useEffect(() => {
    let cancelled = false;
    void detectLocalProviders({ environmentId, input: undefined }).then((result) => {
      if (!cancelled && result._tag === "Success") {
        setDetectedLocalProviders(result.value.detected);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [detectLocalProviders, environmentId]);

  const configuredBaseUrls = new Set(
    Object.values(settings.providerInstances ?? {})
      .map((inst) => (inst.config as { baseUrl?: unknown } | undefined)?.baseUrl)
      .filter((url): url is string => typeof url === "string"),
  );
  const suggestedLocalProvider =
    detectedLocalProviders.find(
      (item) => !dismissedLocalKinds.has(item.kind) && !configuredBaseUrls.has(item.baseUrl),
    ) ?? null;

  const dismissSuggestedLocalProvider = (kind: string) => {
    const next = new Set(dismissedLocalKinds);
    next.add(kind);
    setDismissedLocalKinds(next);
    try {
      window.localStorage.setItem("deck:dismissed-local-providers", JSON.stringify([...next]));
    } catch {
      // Ignore storage failures
    }
  };

  const acceptSuggestedLocalProvider = async (item: NonNullable<typeof suggestedLocalProvider>) => {
    if (!canAddProvider || addingLocalKind !== null) return;
    setAddingLocalKind(item.kind);
    const baseId = item.kind;
    const existingIds = new Set(Object.keys(settings.providerInstances ?? {}));
    let candidateId: string = baseId;
    let suffix = 2;
    while (existingIds.has(candidateId)) {
      candidateId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    const brandedId = ProviderInstanceId.make(candidateId);
    const result = await persistProviderInstance({
      operation: "create",
      instanceId: brandedId,
      instance: {
        driver: ProviderDriverKind.make("openaiCompatible"),
        enabled: true,
        displayName: item.label,
        config: {
          baseUrl: item.baseUrl,
          ...(item.models[0] ? { defaultModel: item.models[0] } : {}),
        },
      },
    });
    setAddingLocalKind(null);
    if (result._tag === "Success") {
      setSelectedInstanceId(brandedId);
      void refreshServerProviders({ environmentId, input: {} });
    }
  };
  const [connectState, setConnectState] = useState<{
    readonly initialDriver?: ProviderDriverKind | undefined;
    readonly initialAcpAgent?: AcpRegistrySearchAgent | undefined;
  } | null>(null);
  const [navDirection, setNavDirection] = useState<"none" | "forward" | "back">("none");
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const [activeListIndex, setActiveListIndex] = useState<number>(-1);
  const [selectedInstanceId, setSelectedInstanceId] = useState<ProviderInstanceId | null>(
    targetInstanceId ?? null,
  );
  const listViewportRef = useRef<HTMLDivElement | null>(null);
  const selectProviderInstance = (instanceId: ProviderInstanceId) => {
    setNavDirection("forward");
    setConnectState(null);
    setSelectedInstanceId(instanceId);
  };
  const backToProviderList = () => {
    setNavDirection("back");
    setConnectState(null);
    setSelectedInstanceId(null);
  };
  const [updatingProviderInstanceIds, setUpdatingProviderInstanceIds] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const updatingInstanceIdsRef = useRef<Set<ProviderInstanceId>>(new Set());
  const [disconnectingInstanceIds, setDisconnectingInstanceIds] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const disconnectingInstanceIdsRef = useRef<Set<ProviderInstanceId>>(new Set());

  const acpRegistryDriverKind = ProviderDriverKind.make("acpRegistry");
  const acpRegistryAllowed =
    canAddProvider && isManagedDriverAllowed(managedPolicy, acpRegistryDriverKind);
  const registry = useAcpRegistrySearch(
    environmentId,
    acpRegistryAllowed && selectedInstanceId === null && connectState === null,
  );

  const acceptUrlAuthentication = useStableCallback(
    (instanceId: ProviderInstanceId, action: AcpRegistryUrlAuthAction) => {
      void acceptAcpRegistryUrlAuth({
        environmentId,
        input: { instanceId, elicitationId: action.elicitationId },
      }).then((result) => {
        if (result._tag === "Success" && !result.value.accepted) {
          toastManager.add({
            type: "warning",
            title: gt("Authentication request expired"),
            description: gt("Refresh the provider and start the authentication flow again."),
          });
          return;
        }
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: gt("Could not continue authentication"),
            description:
              error instanceof Error
                ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                : gt("The authentication request expired."),
          });
        }
      });
    },
  );

  const visibleProviderSettings = PROVIDER_SETTINGS.filter(
    (providerSettings) =>
      providerSettings.provider !== "cursor" ||
      serverProviders.some(
        (provider) =>
          provider.instanceId === defaultInstanceIdForDriver(ProviderDriverKind.make("cursor")),
      ),
  );

  const runProviderUpdate = useStableCallback(
    async (
      candidate: Pick<ProviderSettingsUpdateCandidate, "driver" | "instanceId">,
      targetVersion?: string,
    ) => {
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
      // Guard re-entry with a ref; deferred state updates cannot gate dispatch.
      if (updatingInstanceIdsRef.current.has(candidate.instanceId)) {
        return;
      }
      updatingInstanceIdsRef.current.add(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => new Set(previous).add(candidate.instanceId));

      const result = await updateProvider({
        environmentId,
        input: {
          provider: candidate.driver,
          instanceId: candidate.instanceId,
          ...(targetVersion ? { targetVersion } : {}),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not update {provider}", {
              provider: PROVIDER_DISPLAY_NAMES[candidate.driver] ?? candidate.driver,
            }),
            description:
              error instanceof Error
                ? (errorDisplayMessage(error, resolveNow) ?? error.message)
                : gt("The provider update command could not be started."),
          }),
        );
      }
      updatingInstanceIdsRef.current.delete(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => {
        if (!previous.has(candidate.instanceId)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(candidate.instanceId);
        return next;
      });
    },
  );

  interface InstanceRow {
    readonly instanceId: ProviderInstanceId;
    /** Undefined for a default slot the user never configured. */
    readonly explicitInstance: ProviderInstanceConfig | undefined;
    readonly driver: ProviderDriverKind;
    readonly isDefault: boolean;
    readonly isDirty?: boolean;
  }

  const instancesByDriver = new Map<
    ProviderDriverKind,
    Array<[ProviderInstanceId, ProviderInstanceConfig]>
  >();
  for (const [rawId, instance] of Object.entries(settings.providerInstances ?? {})) {
    const driver = instance.driver;
    const list = instancesByDriver.get(driver) ?? [];
    list.push([rawId as ProviderInstanceId, instance]);
    instancesByDriver.set(driver, list);
  }

  const defaultSlotIdsBySource = new Set<string>(
    visibleProviderSettings.map((providerSettings) =>
      String(defaultInstanceIdForDriver(providerSettings.provider)),
    ),
  );

  const rows: InstanceRow[] = [];
  const visibleDriverKinds = new Set<ProviderDriverKind>(
    visibleProviderSettings.map((providerSettings) => providerSettings.provider),
  );

  for (const providerSettings of visibleProviderSettings) {
    const driver = providerSettings.provider;
    const defaultInstanceId = defaultInstanceIdForDriver(driver);
    const explicitInstance = settings.providerInstances?.[defaultInstanceId];
    const isDirty = explicitInstance !== undefined;
    const hasDefaultSlot = providerSettings.hasDefaultInstance || explicitInstance !== undefined;
    const liveProvider = serverProviders.find(
      (candidate) => candidate.instanceId === defaultInstanceId,
    );
    const defaultEnabled = resolveProviderInstanceEnabled(explicitInstance ?? { driver });
    const isConnected =
      defaultEnabled &&
      liveProvider !== undefined &&
      liveProvider.status === "ready" &&
      liveProvider.installed &&
      liveProvider.auth.status !== "unauthenticated";
    if (
      hasDefaultSlot &&
      (isConnected ||
        (driver !== "codex" && driver !== "claudeAgent" && defaultEnabled) ||
        defaultInstanceId === targetInstanceId ||
        defaultInstanceId === selectedInstanceId)
    ) {
      rows.push({
        instanceId: defaultInstanceId,
        explicitInstance,
        driver,
        isDefault: true,
        isDirty,
      });
    }
    for (const [id, instance] of instancesByDriver.get(providerSettings.provider) ?? []) {
      if (id === defaultInstanceId) continue;
      rows.push({
        instanceId: id,
        explicitInstance: instance,
        driver: instance.driver,
        isDefault: false,
      });
    }
  }
  for (const [driver, list] of instancesByDriver) {
    if (visibleDriverKinds.has(driver)) continue;
    for (const [id, instance] of list) {
      rows.push({
        instanceId: id,
        explicitInstance: instance,
        driver: instance.driver,
        isDefault: defaultSlotIdsBySource.has(String(id)),
      });
    }
  }

  const targetInstanceMissing =
    targetInstanceId !== undefined &&
    selectedInstanceId === targetInstanceId &&
    !rows.some((row) => row.instanceId === targetInstanceId);
  const selectedRow =
    selectedInstanceId !== null
      ? (rows.find((row) => row.instanceId === selectedInstanceId) ?? null)
      : null;

  const persistInstance = async (
    instanceId: ProviderInstanceId,
    next: ProviderInstanceConfig,
    textGenerationModelSelection?: Parameters<
      typeof buildProviderInstanceUpdatePatch
    >[0]["textGenerationModelSelection"],
  ) => {
    const { providerInstances: _providerInstances, ...patch } = buildProviderInstanceUpdatePatch({
      settings,
      instanceId,
      instance: next,
      textGenerationModelSelection,
    });
    const result = await persistProviderInstance(
      { operation: "upsert", instanceId, instance: next },
      patch,
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not update provider instance"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, resolveNow) ?? error.message)
            : gt("The settings update failed."),
      });
    }
    return result._tag !== "Failure";
  };

  const updateInstance = useStableCallback(
    (
      instanceId: ProviderInstanceId,
      previous: ProviderInstanceConfig,
      next: ProviderInstanceConfig,
    ) => {
      const isDisabling = next.enabled === false && resolveProviderInstanceEnabled(previous);
      const shouldClearTextGen =
        isDisabling &&
        resolveAppModelSelectionState(settings, serverProviders).instanceId === instanceId &&
        readEnvironmentScope(environmentId, AuthSettingsWriteScope);
      return persistInstance(
        instanceId,
        next,
        shouldClearTextGen ? DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection : undefined,
      );
    },
  );

  const enableInstance = useStableCallback(
    (instanceId: ProviderInstanceId, next: ProviderInstanceConfig) =>
      persistInstance(instanceId, next),
  );

  const deleteInstance = useStableCallback(
    async (instanceId: ProviderInstanceId, instance: ProviderInstanceConfig) => {
      const confirmed = await confirmProviderInstanceRemoval(
        gt("Remove the {provider} provider instance?", {
          provider: providerInstanceName(instance),
        }),
      );
      if (!confirmed) return;
      const updateResult = await persistProviderInstance({
        operation: "remove",
        instanceId,
      });
      if (updateResult._tag === "Failure") {
        const error = squashAtomCommandFailure(updateResult);
        toastManager.add({
          type: "error",
          title: gt("Could not delete provider instance"),
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, resolveNow) ?? error.message)
              : gt("The settings update failed."),
        });
        return;
      }

      if (instance.driver !== ProviderDriverKind.make("acpRegistry")) return;
      if (providerConfigString(instance.config, "source") === "local") return;
      const agentId = providerConfigString(instance.config, "agentId");
      if (agentId === null) return;

      // Concurrent removals race client snapshots; let the server decide whether the agent remains in use.
      const uninstallResult = await uninstallAcpRegistryManagedBinary({
        environmentId,
        input: { agentId },
      });
      if (uninstallResult._tag === "Failure" && !isAtomCommandInterrupted(uninstallResult)) {
        const error = squashAtomCommandFailure(uninstallResult);
        toastManager.add({
          type: "warning",
          title: gt("Provider deleted, but managed files remain"),
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, resolveNow) ?? error.message)
              : gt("Managed binary cleanup failed."),
        });
      }
    },
  );

  const resetDefaultInstance = useStableCallback(async (driverKind: ProviderDriverKind) => {
    const instanceId = defaultInstanceIdForDriver(driverKind);
    const instance = settings.providerInstances?.[instanceId] ?? { driver: driverKind };
    const turnsOff =
      resolveProviderInstanceEnabled(instance) &&
      !resolveProviderInstanceEnabled({ driver: driverKind });
    const confirmed = await confirmProviderInstanceRemoval(
      gt("Reset the {provider} provider to its defaults?", {
        provider: providerInstanceName(instance),
      }),
      turnsOff ? ` ${gt("It will also be turned off.")}` : "",
    );
    if (!confirmed) return;
    const result = await persistProviderInstance({ operation: "remove", instanceId });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not reset provider instance"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, resolveNow) ?? error.message)
            : gt("The settings update failed."),
      });
    }
  });

  const writeProjectOverride = useStableCallback(
    (instanceId: ProviderInstanceId, next: boolean | undefined) => {
      updateSettings({
        projectSettingsOverrides: buildProviderInstanceOverridePatch(
          settings,
          projectIds,
          instanceId,
          next,
        ),
      });
    },
  );

  const stableUpdateModelPreferences = useStableCallback(updateModelPreferences);
  const stableToggleModelFavorite = useStableCallback(toggleModelFavorite);
  const addAccount = useStableCallback((driverKind?: ProviderDriverKind) => {
    setNavDirection("forward");
    setSelectedInstanceId(null);
    setConnectState(driverKind ? { initialDriver: driverKind } : {});
  });

  const disconnectInstance = useStableCallback(
    async (
      instanceId: ProviderInstanceId,
      instance: ProviderInstanceConfig,
      isDefault: boolean,
      explicitInstance: ProviderInstanceConfig | undefined,
      liveProvider: ServerProvider | undefined,
    ) => {
      if (readOnly || disconnectingInstanceIdsRef.current.has(instanceId)) return;
      const providerName = providerInstanceName(instance);

      const canLogout =
        liveProvider?.auth.status === "authenticated" &&
        (liveProvider.auth.canLogout ?? liveProvider.setup?.canAuthenticate) === true;

      let confirmed = false;
      if (!isDefault) {
        confirmed = await confirmProviderInstanceRemoval(
          gt("Disconnect {provider}?", { provider: providerName }),
          ` ${gt("Thread history is kept.")}`,
        );
      } else if (canLogout) {
        const result = await settlePromise(() =>
          ensureLocalApi().dialogs.confirm(
            gt(
              "Disconnect {provider} on {environment}? This stops running threads that share this sign-in. Thread history is kept.",
              { provider: providerName, environment: environmentLabel },
            ),
            { variant: "destructive" },
          ),
        );
        confirmed = result._tag === "Success" && result.value;
      } else if (explicitInstance !== undefined) {
        confirmed = await confirmProviderInstanceRemoval(
          gt("Disconnect {provider} on {environment}?", {
            provider: providerName,
            environment: environmentLabel,
          }),
          ` ${gt("Thread history is kept.")}`,
        );
      } else {
        const result = await settlePromise(() =>
          ensureLocalApi().dialogs.confirm(
            gt("Disconnect {provider} on {environment}? It will be turned off.", {
              provider: providerName,
              environment: environmentLabel,
            }),
            { variant: "destructive" },
          ),
        );
        confirmed = result._tag === "Success" && result.value;
      }
      if (!confirmed) return;

      disconnectingInstanceIdsRef.current.add(instanceId);
      setDisconnectingInstanceIds((previous) => new Set(previous).add(instanceId));

      try {
        if (!isDefault) {
          const updateResult = await persistProviderInstance({
            operation: "remove",
            instanceId,
          });
          if (updateResult._tag === "Failure") {
            const error = squashAtomCommandFailure(updateResult);
            toastManager.add({
              type: "error",
              title: gt("Could not disconnect provider"),
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                  : gt("The settings update failed."),
            });
            return;
          }
          if (selectedInstanceId === instanceId) {
            backToProviderList();
          }
          if (
            instance.driver === ProviderDriverKind.make("acpRegistry") &&
            providerConfigString(instance.config, "source") !== "local"
          ) {
            const agentId = providerConfigString(instance.config, "agentId");
            if (agentId !== null) {
              const uninstallResult = await uninstallAcpRegistryManagedBinary({
                environmentId,
                input: { agentId },
              });
              if (
                uninstallResult._tag === "Failure" &&
                !isAtomCommandInterrupted(uninstallResult)
              ) {
                const error = squashAtomCommandFailure(uninstallResult);
                toastManager.add({
                  type: "warning",
                  title: gt("Provider disconnected, but managed files remain"),
                  description:
                    error instanceof Error
                      ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                      : gt("Managed binary cleanup failed."),
                });
              }
            }
          }
          return;
        }

        if (canLogout) {
          const logoutResult = await logoutProviderAuth({
            environmentId,
            input: { instanceId },
          });
          if (logoutResult._tag === "Failure" && !isAtomCommandInterrupted(logoutResult)) {
            const error = squashAtomCommandFailure(logoutResult);
            toastManager.add({
              type: "error",
              title: gt("Could not disconnect provider"),
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                  : gt("Sign-out failed."),
            });
            return;
          }
          if (
            instance.driver !== "codex" &&
            instance.driver !== "claudeAgent" &&
            explicitInstance !== undefined
          ) {
            await persistProviderInstance({ operation: "remove", instanceId });
          }
          if (selectedInstanceId === instanceId) {
            backToProviderList();
          }
          return;
        }

        if (explicitInstance !== undefined) {
          const removeResult = await persistProviderInstance({ operation: "remove", instanceId });
          if (removeResult._tag === "Failure" && !isAtomCommandInterrupted(removeResult)) {
            const error = squashAtomCommandFailure(removeResult);
            toastManager.add({
              type: "error",
              title: gt("Could not disconnect provider"),
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                  : gt("The settings update failed."),
            });
            return;
          }
          if (selectedInstanceId === instanceId) {
            backToProviderList();
          }
          return;
        }

        const disableResult = await persistProviderInstance({
          operation: "upsert",
          instanceId,
          instance: { driver: instance.driver, enabled: false },
        });
        if (disableResult._tag === "Failure" && !isAtomCommandInterrupted(disableResult)) {
          const error = squashAtomCommandFailure(disableResult);
          toastManager.add({
            type: "error",
            title: gt("Could not disconnect provider"),
            description:
              error instanceof Error
                ? (thrownErrorMessage(error, resolveNow) ?? error.message)
                : gt("The settings update failed."),
          });
          return;
        }
        if (selectedInstanceId === instanceId) {
          backToProviderList();
        }
      } finally {
        disconnectingInstanceIdsRef.current.delete(instanceId);
        setDisconnectingInstanceIds((previous) => {
          if (!previous.has(instanceId)) return previous;
          const next = new Set(previous);
          next.delete(instanceId);
          return next;
        });
      }
    },
  );

  const actions: ProviderInstanceRowActions = {
    acceptUrlAuthentication,
    runProviderUpdate,
    updateInstance,
    enableInstance,
    deleteInstance,
    disconnectInstance,
    addAccount,
    resetDefaultInstance,
    writeProjectOverride,
    updateModelPreferences: stableUpdateModelPreferences,
    toggleModelFavorite: stableToggleModelFavorite,
    selectInstance: selectProviderInstance,
  };
  // resolveModelPreferences falls back to a fresh `[]`; keep it stable for the rows.
  const favorites = settings.favorites.length > 0 ? settings.favorites : NO_FAVORITES;

  const representativeProjectId = projectIds[0];
  const renderProviderInstance = (row: InstanceRow, mode: "list" | "editor") => {
    const showProjectOverride =
      representativeProjectId !== undefined && supportsProjectProviderOverrides;
    return (
      <ProviderInstanceRow
        key={row.instanceId}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={row.instanceId}
        driver={row.driver}
        explicitInstance={row.explicitInstance}
        isDefault={row.isDefault}
        mode={mode}
        onBack={mode === "editor" ? backToProviderList : undefined}
        selected={mode === "list" && selectedRow?.instanceId === row.instanceId}
        readOnly={readOnly}
        canWriteSettings={canWriteSettings}
        liveProvider={serverProviders.find((candidate) => candidate.instanceId === row.instanceId)}
        isUpdateDispatching={updatingProviderInstanceIds.has(row.instanceId)}
        isDisconnecting={disconnectingInstanceIds.has(row.instanceId)}
        canAddProvider={canAddProvider}
        showProjectOverride={showProjectOverride}
        projectOverrideValue={
          showProjectOverride
            ? settings.projectSettingsOverrides[representativeProjectId]?.providerInstances?.[
                row.instanceId
              ]?.enabled
            : undefined
        }
        projectOverrideEffectiveEnabled={
          showProjectOverride
            ? resolveProjectProviderInstanceEnabled(
                settings,
                representativeProjectId,
                row.instanceId,
              )
            : false
        }
        modelPreferences={settings.providerModelPreferences?.[row.instanceId]}
        favorites={favorites}
        actions={actions}
      />
    );
  };

  const firstClassRegistryAgentIds = new Set(
    providerClients.definitions.flatMap((definition) => definition.acpRegistryAgentIds ?? []),
  );
  const connectedDrivers = new Set(rows.map((row) => row.driver));
  const needle = deferredSearch.trim().toLocaleLowerCase();
  const matchesQuery = (...parts: ReadonlyArray<string | null | undefined>) =>
    needle.length === 0 ||
    parts.some((part) => typeof part === "string" && part.toLocaleLowerCase().includes(needle));

  const connectedRows = rows.filter((row) => {
    const instance = row.explicitInstance ?? { driver: row.driver };
    const driverLabel = providerClients.get(row.driver)?.label ?? String(row.driver);
    const displayName = instance.displayName?.trim() || driverLabel;
    const liveProvider = serverProviders.find(
      (candidate) => candidate.instanceId === row.instanceId,
    );
    return matchesQuery(displayName, driverLabel, String(row.instanceId), liveProvider?.auth.email);
  });

  const addableDefinitions = canAddProvider
    ? providerClients.definitions.filter(
        (definition) =>
          definition.driverKind !== acpRegistryDriverKind &&
          !connectedDrivers.has(definition.driverKind) &&
          isManagedDriverAllowed(managedPolicy, definition.driverKind) &&
          matchesQuery(definition.label, String(definition.driverKind)),
      )
    : [];
  const popularDrivers = addableDefinitions.filter((definition) => definition.featured !== false);
  const serviceDrivers = addableDefinitions.filter((definition) => definition.featured === false);
  const registryAgents = acpRegistryAllowed
    ? (registry.search.data?.agents ?? []).filter(
        (agent) =>
          !firstClassRegistryAgentIds.has(agent.id) &&
          !isConfiguredAcpRegistryAgent(settings.providerInstances ?? {}, agent.id) &&
          matchesQuery(agent.name, agent.id, agent.description),
      )
    : [];
  const showSuggestedLocal =
    suggestedLocalProvider !== null &&
    canAddProvider &&
    matchesQuery(suggestedLocalProvider.label, suggestedLocalProvider.kind, "local");
  const showAcpRegistryEntry =
    acpRegistryAllowed &&
    registryAgents.length === 0 &&
    matchesQuery("ACP Registry", "registry", "custom", "services", "more");
  const hasAnyListMatch =
    connectedRows.length > 0 ||
    popularDrivers.length > 0 ||
    serviceDrivers.length > 0 ||
    registryAgents.length > 0 ||
    showSuggestedLocal ||
    showAcpRegistryEntry;

  const handlePrepareRegistryAgent = (agent: AcpRegistrySearchAgent) => {
    void registry.prepare(agent, (prepared) => {
      setNavDirection("forward");
      setConnectState({
        initialDriver: acpRegistryDriverKind,
        initialAcpAgent: prepared,
      });
    });
  };

  type FlatAction = () => void;
  const flatActions: FlatAction[] = [];
  const registerIndex = (action: FlatAction) => {
    const index = flatActions.length;
    flatActions.push(action);
    return index;
  };
  const clampedActiveIndex =
    activeListIndex >= 0 && activeListIndex < flatActions.length ? activeListIndex : -1;

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      if (searchQuery) {
        event.preventDefault();
        event.stopPropagation();
        setSearchQuery("");
        registry.type("");
        setActiveListIndex(-1);
      }
      return;
    }
    if (event.key === "ArrowDown" && flatActions.length > 0) {
      event.preventDefault();
      const next = clampedActiveIndex < 0 ? 0 : (clampedActiveIndex + 1) % flatActions.length;
      setActiveListIndex(next);
      listViewportRef.current
        ?.querySelector<HTMLElement>(`[data-row-index="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "ArrowUp" && flatActions.length > 0) {
      event.preventDefault();
      const next = clampedActiveIndex <= 0 ? flatActions.length - 1 : clampedActiveIndex - 1;
      setActiveListIndex(next);
      listViewportRef.current
        ?.querySelector<HTMLElement>(`[data-row-index="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter" && clampedActiveIndex >= 0) {
      event.preventDefault();
      flatActions[clampedActiveIndex]?.();
    }
  };

  const inConnectView = connectState !== null && !readOnly && selectedRow === null;
  const inDetailView = !inConnectView && (selectedRow !== null || targetInstanceMissing);

  return (
    <>
      <SettingsSection {...searchableSetting("providers")} variant="plain">
        {deviceTabs ? (
          <div className="flex min-h-11 min-w-0 items-center gap-2 px-3 sm:px-4">{deviceTabs}</div>
        ) : null}
        {readOnly ? (
          <SettingsGroup divided={false} className="overflow-hidden">
            <SettingsRow
              title={gt("Limited permissions")}
              description={gt(
                "This session can view {environment}''s providers but can't change their settings.",
                { environment: environmentLabel },
              )}
            />
          </SettingsGroup>
        ) : null}
        <SettingsGroup
          divided={false}
          className="overflow-hidden rounded-xl border border-border/60 bg-card/90 shadow-sm"
        >
          {inConnectView && connectState ? (
            <ProviderConnectPanel
              key={`connect:${connectState.initialAcpAgent?.id ?? connectState.initialDriver ?? "pick"}`}
              environmentId={environmentId}
              environmentLabel={environmentLabel}
              initialDriver={connectState.initialDriver}
              initialAcpAgent={connectState.initialAcpAgent}
              onBack={backToProviderList}
              onConnected={selectProviderInstance}
            />
          ) : inDetailView ? (
            <div
              key={`detail:${selectedRow?.instanceId ?? "missing"}`}
              data-provider-detail
              className="animate-von-drill-right min-w-0"
            >
              {selectedRow ? (
                <ScrollArea
                  scrollFade
                  chainVerticalScroll
                  className="max-h-[min(44rem,calc(100dvh-10rem))]"
                >
                  {renderProviderInstance(selectedRow, "editor")}
                </ScrollArea>
              ) : (
                <div className="space-y-3 p-5 sm:p-6">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted"
                    onClick={backToProviderList}
                  >
                    <ArrowLeftIcon className="size-3.5" />
                    <T>Back to providers</T>
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    <T>This provider instance is no longer available on this device.</T>
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div
              key="list"
              className={cn(
                "min-w-0",
                navDirection === "back" ? "animate-von-drill-left" : "animate-von-tab-fade",
              )}
            >
              <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-2.5 sm:px-5">
                <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <input
                  type="text"
                  role="searchbox"
                  value={searchQuery}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setSearchQuery(next);
                    setActiveListIndex(-1);
                    if (acpRegistryAllowed) registry.type(next);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={gt("Search")}
                  aria-label={gt("Search providers")}
                  className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/80"
                />
                {registry.search.isPending && needle.length > 0 ? (
                  <Spinner tone="muted" size="sm" />
                ) : null}
                {searchQuery ? (
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={gt("Clear search")}
                    onClick={() => {
                      setSearchQuery("");
                      setActiveListIndex(-1);
                      if (acpRegistryAllowed) registry.type("");
                    }}
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                ) : null}
              </div>

              {registry.prepareError ? (
                <p
                  role="alert"
                  className="border-b border-border/60 px-4 py-2 text-xs text-destructive sm:px-5"
                >
                  {registry.prepareError}
                </p>
              ) : null}

              <ScrollArea
                scrollFade
                chainVerticalScroll
                className="max-h-[min(36rem,calc(100dvh-16rem))]"
              >
                <div ref={listViewportRef} className="px-2 py-3 sm:px-3">
                  <SlidingHoverContainer
                    itemSelector="[data-provider-row]"
                    highlightedSelector='[data-highlighted="true"]'
                    variant="menu"
                  >
                    <div className="space-y-3">
                      {connectedRows.length > 0 ? (
                        <section aria-label={gt("Connected")}>
                          <div className="relative z-10 flex items-center justify-between gap-2 px-2.5 pb-1.5">
                            <h3 className="text-xs font-medium text-muted-foreground">
                              <T>Connected</T>
                            </h3>
                            {canAddProvider ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => addAccount()}
                              >
                                <UserPlusIcon aria-hidden />
                                <T>Add another account</T>
                              </Button>
                            ) : null}
                          </div>
                          <div className="space-y-0.5">
                            {connectedRows.map((row) => {
                              const instance = row.explicitInstance ?? { driver: row.driver };
                              const driverOption = providerClients.get(row.driver);
                              const displayName =
                                instance.displayName?.trim() ||
                                driverOption?.label ||
                                String(row.driver);
                              const liveProvider = serverProviders.find(
                                (candidate) => candidate.instanceId === row.instanceId,
                              );
                              const effectiveEnabled =
                                representativeProjectId !== undefined &&
                                supportsProjectProviderOverrides
                                  ? resolveProjectProviderInstanceEnabled(
                                      settings,
                                      representativeProjectId,
                                      row.instanceId,
                                    )
                                  : resolveProviderInstanceEnabled(instance);
                              const authEmail = liveProvider?.auth.email?.trim();
                              const authBadge = !effectiveEnabled
                                ? gt("Disabled")
                                : authEmail ||
                                  (liveProvider?.auth.status === "authenticated"
                                    ? (providerAuthLabel(liveProvider.auth, m) ?? gt("Connected"))
                                    : liveProvider?.auth.status === "unauthenticated"
                                      ? gt("Sign in")
                                      : null);
                              const isDisconnecting = disconnectingInstanceIds.has(row.instanceId);
                              const rowIndex = registerIndex(() =>
                                selectProviderInstance(row.instanceId),
                              );
                              return (
                                <div
                                  key={row.instanceId}
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  className={cn(
                                    "relative z-10 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-opacity",
                                    !effectiveEnabled && "opacity-65",
                                  )}
                                >
                                  <button
                                    type="button"
                                    onClick={() => selectProviderInstance(row.instanceId)}
                                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                  >
                                    <ProviderInstanceIcon
                                      driverKind={row.driver}
                                      displayName={displayName}
                                      iconClassName="size-4 shrink-0"
                                    />
                                    <span className="min-w-0 truncate font-medium text-foreground">
                                      {displayName}
                                    </span>
                                    {authBadge ? (
                                      <span className="max-w-[16rem] truncate rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                        {authBadge}
                                      </span>
                                    ) : null}
                                  </button>
                                  {!readOnly ? (
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="ghost-destructive"
                                      disabled={isDisconnecting}
                                      onClick={() =>
                                        void disconnectInstance(
                                          row.instanceId,
                                          instance,
                                          row.isDefault,
                                          row.explicitInstance,
                                          liveProvider,
                                        )
                                      }
                                    >
                                      {isDisconnecting ? (
                                        <Spinner size="sm" />
                                      ) : (
                                        <UnplugIcon aria-hidden />
                                      )}
                                      <T>Disconnect</T>
                                    </Button>
                                  ) : null}
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    aria-hidden
                                    onClick={() => selectProviderInstance(row.instanceId)}
                                    className="shrink-0 cursor-pointer text-muted-foreground/60"
                                  >
                                    <ChevronRightIcon className="size-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {popularDrivers.length > 0 ? (
                        <section aria-label={gt("Popular")}>
                          <h3 className="relative z-10 px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                            <T>Popular</T>
                          </h3>
                          <div className="space-y-0.5">
                            {popularDrivers.map((option) => {
                              const openConnect = () => {
                                setNavDirection("forward");
                                setConnectState({ initialDriver: option.driverKind });
                              };
                              const rowIndex = registerIndex(openConnect);
                              return (
                                <button
                                  key={option.driverKind}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  onClick={openConnect}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                >
                                  <ProviderInstanceIcon
                                    driverKind={option.driverKind}
                                    displayName={option.label}
                                    iconClassName="size-4 shrink-0"
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {option.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {showSuggestedLocal ||
                      serviceDrivers.length > 0 ||
                      registryAgents.length > 0 ||
                      showAcpRegistryEntry ? (
                        <section aria-label={gt("Services")}>
                          <h3 className="relative z-10 px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                            <T>Services</T>
                          </h3>
                          <div className="space-y-0.5">
                            {showSuggestedLocal && suggestedLocalProvider ? (
                              <div
                                data-provider-row
                                className="relative z-10 flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm"
                              >
                                <ProviderInstanceIcon
                                  driverKind={ProviderDriverKind.make("openaiCompatible")}
                                  displayName={suggestedLocalProvider.label}
                                  iconClassName="size-4 shrink-0"
                                />
                                <span className="min-w-0 truncate font-medium text-foreground">
                                  {suggestedLocalProvider.label}
                                </span>
                                <span className="rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                  <T>Local</T>
                                </span>
                                <div className="ms-auto flex shrink-0 items-center gap-1">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="default"
                                    disabled={addingLocalKind === suggestedLocalProvider.kind}
                                    onClick={() =>
                                      void acceptSuggestedLocalProvider(suggestedLocalProvider)
                                    }
                                  >
                                    <T>Connect</T>
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon-xs"
                                    variant="ghost-muted"
                                    aria-label={gt("Dismiss {provider}", {
                                      provider: suggestedLocalProvider.label,
                                    })}
                                    onClick={() =>
                                      dismissSuggestedLocalProvider(suggestedLocalProvider.kind)
                                    }
                                  >
                                    <XIcon className="size-3.5" />
                                  </Button>
                                </div>
                              </div>
                            ) : null}
                            {serviceDrivers.map((option) => {
                              const openConnect = () => {
                                setNavDirection("forward");
                                setConnectState({ initialDriver: option.driverKind });
                              };
                              const rowIndex = registerIndex(openConnect);
                              return (
                                <button
                                  key={option.driverKind}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  onClick={openConnect}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                >
                                  <ProviderInstanceIcon
                                    driverKind={option.driverKind}
                                    displayName={option.label}
                                    iconClassName="size-4 shrink-0"
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {option.label}
                                  </span>
                                </button>
                              );
                            })}
                            {registryAgents.map((agent) => {
                              const preparing = registry.preparingId === agent.id;
                              const disabled = registry.preparingId !== null;
                              const selectAgent = () => handlePrepareRegistryAgent(agent);
                              const rowIndex = registerIndex(selectAgent);
                              return (
                                <button
                                  key={agent.id}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-disabled={disabled ? "" : undefined}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  disabled={disabled}
                                  onClick={selectAgent}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
                                >
                                  <AcpRegistryAgentIcon
                                    icon={agent.icon}
                                    className="size-4 rounded-sm bg-transparent"
                                    fallbackClassName="size-4"
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {agent.name}
                                  </span>
                                  <span className="rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                    v{agent.version}
                                  </span>
                                  {preparing ? (
                                    <Spinner className="ms-auto" tone="muted" size="sm" />
                                  ) : null}
                                </button>
                              );
                            })}
                            {showAcpRegistryEntry
                              ? (() => {
                                  const openRegistry = () => {
                                    setNavDirection("forward");
                                    setConnectState({ initialDriver: acpRegistryDriverKind });
                                  };
                                  const rowIndex = registerIndex(openRegistry);
                                  return (
                                    <button
                                      type="button"
                                      data-provider-row
                                      data-row-index={rowIndex}
                                      data-highlighted={
                                        clampedActiveIndex === rowIndex || undefined
                                      }
                                      onClick={openRegistry}
                                      className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                    >
                                      <SearchIcon className="size-4 shrink-0" aria-hidden />
                                      <span className="min-w-0 truncate font-medium">
                                        <T>Browse ACP Registry…</T>
                                      </span>
                                    </button>
                                  );
                                })()
                              : null}
                          </div>
                        </section>
                      ) : null}

                      {!hasAnyListMatch ? (
                        <p
                          role="status"
                          className="px-3 py-8 text-center text-sm text-muted-foreground"
                        >
                          <T>No providers found</T>
                        </p>
                      ) : null}
                    </div>
                  </SlidingHoverContainer>
                </div>
              </ScrollArea>
            </div>
          )}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

interface ProviderInstanceRowActions {
  readonly acceptUrlAuthentication: (
    instanceId: ProviderInstanceId,
    action: AcpRegistryUrlAuthAction,
  ) => void;
  readonly runProviderUpdate: (
    candidate: Pick<ProviderSettingsUpdateCandidate, "driver" | "instanceId">,
    targetVersion?: string,
  ) => Promise<void>;
  readonly updateInstance: (
    instanceId: ProviderInstanceId,
    previous: ProviderInstanceConfig,
    next: ProviderInstanceConfig,
  ) => Promise<boolean>;
  readonly enableInstance: (
    instanceId: ProviderInstanceId,
    next: ProviderInstanceConfig,
  ) => Promise<boolean>;
  readonly deleteInstance: (
    instanceId: ProviderInstanceId,
    instance: ProviderInstanceConfig,
  ) => Promise<void>;
  readonly disconnectInstance: (
    instanceId: ProviderInstanceId,
    instance: ProviderInstanceConfig,
    isDefault: boolean,
    explicitInstance: ProviderInstanceConfig | undefined,
    liveProvider: ServerProvider | undefined,
  ) => Promise<void>;
  readonly addAccount: (driverKind?: ProviderDriverKind) => void;
  readonly resetDefaultInstance: (driverKind: ProviderDriverKind) => Promise<void>;
  readonly writeProjectOverride: (
    instanceId: ProviderInstanceId,
    next: boolean | undefined,
  ) => void;
  readonly updateModelPreferences: ReturnType<typeof useUpdateEnvironmentModelPreferences>;
  readonly toggleModelFavorite: ReturnType<typeof useToggleEnvironmentModelFavorite>;
  readonly selectInstance: (instanceId: ProviderInstanceId) => void;
}

const NO_MODELS: ReadonlyArray<string> = [];

/** Stable props let this boundary return cached cards even when settings rebuild parent row elements. */
function ProviderInstanceRow({
  environmentId,
  environmentLabel,
  instanceId,
  driver,
  explicitInstance,
  isDefault,
  mode,
  onBack,
  selected,
  readOnly,
  canWriteSettings,
  liveProvider,
  isUpdateDispatching,
  isDisconnecting,
  canAddProvider,
  showProjectOverride,
  projectOverrideValue,
  projectOverrideEffectiveEnabled,
  modelPreferences,
  favorites,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly explicitInstance: ProviderInstanceConfig | undefined;
  readonly isDefault: boolean;
  readonly mode: "list" | "editor";
  readonly onBack?: (() => void) | undefined;
  readonly selected: boolean;
  readonly readOnly: boolean;
  readonly canWriteSettings: boolean;
  readonly liveProvider: ServerProvider | undefined;
  readonly isUpdateDispatching: boolean;
  readonly isDisconnecting: boolean;
  readonly canAddProvider: boolean;
  readonly showProjectOverride: boolean;
  readonly projectOverrideValue: boolean | undefined;
  readonly projectOverrideEffectiveEnabled: boolean;
  readonly modelPreferences:
    | { readonly hiddenModels: ReadonlyArray<string>; readonly modelOrder: ReadonlyArray<string> }
    | undefined;
  readonly favorites: UnifiedSettings["favorites"];
  readonly actions: ProviderInstanceRowActions;
}) {
  const gt = useGT();
  const allProjects = useProjects();
  const secretSources = useSecretSources(environmentId);
  const acpProjects =
    mode === "editor" && liveProvider?.driver === "acpRegistry"
      ? allProjects.filter((project) => project.environmentId === environmentId)
      : undefined;
  const instance = explicitInstance ?? { driver };
  const driverOption = providerClients.get(driver);
  const updateCandidate =
    liveProvider !== undefined && isProviderSettingsUpdateCandidate(liveProvider)
      ? liveProvider
      : undefined;
  const isInstanceUpdateRunning =
    isUpdateDispatching || (liveProvider !== undefined && isProviderUpdateActive(liveProvider));
  const hiddenModels = modelPreferences?.hiddenModels ?? NO_MODELS;
  const modelOrder = modelPreferences?.modelOrder ?? NO_MODELS;
  const favoriteModels = Arr.filterMap(favorites, (favorite) =>
    favorite.provider === instanceId ? Result.succeed(favorite.model) : Result.failVoid,
  );
  const projectOverride = showProjectOverride
    ? {
        value: projectOverrideValue,
        effectiveEnabled: projectOverrideEffectiveEnabled,
        onChange: (next: boolean) => actions.writeProjectOverride(instanceId, next),
        onReset: () => actions.writeProjectOverride(instanceId, undefined),
      }
    : undefined;
  const codexSetupMode = driver === "codex" ? readCodexSetupMode(instance.config) : null;
  const recommendedVersion = liveProvider?.compatibilityAdvisory?.recommendedVersion;
  const canInstallRecommended =
    !readOnly &&
    liveProvider !== undefined &&
    Boolean(liveProvider.compatibilityAdvisory?.message) &&
    Boolean(recommendedVersion) &&
    liveProvider.versionAdvisory?.canInstallVersion === true;

  return (
    <ProviderInstanceCard
      environmentId={environmentId}
      secretSources={secretSources}
      acpProjects={acpProjects}
      projectOverride={projectOverride}
      onAcceptUrlAuth={
        readOnly ? undefined : (action) => actions.acceptUrlAuthentication(instanceId, action)
      }
      instanceId={instanceId}
      instance={instance}
      driverOption={driverOption}
      liveProvider={liveProvider}
      mode={mode}
      onBack={onBack}
      selected={selected}
      onSelect={mode === "list" ? () => actions.selectInstance(instanceId) : undefined}
      readOnly={readOnly}
      runtime={
        mode === "editor" && codexSetupMode === "managed" ? (
          <CodexManagedRuntimeFields
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
          />
        ) : undefined
      }
      canWriteSettings={canWriteSettings}
      setup={
        mode === "editor" && driver === "antigravity" ? (
          <ProviderSetupSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            binaryPath={configuredBinaryPath(instance.config)}
            authMethod={readAntigravityAuthMethod(instance.config)}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onEnable={() => actions.enableInstance(instanceId, { ...instance, enabled: true })}
          />
        ) : mode === "editor" && codexSetupMode === "managed" ? (
          <CodexSetupSection
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
            mode={codexSetupMode}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onModeChange={(setupMode) =>
              actions.enableInstance(instanceId, {
                ...instance,
                enabled: true,
                config: {
                  ...(instance.config !== null && typeof instance.config === "object"
                    ? instance.config
                    : {}),
                  enabled: true,
                  setupMode,
                },
              })
            }
          />
        ) : mode === "editor" &&
          !readOnly &&
          liveProvider &&
          (liveProvider.setup?.canAuthenticate ||
            (liveProvider.driver === "acpRegistry" && liveProvider.installed)) ? (
          <ProviderAuthenticationSection
            key={`${environmentId}:${instanceId}`}
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            readOnly={readOnly}
          />
        ) : mode === "editor" &&
          !readOnly &&
          driver === "cursor" &&
          liveProvider?.setup?.canAuthenticate === false ? (
          <SettingsRow
            title={gt("Cursor account")}
            description={gt(
              "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.",
            )}
          />
        ) : null
      }
      onUpdate={(next) => actions.updateInstance(instanceId, instance, next)}
      onDelete={
        mode === "editor" && !isDefault
          ? () => actions.deleteInstance(instanceId, instance)
          : undefined
      }
      onAddAccount={
        mode === "editor" && canAddProvider ? () => actions.addAccount(driver) : undefined
      }
      onDisconnect={
        mode === "editor" && !readOnly
          ? () =>
              void actions.disconnectInstance(
                instanceId,
                instance,
                isDefault,
                explicitInstance,
                liveProvider,
              )
          : undefined
      }
      isDisconnecting={isDisconnecting}
      hiddenModels={hiddenModels}
      favoriteModels={favoriteModels}
      modelOrder={modelOrder}
      onHiddenModelsChange={(next, affectedModels) => {
        const hidden = new Set(next);
        void actions.updateModelPreferences({
          setModelsHidden: affectedModels.map((model) => ({
            provider: instanceId,
            model,
            hidden: hidden.has(model),
          })),
        });
      }}
      onToggleFavorite={(model) => {
        void actions.toggleModelFavorite(instanceId, model);
      }}
      onFavoriteModelsChange={(next) => {
        void actions.updateModelPreferences({
          setModelFavorites: modelListChanges(favoriteModels, next).map(({ model, selected }) => ({
            provider: instanceId,
            model,
            favorite: selected,
          })),
        });
      }}
      onModelOrderChange={(nextOrder) => {
        void actions.updateModelPreferences({
          setProviderModelOrder: { provider: instanceId, modelOrder: nextOrder },
        });
      }}
      onInstallRecommended={
        canInstallRecommended
          ? () => {
              void actions.runProviderUpdate(liveProvider, recommendedVersion ?? undefined);
            }
          : undefined
      }
      onRunUpdate={
        !readOnly && updateCandidate
          ? () => {
              if (!isInstanceUpdateRunning) void actions.runProviderUpdate(updateCandidate);
            }
          : undefined
      }
      isUpdating={isInstanceUpdateRunning}
    />
  );
}
