import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { buildGoogleOAuthAuthorizeUrl, getGoogleOAuthClientConfig } from "@/lib/ai/google-oauth";
import { guardApiRequest } from "@/lib/auth/request-guard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const blocked = guardApiRequest(request, { rateLimit: { limit: 15, windowMs: 60_000, scope: "ai-oauth-start" } });
  if (blocked) return blocked;

  if (!getGoogleOAuthClientConfig()) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Configure GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET no .env para usar o login com Conta Google.",
      },
      { status: 400 }
    );
  }

  const origin = new URL(request.url).origin;
  const state = crypto.randomBytes(24).toString("hex");
  const authUrl = buildGoogleOAuthAuthorizeUrl(origin, state);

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
