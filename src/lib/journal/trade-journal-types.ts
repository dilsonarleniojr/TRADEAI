
/**
 * TradeAI - Motor de Diário de Trades e Analytics Pós-Operação (Post-Trade Analytics Engine)
 *
 * Registra cada trade encerrado com granularidade institucional:
 * - MAE (Maximum Adverse Excursion): Pior preço e derrapagem negativa sofrida
 * - MFE (Maximum Favorable Excursion): Melhor preço e pico de lucro flutuante alcançado
 * - Decomposição estrita de fricção (comissões Maker/Taker + spread)
 * - Métricas agregadas: Win Rate, Profit Factor, Sharpe Ratio, Sortino, Payoff, Max Drawdown
 * - Persistência em armazenamento local e exportação em formato auditável (JSON / CSV)
 */

import { type JournalPersistenceStats } from "./journal-persistence-worker-manager";


export type ExecutionEventSource = "DIRECT_AI_TRADE" | "LIVE_FLEET" | "MANUAL";

export type ExecutionTriggerType =
  | "TAKE_PROFIT"
  | "PARTIAL_TAKE_PROFIT"
  | "STOP_LOSS"
  | "TRAILING_STOP"
  | "TIME_EXPIRED"
  | "MANUAL_CLOSE";

export interface BotExecutionEventPayload {
  eventId?: string;
  id?: string;
  source: ExecutionEventSource;
  triggerType: ExecutionTriggerType;
  botId?: string;
  botName?: string;
  symbol: string;
  side?: "BUY" | "SELL";
  mode?: "live" | "paper";
  strategy?: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  highestPrice?: number;
  lowestPrice?: number;
  entryTime?: string;
  exitTime?: string;
  entryTimestampMs?: number;
  exitTimestampMs?: number;
  exitReason?: string;
  commissionRate?: number;
  spreadPercent?: number;
  slippagePercent?: number;
  notes?: string;
}

export const TRADE_EXECUTION_CHANNEL_NAME = "tradeai_execution_channel_v1";
export const TRADE_EXECUTION_CUSTOM_EVENT = "tradeai:bot-execution";
export const JOURNAL_UPDATED_CUSTOM_EVENT = "tradeai:journal-updated";
export const DEFAULT_INITIAL_CAPITAL = 10000;

export interface TradeJournalRecord {
  id: string;
  botId: string;
  botName: string;
  symbol: string;
  side: "BUY" | "SELL";
  mode: "live" | "paper";
  strategy: string;
  source?: ExecutionEventSource;
  triggerType?: ExecutionTriggerType;

  // Preços e Quantidades
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  totalInvested: number; // USD / USDT
  totalReturned: number; // USD / USDT

  // Rastreamento de Excursão Intradiária
  highestPrice: number;
  lowestPrice: number;
  maePrice: number;
  maePercent: number;    // % negativa do ponto de entrada até a pior mínima
  mfePrice: number;
  mfePercent: number;    // % positiva do ponto de entrada até a melhor máxima

  // PnL e Resultados
  grossPnl: number;
  netPnl: number;
  gainPercent: number;
  netGainPercent: number;

  // Fricção Operacional e Taxas
  commissionFeesUsd: number;
  spreadCostUsd: number;
  slippagePercent?: number;

  // Temporalidade
  entryTime: string;
  exitTime: string;
  entryTimestampMs: number;
  exitTimestampMs: number;
  durationMs: number;
  durationMinutes: number;
  durationFormatted: string;

  // Governança e Motivo de Saída
  exitReason: string;
  riskRewardRatio?: number;
  notes?: string;
}

export interface PerformanceMetrics {
  totalTrades: number;
  winTrades: number;
  lossTrades: number;
  breakevenTrades: number;
  winRate: number; // 0 - 100%

  // Valores Financeiros
  totalGrossPnl: number;
  totalNetPnl: number;
  totalFees: number;
  profitFactor: number; // Gross Wins / Gross Losses
  payoffRatio: number;  // Avg Win / Avg Loss
  expectancyUsd: number;

  // Excursão Média
  avgMaePercent: number;
  avgMfePercent: number;

  // Tempo e Risco
  avgDurationMinutes: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  sortinoRatio: number;

  // Curva de Patrimônio Acumulado para Gráficos
  equityCurve: Array<{
    timestamp: number;
    tradeIndex: number;
    netPnl: number;
    cumulativeNetPnl: number;
    equity: number;
  }>;
}

export interface JournalFilterOptions {
  symbol?: string;
  mode?: "all" | "live" | "paper";
  botId?: string;
  startDate?: number;
  endDate?: number;
  outcome?: "all" | "win" | "loss";
}

export const STORAGE_KEY = "tradeai_trade_journal_records_v1";
export const MAX_IN_MEMORY_RECORDS = 5000;
export const MAX_PROCESSED_EVENT_IDS = 10000;

/**
 * Escala de Ponto Fixo Financeiro (1e8 micro-unidades / Satoshis)
 * Garante precisão monetária exata e elimina deriva de ponto flutuante IEEE-754 (ex: 0.1 + 0.2 !== 0.3)
 */
export const FINANCIAL_MICRO_SCALE = 100_000_000;

export function toMicroUnits(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * FINANCIAL_MICRO_SCALE);
}

export function fromMicroUnits(microVal: number, decimals = 4): number {
  if (!Number.isFinite(microVal)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round((microVal / FINANCIAL_MICRO_SCALE) * factor) / factor;
}

export function addExactUsd(a: number, b: number, decimals = 4): number {
  return fromMicroUnits(toMicroUnits(a) + toMicroUnits(b), decimals);
}

export function subExactUsd(a: number, b: number, decimals = 4): number {
  return fromMicroUnits(toMicroUnits(a) - toMicroUnits(b), decimals);
}

export function mulExactUsd(a: number, b: number, decimals = 4): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const microProduct = Math.round(a * b * FINANCIAL_MICRO_SCALE);
  return fromMicroUnits(microProduct, decimals);
}

/**
 * BoundedIdRingBuffer
 * Estrutura de dados de tamanho fixo O(1) para controle de idempotência de eventos de execução,
 * prevenindo vazamento de memória (Unbounded Set) em sessões contínuas 24/7.
 */
export class BoundedIdRingBuffer {
  private readonly capacity: number;
  private readonly ring: (string | undefined)[];
  private readonly lookup = new Set<string>();
  private writePtr = 0;

  constructor(capacity = MAX_PROCESSED_EVENT_IDS) {
    this.capacity = Math.max(16, capacity);
    this.ring = new Array<string | undefined>(this.capacity);
  }

  public has(id: string): boolean {
    return this.lookup.has(id);
  }

  public add(id: string): void {
    if (!id || this.lookup.has(id)) return;
    const evicted = this.ring[this.writePtr];
    if (evicted !== undefined) {
      this.lookup.delete(evicted);
    }
    this.ring[this.writePtr] = id;
    this.lookup.add(id);
    this.writePtr = (this.writePtr + 1) % this.capacity;
  }

  public clear(): void {
    this.lookup.clear();
    this.ring.fill(undefined);
    this.writePtr = 0;
  }

  public get size(): number {
    return this.lookup.size;
  }
}

export interface JournalChannelStatus {
  broadcastChannelActive: boolean;
  customEventActive: boolean;
  processedEventsCount: number;
  lastEventTimestamp: number | null;
  lastEventSource: ExecutionEventSource | null;
  lastTriggerType: ExecutionTriggerType | null;
  persistence: JournalPersistenceStats;
}

