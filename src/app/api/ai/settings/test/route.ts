import { NextRequest, NextResponse } from "next/server";
import { AIUnavailableError, testAIProvider } from "@/lib/ai-client";
import { getActiveProvider, getModel } from "@/lib/ai/settings";
import { isProviderId } from "@/lib/ai/providers";

export const dynamic = "force-dynamic";

const TEST_ROUTE_CACHE_TTL_MS = 60_000;
const testRouteCache = new Map<string, { model: string; latencyMs: number; expiresAt: number }>();

/** POST { provider?, force? } → testa conectividade real e latência do motor de IA selecionado (com cache 60s). */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const requested = body && typeof body === "object" ? body.provider : undefined;
  const force = Boolean(body && typeof body === "object" && body.force);
  const provider = requested ?? getActiveProvider();

  if (!isProviderId(provider)) {
    return NextResponse.json(
      { success: false, error: "Provedor de IA inválido." },
      { status: 400 }
    );
  }

  if (!force) {
    const cached = testRouteCache.get(provider);
    if (cached && cached.expiresAt > Date.now()) {
      return NextResponse.json({
        success: true,
        provider,
        model: cached.model,
        latencyMs: cached.latencyMs,
        cached: true,
      });
    }
  }

  try {
    const result = await testAIProvider(provider);
    testRouteCache.set(provider, {
      model: result.model,
      latencyMs: result.latencyMs,
      expiresAt: Date.now() + TEST_ROUTE_CACHE_TTL_MS,
    });
    return NextResponse.json({
      success: true,
      provider,
      model: result.model,
      latencyMs: result.latencyMs,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Falha desconhecida ao testar provedor de IA.";
    return NextResponse.json(
      {
        success: false,
        provider,
        model: getModel(provider),
        error: message,
      },
      { status: err instanceof AIUnavailableError ? 200 : 500 }
    );
  }
}

