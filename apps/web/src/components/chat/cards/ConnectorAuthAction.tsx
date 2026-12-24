import type { EnvironmentId } from "@deckcode/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, ExternalLinkIcon, PlugIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ensureLocalApi } from "../../../localApi";
import { customizeAtoms, unwrapCommandResult } from "../../../state/customize";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";

export interface ConnectorAuthPayload {
  readonly connectorId: string;
  readonly redirectUrl: string | null;
}

export function parseConnectorAuthPayload(rawOutput: unknown): ConnectorAuthPayload | null {
  let parsed: unknown = rawOutput;
  if (typeof rawOutput === "string") {
    try {
      parsed = JSON.parse(rawOutput);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (record.kind !== "needs_auth" || typeof record.connectorId !== "string") return null;
  return {
    connectorId: record.connectorId,
    redirectUrl: typeof record.redirectUrl === "string" ? record.redirectUrl : null,
  };
}

export function ConnectorAuthAction({
  environmentId,
  payload,
}: {
  readonly environmentId: EnvironmentId;
  readonly payload: ConnectorAuthPayload;
}) {
  const gt = useGT();
  const connectCmd = useAtomCommand(customizeAtoms.connectConnector, {
    label: "connect plugin from chat",
  });
  const pollCmd = useAtomCommand(customizeAtoms.pollConnector, {
    label: "poll plugin from chat",
  });

  const [state, setState] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- Clears OAuth polling timer on unmount.
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const startPolling = () => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    let attempts = 0;
    pollTimerRef.current = setInterval(() => {
      attempts += 1;
      void pollCmd({ environmentId, input: { connectorId: payload.connectorId } }).then((raw) => {
        const res = unwrapCommandResult(raw);
        if (res.ok && res.value.status === "connected") {
          setState("connected");
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        } else if (attempts >= 40) {
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          setState("idle");
        }
      });
    }, 2500);
  };

  const handleConnect = async () => {
    setErrorMessage(null);
    setState("connecting");
    let url = payload.redirectUrl;
    if (!url) {
      const res = unwrapCommandResult(
        await connectCmd({ environmentId, input: { connectorId: payload.connectorId } }),
      );
      if (!res.ok) {
        setState("error");
        setErrorMessage(res.message);
        return;
      }
      url = res.value.redirectUrl;
    }
    if (url) {
      try {
        await ensureLocalApi().shell.openExternal(url);
        startPolling();
      } catch (error) {
        setState("error");
        setErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }
  };

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-foreground">
        <PlugIcon className="size-3.5 text-muted-foreground" />
        <span>
          {state === "connected" ? (
            <T>Connected {payload.connectorId}. You can ask the agent to continue.</T>
          ) : (
            <T>Connect {payload.connectorId} to continue</T>
          )}
        </span>
      </div>
      {state === "connected" ? (
        <Button disabled size="xs" variant="secondary">
          <CheckIcon className="size-3" />
          <span>
            <T>Connected</T>
          </span>
        </Button>
      ) : (
        <Button
          aria-label={gt("Connect {name}", { name: payload.connectorId })}
          disabled={state === "connecting"}
          size="xs"
          onClick={handleConnect}
        >
          {state === "connecting" ? (
            <>
              <Spinner className="size-3" />
              <span>
                <T>Waiting for auth...</T>
              </span>
            </>
          ) : (
            <>
              <ExternalLinkIcon className="size-3" />
              <span>
                <T>Connect {payload.connectorId}</T>
              </span>
            </>
          )}
        </Button>
      )}
      {errorMessage ? <div className="w-full text-2xs text-destructive">{errorMessage}</div> : null}
    </div>
  );
}
