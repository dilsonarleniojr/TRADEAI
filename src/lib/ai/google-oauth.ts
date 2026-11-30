export interface GoogleOAuthCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email?: string;
  name?: string;
}

/**
 * Resolve a origem pública da requisição evitando `0.0.0.0` gerado pelo Next.js dentro do Docker.
 */
export function resolveGoogleOAuthOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = request.headers.get("host")?.split(",")[0]?.trim();
  const rawHost = forwardedHost || hostHeader || url.host;
  const host = rawHost.startsWith("0.0.0.0") ? rawHost.replace(/^0\.0\.0\.0/, "localhost") : rawHost;

  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || url.protocol.replace(":", "") || "http";

  return `${proto}://${host}`;
}

export function getGoogleOAuthClientConfig(): {
  clientId: string;
  clientSecret: string;
} | null {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function buildGoogleOAuthAuthorizeUrl(
  origin: string,
  state: string,
  overrideCfg?: { clientId: string; clientSecret: string } | null
): string {
  const cfg = overrideCfg ?? getGoogleOAuthClientConfig();
  if (!cfg) {
    throw new Error(
      "GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET não configurados."
    );
  }
  const redirectUri = `${origin}/api/ai/oauth/google/callback`;
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [
      "https://www.googleapis.com/auth/generative-language.retriever",
      "https://www.googleapis.com/auth/cloud-platform",
      "openid",
      "email",
    ].join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleOAuthCode(
  code: string,
  origin: string,
  overrideCfg?: { clientId: string; clientSecret: string } | null
): Promise<GoogleOAuthCredentials> {
  const cfg = overrideCfg ?? getGoogleOAuthClientConfig();
  if (!cfg) {
    throw new Error(
      "GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET não configurados."
    );
  }
  const redirectUri = `${origin}/api/ai/oauth/google/callback`;
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha na troca do código Google OAuth (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error("Google OAuth não retornou access_token.");
  }

  let email: string | undefined;
  let name: string | undefined;
  try {
    const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${json.access_token}` },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    if (userRes.ok) {
      const userJson = (await userRes.json()) as { email?: string; name?: string };
      if (userJson.email) email = userJson.email;
      if (userJson.name) name = userJson.name;
    }
  } catch {
    // opcional
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || "",
    expiresAt: Date.now() + Math.max(60, Number(json.expires_in ?? 3600)) * 1000,
    email,
    name,
  };
}

export async function refreshGoogleOAuthToken(
  refreshToken: string,
  overrideCfg?: { clientId: string; clientSecret: string } | null
): Promise<{ accessToken: string; expiresAt: number }> {
  const cfg = overrideCfg ?? getGoogleOAuthClientConfig();
  if (!cfg) {
    throw new Error(
      "GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET não configurados."
    );
  }
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha ao renovar token Google OAuth (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error("Google OAuth não retornou access_token na renovação.");
  }

  return {
    accessToken: json.access_token,
    expiresAt: Date.now() + Math.max(60, Number(json.expires_in ?? 3600)) * 1000,
  };
}
