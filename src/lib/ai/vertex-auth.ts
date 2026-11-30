import crypto from "node:crypto";

export interface VertexServiceAccount {
  type: "service_account";
  project_id: string;
  private_key_id?: string;
  private_key: string;
  client_email: string;
  token_uri?: string;
}

export interface VertexConfig {
  projectId: string;
  location: string;
  serviceAccount: VertexServiceAccount;
  source: "app" | "env";
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Faz parsing e validação estrita do JSON de Service Account do Google Cloud.
 */
export function parseServiceAccountJson(raw: string): VertexServiceAccount {
  const trimmed = raw.trim();
  const decoded = trimmed.startsWith("{")
    ? trimmed
    : Buffer.from(trimmed, "base64").toString("utf8").trim();

  const parsed = JSON.parse(decoded) as Partial<VertexServiceAccount>;
  if (
    !parsed ||
    parsed.type !== "service_account" ||
    typeof parsed.client_email !== "string" ||
    !parsed.client_email.includes("@") ||
    typeof parsed.private_key !== "string" ||
    !parsed.private_key.includes("BEGIN") ||
    typeof parsed.project_id !== "string" ||
    !parsed.project_id.trim()
  ) {
    throw new Error(
      "Service Account JSON inválido: verifique os campos type, project_id, client_email e private_key."
    );
  }

  return parsed as VertexServiceAccount;
}

/**
 * Obtém um OAuth 2.0 Access Token (Bearer) para a API do Google Cloud Vertex AI
 * usando JWT Assertion (RS256), renovando automaticamente antes da expiração.
 */
export async function getVertexAccessToken(sa: VertexServiceAccount): Promise<string> {
  const cacheKey = `${sa.client_email}:${sa.project_id}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt - Date.now() > 300_000) {
    return cached.accessToken;
  }

  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const nowSec = Math.floor(Date.now() / 1000);

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha ao obter token OAuth do Google Cloud (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error("Google OAuth2 não retornou access_token.");
  }

  const expiresInMs = Math.max(60, Number(json.expires_in ?? 3600)) * 1000;
  tokenCache.set(cacheKey, {
    accessToken: json.access_token,
    expiresAt: Date.now() + expiresInMs,
  });

  return json.access_token;
}

const VERTEX_GEMINI_MODEL_ALIASES: Record<string, string> = {
  "gemini-flash-lite-latest": "gemini-2.5-flash-lite",
  "gemini-2.5-flash": "gemini-2.5-flash",
  "gemini-2.5-pro": "gemini-2.5-pro",
  "gemini-2.0-flash": "gemini-2.0-flash",
  "gemini-1.5-flash": "gemini-2.0-flash",
  "gemini-1.5-pro": "gemini-2.5-pro",
};

const VERTEX_CLAUDE_MODEL_ALIASES: Record<string, string> = {
  "claude-sonnet-5-5": "claude-sonnet-4-5@20250929",
  "claude-sonnet-5": "claude-sonnet-4-5@20250929",
  "claude-haiku-4-5-20251001": "claude-haiku-4-5@20251001",
  "claude-opus-5-5": "claude-opus-4-1@20250805",
  "claude-fable-5": "claude-sonnet-4-5@20250929",
  "claude-3-5-sonnet-latest": "claude-3-5-sonnet-v2@20241022",
};

export function toVertexGeminiModel(model: string): string {
  const clean = model.trim();
  const base = VERTEX_GEMINI_MODEL_ALIASES[clean] || clean;
  return base.startsWith("google/") ? base : `google/${base}`;
}

export function toVertexClaudeModel(model: string): string {
  const clean = model.trim();
  return VERTEX_CLAUDE_MODEL_ALIASES[clean] || clean;
}

export function getVertexOpenAIBaseUrl(projectId: string, location: string): string {
  const loc = location.trim() || "us-central1";
  const host = loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(loc)}/endpoints/openapi`;
}

export function getVertexClaudeRawPredictUrl(
  projectId: string,
  location: string,
  model: string
): string {
  const loc = location.trim() || "us-central1";
  const host = loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`;
  const vertexModel = toVertexClaudeModel(model);
  return `https://${host}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(loc)}/publishers/anthropic/models/${encodeURIComponent(vertexModel)}:rawPredict`;
}
