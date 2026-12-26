import { useState, type FormEvent } from "react";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, CheckCircle2Icon, CopyIcon, ExternalLinkIcon } from "lucide-react";

import { ensureLocalApi } from "../../../localApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { NineRouterProviderIcon } from "./NineRouterProviderIcon";
import {
  nineRouterApi,
  type NineRouterCatalogProvider,
  type NineRouterConnection,
  type NineRouterOAuthSession,
} from "./nineRouterApi";

export type NineRouterPrimaryAuthMode = "oauth" | "cookie" | "none" | "apikey";

export function primaryAuthMode(provider: NineRouterCatalogProvider): NineRouterPrimaryAuthMode {
  if (provider.category === "webCookie" || provider.authModes.includes("cookie")) return "cookie";
  if (provider.hasOAuth || provider.authModes.includes("oauth")) return "oauth";
  if (provider.noAuth) return "none";
  return "apikey";
}

export function needsLocalBaseUrl(provider: NineRouterCatalogProvider): boolean {
  return provider.id === "ollama-local" || (provider.noAuth && provider.id !== "opencode");
}

export async function openExternalUrl(url: string): Promise<void> {
  try {
    const api = ensureLocalApi();
    if (api?.shell?.openExternal) {
      await api.shell.openExternal(url);
      return;
    }
  } catch {
    /* fallback to browser tab */
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function NineRouterConnectPanel({
  provider,
  existingConnection,
  initialMode,
  oauthSession,
  oauthStarting,
  oauthError,
  onRetryOAuth,
  onManualOAuthComplete,
  onCancelOAuth,
  onBack,
  onConnected,
}: {
  readonly provider: NineRouterCatalogProvider;
  readonly existingConnection: NineRouterConnection | null;
  readonly initialMode: NineRouterPrimaryAuthMode;
  readonly oauthSession: NineRouterOAuthSession | null;
  readonly oauthStarting: boolean;
  readonly oauthError: string | null;
  readonly onRetryOAuth: () => void;
  readonly onManualOAuthComplete: (input: string) => Promise<void>;
  readonly onCancelOAuth: () => void;
  readonly onBack: () => void;
  readonly onConnected: () => void;
}) {
  const gt = useGT();
  const [mode, setMode] = useState<NineRouterPrimaryAuthMode>(initialMode);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(() =>
    typeof existingConnection?.providerSpecificData?.baseUrl === "string"
      ? existingConnection.providerSpecificData.baseUrl
      : provider.id === "ollama-local"
        ? "http://127.0.0.1:11434"
        : (provider.defaultBaseUrl ?? ""),
  );
  const [region, setRegion] = useState(provider.defaultRegion ?? "");
  const [accountId, setAccountId] = useState("");
  const [azureEndpoint, setAzureEndpoint] = useState("");
  const [deployment, setDeployment] = useState("");
  const [awsProfile, setAwsProfile] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const hasLocalHostField = needsLocalBaseUrl(provider);
  const hasDualAuth =
    (provider.hasOAuth || provider.authModes.includes("oauth")) &&
    provider.authModes.includes("apikey");

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const providerSpecificData: Record<string, unknown> = {};
      if (
        baseUrl.trim() &&
        (hasLocalHostField || provider.id === "xiaomi-tokenplan" || provider.id === "llm7")
      ) {
        providerSpecificData.baseUrl = baseUrl.trim();
        if (provider.id === "ollama-local") {
          providerSpecificData.ollamaHost = baseUrl.trim();
        }
      }
      if (region.trim()) providerSpecificData.region = region.trim();
      if (accountId.trim()) providerSpecificData.accountId = accountId.trim();
      if (azureEndpoint.trim()) providerSpecificData.azureEndpoint = azureEndpoint.trim();
      if (deployment.trim()) providerSpecificData.deployment = deployment.trim();
      if (awsProfile.trim()) providerSpecificData.profile = awsProfile.trim();

      await nineRouterApi.createProvider({
        ...(existingConnection?.id ? { id: existingConnection.id } : {}),
        provider: provider.id,
        apiKey: provider.noAuth && mode === "none" ? "" : apiKey.trim(),
        name: existingConnection?.name ?? provider.name,
        allowOverwrite: true,
        ...(Object.keys(providerSpecificData).length > 0 ? { providerSpecificData } : {}),
      });
      toastManager.add({
        type: "success",
        title: gt("Connected {name}", { name: provider.name }),
      });
      onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!manualInput.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onManualOAuthComplete(manualInput.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWebLogin = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await nineRouterApi.webLogin({ provider: provider.id });
      toastManager.add({
        type: "success",
        title: gt("Connected {name}", { name: provider.name }),
      });
      onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const displayError = error ?? (mode === "oauth" ? oauthError : null);
  const urlToOpen = oauthSession?.verificationUrl || oauthSession?.authUrl || "";
  const canSubmitApiKey = Boolean(apiKey.trim() || awsProfile.trim() || provider.noAuth);

  return (
    <div className="space-y-5 p-5 sm:p-6">
      <Button
        type="button"
        size="xs"
        variant="ghost-muted"
        onClick={() => {
          onCancelOAuth();
          onBack();
        }}
      >
        <ArrowLeftIcon className="size-3.5" />
        <T>Back to providers</T>
      </Button>

      <div className="flex items-center gap-3">
        <NineRouterProviderIcon
          providerId={provider.id}
          name={provider.name}
          color={provider.color}
          textIcon={provider.textIcon}
          className="size-6 rounded-md text-3xs"
        />
        <h3 className="truncate text-base font-semibold text-foreground">{provider.name}</h3>
      </div>

      {mode === "oauth" ? (
        <div className="space-y-4">
          {!oauthError ? (
            <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <Spinner size="sm" />
              <span>
                {oauthStarting
                  ? gt("Opening browser…")
                  : gt("Waiting for sign-in in your browser…")}
              </span>
            </div>
          ) : null}

          {oauthSession?.userCode ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/40 px-3.5 py-2.5">
              <div>
                <div className="text-xs text-muted-foreground">{gt("Code")}</div>
                <div className="font-mono text-base font-semibold tracking-wider text-foreground">
                  {oauthSession.userCode}
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(oauthSession.userCode ?? "");
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1500);
                }}
              >
                {copiedCode ? (
                  <CheckCircle2Icon className="size-3.5" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                {copiedCode ? gt("Copied") : gt("Copy")}
              </Button>
            </div>
          ) : null}

          {displayError ? (
            <p role="alert" className="text-xs text-destructive">
              {displayError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {oauthError ? (
              <Button type="button" size="sm" onClick={onRetryOAuth}>
                {gt("Try again")}
              </Button>
            ) : urlToOpen ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void openExternalUrl(urlToOpen)}
              >
                <ExternalLinkIcon className="size-3.5" />
                {gt("Open browser again")}
              </Button>
            ) : null}
            {hasDualAuth ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  onCancelOAuth();
                  setError(null);
                  setMode("apikey");
                }}
              >
                {gt("Use API key")}
              </Button>
            ) : null}
          </div>

          {oauthSession?.supportsManualComplete ? (
            <form onSubmit={(e) => void handleManualSubmit(e)} className="flex gap-2 pt-1">
              <Input
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder={gt("Paste callback URL or code")}
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={busy || !manualInput.trim()}
              >
                {gt("Continue")}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {mode === "apikey" ? (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <Input
            type="password"
            autoFocus
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              provider.apiKeyOptionalWith ? gt("API key (optional with profile)") : gt("API key")
            }
          />
          {provider.id === "cloudflare-ai" ? (
            <Input
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              placeholder={gt("Cloudflare Account ID")}
            />
          ) : null}
          {provider.id === "azure" ? (
            <>
              <Input
                value={azureEndpoint}
                onChange={(e) => setAzureEndpoint(e.target.value)}
                placeholder="https://my-resource.openai.azure.com"
              />
              <Input
                value={deployment}
                onChange={(e) => setDeployment(e.target.value)}
                placeholder={gt("Deployment name")}
              />
            </>
          ) : null}
          {provider.apiKeyOptionalWith === "profile" ? (
            <Input
              value={awsProfile}
              onChange={(e) => setAwsProfile(e.target.value)}
              placeholder={gt("AWS profile (optional)")}
            />
          ) : null}
          {provider.regions && provider.regions.length > 0 ? (
            <Input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder={gt("Region")}
            />
          ) : null}
          {hasLocalHostField ? (
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
          ) : null}
          {displayError ? (
            <p role="alert" className="text-xs text-destructive">
              {displayError}
            </p>
          ) : null}
          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" size="sm" disabled={busy || !canSubmitApiKey}>
              {busy ? <Spinner size="sm" /> : null}
              {gt("Connect")}
            </Button>
          </div>
        </form>
      ) : null}

      {mode === "cookie" ? (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <Input
            type="password"
            autoFocus
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={gt("Session cookie")}
          />
          {displayError ? (
            <p role="alert" className="text-xs text-destructive">
              {displayError}
            </p>
          ) : null}
          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" size="sm" disabled={busy || !apiKey.trim()}>
              {busy ? <Spinner size="sm" /> : null}
              {gt("Connect")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void handleWebLogin()}
            >
              <ExternalLinkIcon className="size-3.5" />
              {gt("Open browser")}
            </Button>
          </div>
        </form>
      ) : null}

      {mode === "none" ? (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          {hasLocalHostField ? (
            <Input
              autoFocus
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
          ) : null}
          {displayError ? (
            <p role="alert" className="text-xs text-destructive">
              {displayError}
            </p>
          ) : null}
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Spinner size="sm" /> : null}
            {gt("Connect")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
