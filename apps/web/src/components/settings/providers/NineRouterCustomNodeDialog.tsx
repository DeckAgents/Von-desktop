import { useEffect, useState } from "react";
import { useGT } from "gt-react";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { toastManager } from "../../ui/toast";
import { nineRouterApi } from "./nineRouterApi";

export function NineRouterCustomNodeDialog({
  open,
  onClose,
  onCreated,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: () => void;
}) {
  const gt = useGT();
  const [nodeType, setNodeType] = useState<
    "openai-compatible" | "anthropic-compatible" | "custom-embedding"
  >("openai-compatible");
  const [apiType, setApiType] = useState<"chat" | "responses">("chat");
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- resets transient dialog form when opened
  useEffect(() => {
    if (!open) return;
    // Reset form state when the custom endpoint dialog opens.
    // oxlint-disable-next-line react/set-state-in-effect -- resets form fields on open
    setNodeType("openai-compatible");
    setApiType("chat");
    setName("");
    setPrefix("");
    setBaseUrl("http://127.0.0.1:11434/v1");
    setApiKey("");
    setBusy(false);
    setError(null);
  }, [open]);

  const handleSave = async () => {
    if (!name.trim() || !prefix.trim() || !baseUrl.trim()) {
      setError(gt("Name, prefix, and base URL are required."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await nineRouterApi.createNode({
        name: name.trim(),
        prefix: prefix.trim(),
        type: nodeType,
        ...(nodeType === "openai-compatible" ? { apiType } : {}),
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
      });
      toastManager.add({
        type: "success",
        title: gt("Added {name}", { name: name.trim() }),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt("Add custom endpoint")}</DialogTitle>
          <DialogDescription>
            {gt("Connect an OpenAI-compatible or Anthropic-compatible server or local endpoint.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1">
            <Label>{gt("Protocol")}</Label>
            <ToggleGroup
              variant="segmented"
              value={[nodeType]}
              onValueChange={(next) => {
                const value = next[0];
                if (
                  value === "openai-compatible" ||
                  value === "anthropic-compatible" ||
                  value === "custom-embedding"
                ) {
                  setNodeType(value);
                  if (value === "anthropic-compatible") {
                    setBaseUrl("https://api.anthropic.com/v1");
                  }
                }
              }}
            >
              <Toggle value="openai-compatible">{gt("OpenAI")}</Toggle>
              <Toggle value="anthropic-compatible">{gt("Anthropic")}</Toggle>
              <Toggle value="custom-embedding">{gt("Embedding")}</Toggle>
            </ToggleGroup>
          </div>

          {nodeType === "openai-compatible" ? (
            <div className="space-y-1">
              <Label>{gt("API type")}</Label>
              <ToggleGroup
                variant="segmented"
                value={[apiType]}
                onValueChange={(next) => {
                  if (next[0] === "chat" || next[0] === "responses") setApiType(next[0]);
                }}
              >
                <Toggle value="chat">{gt("Chat Completions")}</Toggle>
                <Toggle value="responses">{gt("Responses")}</Toggle>
              </ToggleGroup>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>{gt("Name")}</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={gt("Local LM Studio")}
              />
            </div>
            <div className="space-y-1">
              <Label>{gt("Prefix")}</Label>
              <Input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="lmstudio"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label>{gt("Base URL")}</Label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:1234/v1"
            />
          </div>

          <div className="space-y-1">
            <Label>{gt("API key (optional for local servers)")}</Label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {gt("Cancel")}
          </Button>
          <Button disabled={busy} onClick={() => void handleSave()}>
            {busy ? <Spinner className="mr-2 size-4" /> : null}
            {gt("Add endpoint")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
