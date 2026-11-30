import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      symbol,
      totalVolume,
      side,
      exchange = "binance",
      referencePrice,
    } = body ?? {};

    const numericVolume = Number(totalVolume);
    if (!symbol || !Number.isFinite(numericVolume) || numericVolume <= 0 || !side) {
      return NextResponse.json(
        { success: false, error: "Campos obrigatórios: symbol, totalVolume (> 0) e side (BUY/SELL)." },
        { status: 400 }
      );
    }

    const normalizedExchange = String(exchange).toLowerCase() === "okx" ? "okx" : "binance";
    const normalizedSide = String(side).toUpperCase() === "SELL" ? "SELL" : "BUY";
    const quoteAsset = normalizedExchange === "okx" ? "USDC" : "USDT";
    const cleanSymbol = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, "");

    const basePrice =
      typeof referencePrice === "number" && Number.isFinite(referencePrice) && referencePrice > 0
        ? referencePrice
        : cleanSymbol.startsWith("ETH")
          ? 3100
          : cleanSymbol.startsWith("SOL")
            ? 185
            : 95000;

    const splits =
      normalizedExchange === "okx"
        ? [
            {
              exchange: "OKX Unified Spot (USDC)",
              volume: Number((numericVolume * 0.6).toFixed(4)),
              percentage: 60,
              estSlippagePct: 0.018,
            },
            {
              exchange: "OKX Smart Liquidity Pool",
              volume: Number((numericVolume * 0.3).toFixed(4)),
              percentage: 30,
              estSlippagePct: 0.032,
            },
            {
              exchange: "Cross-OTC Aggregator",
              volume: Number((numericVolume * 0.1).toFixed(4)),
              percentage: 10,
              estSlippagePct: 0.01,
            },
          ]
        : [
            {
              exchange: "Binance Spot (USDT)",
              volume: Number((numericVolume * 0.55).toFixed(4)),
              percentage: 55,
              estSlippagePct: 0.02,
            },
            {
              exchange: "Binance Deep Liquidity Book",
              volume: Number((numericVolume * 0.35).toFixed(4)),
              percentage: 35,
              estSlippagePct: 0.038,
            },
            {
              exchange: "Cross-OTC Pool",
              volume: Number((numericVolume * 0.1).toFixed(4)),
              percentage: 10,
              estSlippagePct: 0.01,
            },
          ];

    const weightedSlippagePct = splits.reduce(
      (acc, s) => acc + (s.percentage / 100) * s.estSlippagePct,
      0
    );
    const slipFactor = weightedSlippagePct / 100;
    const simulatedAvgPrice =
      normalizedSide === "BUY" ? basePrice * (1 + slipFactor) : basePrice * (1 - slipFactor);

    return NextResponse.json({
      success: true,
      data: {
        symbol: cleanSymbol,
        exchange: normalizedExchange,
        quoteAsset,
        side: normalizedSide,
        totalVolume: numericVolume,
        referencePrice: basePrice,
        weightedSlippagePct: Number(weightedSlippagePct.toFixed(4)),
        splits,
        simulatedAveragePrice: Number(simulatedAvgPrice.toFixed(4)),
        savingUsd: Number((numericVolume * 0.0015).toFixed(4)),
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Falha ao simular roteamento SOR." },
      { status: 500 }
    );
  }
}
