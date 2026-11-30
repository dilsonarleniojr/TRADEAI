/**
 * AI Governance Engine
 * --------------------
 * Camada de governança pré-execução para sinais e recomendações de IA:
 * 1. Validação estrutural e temporal (Data Freshness <= 10 min)
 * 2. Score mínimo de confiança
 * 3. Consenso Multi-Modelo (quando há múltiplos provedores avaliando o ativo)
 * 4. Veto por Risco (Circuit Breakers e Spread máximo)
 */

import { riskManager } from "@/lib/bot/risk-manager";

export interface GovernanceSignalInput {
  symbol: string;
  action: "BUY" | "SELL" | "HOLD";
  confidence: number; // 0..1 ou 0..100
  provider?: string;
  createdAt?: string | number;
}

export interface GovernanceEvaluationInput {
  primary: GovernanceSignalInput;
  peers?: GovernanceSignalInput[];
  minConfidencePct?: number;
  maxAgeMs?: number;
  spreadPercent?: number;
  maxSpreadPercent?: number;
  totalNavUsdt?: number;
}

export interface GovernanceDecision {
  approved: boolean;
  symbol: string;
  action: "BUY" | "SELL" | "HOLD";
  governanceScore: number; // 0..100
  confidencePct: number;
  consensusPct: number;
  reasons: string[];
  vetoedBy?: "INVALID_SIGNAL" | "STALE_SIGNAL" | "LOW_CONFIDENCE" | "NO_CONSENSUS" | "RISK_CIRCUIT_BREAKER" | "HIGH_SPREAD";
}

function normalizeConfidencePct(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return raw <= 1 ? raw * 100 : Math.min(100, raw);
}

export class AIGovernanceEngine {
  static evaluate(input: GovernanceEvaluationInput): GovernanceDecision {
    const {
      primary,
      peers = [],
      minConfidencePct = 65,
      maxAgeMs = 10 * 60 * 1000,
      spreadPercent,
      maxSpreadPercent = 0.35,
      totalNavUsdt = 100,
    } = input;

    const symbol = String(primary?.symbol || "").trim().toUpperCase();
    const action = primary?.action || "HOLD";
    const confidencePct = normalizeConfidencePct(primary?.confidence ?? 0);
    const reasons: string[] = [];

    if (!symbol || !["BUY", "SELL", "HOLD"].includes(action)) {
      return {
        approved: false,
        symbol,
        action: "HOLD",
        governanceScore: 0,
        confidencePct,
        consensusPct: 0,
        reasons: ["Sinal inválido ou símbolo ausente."],
        vetoedBy: "INVALID_SIGNAL",
      };
    }

    if (action === "HOLD") {
      return {
        approved: false,
        symbol,
        action: "HOLD",
        governanceScore: Math.round(confidencePct * 0.5),
        confidencePct,
        consensusPct: 100,
        reasons: ["Sinal neutro (HOLD) — nenhuma execução solicitada."],
      };
    }

    // 1. Data Freshness
    if (primary.createdAt) {
      const ts = typeof primary.createdAt === "number" ? primary.createdAt : new Date(primary.createdAt).getTime();
      if (Number.isFinite(ts) && Date.now() - ts > maxAgeMs) {
        return {
          approved: false,
          symbol,
          action,
          governanceScore: 0,
          confidencePct,
          consensusPct: 0,
          reasons: [`Sinal obsoleto (idade > ${Math.round(maxAgeMs / 60000)} min).`],
          vetoedBy: "STALE_SIGNAL",
        };
      }
    }

    // 2. Score mínimo de confiança
    if (confidencePct < minConfidencePct) {
      return {
        approved: false,
        symbol,
        action,
        governanceScore: Math.round(confidencePct * 0.6),
        confidencePct,
        consensusPct: 0,
        reasons: [`Confiança (${confidencePct.toFixed(0)}%) abaixo do mínimo (${minConfidencePct}%).`],
        vetoedBy: "LOW_CONFIDENCE",
      };
    }

    // 3. Consenso Multi-Modelo
    const allVotes = [primary, ...peers.filter((p) => String(p.symbol || "").trim().toUpperCase() === symbol)];
    const sameActionCount = allVotes.filter((v) => v.action === action).length;
    const opposingCount = allVotes.filter((v) => v.action !== "HOLD" && v.action !== action).length;
    const consensusPct = Math.round((sameActionCount / allVotes.length) * 100);

    if (opposingCount > 0 && consensusPct < 50) {
      return {
        approved: false,
        symbol,
        action,
        governanceScore: Math.round(confidencePct * 0.4),
        confidencePct,
        consensusPct,
        reasons: [`Conflito multi-modelo: consenso de ${consensusPct}% (${sameActionCount}/${allVotes.length}) com ${opposingCount} voto(s) oposto(s).`],
        vetoedBy: "NO_CONSENSUS",
      };
    }
    reasons.push(`Consenso multi-modelo: ${consensusPct}% (${sameActionCount}/${allVotes.length}).`);

    // 4. Veto por Risco (Circuit Breaker & Spread)
    if (action === "BUY") {
      const cb = riskManager.checkCircuitBreakers(totalNavUsdt);
      if (cb.blocked) {
        return {
          approved: false,
          symbol,
          action,
          governanceScore: 0,
          confidencePct,
          consensusPct,
          reasons: [`Veto de risco: ${cb.reason || "Circuit Breaker ativo"}.`],
          vetoedBy: "RISK_CIRCUIT_BREAKER",
        };
      }
      if (typeof spreadPercent === "number" && Number.isFinite(spreadPercent) && spreadPercent > maxSpreadPercent) {
        return {
          approved: false,
          symbol,
          action,
          governanceScore: 15,
          confidencePct,
          consensusPct,
          reasons: [`Veto de liquidez: spread ${spreadPercent.toFixed(2)}% > ${maxSpreadPercent.toFixed(2)}%.`],
          vetoedBy: "HIGH_SPREAD",
        };
      }
    }

    const governanceScore = Math.min(100, Math.round(confidencePct * 0.65 + consensusPct * 0.35));
    reasons.push(`Aprovado pela Governança IA (Score: ${governanceScore}/100).`);

    return {
      approved: true,
      symbol,
      action,
      governanceScore,
      confidencePct,
      consensusPct,
      reasons,
    };
  }
}
