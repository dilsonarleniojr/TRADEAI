/**
 * Continuous Backtest Engine (#4)
 * Pipeline automatizado: Backtest -> Walk-Forward -> Monte Carlo -> Stress Test -> Aprovação.
 */

export interface TradeReturnSample {
  pnlPct: number;
  isInSample?: boolean;
}

export interface ContinuousValidationInput {
  strategy: string;
  trades: TradeReturnSample[];
  maxAllowedDrawdownPct?: number;
  minWalkForwardEfficiency?: number;
  minMonteCarloProfitProb?: number;
}

export interface ContinuousValidationReport {
  strategy: string;
  approved: boolean;
  backtestWinRatePct: number;
  walkForwardEfficiency: number;
  monteCarloProfitProbPct: number;
  stressTestMaxDrawdownPct: number;
  reasons: string[];
}

function maxDrawdownFromReturns(returns: number[]): number {
  let equity = 100;
  let peak = 100;
  let maxDd = 0;
  for (const r of returns) {
    equity *= 1 + r / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  return parseFloat(maxDd.toFixed(2));
}

export class ContinuousBacktestEngine {
  static validate(input: ContinuousValidationInput): ContinuousValidationReport {
    const {
      strategy,
      trades,
      maxAllowedDrawdownPct = 15,
      minWalkForwardEfficiency = 0.55,
      minMonteCarloProfitProb = 60,
    } = input;

    if (!trades || trades.length < 10) {
      return {
        strategy,
        approved: false,
        backtestWinRatePct: 0,
        walkForwardEfficiency: 0,
        monteCarloProfitProbPct: 0,
        stressTestMaxDrawdownPct: 100,
        reasons: ["Amostra insuficiente (< 10 trades) para validação contínua."],
      };
    }

    const wins = trades.filter((t) => t.pnlPct > 0).length;
    const backtestWinRatePct = parseFloat(((wins / trades.length) * 100).toFixed(1));

    // Walk-Forward: compara retorno médio out-of-sample vs in-sample
    const split = Math.floor(trades.length * 0.7);
    const inSample = trades.filter((t, idx) => (t.isInSample !== undefined ? t.isInSample : idx < split));
    const outSample = trades.filter((t, idx) => (t.isInSample !== undefined ? !t.isInSample : idx >= split));
    const avgIn = inSample.reduce((a, b) => a + b.pnlPct, 0) / Math.max(1, inSample.length);
    const avgOut = outSample.reduce((a, b) => a + b.pnlPct, 0) / Math.max(1, outSample.length);
    const walkForwardEfficiency =
      avgIn > 0 ? parseFloat(Math.max(0, Math.min(1.5, avgOut / avgIn)).toFixed(2)) : avgOut > 0 ? 1 : 0;

    // Monte Carlo determinístico (50 permutações)
    const raw = trades.map((t) => t.pnlPct);
    let profitableRuns = 0;
    const runs = 50;
    for (let r = 0; r < runs; r++) {
      let eq = 100;
      for (let i = 0; i < raw.length; i++) {
        const idx = (i * 7 + r * 13) % raw.length;
        eq *= 1 + raw[idx] / 100;
      }
      if (eq > 100) profitableRuns++;
    }
    const monteCarloProfitProbPct = parseFloat(((profitableRuns / runs) * 100).toFixed(1));

    // Stress Test: injeta choque adverso de -1.5% nos 3 piores trades
    const stressed = [...raw].sort((a, b) => a - b).map((v, i) => (i < 3 ? v - 1.5 : v));
    const stressTestMaxDrawdownPct = maxDrawdownFromReturns(stressed);

    const reasons: string[] = [];
    if (walkForwardEfficiency < minWalkForwardEfficiency) {
      reasons.push(`Walk-Forward Efficiency (${walkForwardEfficiency}) < mínimo (${minWalkForwardEfficiency}).`);
    }
    if (monteCarloProfitProbPct < minMonteCarloProfitProb) {
      reasons.push(`Monte Carlo (${monteCarloProfitProbPct}%) < mínimo (${minMonteCarloProfitProb}%).`);
    }
    if (stressTestMaxDrawdownPct > maxAllowedDrawdownPct) {
      reasons.push(`Stress Test Drawdown (${stressTestMaxDrawdownPct}%) > teto (${maxAllowedDrawdownPct}%).`);
    }

    const approved = reasons.length === 0;
    if (approved) {
      reasons.push("Aprovada em Backtest, Walk-Forward, Monte Carlo e Stress Test.");
    }

    return {
      strategy,
      approved,
      backtestWinRatePct,
      walkForwardEfficiency,
      monteCarloProfitProbPct,
      stressTestMaxDrawdownPct,
      reasons,
    };
  }
}

