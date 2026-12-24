import type { EnvironmentId, SearchProviderKind } from "@deckcode/contracts";
import { useState } from "react";
import { T, msg, useGT, useMessages } from "gt-react";

import { m } from "../../../i18n/messages";
import { usePrimaryEnvironment } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  researchSearchConfig,
  researchSetSearchConfig,
  researchTestSearchProvider,
} from "../../research/researchState";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { SettingsPageContainer, SettingsSection } from "../layout/settingsLayout";

const SEARCH_PROVIDERS: ReadonlyArray<{
  readonly id: SearchProviderKind;
  readonly label: string;
  readonly description: string;
  readonly needsKey: boolean;
  readonly needsEndpoint?: boolean;
}> = [
  {
    id: "tavily",
    label: msg("Tavily"),
    description: msg("AI-optimized search returning clean snippets and page content."),
    needsKey: true,
  },
  {
    id: "brave",
    label: msg("Brave"),
    description: msg("Independent web index with fast privacy-focused search results."),
    needsKey: true,
  },
  {
    id: "exa",
    label: msg("Exa"),
    description: msg("Neural semantic search built for technical docs and papers."),
    needsKey: true,
  },
  {
    id: "searxng",
    label: msg("SearXNG"),
    description: msg("Self-hosted meta-search engine with no external API key required."),
    needsKey: false,
    needsEndpoint: true,
  },
  {
    id: "provider",
    label: msg("Provider's own"),
    description: msg("Use the active model provider's built-in web search when supported."),
    needsKey: false,
  },
];

export function SearchProviderSettings() {
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentId: EnvironmentId | null =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;

  const configQuery = useEnvironmentQuery(
    environmentId ? researchSearchConfig({ environmentId, input: {} }) : null,
    messages,
  );
  const saveCmd = useAtomCommand(researchSetSearchConfig, "Save search provider");
  const testCmd = useAtomCommand(researchTestSearchProvider, "Test search provider");

  const [selectedProvider, setSelectedProvider] = useState<SearchProviderKind | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [endpointInput, setEndpointInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  if (!environmentId) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to configure search providers.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  const activeProvider = selectedProvider ?? configQuery.data?.provider ?? null;
  const activeMeta = SEARCH_PROVIDERS.find((p) => p.id === activeProvider) ?? null;
  const effectiveEndpoint = endpointInput || configQuery.data?.endpoint || "";

  const handleSave = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      await saveCmd({
        environmentId,
        input: {
          provider: activeProvider,
          ...(apiKeyInput.trim().length > 0 ? { apiKey: apiKeyInput.trim() } : {}),
          ...(effectiveEndpoint.trim().length > 0 ? { endpoint: effectiveEndpoint.trim() } : {}),
        },
      });
      setApiKeyInput("");
      configQuery.refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!activeProvider) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testCmd({
        environmentId,
        input: {
          provider: activeProvider,
          ...(apiKeyInput.trim().length > 0 ? { apiKey: apiKeyInput.trim() } : {}),
          ...(effectiveEndpoint.trim().length > 0 ? { endpoint: effectiveEndpoint.trim() } : {}),
        },
      });
      if (res._tag === "Success") {
        setTestResult(res.value);
      } else {
        setTestResult({ ok: false, message: gt("Failed to test search provider.") });
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt("Search provider")}>
        <div className="space-y-4 p-3 sm:p-4">
          <div className="space-y-2">
            {SEARCH_PROVIDERS.map((provider) => {
              const isSelected = activeProvider === provider.id;
              return (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => {
                    setSelectedProvider(provider.id);
                    setTestResult(null);
                  }}
                  className={`flex w-full items-start justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors ${
                    isSelected
                      ? "border-primary bg-accent/40"
                      : "border-border/60 hover:bg-accent/30"
                  }`}
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-foreground">{m(provider.label)}</p>
                    <p className="text-xs text-muted-foreground">{m(provider.description)}</p>
                  </div>
                  {isSelected ? (
                    <span className="shrink-0 text-xs font-medium text-primary">
                      <T>Selected</T>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {activeMeta?.needsKey ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {configQuery.data?.hasKey
                  ? gt("API key (saved: enter new key to replace)")
                  : gt("API key")}
              </span>
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(event) => setApiKeyInput(event.target.value)}
                placeholder={configQuery.data?.hasKey ? "••••••••••••" : gt("Enter API key")}
                autoComplete="off"
              />
            </label>
          ) : null}

          {activeMeta?.needsEndpoint ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {gt("SearXNG endpoint URL")}
              </span>
              <Input
                value={effectiveEndpoint}
                onChange={(event) => setEndpointInput(event.target.value)}
                placeholder="https://search.example.com"
              />
            </label>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="default" disabled={saving} onClick={() => void handleSave()}>
              <T>Save</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={testing || !activeProvider}
              onClick={() => void handleTest()}
            >
              <T>Test</T>
            </Button>
            {testResult ? (
              <span className={`text-xs ${testResult.ok ? "text-foreground" : "text-destructive"}`}>
                {testResult.message}
              </span>
            ) : null}
          </div>
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
