/**
 * Fase 25 — Production Readiness Score (AGY Institutional Governance)
 *
 * Pesos mandatórios:
 * - Frontend Coverage: 20%
 * - Backend Coverage:  15%
 * - Exchange Parity:   15%
 * - Tests:             15%
 * - Performance:       10%
 * - Security:          10%
 * - UX:                10%
 * - Observability:      5%
 */

export interface ProductionReadinessInput {
  frontendCoveragePct: number; // 0-100
  backendCoveragePct: number;  // 0-100
  exchangeParityPct: number;   // 0-100
  testsScorePct: number;       // 0-100
  performanceScorePct: number; // 0-100
  securityScorePct: number;    // 0-100
  uxScorePct: number;          // 0-100
  observabilityScorePct: number; // 0-100
  monolithicFilesCount?: number;
}

export interface ProductionReadinessReport {
  productReadinessScore: number;
  approvedForProduction: boolean;
  weights: Record<string, number>;
  breakdown: Record<string, { raw: number; weight: number; weighted: number }>;
  blockers: string[];
}

export const PRODUCTION_READINESS_WEIGHTS = {
  frontendCoverage: 0.20,
  backendCoverage: 0.15,
  exchangeParity: 0.15,
  tests: 0.15,
  performance: 0.10,
  security: 0.10,
  ux: 0.10,
  observability: 0.05,
} as const;

function clamp100(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

export function computeProductionReadinessScore(
  input: ProductionReadinessInput
): ProductionReadinessReport {
  const raw = {
    frontendCoverage: clamp100(input.frontendCoveragePct),
    backendCoverage: clamp100(input.backendCoveragePct),
    exchangeParity: clamp100(input.exchangeParityPct),
    tests: clamp100(input.testsScorePct),
    performance: clamp100(input.performanceScorePct),
    security: clamp100(input.securityScorePct),
    ux: clamp100(input.uxScorePct),
    observability: clamp100(input.observabilityScorePct),
  };

  const breakdown: Record<string, { raw: number; weight: number; weighted: number }> = {};
  let totalWeighted = 0;

  for (const [key, weight] of Object.entries(PRODUCTION_READINESS_WEIGHTS)) {
    const k = key as keyof typeof raw;
    const weighted = Number((raw[k] * weight).toFixed(2));
    breakdown[key] = { raw: raw[k], weight: weight * 100, weighted };
    totalWeighted += raw[k] * weight;
  }

  // Penalidade arquitetural se existirem arquivos monolíticos (> 800 linhas)
  const monolithCount = input.monolithicFilesCount ?? 0;
  const monolithPenalty = monolithCount > 0 ? Math.min(15, monolithCount * 0.5) : 0;
  const productReadinessScore = Math.max(
    0,
    Math.min(100, Number((totalWeighted - monolithPenalty).toFixed(2)))
  );

  const blockers: string[] = [];
  if (raw.frontendCoverage < 100) {
    blockers.push(`Frontend Coverage em ${raw.frontendCoverage}% (exigido: 100%).`);
  }
  if (raw.exchangeParity < 100) {
    blockers.push(`Exchange Parity em ${raw.exchangeParity}% (exigido: 100% Binance ↔ OKX).`);
  }
  if (monolithCount > 0) {
    blockers.push(`${monolithCount} arquivo(s) monolítico(s) > 800 linhas pendente(s) de modularização.`);
  }
  if (raw.security < 95) {
    blockers.push(`Security Score em ${raw.security}/100 (mínimo: 95/100).`);
  }

  return {
    productReadinessScore,
    approvedForProduction: blockers.length === 0 && productReadinessScore >= 99,
    weights: {
      frontendCoverage: 20,
      backendCoverage: 15,
      exchangeParity: 15,
      tests: 15,
      performance: 10,
      security: 10,
      ux: 10,
      observability: 5,
    },
    breakdown,
    blockers,
  };
}
