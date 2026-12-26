// Official provider logos:
// - Bundled Von SVGs/package icons for theme-aware vector marks.
// - Static assets in /provider-logos/* copied from MIT-licensed decolua/9router@e6214d7
//   (public/providers/*) plus runcrate.jpg (runcrate.ai favicon).

import { memo, useState, type CSSProperties } from "react";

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
  "grok-tts": ProviderDriverKind.make("grok"),
  xai: ProviderDriverKind.make("grok"),
  "bedrock-xai": ProviderDriverKind.make("grok"),
  muse: ProviderDriverKind.make("muse"),
  "muse-web": ProviderDriverKind.make("muse"),
};

const LOGO_FILE_BY_ID: Readonly<Record<string, string>> = {
  agnes: "agnes.png",
  alicode: "alicode.png",
  "alicode-intl": "alicode-intl.png",
  "alims-intl": "alims-intl.png",
  "alitp-intl": "alitp-intl.png",
  "api-airforce": "api-airforce.png",
  assemblyai: "assemblyai.png",
  atria: "atria.png",
  "aws-polly": "aws-polly.png",
  azure: "azure.png",
  bai: "bai.png",
  baidu: "baidu.png",
  bazaarlink: "bazaarlink.png",
  bedrock: "bedrock.png",
  "black-forest-labs": "black-forest-labs.png",
  blackbox: "blackbox.png",
  bluesminds: "bluesminds.png",
  "brave-search": "brave-search.png",
  byteplus: "byteplus.png",
  cartesia: "cartesia.png",
  cerebras: "cerebras.png",
  chutes: "chutes.png",
  cline: "cline.png",
  clinepass: "clinepass.png",
  "cloudflare-ai": "cloudflare-ai.png",
  "codebuddy-cn": "codebuddy-cn.png",
  "codebuddy-intl": "codebuddy-intl.png",
  cohere: "cohere.png",
  comfyui: "comfyui.png",
  commandcode: "commandcode.png",
  coqui: "coqui.png",
  dahl: "dahl.png",
  deepgram: "deepgram.png",
  deeprelay: "deeprelay.png",
  deepseek: "deepseek.png",
  "deepseek-web": "deepseek.png",
  desearch: "desearch.png",
  "devin-cli": "devin-cli.png",
  "edge-tts": "edge-tts.png",
  elevenlabs: "elevenlabs.png",
  exa: "exa.png",
  "fal-ai": "fal-ai.png",
  featherless: "featherless.png",
  firecrawl: "firecrawl.png",
  fireworks: "fireworks.png",
  "fish-audio": "fish-audio.png",
  github: "github.png",
  gitlab: "gitlab.png",
  glm: "glm.png",
  "glm-cn": "glm-cn.png",
  groq: "groq.png",
  huggingface: "huggingface.png",
  hyperbolic: "hyperbolic.png",
  iflow: "iflow.png",
  inworld: "inworld.png",
  "jina-ai": "jina-ai.png",
  "jina-reader": "jina-reader.png",
  "kilo-gateway": "kilo-gateway.png",
  kilocode: "kilocode.png",
  kimchi: "kimchi.svg",
  kimi: "kimi.png",
  linkup: "linkup.png",
  llm7: "llm7.png",
  "local-device": "local-device.png",
  "mimo-free": "mimo-free.png",
  minimax: "minimax.png",
  "minimax-cn": "minimax-cn.png",
  "minimax-code": "minimax.png",
  "minimax-code-global": "minimax.png",
  mistral: "mistral.png",
  mmf: "mmf.png",
  morph: "morph.png",
  nace: "nace.png",
  nanobanana: "nanobanana.png",
  nebius: "nebius.jpg",
  nous: "nous.png",
  nvidia: "nvidia.png",
  perplexity: "perplexity.png",
  "perplexity-agent": "perplexity-agent.png",
  "perplexity-web": "perplexity-web.png",
  playht: "playht.png",
  poolside: "poolside.png",
  qoder: "qoder.png",
  "qoder-cn": "qoder-cn.png",
  qwencloud: "qwencloud.png",
  recraft: "recraft.png",
  runcrate: "runcrate.jpg",
  runwayml: "runwayml.png",
  sambanova: "sambanova.png",
  sdwebui: "sdwebui.png",
  searchapi: "searchapi.png",
  searxng: "searxng.png",
  "selfhosted-embedding": "selfhosted-embedding.png",
  "selfhosted-stt": "selfhosted-stt.png",
  "selfhosted-tts": "selfhosted-tts.png",
  sensenova: "sensenova.png",
  "sensenova-intl": "sensenova-intl.png",
  serper: "serper.png",
  siliconflow: "siliconflow.jpg",
  "stability-ai": "stability-ai.png",
  synthetic: "synthetic.png",
  tavily: "tavily.png",
  tencent: "tencent.png",
  tinyfish: "tinyfish.png",
  together: "together.png",
  tokenharbor: "tokenharbor.png",
  tokenrouter: "tokenrouter.png",
  topaz: "topaz.png",
  tortoise: "tortoise.png",
  "uc-web": "uc-web.png",
  v1m: "v1m.png",
  venice: "venice.png",
  "veoaifree-web": "veoaifree-web.png",
  "vercel-ai-gateway": "vercel-ai-gateway.png",
  "volcengine-ark": "volcengine-ark.png",
  "voyage-ai": "voyage-ai.png",
  windsurf: "windsurf.png",
  "xiaomi-mimo": "xiaomi-mimo.png",
  "xiaomi-tokenplan": "xiaomi-tokenplan.png",
  xquik: "xquik.png",
  youcom: "youcom.png",
};

// Pure-dark monochrome marks that would disappear against dark cards without inversion.
const DARK_MONO_LOGO_FILES: ReadonlySet<string> = new Set([
  "agnes.png",
  "chutes.png",
  "commandcode.png",
  "elevenlabs.png",
  "featherless.png",
  "tavily.png",
  "venice.png",
  "vercel-ai-gateway.png",
  "windsurf.png",
]);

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
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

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

  const logoFile = LOGO_FILE_BY_ID[providerId];
  const logoSrc = logoFile ? `/provider-logos/${logoFile}` : null;
  if (logoFile && logoSrc && failedSrc !== logoSrc) {
    return (
      <img
        src={logoSrc}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailedSrc(logoSrc)}
        className={cn(
          "size-4 shrink-0 rounded-sm object-contain",
          DARK_MONO_LOGO_FILES.has(logoFile) && "dark:invert",
          className,
        )}
      />
    );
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
