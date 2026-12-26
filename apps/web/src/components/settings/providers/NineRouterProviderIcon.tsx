import { memo, type CSSProperties } from "react";

import {
  normalizeProviderAccentColor,
  providerAccentForegroundColor,
  providerInstanceInitials,
} from "@von/client-runtime/state/provider-instance-display";
import { ProviderDriverKind } from "@von/contracts";

import { cn } from "~/lib/utils";
import {
  AnthropicIcon,
  AntigravityIcon,
  ClaudeAI,
  CursorIcon,
  GeminiIcon,
  KiroIcon,
  OllamaIcon,
  OpenAI,
  OpenRouterIcon,
  TraeIcon,
  Zed,
  type Icon,
} from "../../common/Icons";
import { ProviderPackageIcon } from "../../chat/model-picker/ProviderPackageIcon";
import { providerClients } from "./providerDriverMeta";

const BUNDLED_ICONS: Readonly<Record<string, { readonly icon: Icon; readonly className: string }>> =
  {
    codex: { icon: OpenAI, className: "text-black dark:text-white" },
    openai: { icon: OpenAI, className: "text-black dark:text-white" },
    chatgpt: { icon: OpenAI, className: "text-black dark:text-white" },
    "chatgpt-web": { icon: OpenAI, className: "text-black dark:text-white" },
    claude: { icon: ClaudeAI, className: "text-[#d97757]" },
    anthropic: { icon: AnthropicIcon, className: "text-black dark:text-white" },
    antigravity: { icon: AntigravityIcon, className: "text-[#5b87bf]" },
    gemini: { icon: GeminiIcon, className: "" },
    "gemini-cli": { icon: GeminiIcon, className: "" },
    "gemini-web": { icon: GeminiIcon, className: "" },
    "google-ai-plan": { icon: GeminiIcon, className: "" },
    "google-pse": { icon: GeminiIcon, className: "" },
    "google-tts": { icon: GeminiIcon, className: "" },
    vertex: { icon: GeminiIcon, className: "" },
    "vertex-partner": { icon: GeminiIcon, className: "" },
    openrouter: { icon: OpenRouterIcon, className: "text-black dark:text-white" },
    ollama: { icon: OllamaIcon, className: "text-black dark:text-white" },
    "ollama-local": { icon: OllamaIcon, className: "text-black dark:text-white" },
    "ollama-search": { icon: OllamaIcon, className: "text-black dark:text-white" },
    cursor: { icon: CursorIcon, className: "text-black dark:text-white" },
    trae: { icon: TraeIcon, className: "" },
    kiro: { icon: KiroIcon, className: "" },
    zed: { icon: Zed, className: "text-black dark:text-white" },
  };

const PACKAGE_ICON_DRIVER_BY_ID: Readonly<Record<string, ProviderDriverKind>> = {
  opencode: ProviderDriverKind.make("opencode"),
  "opencode-go": ProviderDriverKind.make("opencode"),
  "opencode-zen": ProviderDriverKind.make("opencode"),
  "opendesign-go": ProviderDriverKind.make("opencode"),
  "grok-cli": ProviderDriverKind.make("grok"),
  "grok-web": ProviderDriverKind.make("grok"),
  xai: ProviderDriverKind.make("grok"),
  "bedrock-xai": ProviderDriverKind.make("grok"),
  muse: ProviderDriverKind.make("muse"),
  "muse-web": ProviderDriverKind.make("muse"),
};

function shortMonogram(name: string, textIcon?: string | null): string {
  const explicit = textIcon?.trim();
  if (explicit && explicit.length <= 2) return explicit.toUpperCase();
  if (explicit && explicit.length === 3) return explicit.slice(0, 2).toUpperCase();
  return providerInstanceInitials(name).slice(0, 2).toUpperCase() || "?";
}

export const NineRouterProviderIcon = memo(function NineRouterProviderIcon({
  providerId,
  name,
  color,
  textIcon,
  className,
}: {
  readonly providerId: string;
  readonly name: string;
  readonly color?: string | null | undefined;
  readonly textIcon?: string | null | undefined;
  readonly className?: string | undefined;
}) {
  const bundled = BUNDLED_ICONS[providerId];
  if (bundled) {
    const Logo = bundled.icon;
    return <Logo className={cn("size-4 shrink-0", bundled.className, className)} aria-hidden />;
  }

  const packageDriver = PACKAGE_ICON_DRIVER_BY_ID[providerId];
  if (packageDriver) {
    const pkgIcon = providerClients.get(packageDriver)?.icon;
    if (pkgIcon) {
      return (
        <ProviderPackageIcon
          icon={pkgIcon}
          className={cn("size-4 shrink-0", className)}
          aria-hidden
        />
      );
    }
  }

  const normalizedColor = normalizeProviderAccentColor(color ?? undefined);
  const style: CSSProperties | undefined = normalizedColor
    ? {
        backgroundColor: normalizedColor,
        color: providerAccentForegroundColor(normalizedColor),
      }
    : undefined;
  const monogram = shortMonogram(name, textIcon);

  return (
    <span
      aria-hidden
      style={style}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-4xs leading-none font-semibold tracking-tight select-none",
        !normalizedColor && "bg-muted text-muted-foreground",
        className,
      )}
    >
      {monogram}
    </span>
  );
});
