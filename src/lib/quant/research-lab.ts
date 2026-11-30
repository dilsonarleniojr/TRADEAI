/**
 * Quant Research Lab (Fase 13)
 * - Regime Detection (Bull, Bear, Sideways, Expansion, Compression, Crash, Recovery)
 * - Portfolio AI Optimizer
 * - Dynamic Position Sizing (Kelly Fracionário + Volatilidade + Drawdown + Confiança IA)
 */

import type { BotStrategy } from "@/lib/store/types";

export type MarketRegimeType =
  | "Bull"
  | "Bear"
  | "Sideways"
  | "Expansion"
  | "Compression"
  | "Crash"
  | "Recovery";

export interface RegimeDetectionResult {
  regime: MarketRegimeType;
  recommendedStrategy: BotStrategy;
  confidencePct: number;
}

export function detectMarketRegime(params: {
  change24hPct: number;
  atrPct: number;
  emaFastAboveSlow: boolean;
}): RegimeDetectionResult {
  const { change24hPct, atrPct, emaFastAboveSlow } = params;
  if (change24hPct <= -6.0) return { regime: "Crash", recommendedStrategy: "MEAN_REVERSION", confidencePct: 90 };
  if (change24hPct >= 5.0 && atrPct >= 2.5) return { regime: "Expansion", recommendedStrategy: "BREAKOUT", confidencePct: 85 };
  if (atrPct <= 0.8 && Math.abs(change24hPct) < 1.5) return { regime: "Compression", recommendedStrategy: "GRID", confidencePct: 80 };
  if (emaFastAboveSlow && change24hPct > 1.0) return { regime: "Bull", recommendedStrategy: "QUANT_ENSEMBLE", confidencePct: 82 };
  if (!emaFastAboveSlow && change24hPct < -1.0) return { regime: "Bear", recommendedStrategy: "RSI", confidencePct: 78 };
  if (emaFastAboveSlow && change24hPct >= -1.0 && change24hPct <= 1.0) return { regime: "Recovery", recommendedStrategy: "MACD", confidencePct: 74 };
  return { regime: "Sideways", recommendedStrategy: "GRID", confidencePct: 75 };
}

export function computeDynamicPositionSizeUsd(params: {
  accountBalanceUsd: number;
  kellyFraction: number; // 0..0.25
  atrPct: number;
  currentDrawdownPct: number;
  aiConfidencePct: number; // 0..100
  minOrderUsd?: number;
}): number {
  const {
    accountBalanceUsd,
    kellyFraction,
    atrPct,
    currentDrawdownPct,
    aiConfidencePct,
    minOrderUsd = 5.5,
  } = params;

  const base = accountBalanceUsd * Math.max(0.02, Math.min(0.25, kellyFraction));
  const volFactor = atrPct > 1.8 ? Math.max(0.45, 1.8 / atrPct) : 1.0;
  const ddFactor = currentDrawdownPct > 1.5 ? Math.max(0.4, 1 - currentDrawdownPct / 10) : 1.0;
  const aiFactor = Math.max(0.5, Math.min(1.2, aiConfidencePct / 80));

  const sized = base * volFactor * ddFactor * aiFactor;
  if (accountBalanceUsd >= minOrderUsd) {
    return parseFloat(Math.min(accountBalanceUsd * 0.95, Math.max(minOrderUsd, sized)).toFixed(2));
  }
  return 0;
}
