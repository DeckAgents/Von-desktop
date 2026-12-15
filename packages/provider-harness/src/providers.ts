import { ProviderDriverKind, type ProviderInstanceId } from "@deckcode/contracts";

export interface HarnessProviderDescriptor {
  readonly driverKind: ProviderDriverKind;
  readonly label: string;
  readonly baseProviderId: string;
  readonly package: string;
  readonly env: ReadonlyArray<string>;
  readonly defaultModel: string;
  readonly defaultTextGenModel: string;
  readonly defaultEnabled: boolean;
  readonly hasDefaultInstance: boolean;
  readonly supportsMultipleInstances: boolean;
  readonly requiresBaseUrl: boolean;
  readonly featured: boolean;
  readonly modelFamilies?: ReadonlyArray<string>;
  readonly apiKeyPlaceholder: string;
  readonly baseUrlPlaceholder: string;
  readonly modelIdPlaceholder: string;
}

export const HARNESS_PROVIDERS: ReadonlyArray<HarnessProviderDescriptor> = [
  {
    driverKind: ProviderDriverKind.make("anthropic"),
    label: "Anthropic",
    baseProviderId: "anthropic",
    package: "@opencode/ai/providers/anthropic",
    env: ["ANTHROPIC_API_KEY"],
    defaultModel: "claude-sonnet-5",
    defaultTextGenModel: "claude-haiku-4-5",
    defaultEnabled: true,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: true,
    modelFamilies: ["Claude "],
    apiKeyPlaceholder: "sk-ant-...",
    baseUrlPlaceholder: "https://api.anthropic.com/v1",
    modelIdPlaceholder: "e.g. claude-sonnet-5",
  },
  {
    driverKind: ProviderDriverKind.make("openai"),
    label: "OpenAI",
    baseProviderId: "openai",
    package: "@opencode/ai/providers/openai",
    env: ["OPENAI_API_KEY"],
    defaultModel: "gpt-5.4",
    defaultTextGenModel: "gpt-5.4",
    defaultEnabled: true,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: true,
    modelFamilies: ["GPT-", "o1", "o3", "o4"],
    apiKeyPlaceholder: "sk-...",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    modelIdPlaceholder: "e.g. gpt-5.4",
  },
  {
    driverKind: ProviderDriverKind.make("google"),
    label: "Google",
    baseProviderId: "google",
    package: "@opencode/ai/providers/google",
    env: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
    defaultModel: "gemini-pro-latest",
    defaultTextGenModel: "gemini-3.8-flash",
    defaultEnabled: true,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: true,
    modelFamilies: ["Gemini "],
    apiKeyPlaceholder: "AIza...",
    baseUrlPlaceholder: "https://generativelanguage.googleapis.com/v1beta",
    modelIdPlaceholder: "e.g. gemini-pro-latest",
  },
  {
    driverKind: ProviderDriverKind.make("openrouter"),
    label: "OpenRouter",
    baseProviderId: "openrouter",
    package: "@opencode/ai/providers/openrouter",
    env: ["OPENROUTER_API_KEY"],
    defaultModel: "anthropic/claude-sonnet-5",
    defaultTextGenModel: "anthropic/claude-haiku-4.5",
    defaultEnabled: false,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: true,
    apiKeyPlaceholder: "sk-or-...",
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
    modelIdPlaceholder: "e.g. anthropic/claude-sonnet-5",
  },
  {
    driverKind: ProviderDriverKind.make("xai"),
    label: "xAI",
    baseProviderId: "xai",
    package: "@opencode/ai/providers/xai",
    env: ["XAI_API_KEY"],
    defaultModel: "grok-4.7",
    defaultTextGenModel: "grok-4.5",
    defaultEnabled: false,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: true,
    modelFamilies: ["Grok "],
    apiKeyPlaceholder: "xai-...",
    baseUrlPlaceholder: "https://api.x.ai/v1",
    modelIdPlaceholder: "e.g. grok-4.7",
  },
  {
    driverKind: ProviderDriverKind.make("deepseek"),
    label: "DeepSeek",
    baseProviderId: "deepseek",
    package: "@opencode/ai/providers/deepseek",
    env: ["DEEPSEEK_API_KEY"],
    defaultModel: "deepseek-v4-pro",
    defaultTextGenModel: "deepseek-flash",
    defaultEnabled: false,
    hasDefaultInstance: true,
    supportsMultipleInstances: true,
    requiresBaseUrl: false,
    featured: false,
    modelFamilies: ["DeepSeek"],
    apiKeyPlaceholder: "sk-...",
    baseUrlPlaceholder: "https://api.deepseek.com/v1",
    modelIdPlaceholder: "e.g. deepseek-v4-pro",
  },
  {
    driverKind: ProviderDriverKind.make("openaiCompatible"),
    label: "OpenAI Compatible",
    baseProviderId: "openai-compatible",
    package: "@opencode/ai/providers/openai-compatible",
    env: [],
    defaultModel: "",
    defaultTextGenModel: "",
    defaultEnabled: false,
    hasDefaultInstance: false,
    supportsMultipleInstances: true,
    requiresBaseUrl: true,
    featured: true,
    apiKeyPlaceholder: "sk-...",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    modelIdPlaceholder: "e.g. gpt-5.4",
  },
];

const BY_DRIVER_KIND = new Map(
  HARNESS_PROVIDERS.map((descriptor) => [descriptor.driverKind, descriptor]),
);

export function getHarnessProviderDescriptor(
  driverKind: ProviderDriverKind,
): HarnessProviderDescriptor {
  const descriptor = BY_DRIVER_KIND.get(driverKind);
  if (!descriptor) {
    throw new Error(`Unknown harness provider driver: ${driverKind}`);
  }
  return descriptor;
}

/** Default instances use the canonical OpenCode provider ID; secondary/custom instances get an isolated ID. */
export function resolveHarnessProviderId(
  descriptor: HarnessProviderDescriptor,
  instanceId: ProviderInstanceId,
): string {
  if (!descriptor.requiresBaseUrl && String(instanceId) === String(descriptor.driverKind)) {
    return descriptor.baseProviderId;
  }
  return `deck-${instanceId}`;
}
