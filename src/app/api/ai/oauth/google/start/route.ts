import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { buildGoogleOAuthAuthorizeUrl, resolveGoogleOAuthOrigin } from "@/lib/ai/google-oauth";
import { resolveGoogleOAuthClientCredentials } from "@/lib/ai/settings";
import { guardApiRequest } from "@/lib/auth/request-guard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const blocked = guardApiRequest(request, { rateLimit: { limit: 15, windowMs: 60_000, scope: "ai-oauth-start" } });
  if (blocked) return blocked;

  const clientCfg = resolveGoogleOAuthClientCredentials();
  if (!clientCfg) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Informe o Google Client ID e Client Secret em Configurações → Motor de IA (Gemini) para conectar com Google.",
      },
      { status: 400 }
    );
  }

  const origin = resolveGoogleOAuthOrigin(request);
  const state = crypto.randomBytes(24).toString("hex");
  const authUrl = buildGoogleOAuthAuthorizeUrl(origin, state, clientCfg);

  const response = NextResponse.redirect(authUrl);
  response.cookies.set("tradeai_google_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return response;
}
