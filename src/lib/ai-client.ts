import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { getProvider, type AIProviderId } from "@/lib/ai/providers";
import {
  getActiveProvider,
  getGoogleOAuthAccessToken,
  getModel,
  hasGoogleOAuthConfigured,
  isProviderReady,
  resolveApiKey,
  resolveVertexConfig,
} from "@/lib/ai/settings";
import {
  getVertexAccessToken,
  getVertexClaudeRawPredictUrl,
  getVertexOpenAIBaseUrl,
  toVertexClaudeModel,
  toVertexGeminiModel,
  type VertexConfig,
} from "@/lib/ai/vertex-auth";
import { computeDeterministicEmbedding, cosineSimilarityFloat32 } from "@/lib/ai/agent-runtime";

// Cliente de IA compartilhado pelas rotas /api/ai/*. O motor (Claude, OpenAI, Gemini ou Qwen)
// é escolhido em Configurações → Motor de IA; as rotas não precisam saber qual está ativo.

/** A IA não está disponível (sem chave, recusa ou erro da API). As rotas usam isso para cair no fallback. */
export class AIUnavailableError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "AIUnavailableError";
  }
}

export type Effort = "low" | "medium" | "high";
export type ModelCascadeTier = "fast" | "balanced" | "frontier";

/** Mensagem neutra. `content` em blocos só aparece no histórico de conversas feitas com o Claude. */
export interface AIMessage {
  role: "user" | "assistant";
  content: string | Anthropic.Beta.BetaContentBlockParam[];
}

export interface AskAIOptions {
  system: string;
  messages: AIMessage[];
  maxTokens?: number;
  /** Profundidade de raciocínio (usado pelo Claude). "low" para respostas curtas/JSON; "medium" para conversa. */
  effort?: Effort;
  /** Força um motor específico (ex.: botão "Testar"); por padrão usa o ativo. */
  provider?: AIProviderId;
  /** Tier de Model Cascading ("fast" usa SLM/mini para tarefas estruturadas/JSON; "frontier" para raciocínio profundo) */
  cascadeTier?: ModelCascadeTier;
  /** Força saída estrita em JSON object (response_format: json_object) */
  jsonMode?: boolean;
  /** Habilita Cache Semântico em memória (TTL padrão 45s, similaridade >= 0.96) */
  enableSemanticCache?: boolean;
  semanticCacheTtlMs?: number;
  /** Orçamento máximo de tempo em milissegundos para esta chamada */
  timeoutMs?: number;
}

export interface AIReply {
  text: string;
  provider: AIProviderId;
  model: string;
  /** Conteúdo para guardar no histórico e reenviar no próximo turno (blocos completos no Claude). */
  assistantContent: AIMessage["content"];
  cachedSemanticHit?: boolean;
}

/**
 * Roteamento Inteligente de Modelos (Model Cascading)
 * Mapeia cada provedor e tier de complexidade para o modelo de melhor relação custo/latência/precisão.
 */
const CASCADE_MODEL_MAP: Record<AIProviderId, Record<ModelCascadeTier, string>> = {
  gemini: {
    fast: "gemini-3.5-flash-lite",
    balanced: "gemini-3.8-flash",
    frontier: "gemini-2.5-pro",
  },
  openai: {
    fast: "gpt-4o-mini",
    balanced: "gpt-4o",
    frontier: "o1",
  },
  claude: {
    fast: "claude-haiku-4-5-20251001",
    balanced: "claude-sonnet-5-5",
    frontier: "claude-opus-5-5",
  },
  qwen: {
    fast: "qwen-turbo",
    balanced: "qwen-plus",
    frontier: "qwen-max",
  },
  openrouter: {
    fast: "nvidia/nemotron-3.5-lightning:free",
    balanced: "google/gemma-4-31b-it:free",
    frontier: "nvidia/nemotron-3-ultra-550b-a55b:free",
  },
  groq: {
    fast: "openai/gpt-oss-20b",
    balanced: "qwen/qwen3.8-27b",
    frontier: "openai/gpt-oss-120b",
  },
};

export function selectCascadedModel(provider: AIProviderId, tier?: ModelCascadeTier): string {
  const configured = getModel(provider);
  if (!tier) return configured;
  return CASCADE_MODEL_MAP[provider]?.[tier] || configured;
}

interface SemanticCacheEntry {
  keyHash: string;
  embedding: Float32Array;
  reply: AIReply;
  expiresAt: number;
}

const MAX_SEMANTIC_CACHE_ENTRIES = 150;
const semanticPromptCache = new Map<string, SemanticCacheEntry>();

export function clearSemanticPromptCache(): void {
  semanticPromptCache.clear();
}

function lookupSemanticCache(
  system: string,
  userPrompt: string,
  similarityThreshold = 0.96
): AIReply | null {
  const now = Date.now();
  const composite = `${system.slice(0, 180)}||${userPrompt}`;
  const exact = semanticPromptCache.get(composite);
  if (exact) {
    if (exact.expiresAt > now) {
      return { ...exact.reply, cachedSemanticHit: true };
    }
    semanticPromptCache.delete(composite);
  }

  const queryVec = computeDeterministicEmbedding(composite);
  for (const [k, entry] of semanticPromptCache.entries()) {
    if (entry.expiresAt <= now) {
      semanticPromptCache.delete(k);
      continue;
    }
    const sim = cosineSimilarityFloat32(queryVec, entry.embedding);
    if (sim >= similarityThreshold) {
      return { ...entry.reply, cachedSemanticHit: true };
    }
  }
  return null;
}

function storeSemanticCache(
  system: string,
  userPrompt: string,
  reply: AIReply,
  ttlMs = 45_000
): void {
  const composite = `${system.slice(0, 180)}||${userPrompt}`;
  if (semanticPromptCache.size >= MAX_SEMANTIC_CACHE_ENTRIES) {
    const oldestKey = semanticPromptCache.keys().next().value;
    if (oldestKey) semanticPromptCache.delete(oldestKey);
  }
  semanticPromptCache.set(composite, {
    keyHash: composite,
    embedding: computeDeterministicEmbedding(composite),
    reply,
    expiresAt: Date.now() + ttlMs,
  });
}

// Endpoints compatíveis com a API da OpenAI documentados pelos próprios fornecedores.
const OPENAI_COMPATIBLE_BASE: Partial<Record<AIProviderId, string>> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
  qwen: process.env.QWEN_BASE_URL || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
};

const anthropicClients = new Map<string, Anthropic>();
const openaiClients = new Map<string, OpenAI>();

function requireKey(provider: AIProviderId): string {
  const { key } = resolveApiKey(provider);
  if (!key) {
    const info = getProvider(provider);
    throw new AIUnavailableError(
      `${info.name} sem chave: informe a chave em Configurações → Motor de IA ou defina ${info.envKeys[0]} no .env.local.`
    );
  }
  return key;
}

export function getAnthropic(key: string): Anthropic {
  let c = anthropicClients.get(key);
  if (!c) {
    c = new Anthropic({ apiKey: key, maxRetries: 0 });
    anthropicClients.set(key, c);
  }
  return c;
}

export function getOpenAICompatible(provider: AIProviderId, key: string): OpenAI {
  const cacheKey = `${provider}:${key}`;
  let c = openaiClients.get(cacheKey);
  if (!c) {
    c = new OpenAI({ apiKey: key, baseURL: OPENAI_COMPATIBLE_BASE[provider], maxRetries: 0 });
    openaiClients.set(cacheKey, c);
  }
  return c;
}

function contentToText(content: AIMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlockParam => b.type === "text")
    .map((b) => b.text)
    .join("");
}

export async function createVertexGeminiOpenAIClient(vertexCfg: VertexConfig): Promise<OpenAI> {
  const token = await getVertexAccessToken(vertexCfg.serviceAccount);
  return new OpenAI({
    apiKey: token,
    baseURL: getVertexOpenAIBaseUrl(vertexCfg.projectId, vertexCfg.location),
    maxRetries: 0,
  });
}

export async function invokeVertexClaudeMessages(
  vertexCfg: VertexConfig,
  model: string,
  payload: Record<string, unknown>,
  timeoutMs = 25_000
): Promise<Anthropic.Message> {
  const token = await getVertexAccessToken(vertexCfg.serviceAccount);
  const url = getVertexClaudeRawPredictUrl(vertexCfg.projectId, vertexCfg.location, model);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      anthropic_version: "vertex-2023-10-16",
      ...payload,
    }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new AIUnavailableError(
      `Erro Vertex AI Claude (HTTP ${res.status}): ${errText.slice(0, 240)}`,
      res.status
    );
  }
  return (await res.json()) as Anthropic.Message;
}

async function askClaude(o: AskAIOptions, model: string): Promise<AIReply> {
  const vertexCfg = resolveVertexConfig();
  if (vertexCfg) {
    const response = await invokeVertexClaudeMessages(
      vertexCfg,
      model,
      {
        max_tokens: o.maxTokens ?? 4096,
        system: o.system,
        messages: o.messages,
      },
      Math.min(o.timeoutMs ?? 20_000, 20_000)
    );
    const text = (response.content || [])
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return {
      text,
      provider: "claude",
      model: response.model || toVertexClaudeModel(model),
      assistantContent: response.content as unknown as AIMessage["content"],
    };
  }

  const client = getAnthropic(requireKey("claude"));
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create(
      {
        model,
        max_tokens: o.maxTokens ?? 4096,
        system: o.system,
        messages: o.messages,
        output_config: { effort: o.effort ?? "low" },
        // Se o modelo recusar por política, a API reexecuta em outro modelo recomendado na mesma chamada.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { timeout: 25_000 }
    );
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new AIUnavailableError("Chave da Anthropic inválida.", 401);
    } else if (error instanceof Anthropic.RateLimitError) {
      throw new AIUnavailableError("Limite de requisições do Claude atingido. Tente novamente em instantes.", 429);
    } else if (error instanceof Anthropic.APIError) {
      throw new AIUnavailableError(`Erro da API do Claude (${error.status}): ${error.message}`, error.status);
    }
    throw new AIUnavailableError(`Falha ao contatar o Claude: ${(error as Error)?.message ?? error}`);
  }

  if (response.stop_reason === "refusal") {
    throw new AIUnavailableError("O Claude recusou esta solicitação.");
  }
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  return {
    text,
    provider: "claude",
    model: response.model,
    assistantContent: response.content as Anthropic.Beta.BetaContentBlockParam[],
  };
}

export function buildOpenAICompatibleParams(
  o: AskAIOptions,
  provider: AIProviderId,
  model: string
): OpenAI.Chat.ChatCompletionCreateParamsNonStreaming {
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: o.system },
    ...o.messages.map((m) => ({ role: m.role, content: contentToText(m.content) })),
  ];
  // Modelos com reasoning tokens (Gemini 2.5+, Groq gpt-oss, OpenRouter) consomem parte de max_tokens; piso de 1024 evita truncamento.
  const needsReasoningFloor = provider === "gemini" || provider === "groq" || provider === "openrouter";
  const limit = needsReasoningFloor ? Math.max(o.maxTokens ?? 4096, 1024) : (o.maxTokens ?? 4096);

  return {
    model,
    messages,
    ...(o.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
    ...(needsReasoningFloor && o.effort === "low" ? { reasoning_effort: "low" as const } : {}),
    // A OpenAI exige max_completion_tokens nos modelos novos; Gemini, Groq, OpenRouter e Qwen aceitam max_tokens.
    ...(provider === "openai" ? { max_completion_tokens: limit } : { max_tokens: limit }),
  };
}

export async function invokeGeminiNativeOAuth(
  token: string,
  model: string,
  payload: Record<string, unknown>,
  timeoutMs = 25_000
): Promise<{ text: string; model: string; raw: any }> {
  const cleanModel =
    model === "gemini-flash-lite-latest" || model === "gemini-2.5-flash-lite"
      ? "gemini-3.5-flash-lite"
      : model === "gemini-2.5-flash" || model === "gemini-2.0-flash"
        ? "gemini-3.8-flash"
        : model;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  let lastRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    lastRes = res;

    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        modelVersion?: string;
      };
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();

      return { text, model: data.modelVersion || cleanModel, raw: data };
    }

    if (res.status === 401 || res.status === 403) {
      throw new AIUnavailableError(
        `Sessão Google OAuth expirada ou sem permissão (${res.status}). Reconecte sua conta Google em Motor de IA.`,
        res.status
      );
    }

    // Retry com backoff + jitter em 429 (rate limit) ou 5xx transitório
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const delayMs = (attempt + 1) * 700 + Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }

    const errText = await res.text().catch(() => "");
    throw new AIUnavailableError(
      `Erro Gemini OAuth (HTTP ${res.status}): ${errText.slice(0, 240)}`,
      res.status
    );
  }

  throw new AIUnavailableError(
    `Erro Gemini OAuth (HTTP ${lastRes?.status ?? 503}) após tentativas.`,
    lastRes?.status ?? 503
  );
}

async function askOpenAICompatible(o: AskAIOptions, provider: AIProviderId, model: string): Promise<AIReply> {
  const info = getProvider(provider);
  const googleOAuthToken = provider === "gemini" ? await getGoogleOAuthAccessToken() : null;
  if (googleOAuthToken && provider === "gemini") {
    const contents = o.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: contentToText(m.content) }],
    }));
    const res = await invokeGeminiNativeOAuth(
      googleOAuthToken,
      model,
      {
        ...(o.system ? { systemInstruction: { parts: [{ text: o.system }] } } : {}),
        contents,
        generationConfig: {
          maxOutputTokens: Math.max(o.maxTokens ?? 4096, 1024),
          ...(o.jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      },
      Math.min(o.timeoutMs ?? 20_000, 20_000)
    );
    return {
      text: res.text,
      provider: "gemini",
      model: res.model,
      assistantContent: res.text,
    };
  }

  const vertexCfg = provider === "gemini" ? resolveVertexConfig() : null;
  const client = vertexCfg
    ? await createVertexGeminiOpenAIClient(vertexCfg)
    : getOpenAICompatible(provider, requireKey(provider));
  const effectiveModel = vertexCfg ? toVertexGeminiModel(model) : model;

  const candidateModels =
    provider === "gemini" && !vertexCfg
      ? Array.from(new Set([effectiveModel, "gemini-flash-latest"]))
      : provider === "openrouter"
        ? Array.from(new Set([effectiveModel, "nvidia/nemotron-3.5-lightning:free", "openrouter/free"]))
        : [effectiveModel];

  const totalBudgetMs = o.timeoutMs ?? (provider === "openrouter" ? 22_000 : 20_000);
  const deadline = Date.now() + totalBudgetMs;

  let completion: OpenAI.Chat.ChatCompletion | null = null;
  let lastError: unknown = null;

  for (const candidateModel of candidateModels) {
    if (deadline - Date.now() <= 1500) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 1500) break;
      try {
        completion = await client.chat.completions.create(
          buildOpenAICompatibleParams(o, provider, candidateModel),
          { timeout: Math.min(remainingMs, provider === "openrouter" ? 15_000 : 14_000), maxRetries: 0 }
        );
        break;
      } catch (error) {
        lastError = error;
        if (error instanceof OpenAI.AuthenticationError) {
          throw new AIUnavailableError(`Chave do ${info.name} inválida.`, 401);
        }
        const status = (error as { status?: number })?.status;
        const errName = (error as { name?: string })?.name || "";
        const errMsg = String((error as { message?: string })?.message || "").toLowerCase();
        const isDailyFreeLimit = errMsg.includes("free-models-per-day");
        if (isDailyFreeLimit) {
          throw new AIUnavailableError(
            `Limite diário de modelos gratuitos do ${info.name} atingido (429). Aguarde a renovação diária ou adicione créditos.`,
            429
          );
        }
        const isTimeout = errName === "APIConnectionTimeoutError" || errMsg.includes("timed out") || errMsg.includes("aborted");
        const isRateLimit = error instanceof OpenAI.RateLimitError || status === 429;
        const isTransient = status === 503 || status === 502;
        if (isTimeout || isRateLimit) break;
        if (isTransient && attempt === 0 && deadline - Date.now() > 2500) {
          await new Promise((r) => setTimeout(r, 600 + Math.floor(Math.random() * 250)));
          continue;
        }
        break;
      }
    }
    if (completion) break;
  }

  if (!completion) {
    if (lastError instanceof OpenAI.RateLimitError) {
      throw new AIUnavailableError(`Limite de requisições do ${info.name} atingido. Tente novamente em instantes.`, 429);
    } else if (lastError instanceof OpenAI.APIError) {
      throw new AIUnavailableError(`Erro da API do ${info.name} (${lastError.status ?? "rede"}): ${lastError.message}`, lastError.status);
    }
    throw new AIUnavailableError(`Falha ao contatar o ${info.name}: ${(lastError as Error)?.message ?? lastError}`);
  }

  const choice = completion.choices[0];
  if (choice?.finish_reason === "content_filter") {
    throw new AIUnavailableError(`O ${info.name} bloqueou esta solicitação pelo filtro de conteúdo.`);
  }
  const text = (choice?.message?.content ?? "").trim();
  return { text, provider, model: completion.model || model, assistantContent: text };
}

// OpenRouter fica fora do failover automático para não esgotar a cota diária gratuita em chamadas em segundo plano.
const AUTO_FAILOVER_PROVIDERS: AIProviderId[] = ["gemini", "groq", "openai", "claude", "qwen"];

/**
 * Chamada resiliente ao motor de IA ativo.
 * Quando o motor ativo falhar (timeout, rate limit 429 ou erro de API),
 * a operação em andamento é automaticamente movida para o próximo motor em funcionamento.
 */
export async function askAI(o: AskAIOptions): Promise<AIReply> {
  const provider = o.provider ?? getActiveProvider();
  const model = selectCascadedModel(provider, o.cascadeTier);

  const lastUserText =
    o.messages.length > 0 ? contentToText(o.messages[o.messages.length - 1].content) : "";
  // Só usa cache semântico quando explicitamente solicitado e fora de modos JSON estruturados de trading
  if (o.enableSemanticCache === true && !o.jsonMode && o.messages.length === 1 && lastUserText) {
    const cached = lookupSemanticCache(`${provider}:${model}:${o.system}`, lastUserText);
    if (cached) return cached;
  }

  try {
    const reply =
      provider === "claude"
        ? await askClaude(o, model)
        : await askOpenAICompatible(o, provider, model);
    if (o.enableSemanticCache !== false && o.messages.length === 1 && lastUserText) {
      storeSemanticCache(o.system, lastUserText, reply, o.semanticCacheTtlMs ?? 45_000);
    }
    return reply;
  } catch (primaryError) {
    // Se um provedor específico foi solicitado explicitamente (ex.: Multi-IA paralelo), não duplica chamadas em outro provedor
    if (o.provider) {
      throw primaryError;
    }

    // Busca outros motores que possuem autenticação disponível (Vertex Auth ou API Key)
    const fallbackProviders = AUTO_FAILOVER_PROVIDERS.filter((p) => p !== provider && isProviderReady(p));

    for (const fallback of fallbackProviders) {
      try {
        console.warn(
          `[AI Engine Failover] Motor "${provider}" falhou (${(primaryError as Error)?.message}). Movendo operação para o motor em funcionamento "${fallback}"...`
        );
        const fallbackModel = selectCascadedModel(fallback, o.cascadeTier);
        const reply =
          fallback === "claude"
            ? await askClaude({ ...o, provider: fallback }, fallbackModel)
            : await askOpenAICompatible({ ...o, provider: fallback }, fallback, fallbackModel);

        if (o.enableSemanticCache !== false && o.messages.length === 1 && lastUserText) {
          storeSemanticCache(o.system, lastUserText, reply, o.semanticCacheTtlMs ?? 45_000);
        }
        return reply;
      } catch (fallbackError) {
        console.warn(`[AI Engine Failover] Motor "${fallback}" também falhou. Tentando próximo...`);
      }
    }

    // Se nenhum outro motor estiver em funcionamento, relança o erro do motor original
    throw primaryError;
  }
}

/** Atalho para uma pergunta única (system + uma mensagem do usuário); devolve só o texto. */
export async function askAIOnce(
  system: string,
  prompt: string,
  options: Omit<AskAIOptions, "system" | "messages"> = {}
): Promise<string> {
  return (await askAI({ system, messages: [{ role: "user", content: prompt }], ...options })).text;
}

/** Modelos disponíveis na conta do provedor (para o seletor da tela). */
export async function listModels(provider: AIProviderId): Promise<string[]> {
  if (provider === "gemini" && hasGoogleOAuthConfigured()) {
    try {
      const token = await getGoogleOAuthAccessToken();
      if (token) {
        const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8_000),
          cache: "no-store",
        });
        if (res.ok) {
          const json = (await res.json()) as {
            models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
          };
          const live = (json.models || [])
            .filter(
              (m) =>
                m.name?.includes("gemini") &&
                (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
            )
            .map((m) => String(m.name).replace(/^models\//, ""));
          if (live.length > 0) return Array.from(new Set(live)).sort();
        }
      }
    } catch {
      // fallback para suggestedModels
    }
    return [...getProvider(provider).suggestedModels];
  }
  if ((provider === "gemini" || provider === "claude") && resolveVertexConfig()) {
    return [...getProvider(provider).suggestedModels];
  }
  const key = requireKey(provider);
  const ids: string[] = [];
  try {
    if (provider === "claude") {
      for await (const m of getAnthropic(key).models.list()) ids.push(m.id);
    } else {
      for await (const m of getOpenAICompatible(provider, key).models.list()) ids.push(m.id.replace(/^models\//, ""));
    }
  } catch (error) {
    const status = (error as { status?: number })?.status;
    throw new AIUnavailableError(`Não foi possível listar os modelos: ${(error as Error)?.message ?? error}`, status);
  }
  return Array.from(new Set(ids)).sort();
}

/** Testa conexão direta com um provedor específico (com fallback leve via listModels em 429/503 para evitar falsos offline). */
export async function testAIProvider(provider: AIProviderId): Promise<{ model: string; latencyMs: number }> {
  const model = getModel(provider);
  const startedAt = Date.now();
  const opts: AskAIOptions = {
    provider,
    system: "You are a health check responder.",
    messages: [{ role: "user", content: "Reply with OK." }],
    maxTokens: 16,
    effort: "low",
    enableSemanticCache: false,
  };

  try {
    const reply =
      provider === "claude"
        ? await askClaude(opts, model)
        : await askOpenAICompatible(opts, provider, model);
    if (!reply.text) {
      throw new AIUnavailableError(`O provedor ${provider} (${model}) retornou resposta vazia.`);
    }
    return {
      model: reply.model || model,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    // Se Gemini sofreu 429/503 na inferência de health-check, valida via listModels leve antes de acusar queda
    if (provider === "gemini" && err instanceof AIUnavailableError && (err.status === 429 || err.status === 503)) {
      const models = await listModels("gemini").catch(() => []);
      if (models.length > 0) {
        return {
          model,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      }
    }
    throw err;
  }
}

// Extrai JSON de uma resposta que pode vir dentro de ```json ... ```.
export function parseJsonLoose<T = unknown>(text: string): T | null {
  const cleaned = text.replace(/```json\n?/gi, "").replace(/```\n?/g, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const match = cleaned.match(/[\[{][\s\S]*[\]}]/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]) as T;
    } catch {
      return null;
    }
  }
}
