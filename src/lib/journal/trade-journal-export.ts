import type { TradeJournalRecord } from "./trade-journal-types";

  export function exportJournalToCsv(recordsToExport: TradeJournalRecord[]): string {
    const headers = [
      "ID",
      "Symbol",
      "Side",
      "Mode",
      "Entry Time",
      "Exit Time",
      "Duration (min)",
      "Entry Price",
      "Exit Price",
      "Quantity",
      "Total Invested (USD)",
      "Total Returned (USD)",
      "Gross PnL (USD)",
      "Net PnL (USD)",
      "Net Gain %",
      "MAE %",
      "MFE %",
      "Fees (USD)",
      "Exit Reason"
    ];

    const rows = recordsToExport.map((r) => [
      `"${r.id}"`,
      `"${r.symbol}"`,
      `"${r.side}"`,
      `"${r.mode}"`,
      `"${r.entryTime}"`,
      `"${r.exitTime}"`,
      r.durationMinutes,
      r.entryPrice,
      r.exitPrice,
      r.quantity,
      r.totalInvested,
      r.totalReturned,
      r.grossPnl,
      r.netPnl,
      r.netGainPercent,
      r.maePercent,
      r.mfePercent,
      r.commissionFeesUsd + r.spreadCostUsd,
      `"${r.exitReason}"`
    ]);

    return [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
  }

  /**
   * Exporta os registros em JSON formatado.
   */
  export function exportJournalToJson(recordsToExport: TradeJournalRecord[]): string {
    return JSON.stringify(recordsToExport, null, 2);
  }

  export function formatJournalDuration(ms: number): string {
    const totalSecs = Math.floor(ms / 1000);
    const hours = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;

    if (hours > 0) {
      return `${hours}h ${mins}m`;
    }
    if (mins > 0) {
      return `${mins}m ${secs}s`;
    }
    return `${secs}s`;
  }

  /**
   * Enfileira um único registro para escrita assíncrona em lote (debounced batch write 500ms)
   * no IndexedDB e SQLite (/api/journal/sync) via Web Worker dedicado, evitando serializações
   * JSON.stringify síncronas na thread principal.
   */
