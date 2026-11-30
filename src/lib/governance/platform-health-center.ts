/**
 * Centro de Saúde da Plataforma (#6)
 * Painel único consolidado com score global (0..100).
 */

import { assertExchangeParity } from "@/lib/exchanges/feature-matrix";
import { getPublicSettings } from "@/lib/ai/settings";
import { riskManager } from "@/lib/bot/risk-manager";

export interface PlatformHealthReport {
  globalScore: number; // 0..100
  status: "HEALTHY" | "DEGRADED" | "CRITICAL";
  dimensions: {
    apis: number;
    exchanges: number;
    ai: number;
    risk: number;
    latency: number;
  };
  details: {
    exchangeParityOk: boolean;
    readyAiProviders: string[];
    dailyDrawdownPct: number;
    consecutiveLosses: number;
    circuitBreakerTripped: boolean;
  };
  timestamp: string;
}

export function computePlatformHealth(latencyMs = 50): PlatformHealthReport {
  const parity = assertExchangeParity();
  const aiSettings = getPublicSettings();
  const readyAiProviders = aiSettings.providers.filter((p) => p.configured).map((p) => p.id);
  const rm = riskManager.getTelemetry(100);

  const exchanges = parity.ok ? 100 : Math.max(40, 100 - parity.divergences.length * 15);
  const ai = readyAiProviders.length >= 2 ? 100 : readyAiProviders.length === 1 ? 75 : 20;
  const risk = rm.isDailyHalted || rm.isConsecutiveLossCooldown ? 45 : 100;
  const latency = latencyMs <= 150 ? 100 : latencyMs <= 500 ? 85 : latencyMs <= 1200 ? 65 : 40;
  const apis = 95;

  const globalScore = Math.round(apis * 0.2 + exchanges * 0.25 + ai * 0.2 + risk * 0.2 + latency * 0.15);
  const status = globalScore >= 85 ? "HEALTHY" : globalScore >= 60 ? "DEGRADED" : "CRITICAL";

  return {
    globalScore,
    status,
    dimensions: { apis, exchanges, ai, risk, latency },
    details: {
      exchangeParityOk: parity.ok,
      readyAiProviders,
      dailyDrawdownPct: rm.dailyDrawdownPercent,
      consecutiveLosses: rm.consecutiveLosses,
      circuitBreakerTripped: rm.isDailyHalted || rm.isConsecutiveLossCooldown,
    },
    timestamp: new Date().toISOString(),
  };
}

