import type { VonIntegrationInfo, VonIntegrationOAuthAttempt } from "@deckcode/client-runtime/von";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import {
  cancelVonIntegrationOAuth,
  completeVonIntegrationOAuth,
  connectVonIntegrationKey,
  disconnectVonCredential,
  getVonIntegrationOAuthStatus,
  listVonIntegrations,
  startVonIntegrationOAuth,
  useVonChatRuntime,
} from "~/von/useVonChatRuntime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";

interface ActiveOAuthFlow {
  readonly integrationID: string;
  readonly methodID: string;
  readonly attempt: VonIntegrationOAuthAttempt;
}

/**
 * Displays and manages AI provider connections directly through Von CLI's
 * `/api/integration` endpoints so Desktop delegates all sign-in and credential
 * storage solely to Von CLI.
 */
export function VonCliIntegrationsSection() {
  const gt = useGT();
  const vonRuntime = useVonChatRuntime();
  const isReady = vonRuntime.hostState.status === "ready";
  const [integrations, setIntegrations] = useState<ReadonlyArray<VonIntegrationInfo>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [codeDraft, setCodeDraft] = useState("");
  const [activeOAuth, setActiveOAuth] = useState<ActiveOAuthFlow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = async () => {
    if (!isReady) return;
    setLoading(true);
    setError(null);
    try {
      const list = await listVonIntegrations();
      setIntegrations(list);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Failed to load Von CLI providers."));
    } finally {
      setLoading(false);
    }
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- loads live provider list from external Von CLI daemon when connected
  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    void listVonIntegrations()
      .then((list) => {
        if (!cancelled) {
          setIntegrations(list);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(
            cause instanceof Error ? cause.message : gt("Failed to load Von CLI providers."),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isReady, gt]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- polls external Von CLI OAuth status timer while browser sign-in is active
  useEffect(() => {
    if (!activeOAuth || activeOAuth.attempt.mode !== "auto") return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const status = await getVonIntegrationOAuthStatus(
          activeOAuth.integrationID,
          activeOAuth.attempt.attemptID,
        );
        if (cancelled) return;
        if (status.status === "complete") {
          setActiveOAuth(null);
          const list = await listVonIntegrations();
          if (!cancelled) setIntegrations(list);
        } else if (status.status === "failed") {
          setError(status.message);
          setActiveOAuth(null);
        } else if (status.status === "expired") {
          setError(gt("Sign-in link expired. Please try again."));
          setActiveOAuth(null);
        }
      } catch {
        // Keep polling transiently.
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeOAuth, gt]);

  const handleStartOAuth = async (integrationID: string, methodID: string) => {
    setBusyId(`${integrationID}:${methodID}`);
    setError(null);
    try {
      const attempt = await startVonIntegrationOAuth(integrationID, { methodID });
      setCodeDraft("");
      setActiveOAuth({ integrationID, methodID, attempt });
      if (attempt.url) {
        window.open(attempt.url, "_blank", "noopener,noreferrer");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Could not start sign-in."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteOAuth = async () => {
    if (!activeOAuth) return;
    const trimmed = codeDraft.trim();
    if (!trimmed) return;
    setBusyId(activeOAuth.integrationID);
    setError(null);
    try {
      await completeVonIntegrationOAuth(
        activeOAuth.integrationID,
        activeOAuth.attempt.attemptID,
        trimmed,
      );
      setActiveOAuth(null);
      setCodeDraft("");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Could not complete sign-in."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelOAuth = async () => {
    if (!activeOAuth) return;
    const flow = activeOAuth;
    setActiveOAuth(null);
    setCodeDraft("");
    await cancelVonIntegrationOAuth(flow.integrationID, flow.attempt.attemptID).catch(
      () => undefined,
    );
  };

  const handleConnectKey = async (integrationID: string) => {
    const value = (keyDrafts[integrationID] ?? "").trim();
    if (!value) return;
    setBusyId(integrationID);
    setError(null);
    try {
      await connectVonIntegrationKey(integrationID, { key: value });
      setKeyDrafts((prev) => ({ ...prev, [integrationID]: "" }));
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Could not save API key."));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (credentialID: string) => {
    setBusyId(credentialID);
    setError(null);
    try {
      await disconnectVonCredential(credentialID);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Could not disconnect provider."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SettingsGroup>
      <SettingsRow
        title={gt("Von CLI providers")}
        description={
          isReady
            ? gt("Sign in and manage all AI providers through the connected Von CLI service.")
            : gt("Connect to Von CLI to manage providers and sign-in.")
        }
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={!isReady || loading}
            onClick={() => void reload()}
          >
            {loading ? <T>Refreshing...</T> : <T>Refresh</T>}
          </Button>
        }
      />
      {error ? <SettingsRow title={gt("Sign-in error")} description={error} /> : null}
      {activeOAuth ? (
        <SettingsRow
          title={gt("Finish signing in ({provider})", { provider: activeOAuth.integrationID })}
          description={activeOAuth.attempt.instructions}
          control={
            <div className="flex flex-wrap items-center gap-2">
              {activeOAuth.attempt.url ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    window.open(activeOAuth.attempt.url, "_blank", "noopener,noreferrer")
                  }
                >
                  <T>Open link</T>
                </Button>
              ) : null}
              {activeOAuth.attempt.mode === "code" || activeOAuth.attempt.paste ? (
                <>
                  <Input
                    className="h-7 w-48"
                    placeholder={gt("Paste code")}
                    value={codeDraft}
                    onChange={(event) => setCodeDraft(event.target.value)}
                  />
                  <Button
                    size="xs"
                    disabled={busyId === activeOAuth.integrationID || !codeDraft.trim()}
                    onClick={() => void handleCompleteOAuth()}
                  >
                    <T>Submit code</T>
                  </Button>
                </>
              ) : null}
              <Button size="xs" variant="ghost-muted" onClick={() => void handleCancelOAuth()}>
                <T>Cancel</T>
              </Button>
            </div>
          }
        />
      ) : null}
      {integrations.map((integration) => {
        const connected = integration.connections.length > 0;
        const oauthMethods = integration.methods.filter(
          (method): method is Extract<typeof method, { type: "oauth" }> => method.type === "oauth",
        );
        const keyMethod = integration.methods.find((method) => method.type === "key");
        const firstCredentialId = integration.connections.find(
          (connection) => typeof connection.id === "string",
        )?.id;
        return (
          <SettingsRow
            key={integration.id}
            title={
              <span className="flex items-center gap-2">
                <span>{integration.name}</span>
                <Badge variant={connected ? "secondary" : "outline"}>
                  {connected ? <T>Connected</T> : <T>Not connected</T>}
                </Badge>
              </span>
            }
            description={integration.id}
            control={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {oauthMethods.map((method) => (
                  <Button
                    key={method.id}
                    size="xs"
                    variant="outline"
                    disabled={busyId === `${integration.id}:${method.id}`}
                    onClick={() => void handleStartOAuth(integration.id, method.id)}
                  >
                    {method.label}
                  </Button>
                ))}
                {keyMethod ? (
                  <div className="flex items-center gap-1">
                    <Input
                      type="password"
                      className="h-7 w-40"
                      placeholder={gt("API key")}
                      value={keyDrafts[integration.id] ?? ""}
                      onChange={(event) =>
                        setKeyDrafts((prev) => ({
                          ...prev,
                          [integration.id]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={
                        busyId === integration.id || !(keyDrafts[integration.id] ?? "").trim()
                      }
                      onClick={() => void handleConnectKey(integration.id)}
                    >
                      <T>Save</T>
                    </Button>
                  </div>
                ) : null}
                {typeof firstCredentialId === "string" ? (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={busyId === firstCredentialId}
                    onClick={() => void handleDisconnect(firstCredentialId)}
                  >
                    <T>Disconnect</T>
                  </Button>
                ) : null}
              </div>
            }
          />
        );
      })}
    </SettingsGroup>
  );
}
