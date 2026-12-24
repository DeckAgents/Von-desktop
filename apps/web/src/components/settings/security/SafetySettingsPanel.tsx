import type { EnvironmentId } from "@deckcode/contracts";
import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { usePrimaryEnvironment } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { safetyClearRecords, safetySetSafeBox, safetyState } from "../../customize/safetyState";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../layout/settingsLayout";

export function SafetySettingsPanel() {
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentId: EnvironmentId | null =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;

  const query = useEnvironmentQuery(
    environmentId ? safetyState({ environmentId, input: {} }) : null,
    messages,
  );
  const setSafeBoxCmd = useAtomCommand(safetySetSafeBox, "Update Safe box");
  const clearCmd = useAtomCommand(safetyClearRecords, "Clear safety record");

  const [busy, setBusy] = useState(false);

  if (!environmentId) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to view safety settings and records.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  const safeBoxEnabled = query.data?.safeBoxEnabled ?? false;
  const records = query.data?.records ?? [];

  const handleToggleSafeBox = async (checked: boolean) => {
    setBusy(true);
    try {
      await setSafeBoxCmd({ environmentId, input: { enabled: checked } });
      query.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    try {
      await clearCmd({ environmentId, input: {} });
      query.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt("Safe box")}>
        <SettingsRow
          title={gt("Safe box (approval-gated execution)")}
          description={gt(
            "Restricts skill actions by requiring explicit approval before each script run. Full OS-level filesystem and network isolation is behind an experimental flag.",
          )}
          control={
            <Switch
              checked={safeBoxEnabled}
              disabled={busy || query.isPending}
              aria-label={gt("Safe box")}
              onCheckedChange={(checked) => void handleToggleSafeBox(checked)}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title={gt("Local safety record")}
        headerAction={
          records.length > 0 ? (
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => void handleClear()}
            >
              <T>Clear record</T>
            </Button>
          ) : null
        }
      >
        {query.isPending ? (
          <p className="px-3 py-4 text-sm text-muted-foreground sm:px-4">
            <T>Loading safety record…</T>
          </p>
        ) : query.error ? (
          <p className="px-3 py-3 text-xs text-destructive sm:px-4">{query.error}</p>
        ) : records.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground sm:px-4">
            <T>No skill runs, file writes, network attempts, or approvals recorded yet.</T>
          </p>
        ) : (
          <div className="divide-y divide-border/50">
            {records.map((entry) => (
              <div
                key={entry.entryId}
                className="flex flex-col gap-0.5 px-3 py-2.5 text-xs sm:px-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {entry.skillName} · {entry.kind}
                  </span>
                  <span className="text-muted-foreground">{entry.result}</span>
                </div>
                <p className="text-muted-foreground">{entry.detail}</p>
                <p className="text-2xs text-muted-foreground">
                  {entry.createdAt}
                  {entry.projectTitle ? ` · ${entry.projectTitle}` : ""}
                  {entry.threadId ? ` · ${entry.threadId}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
