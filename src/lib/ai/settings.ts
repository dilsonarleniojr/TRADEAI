// Configuração do motor de IA, guardada no servidor em .data/ai-settings.json (fora do git).
// Chaves digitadas na tela ficam cifradas (AES-256-GCM); a resposta da API nunca as devolve.

import fs from "fs";
import path from "path";
import { sealSecret, openSecret } from "@/lib/secret-box";
import { AI_PROVIDERS, DEFAULT_PROVIDER, getProvider, isProviderId, type AIProviderId } from "./providers";
import { parseServiceAccountJson, type VertexConfig } from "./vertex-auth";
import {
  getGoogleOAuthClientConfig,
  refreshGoogleOAuthToken,
  type GoogleOAuthCredentials,
} from "./google-oauth";

interface StoredVertexSettings {
  projectId?: string;
  location?: string;
  serviceAccount?: string; // JSON completo cifrado com sealSecret
  clientEmail?: string;
}

interface StoredGoogleOAuthSettings {
  clientId?: string;     // cifrado com sealSecret
  clientSecret?: string; // cifrado com sealSecret
  accessToken?: string;  // cifrado com sealSecret
  refreshToken?: string; // cifrado com sealSecret
  expiresAt?: number;
  email?: string;
}

interface StoredSettings {
  provider: AIProviderId;
  activeProviders?: AIProviderId[]; // Provedores ativos para modo Multi-IA
  multiAiEnabled?: boolean;         // Flag para ativar modo Multi-IA simultâneo
  models: Partial<Record<AIProviderId, string>>;
  keys: Partial<Record<AIProviderId, string>>; // cifradas separadamente por IA
  vertex?: StoredVertexSettings;
  googleOAuth?: StoredGoogleOAuthSettings;
}

const FILE = path.join(process.cwd(), ".data", "ai-settings.json");

const DEFAULT_ACTIVE_PROVIDERS: AIProviderId[] = ["gemini", "openrouter", "groq"];

const DEFAULT_MODELS: Partial<Record<AIProviderId, string>> = {
  gemini: "gemini-3.5-flash-lite",
  openrouter: "nvidia/nemotron-3-ultra-550b-a55b:free",
  groq: "openai/gpt-oss-120b",
};

function read(): StoredSettings {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    const primary = isProviderId(raw.provider) ? raw.provider : DEFAULT_PROVIDER;
    const active = Array.isArray(raw.activeProviders)
      ? (raw.activeProviders.filter(isProviderId) as AIProviderId[])
      : DEFAULT_ACTIVE_PROVIDERS;

    return {
      provider: primary,
      activeProviders: active.length > 0 ? active : DEFAULT_ACTIVE_PROVIDERS,
      multiAiEnabled: typeof raw.multiAiEnabled === "boolean" ? raw.multiAiEnabled : true,
      models: {
        ...DEFAULT_MODELS,
        ...(typeof raw.models === "object" && raw.models ? raw.models : {}),
      },
      keys: typeof raw.keys === "object" && raw.keys ? raw.keys : {},
      vertex: typeof raw.vertex === "object" && raw.vertex ? raw.vertex : undefined,
      googleOAuth: typeof raw.googleOAuth === "object" && raw.googleOAuth ? raw.googleOAuth : undefined,
    };
  } catch {
    return {
      provider: DEFAULT_PROVIDER,
      activeProviders: DEFAULT_ACTIVE_PROVIDERS,
      multiAiEnabled: true,
      models: { ...DEFAULT_MODELS },
      keys: {},
      vertex: undefined,
      googleOAuth: undefined,
    };
  }
}

function write(s: StoredSettings) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
}

export type KeySource = "app" | "env" | "vertex" | "google_oauth" | null;

export function resolveGoogleOAuthClientCredentials(): {
  clientId: string;
  clientSecret: string;
} | null {
  const envCfg = getGoogleOAuthClientConfig();
  if (envCfg) {
    return envCfg;
  }
  const s = read();
  const appId = s.googleOAuth?.clientId ? openSecret(s.googleOAuth.clientId) : null;
  const appSecret = s.googleOAuth?.clientSecret ? openSecret(s.googleOAuth.clientSecret) : null;
  if (appId && appSecret) {
    return { clientId: appId, clientSecret: appSecret };
  }
  return null;
}

export function hasGoogleOAuthConfigured(): boolean {
  const s = read();
  return Boolean(s.googleOAuth?.accessToken && (openSecret(s.googleOAuth.accessToken) || s.googleOAuth.refreshToken));
}

export function saveGoogleOAuthCredentials(creds: GoogleOAuthCredentials): void {
  const s = read();
  const prev = s.googleOAuth;
  s.googleOAuth = {
    ...prev,
    accessToken: sealSecret(creds.accessToken),
    refreshToken: creds.refreshToken ? sealSecret(creds.refreshToken) : prev?.refreshToken,
    expiresAt: creds.expiresAt,
    email: creds.email || prev?.email,
  };
  write(s);
}

export async function getGoogleOAuthAccessToken(): Promise<string | null> {
  const s = read();
  if (!s.googleOAuth?.accessToken) return null;

  const accessToken = openSecret(s.googleOAuth.accessToken);
  const expiresAt = Number(s.googleOAuth.expiresAt || 0);
  if (accessToken && expiresAt - Date.now() > 300_000) {
    return accessToken;
  }

  const refreshToken = s.googleOAuth.refreshToken ? openSecret(s.googleOAuth.refreshToken) : null;
  if (!refreshToken) {
    return accessToken || null;
  }

  const refreshed = await refreshGoogleOAuthToken(refreshToken, resolveGoogleOAuthClientCredentials());
  s.googleOAuth = {
    ...s.googleOAuth,
    accessToken: sealSecret(refreshed.accessToken),
    expiresAt: refreshed.expiresAt,
  };
  write(s);
  return refreshed.accessToken;
}

export function resolveVertexConfig(): VertexConfig | null {
  const s = read();
  if (s.vertex?.serviceAccount) {
    const decrypted = openSecret(s.vertex.serviceAccount);
    if (decrypted) {
      try {
        const sa = parseServiceAccountJson(decrypted);
        return {
          projectId: s.vertex.projectId?.trim() || sa.project_id,
          location: s.vertex.location?.trim() || process.env.VERTEX_LOCATION || "us-central1",
          serviceAccount: sa,
          source: "app",
        };
      } catch {
        // fallback para env se JSON salvo estiver corrompido
      }
    }
  }

  const envJson = process.env.VERTEX_SERVICE_ACCOUNT_JSON;
  const envCredPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  let rawEnvSa: string | null = envJson || null;
  if (!rawEnvSa && envCredPath && fs.existsSync(envCredPath)) {
    try {
      rawEnvSa = fs.readFileSync(envCredPath, "utf8");
    } catch {
      rawEnvSa = null;
    }
  }

  if (rawEnvSa) {
    try {
      const sa = parseServiceAccountJson(rawEnvSa);
      return {
        projectId:
          process.env.VERTEX_PROJECT_ID?.trim() ||
          process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
          sa.project_id,
        location: process.env.VERTEX_LOCATION?.trim() || "us-central1",
        serviceAccount: sa,
        source: "env",
      };
    } catch {
      return null;
    }
  }

  return null;
}

export function isProviderReady(id: AIProviderId): boolean {
  if (id === "gemini" && hasGoogleOAuthConfigured()) {
    return true;
  }
  if ((id === "gemini" || id === "claude") && resolveVertexConfig()) {
    return true;
  }
  return !!resolveApiKey(id).key;
}

export function resolveApiKey(id: AIProviderId): { key: string | null; source: KeySource } {
  const sealed = read().keys[id];
  if (sealed) {
    const key = openSecret(sealed);
    if (key) return { key, source: "app" };
  }
  for (const name of getProvider(id).envKeys) {
    const v = process.env[name];
    if (v) return { key: v, source: "env" };
  }
  return { key: null, source: null };
}

export function getActiveProvider(): AIProviderId {
  return read().provider;
}

/** Retorna lista de provedores ativos habilitados para uso simultâneo */
export function getActiveProvidersList(): AIProviderId[] {
  const s = read();
  if (!s.multiAiEnabled) return [s.provider];
  const configured = AI_PROVIDERS.filter((p) => isProviderReady(p.id)).map((p) => p.id);
  const explicit = s.activeProviders && s.activeProviders.length > 0 ? s.activeProviders : [s.provider];
  // Em modo Multi-IA, inclui os selecionados e quaisquer outros motores recém-configurados (ex: OpenRouter/Groq via .env)
  const merged = Array.from(new Set([...explicit, ...configured]));
  return merged.length > 0 ? merged : [s.provider];
}

export function getModel(id: AIProviderId): string {
  const custom = read().models[id];
  if (custom) return custom;
  if (id === "gemini" && process.env.GEMINI_MODEL) {
    return process.env.GEMINI_MODEL;
  }
  return getProvider(id).defaultModel;
}

export interface PublicSettings {
  provider: AIProviderId;
  activeProviders: AIProviderId[];
  multiAiEnabled: boolean;
  providers: {
    id: AIProviderId;
    name: string;
    vendor: string;
    model: string;
    configured: boolean;
    active: boolean; // se está na lista de ativos simultâneos
    keySource: KeySource;
    authMode: "google_oauth" | "vertex_oauth" | "api_key" | null;
    envKey: string | null;
  }[];
  googleOAuth: {
    configured: boolean;
    clientConfigured: boolean;
    email: string | null;
  };
  vertex: {
    configured: boolean;
    projectId: string | null;
    location: string;
    clientEmail: string | null;
    source: "app" | "env" | null;
  };
}

export function getPublicSettings(): PublicSettings {
  const s = read();
  const activeSet = new Set(s.activeProviders || [s.provider]);
  const vertexCfg = resolveVertexConfig();
  const googleOAuthReady = hasGoogleOAuthConfigured();

  return {
    provider: s.provider,
    activeProviders: s.activeProviders || [s.provider],
    multiAiEnabled: s.multiAiEnabled ?? true,
    providers: AI_PROVIDERS.map((p) => {
      const { key, source } = resolveApiKey(p.id);
      const viaGoogleOAuth = p.id === "gemini" && googleOAuthReady;
      const viaVertex = !viaGoogleOAuth && (p.id === "gemini" || p.id === "claude") && !!vertexCfg;
      return {
        id: p.id,
        name: p.name,
        vendor: p.vendor,
        model: s.models[p.id] || p.defaultModel,
        configured: viaGoogleOAuth || viaVertex || !!key,
        active: activeSet.has(p.id),
        keySource: viaGoogleOAuth ? "google_oauth" : viaVertex ? "vertex" : source,
        authMode: viaGoogleOAuth ? "google_oauth" : viaVertex ? "vertex_oauth" : key ? "api_key" : null,
        envKey: !viaGoogleOAuth && !viaVertex && source === "env" ? p.envKeys.find((n) => process.env[n]) ?? null : null,
      };
    }),
    googleOAuth: {
      configured: googleOAuthReady,
      clientConfigured: Boolean(resolveGoogleOAuthClientCredentials()),
      email: s.googleOAuth?.email ?? null,
    },
    vertex: {
      configured: !!vertexCfg,
      projectId: vertexCfg?.projectId ?? s.vertex?.projectId ?? null,
      location: vertexCfg?.location ?? s.vertex?.location ?? process.env.VERTEX_LOCATION ?? "us-central1",
      clientEmail: vertexCfg?.serviceAccount.client_email ?? s.vertex?.clientEmail ?? null,
      source: vertexCfg?.source ?? null,
    },
  };
}

export interface SettingsUpdate {
  provider?: AIProviderId;
  activeProviders?: AIProviderId[];
  multiAiEnabled?: boolean;
  /** Provedor ao qual model/apiKey/clearKey se referem (padrão: o provider da atualização ou o ativo). */
  target?: AIProviderId;
  model?: string;
  apiKey?: string;
  clearKey?: boolean;
  vertexProjectId?: string;
  vertexLocation?: string;
  vertexServiceAccountJson?: string;
  clearVertex?: boolean;
  clearGoogleOAuth?: boolean;
  googleOAuthClientId?: string;
  googleOAuthClientSecret?: string;
}

export function updateSettings(u: SettingsUpdate): void {
  const s = read();
  const target = u.target ?? u.provider ?? s.provider;

  if (u.provider && isProviderId(u.provider)) {
    s.provider = u.provider;
  }

  if (Array.isArray(u.activeProviders)) {
    s.activeProviders = u.activeProviders.filter(isProviderId);
  }

  if (typeof u.multiAiEnabled === "boolean") {
    s.multiAiEnabled = u.multiAiEnabled;
  }

  if (typeof u.model === "string") {
    const m = u.model.trim();
    if (m) s.models[target] = m;
    else delete s.models[target];
  }

  if (u.clearKey) {
    delete s.keys[target];
  }

  if (typeof u.apiKey === "string" && u.apiKey.trim()) {
    s.keys[target] = sealSecret(u.apiKey.trim());
  }

  if (u.clearGoogleOAuth) {
    if (s.googleOAuth) {
      delete s.googleOAuth.accessToken;
      delete s.googleOAuth.refreshToken;
      delete s.googleOAuth.expiresAt;
      delete s.googleOAuth.email;
    }
  }

  if (typeof u.googleOAuthClientId === "string" && u.googleOAuthClientId.trim()) {
    s.googleOAuth = {
      ...(s.googleOAuth || {}),
      clientId: sealSecret(u.googleOAuthClientId.trim()),
    };
  }
  if (typeof u.googleOAuthClientSecret === "string" && u.googleOAuthClientSecret.trim()) {
    s.googleOAuth = {
      ...(s.googleOAuth || {}),
      clientSecret: sealSecret(u.googleOAuthClientSecret.trim()),
    };
  }

  if (u.clearVertex) {
    delete s.vertex;
  } else {
    const nextVertex: StoredVertexSettings = { ...(s.vertex || {}) };
    if (typeof u.vertexProjectId === "string" && u.vertexProjectId.trim()) {
      nextVertex.projectId = u.vertexProjectId.trim();
    }
    if (typeof u.vertexLocation === "string" && u.vertexLocation.trim()) {
      nextVertex.location = u.vertexLocation.trim();
    }
    if (typeof u.vertexServiceAccountJson === "string" && u.vertexServiceAccountJson.trim()) {
      const sa = parseServiceAccountJson(u.vertexServiceAccountJson);
      nextVertex.serviceAccount = sealSecret(JSON.stringify(sa));
      nextVertex.clientEmail = sa.client_email;
      if (!nextVertex.projectId) {
        nextVertex.projectId = sa.project_id;
      }
    }
    if (Object.keys(nextVertex).length > 0) {
      s.vertex = nextVertex;
    }
  }

  write(s);
}
