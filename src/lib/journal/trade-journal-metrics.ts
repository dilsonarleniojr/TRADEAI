import {
  DEFAULT_INITIAL_CAPITAL,
  MAX_IN_MEMORY_RECORDS,
  toMicroUnits,
  fromMicroUnits,
  type PerformanceMetrics,
  type TradeJournalRecord,
} from "./trade-journal-types";

  export function calculateJournalMetrics(recordsToAnalyze: TradeJournalRecord[], initialEquity: number = DEFAULT_INITIAL_CAPITAL, returnsTypedBuffer: Float64Array = new Float64Array(5000)): PerformanceMetrics {
    const list = recordsToAnalyze;
    if (list.length === 0) {
      return {
        totalTrades: 0,
        winTrades: 0,
        lossTrades: 0,
        breakevenTrades: 0,
        winRate: 0,
        totalGrossPnl: 0,
        totalNetPnl: 0,
        totalFees: 0,
        profitFactor: 0,
        payoffRatio: 0,
        expectancyUsd: 0,
        avgMaePercent: 0,
        avgMfePercent: 0,
        avgDurationMinutes: 0,
        maxDrawdownPercent: 0,
        sharpeRatio: 0,
        sortinoRatio: 0,
        equityCurve: [{ timestamp: Date.now(), tradeIndex: 0, netPnl: 0, cumulativeNetPnl: 0, equity: initialEquity }],
      };
    }

    let winTrades = 0;
    let lossTrades = 0;
    let breakevenTrades = 0;

    // Acumuladores inteiros em micro-unidades (1e8) para zerar deriva de ponto flutuante IEEE-754
    let totalGrossPnlMicro = 0;
    let totalNetPnlMicro = 0;
    let totalFeesMicro = 0;
    let grossWinsMicro = 0;
    let grossLossesMicro = 0;
    let sumMae = 0;
    let sumMfe = 0;
    let sumDurationMin = 0;

    // Para a curva de patrimônio, ordenamos cronologicamente (do mais antigo ao mais novo)
    const chronological = [...list].sort((a, b) => a.exitTimestampMs - b.exitTimestampMs);
    const totalTrades = chronological.length;

    // Reutiliza Float64Array contíguo (redimensiona apenas se exceder a capacidade) para evitar GC spikes
    if (returnsTypedBuffer.length < totalTrades) {
      returnsTypedBuffer = new Float64Array(Math.max(totalTrades * 2, MAX_IN_MEMORY_RECORDS));
    }
    const returnsBuffer = returnsTypedBuffer;
    let sumReturns = 0;
    let sumDownsideSq = 0;
    let downsideCount = 0;

    const initialEquityMicro = toMicroUnits(initialEquity);
    let cumulativePnlMicro = 0;
    let peakEquityMicro = initialEquityMicro;
    let maxDrawdown = 0;

    const equityCurve: PerformanceMetrics["equityCurve"] = new Array(totalTrades + 1);
    equityCurve[0] = {
      timestamp: chronological[0]?.entryTimestampMs || Date.now(),
      tradeIndex: 0,
      netPnl: 0,
      cumulativeNetPnl: 0,
      equity: initialEquity,
    };

    for (let i = 0; i < totalTrades; i++) {
      const t = chronological[i];
      const grossMicro = toMicroUnits(t.grossPnl);
      const netMicro = toMicroUnits(t.netPnl);
      const feeMicro = toMicroUnits(t.commissionFeesUsd) + toMicroUnits(t.spreadCostUsd);

      totalGrossPnlMicro += grossMicro;
      totalNetPnlMicro += netMicro;
      totalFeesMicro += feeMicro;
      sumMae += t.maePercent;
      sumMfe += t.mfePercent;
      sumDurationMin += t.durationMinutes;

      const retPct = t.netGainPercent / 100;
      returnsBuffer[i] = retPct;
      sumReturns += retPct;

      if (t.netPnl > 0.001) {
        winTrades++;
        grossWinsMicro += netMicro;
      } else if (t.netPnl < -0.001) {
        lossTrades++;
        grossLossesMicro += Math.abs(netMicro);
        sumDownsideSq += retPct * retPct;
        downsideCount++;
      } else {
        breakevenTrades++;
      }

      cumulativePnlMicro += netMicro;
      const currentEquityMicro = initialEquityMicro + cumulativePnlMicro;
      if (currentEquityMicro > peakEquityMicro) {
        peakEquityMicro = currentEquityMicro;
      }
      const dd =
        peakEquityMicro > 0
          ? ((peakEquityMicro - currentEquityMicro) / peakEquityMicro) * 100
          : 0;
      if (dd > maxDrawdown) {
        maxDrawdown = dd;
      }

      equityCurve[i + 1] = {
        timestamp: t.exitTimestampMs,
        tradeIndex: i + 1,
        netPnl: t.netPnl,
        cumulativeNetPnl: fromMicroUnits(cumulativePnlMicro, 4),
        equity: fromMicroUnits(currentEquityMicro, 4),
      };
    }

    const totalGrossPnl = fromMicroUnits(totalGrossPnlMicro, 4);
    const totalNetPnl = fromMicroUnits(totalNetPnlMicro, 4);
    const totalFees = fromMicroUnits(totalFeesMicro, 4);
    const grossWins = fromMicroUnits(grossWinsMicro, 4);
    const grossLosses = fromMicroUnits(grossLossesMicro, 4);

    const winRate = totalTrades > 0 ? (winTrades / totalTrades) * 100 : 0;
    const profitFactor = grossLosses > 0 ? grossWins / grossLosses : (grossWins > 0 ? 99.9 : 0);
    const avgWin = winTrades > 0 ? grossWins / winTrades : 0;
    const avgLoss = lossTrades > 0 ? grossLosses / lossTrades : 0;
    const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : 0;

    // Expectativa matemática por trade = (WinRate * AvgWin) - (LossRate * AvgLoss)
    const winProb = winRate / 100;
    const lossProb = lossTrades / (totalTrades || 1);
    const expectancyUsd = (winProb * avgWin) - (lossProb * avgLoss);

    // Média de MAE e MFE
    const avgMaePercent = parseFloat((sumMae / totalTrades).toFixed(2));
    const avgMfePercent = parseFloat((sumMfe / totalTrades).toFixed(2));
    const avgDurationMinutes = parseFloat((sumDurationMin / totalTrades).toFixed(2));

    // Sharpe Ratio e Sortino Ratio sobre Float64Array contíguo (zero alocações de arrays intermediários)
    let sharpeRatio = 0;
    let sortinoRatio = 0;
    if (totalTrades > 1) {
      const meanReturn = sumReturns / totalTrades;
      let sumSqDiff = 0;
      for (let i = 0; i < totalTrades; i++) {
        const diff = returnsBuffer[i] - meanReturn;
        sumSqDiff += diff * diff;
      }
      const variance = sumSqDiff / (totalTrades - 1);
      const stdDev = Math.sqrt(variance);

      // Assumindo ~252 períodos operacionais
      if (stdDev > 0) {
        sharpeRatio = parseFloat(((meanReturn / stdDev) * Math.sqrt(252)).toFixed(2));
      }

      const downsideVar = downsideCount > 0 ? sumDownsideSq / downsideCount : 0;
      const downsideDev = Math.sqrt(downsideVar);
      if (downsideDev > 0) {
        sortinoRatio = parseFloat(((meanReturn / downsideDev) * Math.sqrt(252)).toFixed(2));
      }
    }

    return {
      totalTrades,
      winTrades,
      lossTrades,
      breakevenTrades,
      winRate: parseFloat(winRate.toFixed(1)),
      totalGrossPnl: parseFloat(totalGrossPnl.toFixed(4)),
      totalNetPnl: parseFloat(totalNetPnl.toFixed(4)),
      totalFees: parseFloat(totalFees.toFixed(4)),
      profitFactor: parseFloat(profitFactor.toFixed(2)),
      payoffRatio: parseFloat(payoffRatio.toFixed(2)),
      expectancyUsd: parseFloat(expectancyUsd.toFixed(2)),
      avgMaePercent,
      avgMfePercent,
      avgDurationMinutes,
      maxDrawdownPercent: parseFloat(maxDrawdown.toFixed(2)),
      sharpeRatio,
      sortinoRatio,
      equityCurve,
    };
  }

  /**
   * Retorna os registros filtrados conforme opções
   */
