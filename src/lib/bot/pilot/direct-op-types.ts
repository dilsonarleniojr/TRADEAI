import {
  MarketOpportunitySelector,
  EvaluatedOpportunity,
  TriggerCondition,
  RankedOpportunitySummary,
  AiThoughtStep,
  OrderFlowMetrics,
  TargetRecalibrationState,
} from './market-opportunity-selector';
import { ExchangeMetadataService, SymbolFilters } from './exchange-metadata-service';
import { PilotTradeValidator, ValidationResult } from './pilot-trade-validator';
import { EnvironmentCleanupService } from './environment-cleanup-service';
import { CurrencyPairNormalizer } from './currency-pair-normalizer';
import { PreciseMath } from './precise-math';
import { PilotOrderExecutor, BinanceCredentials } from './pilot-order-executor';
import { getOrderBookAnalysis } from '@/lib/bot/order-book-cache';
import { GraduatedCircuitBreaker } from './chaos-test-harness';
import type { SpoofingAlert } from '@/lib/order-book-imbalance';
import { LockFreeSPSCQueue } from '@/lib/performance/lock-free-spsc-queue';
import { tradeJournalEngine, type ExecutionTriggerType } from '@/lib/journal/trade-journal-engine';
import { isTradableBinanceSpotSymbol } from '@/lib/binance-spot-sync';


export interface DirectOperationSession {
  id: string;
  symbol: string;
  baseCurrency: string;
  quoteCurrency: string;
  investedAmountUsd: number;
  durationMinutes: number;
  startTime: number;
  endTime: number;
  entryPrice: number;
  targetPrice: number;
  stopLossPrice: number;
  quantity: number;
  notionalUsd: number;
  riskUsd: number;
  rewardRiskRatio: number;
  aiScore: number;
  mode: 'live' | 'paper';
  status: 'WAITING_TRIGGER' | 'ACTIVE' | 'CLOSED' | 'CANCELLED';
  closeReason?: 'TIME_EXPIRED' | 'TARGET_REACHED' | 'STOP_LOSS' | 'MANUAL_CLOSE' | 'TRIGGER_EXPIRED' | 'RADAR_CANCELLED' | 'TRAILING_STOP';
  currentPrice: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPercent: number;
  realizedPnlUsd?: number;
  realizedPnlPercent?: number;
  feeDeductedUsd?: number;
  rationale: string;
  binanceOrderId?: string;
  binanceClientOrderId?: string;
  closeBinanceOrderId?: string;
  executedQuantity?: number;
  credentials?: BinanceCredentials;
  triggerCondition?: TriggerCondition;
  strategyChosen?: string;
  targetEntryPrice?: number;
  radarExpiresAt?: number;
  isExecutingTrigger?: boolean;
  topRanked?: RankedOpportunitySummary[];
  isCooldownApplied?: boolean;

  // Fase 1: Escada de Parciais 50/50 & Trailing Stop Parabólico
  partialTargetPrice?: number;
  isPartialProfitTaken?: boolean;
  partialQuantityExecuted?: number;
  partialRealizedPnlUsd?: number;
  breakEvenProtected?: boolean;
  trailingStopPrice?: number;
  highestPriceReached?: number;
  lowestPriceReached?: number;

  // Fase 2 & 3: IA Thought Stream & Microestrutura L2
  aiThoughtStream?: AiThoughtStep[];
  orderFlowMetrics?: OrderFlowMetrics;

  // Próxima Geração: Escada Tripla 33/33/34
  tp1Price?: number;
  tp2Price?: number;
  tp3Price?: number;
  isTp1Taken?: boolean;
  isTp2Taken?: boolean;
  tp1QuantityExecuted?: number;
  tp2QuantityExecuted?: number;
  tp1RealizedPnlUsd?: number;
  tp2RealizedPnlUsd?: number;
  tp1ExecutedPrice?: number;
  tp1ExecutedAt?: number;
  tp2ExecutedPrice?: number;
  tp2ExecutedAt?: number;
  closedAt?: number;

  // Próxima Geração: Regime, MTF, Sizing & Telemetria
  marketRegime?: string;
  multiTimeframeSummary?: string;
  sentimentScore?: number;
  volatilitySizingUsd?: number;
  executionLatencyMs?: number;
  priceHistory?: { price: number; timestamp: number }[];
  postTradeJournal?: TradeJournalEntry;
  targetRecalibration?: TargetRecalibrationState;

  // Trailing Stop Agressivo com Base em MAE Residual
  isAggressiveBreakEvenActive?: boolean;
  breakEvenOffsetPct?: number;
  initialMaeAtTp1Pct?: number;

  // Exclusão Temporária de Liquidez Residual em Livros Assimétricos (Order Book Skew Gate)
  isSkewGateActive?: boolean;
  orderBookSkewRatio?: number;
  tp1LiquidationPct?: number;
  injectedOrderBookRatio?: number;

  // Filtro de Desaceleração de Momentum (CVD Exhaustion Filter no TP2)
  isCvdExhaustionTriggered?: boolean;
  cvdDeltaAtTp2Pct?: number;
  tp2AnticipatedReason?: string;
  injectedCvdDeltaPct?: number;

  // Blindagem de Lucro Mínimo Absoluto no Runner (TP3 Hard Floor)
  isTp3HardFloorActive?: boolean;
  tp3HardFloorPrice?: number;
  tp3HardFloorPct?: number;

  // Aceleração Dinâmica de Expansão do Runner por ATR/Volume Spike (Runner Momentum Acceleration)
  isRunnerAccelerationActive?: boolean;
  isRunnerClimaxTighteningActive?: boolean;
  runnerTrailingFactor?: number; // 0.992 (padrão 0.8%), 0.988 (aceleração/folga 1.2%), 0.995 (clímax/aperto 0.5%)
  runnerVolumeRatio?: number;
  runnerAccelerationReason?: string;

  // Liquidity Spoofing Guard no Radar Sniper
  isSpoofingProtectionTriggered?: boolean;
  radarPausedUntil?: number;
  spoofingEvasionsCount?: number;
  injectedSpoofingAlert?: SpoofingAlert | null;
  spoofingEvents?: SpoofingEvasionEvent[];
}

export interface SpoofingEvasionEvent {
  timestamp: number;
  price: number;
  dropPct?: number;
  side?: 'BID' | 'ASK' | 'NONE' | 'BUY' | 'SELL';
  actionTaken?: string;
}

export interface TradeJournalEntry {
  id: string;
  sessionId: string;
  symbol: string;
  mode: 'live' | 'paper';
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  realizedPnlUsd: number;
  realizedPnlPercent: number;
  feeDeductedUsd: number;
  durationSeconds: number;
  closeReason: string;
  strategy?: string;
  marketRegime?: string;
  // Métricas de Excursão Institucionais
  mfePrice: number;
  mfePercent: number;
  maePrice: number;
  maePercent: number;
  exitEfficiencyPct: number;
  // Reflexão da IA e classificação
  aiReflection: string;
  rating: 'OPTIMAL' | 'ACCEPTABLE' | 'SUBOPTIMAL' | 'DEFENSIVE_EXIT';
  lessonsLearned: string[];
  timestamp: number;
  // Order Book Skew Gate
  isSkewGateActive?: boolean;
  orderBookSkewRatio?: number;
  // CVD Exhaustion Filter
  isCvdExhaustionTriggered?: boolean;
  cvdDeltaAtTp2Pct?: number;
  tp2AnticipatedReason?: string;
  // Blindagem de Lucro Mínimo Absoluto no Runner (TP3 Hard Floor)
  isTp3HardFloorActive?: boolean;
  tp3HardFloorPrice?: number;
  tp3HardFloorPct?: number;
  // Aceleração Dinâmica de Expansão do Runner por ATR/Volume Spike
  isRunnerAccelerationActive?: boolean;
  isRunnerClimaxTighteningActive?: boolean;
  runnerTrailingFactor?: number;
  runnerVolumeRatio?: number;
  runnerAccelerationReason?: string;
}

// Armazenamento em memória do Diário de Trades
export const tradeJournalMemory: TradeJournalEntry[] = [];

// Armazenamento em memória de sessões ativas
export const activeSessions = new Map<string, DirectOperationSession>();

/**
 * Monitor e Guardião de Latência de Execução e Slippage Drift
 */
