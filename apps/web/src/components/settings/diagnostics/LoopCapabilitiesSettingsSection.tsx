import { useState } from "react";
import type { LoopMcpServerConfig } from "@von/contracts";
import { useGT } from "gt-react";
import { PlusIcon, Trash2Icon } from "lucide-react";

import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";
import { SettingsGroup } from "../layout/SettingsGroup";
import { SettingsRow, SettingsSection } from "../layout/settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "../layout/useScopedSettings";

export function LoopCapabilitiesSettingsSection() {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const caps = settings.loopCapabilities;
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"stdio" | "sse" | "http">("stdio");
  const [target, setTarget] = useState("");
  const [argsText, setArgsText] = useState("");

  if (!settings.nativeAiLoopEnabled) return null;

  const mcpServers = caps.mcpServers ?? [];

  const handleAddServer = () => {
    const cleanName = name.trim();
    const cleanTarget = target.trim();
    if (!cleanName || !cleanTarget) return;
    const id =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || `mcp-${mcpServers.length + 1}`;
    const args = argsText.trim() ? argsText.split(/\s+/).filter(Boolean) : undefined;
    const entry: LoopMcpServerConfig =
      transport === "stdio"
        ? {
            id,
            name: cleanName,
            type: "stdio",
            enabled: true,
            command: cleanTarget,
            ...(args ? { args } : {}),
          }
        : {
            id,
            name: cleanName,
            type: transport,
            enabled: true,
            url: cleanTarget,
          };
    updateSettings({
      loopCapabilities: {
        mcpServers: [...mcpServers.filter((s) => s.id !== id), entry],
      },
    });
    setName("");
    setTarget("");
    setArgsText("");
  };

  const handleToggleServer = (id: string, enabled: boolean) => {
    updateSettings({
      loopCapabilities: {
        mcpServers: mcpServers.map((s) => (s.id === id ? { ...s, enabled } : s)),
      },
    });
  };

  const handleRemoveServer = (id: string) => {
    updateSettings({
      loopCapabilities: {
        mcpServers: mcpServers.filter((s) => s.id !== id),
      },
    });
  };

  return (
    <SettingsSection id="ai-loop-capabilities" title={gt("Built-in AI loop")}>
      <SettingsRow
        serverScoped
        title={gt("Auto-format written files")}
        description={gt(
          "Run matching project formatters (Prettier, Biome, gofmt, rustfmt, ruff) after write/edit/patch.",
        )}
        control={
          <Switch
            checked={caps.formattersEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ loopCapabilities: { formattersEnabled: Boolean(checked) } })
            }
            aria-label={gt("Auto-format written files")}
          />
        }
      />
      <SettingsRow
        serverScoped
        title={gt("Automatic compaction")}
        description={gt(
          "Summarize older turns using the active router model before hitting the context window.",
        )}
        control={
          <Switch
            checked={caps.compactionEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ loopCapabilities: { compactionEnabled: Boolean(checked) } })
            }
            aria-label={gt("Automatic compaction")}
          />
        }
      />
      <SettingsRow
        serverScoped
        title={gt("Max subagent depth")}
        description={gt("Maximum nesting depth for child subagents spawned by the AI loop.")}
        control={
          <div className="w-20">
            <NumberField
              value={caps.maxSubagentDepth}
              min={1}
              max={6}
              size="sm"
              onValueCommitted={(value) => {
                if (value !== null && Number.isInteger(value)) {
                  updateSettings({ loopCapabilities: { maxSubagentDepth: value } });
                }
              }}
            >
              <NumberFieldGroup>
                <NumberFieldInput aria-label={gt("Max subagent depth")} />
              </NumberFieldGroup>
            </NumberField>
          </div>
        }
      />
      <SettingsRow
        serverScoped
        title={gt("Max concurrent subagents")}
        description={gt("Maximum parallel subagents active under a single session.")}
        control={
          <div className="w-20">
            <NumberField
              value={caps.maxConcurrentSubagents}
              min={1}
              max={12}
              size="sm"
              onValueCommitted={(value) => {
                if (value !== null && Number.isInteger(value)) {
                  updateSettings({ loopCapabilities: { maxConcurrentSubagents: value } });
                }
              }}
            >
              <NumberFieldGroup>
                <NumberFieldInput aria-label={gt("Max concurrent subagents")} />
              </NumberFieldGroup>
            </NumberField>
          </div>
        }
      />

      <SettingsGroup>
        <SettingsRow
          serverScoped
          title={gt("MCP servers")}
          description={gt(
            "External stdio, SSE, or Streamable HTTP MCP servers exposed to the AI loop.",
          )}
          control={null}
        />
        {mcpServers.map((srv) => (
          <SettingsRow
            key={srv.id}
            title={
              <span className="flex items-center gap-2">
                <span>{srv.name}</span>
                <Badge variant="outline">{srv.type}</Badge>
              </span>
            }
            description={
              srv.type === "stdio"
                ? `${srv.command ?? ""} ${(srv.args ?? []).join(" ")}`.trim()
                : (srv.url ?? "")
            }
            control={
              <div className="flex items-center gap-2">
                <Switch
                  checked={srv.enabled}
                  onCheckedChange={(checked) => handleToggleServer(srv.id, Boolean(checked))}
                  aria-label={srv.name}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleRemoveServer(srv.id)}
                  aria-label={gt("Remove MCP server")}
                >
                  <Trash2Icon className="size-4 text-muted-foreground" />
                </Button>
              </div>
            }
          />
        ))}
        <div className="flex flex-wrap items-center gap-2 p-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={gt("Server name")}
            className="w-36"
          />
          <Select
            value={transport}
            onValueChange={(v) => {
              if (v === "stdio" || v === "sse" || v === "http") setTransport(v);
            }}
          >
            <SelectTrigger size="sm" className="w-28" aria-label={gt("Transport")}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="stdio">stdio</SelectItem>
              <SelectItem value="http">http</SelectItem>
              <SelectItem value="sse">sse</SelectItem>
            </SelectPopup>
          </Select>
          <Input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={transport === "stdio" ? gt("Command (e.g. npx)") : "https://..."}
            className="min-w-44 flex-1"
          />
          {transport === "stdio" ? (
            <Input
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              placeholder={gt("Args (space-separated)")}
              className="min-w-40 flex-1"
            />
          ) : null}
          <Button size="sm" disabled={!name.trim() || !target.trim()} onClick={handleAddServer}>
            <PlusIcon className="mr-1.5 size-3.5" />
            {gt("Add")}
          </Button>
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
