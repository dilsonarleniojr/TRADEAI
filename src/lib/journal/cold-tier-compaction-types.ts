
/**
 * TradeAI - Motor de Compactação Colunar e Arquivamento Frio (Cold-Tier Compaction & Daily Rollup Engine)
 *
 * Projetado para históricos multi-anuais acima de 50.000+ execuções:
 * 1. Layout Colunar com Delta-Encoding (Formato "TJC1_DEFLATE"):
 *    - Ordena estritamente por exitTimestampMs crescente.
 *    - Aplica delta-encoding em timestamps (entryTimestampMs, exitTimestampMs) e preços escalados em 64-bit
 *      (price_scale_decimals = 8 para criptoativos).
 *    - Organiza os vetores em layout Column-Major (todos os deltas de timestamp contíguos, seguidos de deltas
 *      de preço, quantidades, netPnl, MAE/MFE e tabela de dicionário de símbolos/motivos) antes da compressão DEFLATE.
 *    - Fornece decodificador sem perdas (lossless round-trip) e mede a taxa de compressão real contra o JSON canônico.
 * 2. Agregação Diária Imutável UTC (Daily Rollup Table):
 *    - Pré-consolida PnL líquido diário, estatísticas suficientes aditivas para Sharpe/Sortino (soma, soma dos quadrados
 *      e soma dos quadrados negativos), High-Water Mark e Drawdown Máximo ao final de cada sessão UTC.
 *    - Permite carregar janelas de longo prazo (30D / 90D / 1Y / ALL) em tempo constante O(1) em relação ao número
 *      de trades (lendo <= 365 linhas diárias em vez de varrer 50.000+ execuções individuais).
 */

export const TJC1_MAGIC = "TJC1";
export const TJC1_VERSION = 1;
export const TJC1_CODEC = "TJC1_DEFLATE";
export const CRYPTO_PRICE_SCALE = 1e8;

export type LongHorizonWindow = "LIVE" | "30D" | "90D" | "1Y" | "ALL";

export interface DailyRollupSnapshot {
  dateUtc: string; // "YYYY-MM-DD"
  mode: "live" | "paper";
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  grossPnl: number;
  netPnl: number;
  totalFeesUsd: number;
  totalInvestedUsd: number;
  sumGainPct: number;
  sumGainPctSq: number;
  sumDownsidePctSq: number;
  openingEquity: number;
  closingEquity: number;
  highWaterMarkEquity: number;
  maxIntraDayDrawdownPct: number;
  sharpeEstimate: number;
  sortinoEstimate: number;
  isImmutableUtcClosed: boolean;
  codec: string;
  rawBytes: number;
  compactedBytes: number;
  compressionRatio: number;
  columnarPayloadBase64?: string;
  updatedAtMs: number;
}

export interface ColumnarCompactionBlock {
  magic: string;
  version: number;
  codec: string;
  priceScale: number;
  recordCount: number;
  rawBytes: number;
  compactedBytes: number;
  compressionRatio: number;
  payloadBase64: string;
}

export interface ColdTierCompactionReport {
  totalInputRecords: number;
  totalRollupDays: number;
  immutableClosedDays: number;
  activeOpenDays: number;
  rawCanonicalJsonBytes: number;
  compactedColumnarBytes: number;
  compressionRatio: number;
  codec: string;
  compactionDurationMs: number;
  rollups: DailyRollupSnapshot[];
}

export interface InternalColumnarLayout {
  magic: string;
  version: number;
  priceScale: number;
  count: number;
  // Tabelas de dicionário para desduplicação O(1) de strings repetitivas
  dictSymbols: string[];
  dictStrategies: string[];
  dictReasons: string[];
  dictBotIds: string[];
  dictBotNames: string[];
  // Colunas contíguas (Column-Major Layout)
  colIds: string[];
  colSymbolIdx: number[];
  colStrategyIdx: number[];
  colReasonIdx: number[];
  colBotIdIdx: number[];
  colBotNameIdx: number[];
  colSideCode: number[]; // 1 = BUY, 2 = SELL
  colModeCode: number[]; // 1 = paper, 2 = live
  colSourceCode: number[]; // 1 = DIRECT_AI_TRADE, 2 = LIVE_FLEET, 3 = MANUAL
  colTriggerCode: number[]; // 1..6
  colEntryTsDelta: number[];
  colExitTsDelta: number[];
  colEntryPriceScaledDelta: number[];
  colExitPriceScaledDelta: number[];
  colHighestPriceScaledDelta: number[];
  colLowestPriceScaledDelta: number[];
  colQuantity: number[];
  colGrossPnl: number[];
  colNetPnl: number[];
  colGainPercent: number[];
  colNetGainPercent: number[];
  colCommissionFeesUsd: number[];
  colSpreadCostUsd: number[];
  colMaePercent: number[];
  colMfePercent: number[];
}

export const SOURCE_TO_CODE: Record<string, number> = {
  DIRECT_AI_TRADE: 1,
  LIVE_FLEET: 2,
  MANUAL: 3,
};

export const CODE_TO_SOURCE: Record<number, "DIRECT_AI_TRADE" | "LIVE_FLEET" | "MANUAL"> = {
  1: "DIRECT_AI_TRADE",
  2: "LIVE_FLEET",
  3: "MANUAL",
};

export const TRIGGER_TO_CODE: Record<string, number> = {
  TAKE_PROFIT: 1,
  PARTIAL_TAKE_PROFIT: 2,
  STOP_LOSS: 3,
  TRAILING_STOP: 4,
  TIME_EXPIRED: 5,
  MANUAL_CLOSE: 6,
};

export const CODE_TO_TRIGGER: Record<
  number,
  | "TAKE_PROFIT"
  | "PARTIAL_TAKE_PROFIT"
  | "STOP_LOSS"
  | "TRAILING_STOP"
  | "TIME_EXPIRED"
  | "MANUAL_CLOSE"
> = {
  1: "TAKE_PROFIT",
  2: "PARTIAL_TAKE_PROFIT",
  3: "STOP_LOSS",
  4: "TRAILING_STOP",
  5: "TIME_EXPIRED",
  6: "MANUAL_CLOSE",
};

export function toUtcDateKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

