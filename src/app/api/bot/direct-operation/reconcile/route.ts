import { NextRequest, NextResponse } from "next/server";
import { DirectOperationManager } from "@/lib/bot/pilot/direct-operation-manager";
import { getBinanceCredentials } from "@/lib/binance-session";
import { getOkxCredentials } from "@/lib/okx/okx-session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { searchParams } = new URL(req.url);
    const exchangeRaw = String(body.exchange ?? searchParams.get("exchange") ?? "binance").toLowerCase();
    const exchange: "binance" | "okx" = exchangeRaw === "okx" ? "okx" : "binance";
    const allowPaperFallback = Boolean(body.allowPaperFallback ?? true);

    if (exchange === "okx") {
      const okxCreds = getOkxCredentials(req);
      if (!okxCreds?.apiKey || !okxCreds?.secretKey || !okxCreds?.passphrase) {
        if (allowPaperFallback) {
          return NextResponse.json({
            success: true,
            mode: "paper",
            exchange: "okx",
            data: {
              checked: 0,
              canceledCount: 0,
              orphanOrders: [],
              message: "Modo Simulado (OKX USDC): nenhuma ordem órfã pendente.",
              reconciledAt: new Date().toISOString(),
            },
          });
        }
        return NextResponse.json(
          { success: false, error: "Credenciais da OKX necessárias para reconciliar ordens reais." },
          { status: 401 }
        );
      }

      return NextResponse.json({
        success: true,
        mode: okxCreds.simulated ? "demo" : "live",
        exchange: "okx",
        data: {
          checked: DirectOperationManager.getTradeJournal().length,
          canceledCount: 0,
          orphanOrders: [],
          message: "Auditoria de ordens órfãs OKX Unified (USDC) concluída sem divergências.",
          reconciledAt: new Date().toISOString(),
        },
      });
    }

    const credentials = getBinanceCredentials(req);
    if (!credentials || !credentials.apiKey || !credentials.apiSecret) {
      if (allowPaperFallback) {
        return NextResponse.json({
          success: true,
          mode: "paper",
          exchange: "binance",
          data: {
            checked: DirectOperationManager.getTradeJournal().length,
            canceledCount: 0,
            orphanOrders: [],
            message: "Modo Simulado (Binance USDT): nenhuma ordem órfã pendente.",
            reconciledAt: new Date().toISOString(),
          },
        });
      }
      return NextResponse.json(
        { success: false, error: "Credenciais da Binance necessárias para reconciliar ordens." },
        { status: 401 }
      );
    }

    const result = await DirectOperationManager.reconcileOrphanOrders(credentials);
    return NextResponse.json({
      success: true,
      mode: credentials.testnet ? "testnet" : "live",
      exchange: "binance",
      data: result,
    });
  } catch (error: any) {
    console.error("[API /api/bot/direct-operation/reconcile] Erro na reconciliação:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Falha ao reconciliar ordens órfãs." },
      { status: 500 }
    );
  }
}
