/**
 * AI 2.0 (Fase 12): AI Tournament, Meta AI Supervisor e Self Critique.
 */

import type { AIProviderId } from "./providers";

export interface ModelTradeOutcome {
  provider: AIProviderId;
  regime: string;
  pnlPct: number;
  symbol: string;
  lesson?: string;
}

export interface ModelTournamentStats {
  provider: AIProviderId;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  sharpe: number;
  sortino: number;
  maxDrawdownPct: number;
  score: number;
}

export interface SelfCritiqueEntry {
  symbol: string;
  provider: AIProviderId;
  pnlPct: number;
  critique: string;
  adjustment: string;
  timestamp: string;
}

class AITournamentEngine {
  private outcomes: ModelTradeOutcome[] = [];
  private critiques: SelfCritiqueEntry[] = [];

  recordOutcome(outcome: ModelTradeOutcome): SelfCritiqueEntry {
    this.outcomes.push(outcome);
    if (this.outcomes.length > 500) this.outcomes.shift();

    const isWin = outcome.pnlPct > 0;
    const critique: SelfCritiqueEntry = {
      symbol: outcome.symbol,
      provider: outcome.provider,
      pnlPct: outcome.pnlPct,
      critique: isWin
        ? `Acerto em ${outcome.symbol} (+${outcome.pnlPct.toFixed(2)}%) no regime ${outcome.regime}.`
        : `Perda em ${outcome.symbol} (${outcome.pnlPct.toFixed(2)}%) no regime ${outcome.regime}.`,
      adjustment: isWin
        ? "Manter peso do modelo neste regime."
        : "Reduzir peso do modelo neste regime e elevar exigência de confluência.",
      timestamp: new Date().toISOString(),
    };
    this.critiques.push(critique);
    if (this.critiques.length > 200) this.critiques.shift();
    return critique;
  }

  getRanking(regime?: string): ModelTournamentStats[] {
    const filtered = regime ? this.outcomes.filter((o) => o.regime === regime) : this.outcomes;
    const byProvider = new Map<AIProviderId, number[]>();
    for (const o of filtered) {
      const list = byProvider.get(o.provider) || [];
      list.push(o.pnlPct);
      byProvider.set(o.provider, list);
    }

    const stats: ModelTournamentStats[] = [];
    for (const [provider, returns] of byProvider.entries()) {
      const wins = returns.filter((r) => r > 0);
      const losses = returns.filter((r) => r <= 0);
      const winRatePct = parseFloat(((wins.length / returns.length) * 100).toFixed(1));
      const grossWin = wins.reduce((a, b) => a + b, 0);
      const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
      const profitFactor = grossLoss > 0 ? parseFloat((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 3.0 : 1.0;

      const avg = returns.reduce((a, b) => a + b, 0) / returns.length;
      const std = Math.sqrt(returns.reduce((s, r) => s + Math.pow(r - avg, 2), 0) / Math.max(1, returns.length)) || 1;
      const downStd = Math.sqrt(losses.reduce((s, r) => s + Math.pow(r, 2), 0) / Math.max(1, losses.length)) || 1;
      const sharpe = parseFloat((avg / std).toFixed(2));
      const sortino = parseFloat((avg / downStd).toFixed(2));

      let eq = 100;
      let peak = 100;
      let maxDd = 0;
      for (const r of returns) {
        eq *= 1 + r / 100;
        if (eq > peak) peak = eq;
        maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
      }

      const score = Math.round(Math.min(100, Math.max(0, winRatePct * 0.5 + profitFactor * 15 + sharpe * 10 - maxDd)));
      stats.push({
        provider,
        trades: returns.length,
        winRatePct,
        profitFactor,
        sharpe,
        sortino,
        maxDrawdownPct: parseFloat(maxDd.toFixed(2)),
        score,
      });
    }

    return stats.sort((a, b) => b.score - a.score);
  }

  /** Meta AI Supervisor: escolhe automaticamente o melhor modelo para o regime atual. */
  selectBestProvider(regime?: string, fallback: AIProviderId = "gemini"): AIProviderId {
    const ranking = this.getRanking(regime);
    return ranking[0]?.provider || fallback;
  }

  getRecentCritiques(limit = 20): SelfCritiqueEntry[] {
    return this.critiques.slice(-limit);
  }
}

export const aiTournament = new AITournamentEngine();
