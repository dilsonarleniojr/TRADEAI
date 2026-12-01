import { toUtcDateKey, type DailyRollupSnapshot } from "./cold-tier-compaction-types";
import { toMicroUnits, fromMicroUnits, addExactUsd, type TradeJournalRecord } from "./trade-journal-types";

  export function updateIncrementalDailyRollup(
  dailyRollupsMap: Map<string, DailyRollupSnapshot>,
  record: TradeJournalRecord
): void {
    const dateUtc = toUtcDateKey(record.exitTimestampMs);
    const mode = record.mode === "live" ? "live" : "paper";
    const key = `${dateUtc}__${mode}`;
    const existing = dailyRollupsMap.get(key);
    const fees = addExactUsd(record.commissionFeesUsd || 0, record.spreadCostUsd || 0, 4);
    const g = record.netGainPercent || 0;

    if (!existing) {
      const openingEquity = 1000;
      const closingEquity = addExactUsd(openingEquity, record.netPnl, 2);
      const hwm = Math.max(openingEquity, closingEquity);
      const ddPct = hwm > 0 ? ((hwm - closingEquity) / hwm) * 100 : 0;

      dailyRollupsMap.set(key, {
        dateUtc,
        mode,
        totalTrades: 1,
        winningTrades: record.netPnl > 0 ? 1 : 0,
        losingTrades: record.netPnl < 0 ? 1 : 0,
        grossPnl: fromMicroUnits(toMicroUnits(record.grossPnl), 2),
        netPnl: fromMicroUnits(toMicroUnits(record.netPnl), 2),
        totalFeesUsd: fromMicroUnits(toMicroUnits(fees), 2),
        totalInvestedUsd: fromMicroUnits(toMicroUnits(record.totalInvested || 0), 2),
        sumGainPct: Number(g.toFixed(4)),
        sumGainPctSq: Number((g * g).toFixed(4)),
        sumDownsidePctSq: Number((g < 0 ? g * g : 0).toFixed(4)),
        openingEquity,
        closingEquity,
        highWaterMarkEquity: hwm,
        maxIntraDayDrawdownPct: Number(ddPct.toFixed(2)),
        sharpeEstimate: 0,
        sortinoEstimate: 0,
        isImmutableUtcClosed: dateUtc < toUtcDateKey(Date.now()),
        codec: "TJC1_DEFLATE",
        rawBytes: 0,
        compactedBytes: 0,
        compressionRatio: 1.0,
        updatedAtMs: Date.now(),
      });
      return;
    }

    existing.totalTrades += 1;
    if (record.netPnl > 0) existing.winningTrades += 1;
    else if (record.netPnl < 0) existing.losingTrades += 1;
    existing.grossPnl = addExactUsd(existing.grossPnl, record.grossPnl, 2);
    existing.netPnl = addExactUsd(existing.netPnl, record.netPnl, 2);
    existing.totalFeesUsd = addExactUsd(existing.totalFeesUsd, fees, 2);
    existing.totalInvestedUsd = addExactUsd(
      existing.totalInvestedUsd,
      record.totalInvested || 0,
      2
    );
    existing.sumGainPct = Number((existing.sumGainPct + g).toFixed(4));
    existing.sumGainPctSq = Number((existing.sumGainPctSq + g * g).toFixed(4));
    if (g < 0) {
      existing.sumDownsidePctSq = Number((existing.sumDownsidePctSq + g * g).toFixed(4));
    }
    existing.closingEquity = addExactUsd(existing.openingEquity, existing.netPnl, 2);
    if (existing.closingEquity > existing.highWaterMarkEquity) {
      existing.highWaterMarkEquity = existing.closingEquity;
    }
    const ddPct =
      existing.highWaterMarkEquity > 0
        ? ((existing.highWaterMarkEquity - existing.closingEquity) /
            existing.highWaterMarkEquity) *
          100
        : 0;
    if (ddPct > existing.maxIntraDayDrawdownPct) {
      existing.maxIntraDayDrawdownPct = Number(ddPct.toFixed(2));
    }

    const mean = existing.sumGainPct / existing.totalTrades;
    const variance = Math.max(0, existing.sumGainPctSq / existing.totalTrades - mean * mean);
    const stdDev = Math.sqrt(variance);
    existing.sharpeEstimate =
      stdDev > 0
        ? Number(((mean / stdDev) * Math.sqrt(existing.totalTrades)).toFixed(2))
        : 0;
    existing.updatedAtMs = Date.now();
  }

  /**
   * Inscreve um listener específico para eventos de execução em tempo real (TP/SL/Parciais)
   */
