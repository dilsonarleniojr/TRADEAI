// Catálogo dos motores de IA (só metadados: pode ser importado no navegador).

export type AIProviderId = "claude" | "openai" | "gemini" | "qwen" | "openrouter" | "groq";

export interface AIProviderInfo {
  id: AIProviderId;
  name: string;
  vendor: string;
  /** Variáveis de ambiente aceitas para a chave (a primeira é a recomendada). */
  envKeys: string[];
  /** Modelo inicial sugerido; o usuário pode trocar e listar os disponíveis na conta. */
  defaultModel: string;
  /** Lista de modelos oficiais e populares recomendados para o seletor. */
  suggestedModels: string[];
  /** Onde criar a chave. */
  keyUrl: string;
}

export const AI_PROVIDERS: AIProviderInfo[] = [
  {
    id: "claude",
    name: "Claude",
    vendor: "Anthropic",
    envKeys: ["ANTHROPIC_API_KEY"],
    defaultModel: "claude-sonnet-5-5",
    suggestedModels: [
      "claude-sonnet-5-5",
      "claude-sonnet-5",
      "claude-haiku-4-5-20251001",
      "claude-opus-5-5",
      "claude-fable-5",
      "claude-3-5-sonnet-latest",
    ],
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai",
    name: "OpenAI",
    vendor: "OpenAI (GPT)",
    envKeys: ["OPENAI_API_KEY"],
    defaultModel: "gpt-4o",
    suggestedModels: [
      "gpt-4o",
      "gpt-4o-mini",
      "o1-mini",
      "o1",
      "gpt-4-turbo",
    ],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    name: "Gemini",
    vendor: "Google",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    defaultModel: "gemini-3.5-flash-lite",
    suggestedModels: [
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-flash-latest",
      "gemini-2.5-pro",
    ],
    keyUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "qwen",
    name: "Qwen",
    vendor: "Alibaba Cloud (DashScope)",
    envKeys: ["DASHSCOPE_API_KEY", "QWEN_API_KEY"],
    defaultModel: "qwen-plus",
    suggestedModels: [
      "qwen-plus",
      "qwen-turbo",
      "qwen-max",
      "qwen-long",
    ],
    keyUrl: "https://modelstudio.console.alibabacloud.com/",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    vendor: "OpenRouter (Gratuitos & Pro)",
    envKeys: ["OPENROUTER_API_KEY"],
    defaultModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
    suggestedModels: [
      "openrouter/free",
      "nvidia/nemotron-3.5-lightning:free",
      "google/gemma-4-31b-it:free",
      "google/gemma-4-26b-a4b-it:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "baidu/ernie-5.5-flash-preview:free",
    ],
    keyUrl: "https://openrouter.ai/keys",
  },
  {
    id: "groq",
    name: "Groq",
    vendor: "Groq LPU (Gratuito & Ultra-Rápido)",
    envKeys: ["GROQ_API_KEY"],
    defaultModel: "openai/gpt-oss-120b",
    suggestedModels: [
      "qwen/qwen3.8-27b",
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
      "allam-2-7b",
    ],
    keyUrl: "https://console.groq.com/keys",
  },
];

export const DEFAULT_PROVIDER: AIProviderId = "gemini";

export function isProviderId(v: unknown): v is AIProviderId {
  return typeof v === "string" && AI_PROVIDERS.some((p) => p.id === v);
}

export function getProvider(id: AIProviderId): AIProviderInfo {
  return AI_PROVIDERS.find((p) => p.id === id)!;
}
