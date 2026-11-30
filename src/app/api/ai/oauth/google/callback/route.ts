import { NextRequest, NextResponse } from "next/server";
import { exchangeGoogleOAuthCode, resolveGoogleOAuthOrigin } from "@/lib/ai/google-oauth";
import { resolveGoogleOAuthClientCredentials, saveGoogleOAuthCredentials } from "@/lib/ai/settings";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = resolveGoogleOAuthOrigin(request);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const expectedState = request.cookies.get("tradeai_google_oauth_state")?.value;

  if (error) {
    return NextResponse.redirect(`${origin}/?google_oauth=error&reason=${encodeURIComponent(error)}`);
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(`${origin}/?google_oauth=error&reason=invalid_state`);
  }

  try {
    const creds = await exchangeGoogleOAuthCode(code, origin, resolveGoogleOAuthClientCredentials());
    saveGoogleOAuthCredentials(creds);
    const res = NextResponse.redirect(`${origin}/?google_oauth=connected`);
    res.cookies.delete("tradeai_google_oauth_state");
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    const res = NextResponse.redirect(`${origin}/?google_oauth=error&reason=${encodeURIComponent(msg)}`);
    res.cookies.delete("tradeai_google_oauth_state");
    return res;
  }
}
