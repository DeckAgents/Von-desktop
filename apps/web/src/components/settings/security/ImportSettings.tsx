import { RegistryContext } from "@effect/atom-react";
import { runAtomCommand } from "@deckcode/client-runtime/state/runtime";
import { useContext, useEffect, useRef, useState } from "react";
import {
  IMPORT_SOURCE_LABELS,
  type ImportDetection,
  type ImportPreviewResult,
  type ImportResult,
  type ImportSourceId,
  type ImportThreadSelection,
} from "@deckcode/contracts";
import { FolderUpIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";

import { usePrimaryEnvironmentId } from "../../../state/environments";
import { importsPreview, importsScan, importsStart } from "../../../state/imports";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { SettingsPageContainer, SettingsSection } from "../layout/settingsLayout";

const SOURCES: ReadonlyArray<ImportSourceId> = [
  "claude-chat",
  "claude-cowork",
  "chatgpt",
  "antigravity",
  "opencode",
  "kilo-code",
  "grok-build",
];

interface SourceState {
  readonly detection?: ImportDetection | undefined;
  readonly preview?: ImportPreviewResult | undefined;
  readonly selected: ReadonlySet<string>;
  readonly result?: ImportResult | undefined;
  readonly error?: string | undefined;
  readonly busy: boolean;
  readonly pickedPath?: string | undefined;
}

const emptyState = (): SourceState => ({ selected: new Set(), busy: false });

const threadKey = (t: { externalId: string; externalProjectId?: string | undefined }) =>
  `${t.externalProjectId ?? ""}::${t.externalId}`;

function pickedFileName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function SourceRow({
  source,
  state,
  onPickFile,
  onPreview,
  onImportAll,
  onClosePreview,
  onToggleThread,
  onToggleAll,
  onStartImport,
}: {
  readonly source: ImportSourceId;
  readonly state: SourceState;
  readonly onPickFile: (path: string) => void;
  readonly onPreview: () => void;
  readonly onImportAll: () => void;
  readonly onClosePreview: () => void;
  readonly onToggleThread: (key: string, checked: boolean) => void;
  readonly onToggleAll: (selectAll: boolean) => void;
  readonly onStartImport: () => void;
}) {
  const gt = useGT();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const det = state.detection;
  const previewData = state.preview;
  const hasPickedFile = state.pickedPath !== undefined && state.pickedPath !== "";
  const isDetectedWithData = det?.availability === "auto" && !det.empty;
  const canPreview = det === undefined || isDetectedWithData || hasPickedFile;
  const canImportAll = isDetectedWithData || hasPickedFile;
  const allSelected =
    previewData !== undefined &&
    previewData.threads.length > 0 &&
    state.selected.size === previewData.threads.length;

  const statusText = (() => {
    if (state.result !== undefined) {
      const { importedCount, skippedCount, failedCount, createdProjectIds } = state.result;
      if (importedCount === 0 && skippedCount === 0 && failedCount === 0) {
        return gt("No importable conversations found");
      }
      const parts = [gt("Imported {count}", { count: importedCount })];
      if (createdProjectIds.length > 0) {
        parts.push(gt("{count} projects", { count: createdProjectIds.length }));
      }
      if (skippedCount > 0) {
        parts.push(gt("{count} skipped", { count: skippedCount }));
      }
      if (failedCount > 0) {
        parts.push(gt("{count} failed", { count: failedCount }));
      }
      return parts.join(" · ");
    }
    if (hasPickedFile && state.pickedPath !== undefined) {
      return pickedFileName(state.pickedPath);
    }
    if (det === undefined) {
      return gt("Not scanned");
    }
    if (det.availability === "auto") {
      if (det.empty) {
        return gt("No conversations found");
      }
      const location = det.location ?? gt("Local data found");
      return det.threadCount > 0
        ? `${gt("{count} conversations", { count: det.threadCount })} · ${location}`
        : location;
    }
    return source === "chatgpt" || source === "claude-chat"
      ? gt("No local export found, choose a ZIP")
      : gt("Not detected on this machine");
  })();

  return (
    <div className="px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              {IMPORT_SOURCE_LABELS[source]}
            </span>
            {state.result !== undefined && state.result.importedCount > 0 ? (
              <Badge size="sm" variant="success">
                <T>Imported</T>
              </Badge>
            ) : state.result !== undefined && state.result.failedCount > 0 ? (
              <Badge size="sm" variant="error">
                <T>Failed</T>
              </Badge>
            ) : det?.availability === "auto" ? (
              <Badge size="sm" variant="info">
                <T>Detected</T>
              </Badge>
            ) : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">{statusText}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.json"
            className="hidden"
            disabled={state.busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file === undefined) return;
              const path = (file as File & { path?: string }).path ?? "";
              if (path !== "") onPickFile(path);
              e.target.value = "";
            }}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={state.busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <FolderUpIcon />
            <span>
              <T>Choose file</T>
            </span>
          </Button>
          {canPreview ? (
            <Button size="xs" variant="outline" disabled={state.busy} onClick={onPreview}>
              {gt("Preview")}
            </Button>
          ) : null}
          {canImportAll ? (
            <Button size="xs" disabled={state.busy} onClick={onImportAll}>
              {state.busy ? gt("Importing…") : gt("Import all")}
            </Button>
          ) : null}
        </div>
      </div>

      {state.error !== undefined ? (
        <p className="mt-2 text-xs text-destructive">{state.error}</p>
      ) : null}

      {previewData !== undefined ? (
        <div className="mt-3 overflow-hidden rounded-lg border border-border/60 bg-background/60">
          <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              <T>
                <Var>{state.selected.size}</Var> of <Var>{previewData.threads.length}</Var>{" "}
                conversations selected
              </T>
              {previewData.projects.length > 0 ? (
                <span>
                  {" · "}
                  <T>
                    <Var>{previewData.projects.length}</Var> projects
                  </T>
                </span>
              ) : null}
            </span>
            <div className="flex items-center gap-1">
              {previewData.threads.length > 0 ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={state.busy}
                  onClick={() => onToggleAll(!allSelected)}
                >
                  {allSelected ? gt("Deselect all") : gt("Select all")}
                </Button>
              ) : null}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("Close preview")}
                disabled={state.busy}
                onClick={onClosePreview}
              >
                <XIcon />
              </Button>
            </div>
          </div>

          {previewData.threads.length === 0 ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">
              <T>No conversations found in this export.</T>
            </p>
          ) : (
            <ul className="max-h-60 divide-y divide-border/50 overflow-y-auto">
              {previewData.threads.map((t) => {
                const key = threadKey(t);
                const checked = state.selected.has(key);
                return (
                  <li key={key}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/30">
                      <Checkbox
                        checked={checked}
                        disabled={state.busy}
                        onCheckedChange={(next) => onToggleThread(key, Boolean(next))}
                      />
                      <span className="min-w-0 flex-1 truncate text-foreground">{t.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t.messageCount}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {previewData.threads.length > 0 ? (
            <div className="flex items-center justify-end gap-2 border-t border-border/50 bg-muted/20 px-3 py-2">
              <Button
                size="xs"
                disabled={state.busy || state.selected.size === 0}
                onClick={onStartImport}
              >
                {state.busy ? (
                  <T>Importing…</T>
                ) : (
                  <T>
                    Import <Var>{state.selected.size}</Var> selected
                  </T>
                )}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ImportSettings() {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const environmentId = usePrimaryEnvironmentId();
  const scan = useAtomCommand(importsScan, { reportFailure: false });
  const preview = useAtomCommand(importsPreview, { reportFailure: false });
  const start = useAtomCommand(importsStart, { reportFailure: false });

  const [states, setStates] = useState<Record<string, SourceState>>(() =>
    Object.fromEntries(SOURCES.map((s) => [s, emptyState()])),
  );
  const [scanning, setScanning] = useState(false);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- auto-detects local import sources when opening the page
  useEffect(() => {
    if (environmentId == null) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      importsScan,
      { environmentId, input: {} },
      { label: importsScan.label, reportFailure: false, reportDefect: true },
    ).then((res) => {
      if (cancelled) return;
      setScanning(false);
      if (res._tag !== "Success") return;
      const detections = res.value.detections;
      setStates((prev) => {
        const next = { ...prev };
        for (const d of detections) {
          next[d.source] = { ...(next[d.source] ?? emptyState()), detection: d };
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, registry]);

  if (environmentId == null) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to scan and import conversations.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  function patch(source: ImportSourceId, next: Partial<SourceState>) {
    setStates((prev) => ({ ...prev, [source]: { ...(prev[source] ?? emptyState()), ...next } }));
  }

  async function runScan() {
    if (environmentId == null) return;
    setScanning(true);
    const res = await scan({ environmentId, input: {} });
    setScanning(false);
    if (res._tag !== "Success") return;
    const detections = res.value.detections;
    setStates((prev) => {
      const next = { ...prev };
      for (const d of detections) {
        next[d.source] = { ...(next[d.source] ?? emptyState()), detection: d };
      }
      return next;
    });
  }

  async function runPreview(source: ImportSourceId, pickedPath?: string) {
    if (environmentId == null) return;
    patch(source, { busy: true, error: undefined, result: undefined });
    const path = pickedPath ?? states[source]?.pickedPath;
    const res = await preview({
      environmentId,
      input:
        path !== undefined
          ? { source, input: { kind: "path", path } }
          : { source, input: { kind: "detected" } },
    });
    if (res._tag === "Success") {
      const value = res.value;
      const selected = new Set(value.threads.map(threadKey));
      patch(source, { busy: false, preview: value, selected });
    } else {
      patch(source, {
        busy: false,
        error: gt("Could not read this source. Check it's installed or choose an export file."),
      });
    }
  }

  async function executeImport(source: ImportSourceId, selection?: ImportThreadSelection[]) {
    if (environmentId == null) return;
    const state = states[source];
    patch(source, { busy: true, error: undefined, result: undefined });
    const path = state?.pickedPath;
    const res = await start({
      environmentId,
      input: {
        source,
        input: path !== undefined ? { kind: "path", path } : { kind: "detected" },
        ...(selection !== undefined ? { selection } : {}),
      },
    });
    if (res._tag === "Success") {
      patch(source, { busy: false, result: res.value, preview: undefined });
    } else {
      patch(source, { busy: false, error: gt("Import failed. Nothing was changed.") });
    }
  }

  async function runStart(source: ImportSourceId) {
    const state = states[source];
    if (state?.preview === undefined) return;
    const selection: ImportThreadSelection[] = state.preview.threads
      .filter((t) => state.selected.has(threadKey(t)))
      .map((t) => ({
        externalId: t.externalId,
        ...(t.externalProjectId !== undefined ? { externalProjectId: t.externalProjectId } : {}),
      }));
    await executeImport(source, selection);
  }

  async function runImportAll(source: ImportSourceId) {
    await executeImport(source);
  }

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt("Import")}
        headerAction={
          <Button size="xs" variant="secondary" disabled={scanning} onClick={() => void runScan()}>
            <RefreshCwIcon className={scanning ? "animate-spin" : undefined} />
            <span>{scanning ? gt("Scanning…") : gt("Scan for local data")}</span>
          </Button>
        }
      >
        <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          <T>
            Bring projects and conversations from other tools. Nothing is read unless you preview or
            import.
          </T>
        </p>

        {SOURCES.map((source) => {
          const state = states[source] ?? emptyState();
          return (
            <SourceRow
              key={source}
              source={source}
              state={state}
              onPickFile={(path) => {
                patch(source, { pickedPath: path });
                void runPreview(source, path);
              }}
              onPreview={() => void runPreview(source)}
              onImportAll={() => void runImportAll(source)}
              onClosePreview={() => patch(source, { preview: undefined })}
              onToggleThread={(key, checked) => {
                const next = new Set(state.selected);
                if (checked) next.add(key);
                else next.delete(key);
                patch(source, { selected: next });
              }}
              onToggleAll={(selectAll) => {
                if (state.preview === undefined) return;
                const next = selectAll
                  ? new Set(state.preview.threads.map(threadKey))
                  : new Set<string>();
                patch(source, { selected: next });
              }}
              onStartImport={() => void runStart(source)}
            />
          );
        })}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
