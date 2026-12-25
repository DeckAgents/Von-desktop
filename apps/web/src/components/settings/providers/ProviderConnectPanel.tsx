import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@von/client-runtime/errors";
import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@von/client-runtime/provider-instance-ids";
import { squashAtomCommandFailure } from "@von/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  isManagedDriverAllowed,
  ProviderDriverKind,
  ProviderInstanceId,
  type AcpRegistrySearchAgent,
  type EnvironmentId,
  type ProviderInstanceConfig,
  type ProviderInstanceEnvironmentVariable,
  type ServerProvider,
} from "@von/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  TerminalIcon,
} from "lucide-react";
import { useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../../hooks/useSettings";
import { m as resolveMessage } from "../../../i18n/messages";
import { cn, randomUUID } from "../../../lib/utils";
import { managedInstanceLocks, useManagedPolicy } from "../../../state/managedPolicy";
import { useEnvironmentQuery } from "../../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { ProviderInstanceIcon } from "../../chat/model-picker/ProviderInstanceIcon";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsGroup } from "../layout/SettingsGroup";
import { useSecretSources } from "../security/SecretSourceInput";
import { resolveOfficialAcpRegistryIconUrl } from "./AcpRegistryIcon";
import { AcpRegistrySearchStep, useAcpRegistrySearch } from "./AcpRegistrySearchStep";
import { InlineManagedCodexSetup } from "./CodexSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { providerClients } from "./providerDriverMeta";
import { ProviderEnvironmentSection } from "./ProviderInstanceCard";
import { deriveProviderSettingsFields, ProviderSettingsForm } from "./ProviderSettingsForm";

const ACP_REGISTRY_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");
const CODEX_DRIVER_KIND = ProviderDriverKind.make("codex");
const ANTIGRAVITY_DRIVER_KIND = ProviderDriverKind.make("antigravity");
const OPENAI_COMPATIBLE_DRIVER_KIND = ProviderDriverKind.make("openaiCompatible");

const EMPTY_CONFIG_DRAFT: Record<string, unknown> = {};

interface ProviderConnectPanelProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly initialDriver?: ProviderDriverKind | undefined;
  readonly initialAcpAgent?: AcpRegistrySearchAgent | undefined;
  readonly onBack: () => void;
  readonly onConnected: (instanceId: ProviderInstanceId, driver: ProviderDriverKind) => void;
}

type AntigravityConnectStep = "choose" | "gemini-api-key" | "agent-platform";

export function ProviderConnectPanel({
  environmentId,
  environmentLabel,
  initialDriver,
  initialAcpAgent,
  onBack,
  onConnected,
}: ProviderConnectPanelProps) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  const secretSources = useSecretSources(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;

  const [driver, setDriver] = useState<ProviderDriverKind | null>(() =>
    initialAcpAgent ? ACP_REGISTRY_DRIVER_KIND : (initialDriver ?? null),
  );
  const [selectedAcp, setSelectedAcp] = useState<AcpRegistrySearchAgent | null>(
    () => initialAcpAgent ?? null,
  );
  const [isManualAcp, setIsManualAcp] = useState(false);
  const [localEnvironment, setLocalEnvironment] = useState<
    ReadonlyArray<ProviderInstanceEnvironmentVariable>
  >([]);
  const [configDraft, setConfigDraft] = useState<Record<string, unknown>>(() => {
    if (!initialAcpAgent) return EMPTY_CONFIG_DRAFT;
    const registryIconUrl = resolveOfficialAcpRegistryIconUrl(initialAcpAgent.icon);
    return {
      agentId: initialAcpAgent.id,
      distribution: "auto",
      ...(registryIconUrl ? { registryIconUrl } : {}),
    };
  });
  const [antigravityStep, setAntigravityStep] = useState<AntigravityConnectStep>("choose");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [gcpProjectInput, setGcpProjectInput] = useState("");
  const [gcpLocationInput, setGcpLocationInput] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAuthInstanceId, setPendingAuthInstanceId] = useState<ProviderInstanceId | null>(
    null,
  );
  const [codexManagedInstanceId, setCodexManagedInstanceId] = useState<ProviderInstanceId | null>(
    null,
  );

  const existingIds = new Set([
    "codex",
    "claudeAgent",
    ...providers.map((provider) => String(provider.instanceId)),
    ...Object.keys(settings.providerInstances ?? {}),
  ]);

  const driverOption = driver ? providerClients.get(driver) : undefined;
  const driverLocks = driver ? managedInstanceLocks(managedPolicy, driver, m) : undefined;
  const isAcpRegistry = driver === ACP_REGISTRY_DRIVER_KIND;
  const isLocalAcp = isAcpRegistry && isManualAcp && configDraft.source === "local";
  const showRegistrySearch =
    isAcpRegistry && !isManualAcp && !selectedAcp && !pendingAuthInstanceId;
  const registry = useAcpRegistrySearch(environmentId, showRegistrySearch);

  const allowedDrivers = providerClients.definitions.filter(
    (definition) =>
      definition.driverKind !== ACP_REGISTRY_DRIVER_KIND &&
      isManagedDriverAllowed(managedPolicy, definition.driverKind),
  );

  const headerLabel = selectedAcp
    ? selectedAcp.name
    : driverOption
      ? driverOption.label
      : gt("Provider");

  const nextInstanceIdFor = (targetDriver: ProviderDriverKind, label?: string) => {
    if (targetDriver === CODEX_DRIVER_KIND && !label) {
      return existingIds.has("codex")
        ? ProviderInstanceId.make(`codex_${randomUUID()}`)
        : ProviderInstanceId.make("codex");
    }
    const baseLabel = label?.trim() || providerClients.get(targetDriver)?.label || targetDriver;
    return ProviderInstanceId.make(
      deriveAvailableInstanceId(
        (candidateLabel) => {
          if (
            !candidateLabel.trim() ||
            candidateLabel === providerClients.get(targetDriver)?.label
          ) {
            return targetDriver === ACP_REGISTRY_DRIVER_KIND
              ? `${targetDriver}_custom`
              : String(targetDriver);
          }
          return deriveInstanceId(targetDriver, candidateLabel);
        },
        baseLabel,
        existingIds,
      ),
    );
  };

  const createInstance = async ({
    targetDriver,
    instanceIdOverride,
    displayName,
    config,
    environment,
    afterCreate,
  }: {
    readonly targetDriver: ProviderDriverKind;
    readonly instanceIdOverride?: ProviderInstanceId | undefined;
    readonly displayName?: string | undefined;
    readonly config?: Record<string, unknown> | undefined;
    readonly environment?: ReadonlyArray<ProviderInstanceEnvironmentVariable> | undefined;
    readonly afterCreate: "open" | "auth" | "codex-managed";
  }) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope) || isSaving) return;
    setIsSaving(true);
    setError(null);
    const instanceId = instanceIdOverride ?? nextInstanceIdFor(targetDriver, displayName);
    const hasConfig = config !== undefined && Object.keys(config).length > 0;
    const nextInstance: ProviderInstanceConfig = {
      driver: targetDriver,
      enabled: true,
      ...(displayName?.trim() ? { displayName: displayName.trim() } : {}),
      ...(hasConfig ? { config } : {}),
      ...(environment && environment.length > 0 ? { environment } : {}),
    };
    const result = await persistProviderInstance({
      operation: "create",
      instanceId,
      instance: nextInstance,
    });
    setIsSaving(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      const message =
        failure instanceof Error
          ? (thrownErrorMessage(failure, resolveMessage) ?? failure.message)
          : gt("Could not add provider.");
      setError(message);
      toastManager.add({
        type: "error",
        title: gt("Could not add provider"),
        description: message,
      });
      return;
    }

    if (afterCreate === "codex-managed") {
      setCodexManagedInstanceId(instanceId);
      return;
    }
    if (afterCreate === "auth") {
      setPendingAuthInstanceId(instanceId);
      return;
    }
    onConnected(instanceId, targetDriver);
  };

  const handleBack = () => {
    if (pendingAuthInstanceId && driver) {
      onConnected(pendingAuthInstanceId, driver);
      return;
    }
    if (codexManagedInstanceId) {
      onConnected(codexManagedInstanceId, CODEX_DRIVER_KIND);
      return;
    }
    if (driver === ANTIGRAVITY_DRIVER_KIND && antigravityStep !== "choose") {
      setAntigravityStep("choose");
      setApiKeyInput("");
      setError(null);
      return;
    }
    if (isAcpRegistry && isManualAcp) {
      setIsManualAcp(false);
      setConfigDraft(EMPTY_CONFIG_DRAFT);
      setError(null);
      return;
    }
    if (isAcpRegistry && selectedAcp && !initialAcpAgent) {
      setSelectedAcp(null);
      setConfigDraft(EMPTY_CONFIG_DRAFT);
      setError(null);
      return;
    }
    if (driver !== null && initialDriver === undefined && !initialAcpAgent) {
      setDriver(null);
      setConfigDraft(EMPTY_CONFIG_DRAFT);
      setShowAdvanced(false);
      setError(null);
      return;
    }
    onBack();
  };

  const codexProvider = codexManagedInstanceId
    ? providers.find((candidate) => candidate.instanceId === codexManagedInstanceId)
    : undefined;
  const authProvider = pendingAuthInstanceId
    ? providers.find((candidate) => candidate.instanceId === pendingAuthInstanceId)
    : undefined;

  const hasDriverFields =
    driverOption !== undefined &&
    !isAcpRegistry &&
    deriveProviderSettingsFields(driverOption, undefined, m).length > 0;

  const canSubmitOpenAiCompatible =
    typeof configDraft.baseUrl === "string" && configDraft.baseUrl.trim().length > 0;

  const canSubmitAntigravityKey = apiKeyInput.trim().length > 0;

  const canSubmitManualAcp = isLocalAcp
    ? typeof configDraft.commandPath === "string" && configDraft.commandPath.trim().length > 0
    : typeof configDraft.agentId === "string" && configDraft.agentId.trim().length > 0;

  return (
    <div
      data-provider-connect
      className="animate-von-drill-right min-w-0"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
        event.preventDefault();
        handleBack();
      }}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt("Back to providers")}
            onClick={handleBack}
          >
            <ArrowLeftIcon aria-hidden className="size-4" />
          </Button>
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 cursor-pointer text-sm font-medium text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>Connect</T>
          </button>
          {driver ? (
            <>
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/60"
              />
              <div className="flex shrink-0 items-center justify-center">
                <ProviderInstanceIcon
                  driverKind={driver}
                  displayName={headerLabel}
                  acpRegistryAgentId={selectedAcp?.id}
                  acpRegistryIconUrl={
                    selectedAcp
                      ? (resolveOfficialAcpRegistryIconUrl(selectedAcp.icon) ?? undefined)
                      : undefined
                  }
                  className="size-5"
                  iconClassName="size-4 text-foreground/80"
                />
              </div>
              <h2 className="truncate text-sm font-semibold text-foreground sm:text-base">
                {headerLabel}
              </h2>
            </>
          ) : null}
        </div>
      </div>

      <div className="px-5 py-5 sm:px-6">
        {codexManagedInstanceId ? (
          <div className="space-y-4">
            {codexProvider?.setup ? (
              <InlineManagedCodexSetup
                environmentId={environmentId}
                instanceId={codexManagedInstanceId}
                provider={codexProvider}
                readOnly={!canManageProviders}
                onSignInCancelled={() => onConnected(codexManagedInstanceId, CODEX_DRIVER_KIND)}
              />
            ) : (
              <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <Spinner tone="muted" size="sm" />
                <T>Preparing sign-in…</T>
              </div>
            )}
            <div className="flex justify-end pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onConnected(codexManagedInstanceId, CODEX_DRIVER_KIND)}
              >
                <T>Done</T>
              </Button>
            </div>
          </div>
        ) : pendingAuthInstanceId && driver ? (
          <InlineProviderAuthStep
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={pendingAuthInstanceId}
            provider={authProvider}
            onDone={() => onConnected(pendingAuthInstanceId, driver)}
          />
        ) : driver === null ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              <T>Choose a provider to add.</T>
            </p>
            <div className="-mx-2.5 space-y-0.5">
              {allowedDrivers.map((option) => (
                <button
                  key={option.driverKind}
                  type="button"
                  onClick={() => {
                    setDriver(option.driverKind);
                    setConfigDraft(EMPTY_CONFIG_DRAFT);
                    setShowAdvanced(false);
                    setError(null);
                  }}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2.5 text-left text-sm transition-colors hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <div className="flex shrink-0 items-center justify-center">
                    <ProviderInstanceIcon
                      driverKind={option.driverKind}
                      displayName={option.label}
                      className="size-4"
                      iconClassName="size-4"
                    />
                  </div>
                  <span className="truncate font-medium text-foreground">{option.label}</span>
                  <ChevronRightIcon
                    className="ms-auto size-3.5 shrink-0 text-muted-foreground/60"
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </div>
        ) : driver === CODEX_DRIVER_KIND ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              <T>Choose how to connect Codex.</T>
            </p>
            <div className="-mx-2.5 space-y-0.5">
              {driverLocks?.configKeys.has("setupMode") ? null : (
                <ConnectOptionRow
                  icon={<ExternalLinkIcon className="size-4 text-muted-foreground" aria-hidden />}
                  label={gt("Sign in with ChatGPT")}
                  disabled={isSaving || !canManageProviders}
                  onClick={() =>
                    void createInstance({
                      targetDriver: CODEX_DRIVER_KIND,
                      displayName: existingIds.has("codex") ? "ChatGPT" : undefined,
                      config: { enabled: true, setupMode: "managed" },
                      afterCreate: "codex-managed",
                    })
                  }
                />
              )}
              <ConnectOptionRow
                icon={<TerminalIcon className="size-4 text-muted-foreground" aria-hidden />}
                label={gt("Use existing CLI")}
                disabled={isSaving || !canManageProviders}
                onClick={() =>
                  void createInstance({
                    targetDriver: CODEX_DRIVER_KIND,
                    config: { setupMode: "existing" },
                    afterCreate: "open",
                  })
                }
              />
            </div>
          </div>
        ) : driver === ANTIGRAVITY_DRIVER_KIND ? (
          antigravityStep === "choose" ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                <T>Choose how to connect Antigravity.</T>
              </p>
              <div className="-mx-2.5 space-y-0.5">
                <ConnectOptionRow
                  icon={<ExternalLinkIcon className="size-4 text-muted-foreground" aria-hidden />}
                  label={gt("Sign in with Google")}
                  disabled={isSaving || !canManageProviders}
                  onClick={() =>
                    void createInstance({
                      targetDriver: ANTIGRAVITY_DRIVER_KIND,
                      config: { authMethod: "oauth-personal" },
                      afterCreate: "auth",
                    })
                  }
                />
                <ConnectOptionRow
                  icon={<KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />}
                  label={gt("API key")}
                  disabled={isSaving || !canManageProviders}
                  onClick={() => {
                    setAntigravityStep("gemini-api-key");
                    setError(null);
                  }}
                />
                <ConnectOptionRow
                  icon={<KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />}
                  label={gt("Agent Platform")}
                  disabled={isSaving || !canManageProviders}
                  onClick={() => {
                    setAntigravityStep("agent-platform");
                    setError(null);
                  }}
                />
              </div>
            </div>
          ) : (
            <form
              className="max-w-lg space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSubmitAntigravityKey) return;
                void createInstance({
                  targetDriver: ANTIGRAVITY_DRIVER_KIND,
                  config: {
                    authMethod: antigravityStep,
                    apiKey: apiKeyInput.trim(),
                    ...(antigravityStep === "agent-platform" && gcpProjectInput.trim()
                      ? { gcpProject: gcpProjectInput.trim() }
                      : {}),
                    ...(antigravityStep === "agent-platform" && gcpLocationInput.trim()
                      ? { gcpLocation: gcpLocationInput.trim() }
                      : {}),
                  },
                  afterCreate: "open",
                });
              }}
            >
              <p className="text-sm text-muted-foreground">
                {antigravityStep === "gemini-api-key"
                  ? gt("Enter your Gemini API key.")
                  : gt("Enter your Agent Platform credentials.")}
              </p>
              <div className="space-y-3">
                <label className="grid gap-1.5 text-sm font-medium text-foreground">
                  <T>API key</T>
                  <Input
                    type="password"
                    autoFocus
                    autoComplete="off"
                    value={apiKeyInput}
                    disabled={isSaving}
                    onChange={(event) => {
                      setApiKeyInput(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={gt("Enter API key")}
                  />
                </label>
                {antigravityStep === "agent-platform" ? (
                  <>
                    <label className="grid gap-1.5 text-sm font-medium text-foreground">
                      <T>GCP project</T>
                      <Input
                        autoComplete="off"
                        value={gcpProjectInput}
                        disabled={isSaving}
                        onChange={(event) => setGcpProjectInput(event.target.value)}
                        placeholder={gt("Optional project ID")}
                      />
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium text-foreground">
                      <T>GCP location</T>
                      <Input
                        autoComplete="off"
                        value={gcpLocationInput}
                        disabled={isSaving}
                        onChange={(event) => setGcpLocationInput(event.target.value)}
                        placeholder={gt("e.g. us-central1")}
                      />
                    </label>
                  </>
                ) : null}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSaving || !canManageProviders || !canSubmitAntigravityKey}
                >
                  {isSaving ? gt("Connecting…") : gt("Connect")}
                </Button>
                <Button type="button" size="sm" variant="ghost-muted" onClick={handleBack}>
                  <T>Back</T>
                </Button>
              </div>
            </form>
          )
        ) : driver === OPENAI_COMPATIBLE_DRIVER_KIND && driverOption ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSubmitOpenAiCompatible) return;
              void createInstance({
                targetDriver: OPENAI_COMPATIBLE_DRIVER_KIND,
                config: configDraft,
                afterCreate: "open",
              });
            }}
          >
            <p className="text-sm text-muted-foreground">
              <T>Enter your endpoint URL and API key.</T>
            </p>
            <SettingsGroup variant="plain">
              <ProviderSettingsForm
                definition={driverOption}
                value={configDraft}
                idPrefix="connect-openai-compatible"
                variant="settings"
                onChange={(next) => setConfigDraft(next ?? EMPTY_CONFIG_DRAFT)}
                managed={
                  driverLocks && { keys: driverLocks.configKeys, reason: driverLocks.reason }
                }
                environmentId={environmentId}
              />
            </SettingsGroup>
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="submit"
                size="sm"
                disabled={isSaving || !canManageProviders || !canSubmitOpenAiCompatible}
              >
                {isSaving ? gt("Connecting…") : gt("Connect")}
              </Button>
            </div>
          </form>
        ) : isAcpRegistry && driverOption ? (
          isManualAcp ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSubmitManualAcp) return;
                void createInstance({
                  targetDriver: ACP_REGISTRY_DRIVER_KIND,
                  displayName: isLocalAcp ? gt("Local ACP") : undefined,
                  config: configDraft,
                  environment: isLocalAcp ? localEnvironment : undefined,
                  afterCreate: isLocalAcp ? "open" : "auth",
                });
              }}
            >
              <p className="text-sm text-muted-foreground">
                {isLocalAcp
                  ? gt("Run an installed ACP executable on {environment}.", {
                      environment: environmentLabel,
                    })
                  : gt("Enter an ACP Registry ID and optional overrides.")}
              </p>
              <SettingsGroup variant="plain">
                <ProviderSettingsForm
                  definition={driverOption}
                  value={configDraft}
                  idPrefix="connect-acp-manual"
                  variant="settings"
                  onChange={(next) => setConfigDraft(next ?? EMPTY_CONFIG_DRAFT)}
                  environmentId={environmentId}
                />
                {isLocalAcp ? (
                  <ProviderEnvironmentSection
                    environment={localEnvironment}
                    onChange={setLocalEnvironment}
                    secretSources={secretSources}
                    environmentId={environmentId}
                  />
                ) : null}
              </SettingsGroup>
              <div className="flex items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSaving || !canManageProviders || !canSubmitManualAcp}
                >
                  {isSaving ? gt("Connecting…") : gt("Connect")}
                </Button>
              </div>
            </form>
          ) : selectedAcp ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                v{selectedAcp.version} · {selectedAcp.distribution}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={isSaving || !canManageProviders}
                  onClick={() =>
                    void createInstance({
                      targetDriver: ACP_REGISTRY_DRIVER_KIND,
                      displayName: selectedAcp.name,
                      config: configDraft,
                      afterCreate: "auth",
                    })
                  }
                >
                  {isSaving ? gt("Connecting…") : gt("Connect")}
                </Button>
                {selectedAcp.website ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    render={<a href={selectedAcp.website} target="_blank" rel="noreferrer" />}
                  >
                    <T>Docs</T>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <AcpRegistrySearchStep
              environmentId={environmentId}
              registry={registry}
              providerInstances={settings.providerInstances}
              onPrepared={(agent) => {
                const registryIconUrl = resolveOfficialAcpRegistryIconUrl(agent.icon);
                setSelectedAcp(agent);
                setConfigDraft({
                  agentId: agent.id,
                  distribution: "auto",
                  ...(registryIconUrl ? { registryIconUrl } : {}),
                });
              }}
              onManualConfiguration={() => {
                setSelectedAcp(null);
                setIsManualAcp(true);
                setConfigDraft(EMPTY_CONFIG_DRAFT);
              }}
              onLocalConfiguration={() => {
                setSelectedAcp(null);
                setIsManualAcp(true);
                setConfigDraft({ source: "local", commandArgs: [] });
                setLocalEnvironment([]);
              }}
            />
          )
        ) : driverOption && driver ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {gt("Connect {provider} on {environment}.", {
                provider: driverOption.label,
                environment: environmentLabel,
              })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isSaving || !canManageProviders}
                onClick={() =>
                  void createInstance({
                    targetDriver: driver,
                    config: configDraft,
                    afterCreate: "open",
                  })
                }
              >
                {isSaving ? gt("Connecting…") : gt("Connect")}
              </Button>
              {hasDriverFields ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost-muted"
                  onClick={() => setShowAdvanced((open) => !open)}
                >
                  <T>Advanced options</T>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn("size-3.5 transition-transform", showAdvanced && "rotate-180")}
                  />
                </Button>
              ) : null}
            </div>
            {showAdvanced && hasDriverFields ? (
              <div className="border-t border-border/50 pt-4">
                <SettingsGroup variant="plain">
                  <ProviderSettingsForm
                    definition={driverOption}
                    value={configDraft}
                    idPrefix={`connect-${driver}`}
                    variant="settings"
                    onChange={(next) => setConfigDraft(next ?? EMPTY_CONFIG_DRAFT)}
                    managed={
                      driverLocks && { keys: driverLocks.configKeys, reason: driverLocks.reason }
                    }
                    environmentId={environmentId}
                  />
                </SettingsGroup>
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ConnectOptionRow({
  icon,
  label,
  disabled,
  onClick,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
    >
      <span className="flex shrink-0 items-center justify-center">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function InlineProviderAuthStep({
  environmentId,
  environmentLabel,
  instanceId,
  provider,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider | undefined;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.providerAuthState({ environmentId, input: { instanceId } }),
    useMessages(),
  );
  const auth = query.data;
  const signedIn =
    provider?.auth.status === "authenticated" ||
    (provider?.auth.status === "unknown" && auth?.phase === "succeeded");
  const active =
    auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";
  const isDiscovering = !signedIn && !query.error && auth?.methods === undefined;
  const canAuthenticate = (auth?.methods?.length ?? 0) > 0;

  return (
    <div className="space-y-4">
      {provider && (canAuthenticate || signedIn || provider.driver === "antigravity") ? (
        <SettingsGroup variant="plain">
          <ProviderAuthenticationSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={{
              ...provider,
              setup: {
                ...provider.setup,
                canInstall: provider.setup?.canInstall ?? false,
                canAuthenticate: canAuthenticate || provider.setup?.canAuthenticate === true,
              },
            }}
            readOnly={false}
          />
        </SettingsGroup>
      ) : (
        <p className="text-sm text-muted-foreground">
          {isDiscovering
            ? gt("Discovering sign-in methods…")
            : (query.error ??
              auth?.message ??
              gt("No in-app sign-in available. You can finish setup anytime."))}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          variant={signedIn ? "default" : "outline"}
          disabled={active}
          onClick={onDone}
        >
          {signedIn ? gt("Done") : gt("Skip for now")}
        </Button>
      </div>
    </div>
  );
}
