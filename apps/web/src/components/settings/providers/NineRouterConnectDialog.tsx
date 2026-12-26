import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { CopyIcon, ExternalLinkIcon, AlertTriangleIcon, CheckCircle2Icon } from "lucide-react";

import { ensureLocalApi } from "../../../localApi";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { toastManager } from "../../ui/toast";
import {
  nineRouterApi,
  type NineRouterCatalogProvider,
  type NineRouterConnection,
  type NineRouterOAuthSession,
} from "./nineRouterApi";

async function openExternalUrl(url: string): Promise<void> {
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

export function NineRouterConnectDialog({
  open,
  provider,
  existingConnection,
  onClose,
  onConnected,
}: {
  readonly open: boolean;
  readonly provider: NineRouterCatalogProvider | null;
  readonly existingConnection: NineRouterConnection | null;
  readonly onClose: () => void;
  readonly onConnected: () => void;
}) {
  const gt = useGT();
  const initialMode = provider?.authModes.includes("oauth")
    ? "oauth"
    : provider?.authModes.includes("cookie")
      ? "cookie"
      : provider?.noAuth
        ? "none"
        : "apikey";
  const [authMode, setAuthMode] = useState<string>(initialMode);
  const [apiKey, setApiKey] = useState("");
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [region, setRegion] = useState("");
  const [accountId, setAccountId] = useState("");
  const [azureEndpoint, setAzureEndpoint] = useState("");
  const [deployment, setDeployment] = useState("");
  const [awsProfile, setAwsProfile] = useState("");
  const [idcStartUrl, setIdcStartUrl] = useState("");
  const [idcRegion, setIdcRegion] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oauthSession, setOauthSession] = useState<NineRouterOAuthSession | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSessionRef = useRef<{ provider: string; sessionId: string } | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- resets transient dialog fields for selected provider on open
  useEffect(() => {
    if (!open || !provider) return;
    const mode = provider.authModes.includes("oauth")
      ? "oauth"
      : provider.authModes.includes("cookie")
        ? "cookie"
        : provider.noAuth
          ? "none"
          : "apikey";
    // Reset transient fields when opening dialog for a provider.
    // oxlint-disable-next-line react/set-state-in-effect -- resets dialog fields on open
    setAuthMode(mode);
    setApiKey("");
    setLabel(existingConnection?.name ?? provider.name);
    setBaseUrl(
      typeof existingConnection?.providerSpecificData?.baseUrl === "string"
        ? existingConnection.providerSpecificData.baseUrl
        : provider.id === "ollama-local"
          ? "http://127.0.0.1:11434"
          : (provider.defaultBaseUrl ?? ""),
    );
    setRegion(provider.defaultRegion ?? "");
    setAccountId("");
    setAzureEndpoint("");
    setDeployment("");
    setAwsProfile("");
    setIdcStartUrl("");
    setIdcRegion("");
    setManualInput("");
    setBusy(false);
    setError(null);
    setOauthSession(null);
    setCopiedCode(false);
  }, [open, provider, existingConnection]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearTimeout(pollRef.current);
      pollRef.current = null;
    }
  };

  const cancelActiveOAuth = async () => {
    stopPolling();
    const active = activeSessionRef.current;
    activeSessionRef.current = null;
    if (active) {
      await nineRouterApi.cancelOAuth(active.provider, active.sessionId).catch(() => {});
    }
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- cancels active OAuth polling session when dialog closes
  useEffect(() => {
    if (!open) {
      // Cancel any in-flight OAuth session when the dialog closes.
      void cancelActiveOAuth();
    }
    return () => {
      stopPolling();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only run on open transition
  }, [open]);

  if (!provider) return null;

  const isLocalHostField =
    provider.id === "ollama-local" || (provider.noAuth && provider.id !== "opencode");

  const startPollingOAuth = (providerId: string, sessionId: string) => {
    stopPolling();
    const tick = async () => {
      try {
        const status = await nineRouterApi.getOAuthStatus(providerId, sessionId);
        setOauthSession(status);
        if (status.status === "done") {
          activeSessionRef.current = null;
          toastManager.add({
            type: "success",
            title: gt("Connected {name}", { name: provider.name }),
          });
          onConnected();
          onClose();
          return;
        }
        if (status.status === "error" || status.status === "cancelled") {
          activeSessionRef.current = null;
          setError(status.error ?? gt("Sign-in did not complete."));
          return;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return;
      }
      pollRef.current = setTimeout(tick, 1500);
    };
    pollRef.current = setTimeout(tick, 1500);
  };

  const handleStartOAuth = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await nineRouterApi.startOAuth(provider.id, {
        ...(existingConnection?.id ? { reconnectConnectionId: existingConnection.id } : {}),
        ...(provider.id === "kiro" && idcStartUrl.trim()
          ? {
              idcConfig: {
                startUrl: idcStartUrl.trim(),
                ...(idcRegion.trim() ? { region: idcRegion.trim() } : {}),
              },
            }
          : {}),
      });
      setOauthSession(session);
      activeSessionRef.current = { provider: provider.id, sessionId: session.sessionId };
      const urlToOpen = session.verificationUrl || session.authUrl;
      if (urlToOpen) {
        await openExternalUrl(urlToOpen);
      }
      startPollingOAuth(provider.id, session.sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleManualOAuthSubmit = async () => {
    if (!manualInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await nineRouterApi.completeOAuth(provider.id, {
        ...(oauthSession?.sessionId ? { sessionId: oauthSession.sessionId } : {}),
        input: manualInput.trim(),
      });
      if (res.status === "done") {
        stopPolling();
        activeSessionRef.current = null;
        toastManager.add({
          type: "success",
          title: gt("Connected {name}", { name: provider.name }),
        });
        onConnected();
        onClose();
      } else {
        setError(res.error ?? gt("Authorization could not be completed."));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApiKeyOrNoAuth = async () => {
    setBusy(true);
    setError(null);
    try {
      const providerSpecificData: Record<string, unknown> = {};
      if (
        baseUrl.trim() &&
        (isLocalHostField || provider.id === "xiaomi-tokenplan" || provider.id === "llm7")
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
        apiKey: provider.noAuth ? "" : apiKey.trim(),
        name: label.trim() || provider.name,
        allowOverwrite: true,
        ...(Object.keys(providerSpecificData).length > 0 ? { providerSpecificData } : {}),
      });
      toastManager.add({
        type: "success",
        title: gt("Connected {name}", { name: provider.name }),
      });
      onConnected();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async () => {
    setBusy(true);
    setError(null);
    try {
      const providerSpecificData: Record<string, unknown> = {};
      if (baseUrl.trim()) providerSpecificData.baseUrl = baseUrl.trim();
      if (accountId.trim()) providerSpecificData.accountId = accountId.trim();
      if (azureEndpoint.trim()) providerSpecificData.azureEndpoint = azureEndpoint.trim();
      if (deployment.trim()) providerSpecificData.deployment = deployment.trim();
      if (awsProfile.trim()) providerSpecificData.profile = awsProfile.trim();
      const res = await nineRouterApi.validateProvider({
        provider: provider.id,
        apiKey: apiKey.trim(),
        ...(Object.keys(providerSpecificData).length > 0 ? { providerSpecificData } : {}),
      });
      if (res.valid) {
        toastManager.add({ type: "success", title: gt("Credentials validated") });
      } else {
        setError(res.error ?? gt("Credentials were rejected by the provider."));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWebLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      await nineRouterApi.webLogin({ provider: provider.id });
      toastManager.add({
        type: "success",
        title: gt("Connected {name}", { name: provider.name }),
      });
      onConnected();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const hasDualAuth = provider.authModes.includes("oauth") && provider.authModes.includes("apikey");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          void cancelActiveOAuth();
          onClose();
        }
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existingConnection
              ? gt("Reconnect {name}", { name: provider.name })
              : gt("Connect {name}", { name: provider.name })}
          </DialogTitle>
          {provider.description ? (
            <DialogDescription>{provider.description}</DialogDescription>
          ) : null}
        </DialogHeader>

        <div className="space-y-4 py-2">
          {provider.riskNotice ? (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning-foreground">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
              <span>{provider.riskNotice}</span>
            </div>
          ) : null}

          {hasDualAuth ? (
            <ToggleGroup
              variant="segmented"
              value={[authMode]}
              onValueChange={(next) => {
                if (next[0]) setAuthMode(next[0]);
              }}
            >
              <Toggle value="oauth">{gt("Sign in with browser")}</Toggle>
              <Toggle value="apikey">{gt("API key")}</Toggle>
            </ToggleGroup>
          ) : null}

          {authMode === "oauth" ? (
            <div className="space-y-3">
              {!oauthSession ? (
                <>
                  {provider.id === "kiro" ? (
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <Label>{gt("IAM Identity Center start URL (optional)")}</Label>
                        <Input
                          value={idcStartUrl}
                          onChange={(e) => setIdcStartUrl(e.target.value)}
                          placeholder="https://my-org.awsapps.com/start"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>{gt("AWS Region (optional)")}</Label>
                        <Input
                          value={idcRegion}
                          onChange={(e) => setIdcRegion(e.target.value)}
                          placeholder="us-east-1"
                        />
                      </div>
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {provider.authHint ??
                      gt("Clicking Sign in opens your browser to authorize this provider.")}
                  </p>
                  <Button disabled={busy} onClick={() => void handleStartOAuth()}>
                    {busy ? (
                      <Spinner className="mr-2 size-4" />
                    ) : (
                      <ExternalLinkIcon className="mr-2 size-4" />
                    )}
                    {gt("Sign in with browser")}
                  </Button>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 rounded-md border bg-muted/40 p-3 text-sm">
                    <Spinner className="size-4 shrink-0" />
                    <span>{gt("Waiting for browser authorization...")}</span>
                  </div>
                  {oauthSession.userCode ? (
                    <div className="flex items-center justify-between rounded-md border bg-muted/40 p-3">
                      <div>
                        <div className="text-xs text-muted-foreground">{gt("Enter this code")}</div>
                        <div className="font-mono text-lg font-semibold tracking-wider">
                          {oauthSession.userCode}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void navigator.clipboard?.writeText(oauthSession.userCode ?? "");
                          setCopiedCode(true);
                          setTimeout(() => setCopiedCode(false), 1500);
                        }}
                      >
                        {copiedCode ? (
                          <CheckCircle2Icon className="mr-1.5 size-3.5" />
                        ) : (
                          <CopyIcon className="mr-1.5 size-3.5" />
                        )}
                        {copiedCode ? gt("Copied") : gt("Copy")}
                      </Button>
                    </div>
                  ) : null}
                  {oauthSession.verificationUrl || oauthSession.authUrl ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void openExternalUrl(
                          oauthSession.verificationUrl || oauthSession.authUrl || "",
                        )
                      }
                    >
                      <ExternalLinkIcon className="mr-1.5 size-3.5" />
                      {gt("Re-open browser link")}
                    </Button>
                  ) : null}
                  {oauthSession.supportsManualComplete ? (
                    <div className="space-y-2 border-t pt-3">
                      <Label>{gt("Or paste the callback URL / authorization code manually")}</Label>
                      <div className="flex gap-2">
                        <Input
                          value={manualInput}
                          onChange={(e) => setManualInput(e.target.value)}
                          placeholder="http://localhost/.../callback?code=..."
                        />
                        <Button
                          variant="outline"
                          disabled={busy || !manualInput.trim()}
                          onClick={() => void handleManualOAuthSubmit()}
                        >
                          {gt("Complete")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}

          {authMode === "apikey" ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>{gt("API key")}</Label>
                <Input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    provider.apiKeyOptionalWith ? gt("Optional when profile is set") : "sk-..."
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>{gt("Display name")}</Label>
                <Input value={label} onChange={(e) => setLabel(e.target.value)} />
              </div>
              {provider.id === "cloudflare-ai" ? (
                <div className="space-y-1">
                  <Label>{gt("Cloudflare Account ID")}</Label>
                  <Input value={accountId} onChange={(e) => setAccountId(e.target.value)} />
                </div>
              ) : null}
              {provider.id === "azure" ? (
                <>
                  <div className="space-y-1">
                    <Label>{gt("Azure endpoint")}</Label>
                    <Input
                      value={azureEndpoint}
                      onChange={(e) => setAzureEndpoint(e.target.value)}
                      placeholder="https://my-resource.openai.azure.com"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>{gt("Deployment name")}</Label>
                    <Input value={deployment} onChange={(e) => setDeployment(e.target.value)} />
                  </div>
                </>
              ) : null}
              {provider.apiKeyOptionalWith === "profile" ? (
                <div className="space-y-1">
                  <Label>{gt("AWS profile (optional)")}</Label>
                  <Input value={awsProfile} onChange={(e) => setAwsProfile(e.target.value)} />
                </div>
              ) : null}
              {provider.regions && provider.regions.length > 0 ? (
                <div className="space-y-1">
                  <Label>{gt("Region")}</Label>
                  <Input
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder={provider.regions.join(", ")}
                  />
                </div>
              ) : null}
              {isLocalHostField ? (
                <div className="space-y-1">
                  <Label>{gt("Base URL")}</Label>
                  <Input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {authMode === "cookie" ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>{gt("Session cookie")}</Label>
                <Input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={provider.authHint ?? gt("Paste session cookie value")}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void handleWebLogin()}
              >
                {gt("Launch browser login helper")}
              </Button>
            </div>
          ) : null}

          {authMode === "none" ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {provider.id === "opencode"
                  ? gt(
                      "OpenCode Free needs no API key or sign-in. Models are discovered dynamically after connecting.",
                    )
                  : gt("This provider requires no API key.")}
              </p>
              {isLocalHostField ? (
                <div className="space-y-1">
                  <Label>{gt("Base URL")}</Label>
                  <Input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              void cancelActiveOAuth();
              onClose();
            }}
          >
            {gt("Cancel")}
          </Button>
          {authMode === "apikey" ? (
            <>
              <Button
                variant="outline"
                disabled={busy || (!apiKey.trim() && !awsProfile.trim())}
                onClick={() => void handleValidate()}
              >
                {gt("Test")}
              </Button>
              <Button
                disabled={busy || (!apiKey.trim() && !awsProfile.trim() && !provider.noAuth)}
                onClick={() => void handleSaveApiKeyOrNoAuth()}
              >
                {busy ? <Spinner className="mr-2 size-4" /> : null}
                {gt("Save")}
              </Button>
            </>
          ) : null}
          {authMode === "cookie" ? (
            <Button
              disabled={busy || !apiKey.trim()}
              onClick={() => void handleSaveApiKeyOrNoAuth()}
            >
              {busy ? <Spinner className="mr-2 size-4" /> : null}
              {gt("Save")}
            </Button>
          ) : null}
          {authMode === "none" ? (
            <Button disabled={busy} onClick={() => void handleSaveApiKeyOrNoAuth()}>
              {busy ? <Spinner className="mr-2 size-4" /> : null}
              {gt("Connect")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
