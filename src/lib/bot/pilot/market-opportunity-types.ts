

import { TradeSignal } from "./pilot-trade-validator";

export type StrategyType = "AUTO" | "CONFLUENCE" | "MOMENTUM" | "MEAN_REVERSION";

export interface CandidateMarketData {
  symbol: string;
  volume24hUsd: number;
  lastPrice: number;
  bestBid: number;
  bestAsk: number;
  spreadPct: number;
  priceChange24hPct: number;
}

export interface TriggerCondition {
  type: "IMMEDIATE" | "PULLBACK_EMA" | "BREAKOUT_RESISTANCE" | "OVERSOLD_BOUNCE" | "ORDERBOOK_PRESSURE";
  targetPrice: number;
  conditionDescription: string;
  triggerDirection: "LESS_THAN_OR_EQUAL" | "GREATER_THAN_OR_EQUAL" | "NOW";
  expirationMinutes: number;
  strategyChosen: "CONFLUENCE" | "MOMENTUM" | "MEAN_REVERSION";
  distanceToTriggerPct: number;
}

export interface AiThoughtStep {
  id: string;
  phase: "LIQUIDITY_SCAN" | "TECHNICAL_CONFLUENCE" | "RISK_GATE" | "TRIGGER_SETUP";
  title: string;
  description: string;
  status: "completed" | "active" | "pending";
  timestamp: number;
}

export interface OrderFlowMetrics {
  bookImbalanceRatio: number;
  cvdAggressionBias: "BUY_PRESSURE" | "SELL_PRESSURE" | "NEUTRAL";
  cvdDeltaPct: number;
  bidWallPrice?: number;
  askWallPrice?: number;
  bidDepthVolumeUsd?: number;
  askDepthVolumeUsd?: number;
}

export interface RankedOpportunitySummary {
  symbol: string;
  score: number;
  strategy: "CONFLUENCE" | "MOMENTUM" | "MEAN_REVERSION";
  priceChange24hPct: number;
  rationale: string;
  isCooldownApplied?: boolean;
}

export type MarketRegimeType = "TRENDING_BULLISH" | "MEAN_REVERTING_RANGING" | "EXTREME_VOLATILITY";

export interface MarketRegimeInfo {
  regime: MarketRegimeType;
  confidence: number;
  description: string;
}

export interface MultiTimeframeAnalysis {
  macroTrend15m: "BULLISH" | "BEARISH" | "NEUTRAL";
  setupTrend5m: "OVERBOUGHT" | "OVERSOLD" | "NEUTRAL" | "BREAKOUT";
  triggerSniper1m: "READY" | "WAITING_PULLBACK";
  confluenceScore: number;
  summary: string;
}

export interface SentimentFilterResult {
  sentimentScore: number;
  sentimentLabel: "EXTREME_FEAR" | "FEAR" | "NEUTRAL" | "GREED" | "EXTREME_GREED";
  newsShockDetected: boolean;
  shockHeadline?: string;
  allowTrading: boolean;
}

export interface VolatilitySizingResult {
  suggestedNotionalUsd: number;
  recommendedAllocationUsd?: number;
  riskAmountUsd: number;
  volatilityScale: number;
  formulaDescription: string;
}

export interface TripleTargetLadder {
  tp1Price: number; // Alvo Rápido (33%)
  tp2Price: number; // Alvo Estrutural (33%)
  tp3Price: number; // Alvo Tendência (34%)
}

export interface VwapBandsResult {
  vwap: number;
  upperBand1: number;
  upperBand2: number;
  lowerBand1: number;
  lowerBand2: number;
  standardDeviation: number;
  positionContext: "OVERSOLD_VALUE_ZONE" | "FAIR_VALUE" | "OVERBOUGHT_PREMIUM_ZONE";
}

export interface ChandelierExitResult {
  chandelierStop: number;
  highestPrice: number;
  atrMultiplier: number;
  distancePct: number;
}

export interface FractionalKellyResult {
  kellyPercent: number;
  fractionalMultiplier: number;
  effectiveKellyPercent: number;
  suggestedRiskUsd: number;
  suggestedNotionalUsd: number;
  rationale: string;
}

export interface TargetRecalibrationState {
  isRecalibrated: boolean;
  tp2Multiplier: number;
  averageExitEfficiency: number;
  recurrentHighMfeCount: number;
  sampleSize: number;
  reason: string;
}

export interface EvaluatedOpportunity {
  symbol: string;
  score: number;
  signal: TradeSignal;
  marketData: CandidateMarketData;
  technicalMetrics: {
    relativeAtr: number;
    adx: number | null;
    rsi14: number;
    ema9: number;
    ema21: number;
    trendAligned: boolean;
  };
  triggerCondition: TriggerCondition;
  effectiveStrategy: "CONFLUENCE" | "MOMENTUM" | "MEAN_REVERSION";
  topRanked?: RankedOpportunitySummary[];
  isCooldownApplied?: boolean;
  aiThoughtStream?: AiThoughtStep[];
  orderFlowMetrics?: OrderFlowMetrics;
  regimeInfo?: MarketRegimeInfo;
  marketRegime?: MarketRegimeInfo; // Alias
  multiTimeframe?: MultiTimeframeAnalysis;
  sentimentResult?: SentimentFilterResult;
  sentimentFilter?: SentimentFilterResult; // Alias
  volatilitySizing?: VolatilitySizingResult;
  tripleTargetLadder?: TripleTargetLadder;
  vwapBands?: VwapBandsResult;
  chandelierExit?: ChandelierExitResult;
  fractionalKelly?: FractionalKellyResult;
  targetRecalibration?: TargetRecalibrationState;
  timestamp?: number;
  rejectionReason?: string;
}

