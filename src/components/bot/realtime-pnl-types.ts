"use client";

export type PredictiveCategory =
  | "all"
  | "lucratividade"
  | "slippage"
  | "microestrutura"
  | "risco"
  | "saude";

export interface PredictiveAlert {
  id: string;
  category: "lucratividade" | "slippage" | "microestrutura" | "risco" | "saude";
  type: "oportunidade" | "risco" | "aviso" | "info";
  title: string;
  prediction: string;
  triggerReason: string;
  recommendedAction: string;
  confidencePercent: number;
  timeHorizon: string;
  symbol?: string;
  metrics: Record<string, number | string | boolean>;
  timestamp: string;
}

export interface PredictiveSummary {
  totalAlerts: number;
  opportunitiesCount: number;
  risksCount: number;
  warningsCount: number;
  marketRegime: "ALTA_LIQUIDEZ" | "FLUXO_EXPANSIVO" | "NEUTRO_DEFENSIVO" | "ALTA_VOLATILIDADE" | "DEFICITARIO";
  confidenceScore: number;
  systemHealthScore: number;
}

export interface AIModelScores {
  temporalTrend: {
    score: number;
    status: "OTIMO" | "ESTAVEL" | "RETRAÇÃO" | "CRITICO";
    pnlSlope: number;
    projectedPayoff: number;
    trendDescription: string;
  };
  microstructure: {
    score: number;
    status: "ALTA_LIQUIDEZ" | "FLUXO_EXPANSIVO" | "NEUTRO" | "PRESSAO_VENDEDORA" | "COLAPSO_BIDS";
    avgOfi: number;
    totalDepthUsd: number;
    microstructureDescription: string;
  };
  volatility: {
    score: number;
    status: "COMPRIMIDA" | "ESTAVEL" | "EXPANSAO" | "EXPLOSIVA";
    atrMultiplier: number;
    isExplosive: boolean;
    volatilityDescription: string;
  };
  execution: {
    score: number;
    status: "PRIME_INSTITUCIONAL" | "EFICIENTE" | "SLIPPAGE_MODERADO" | "DEGRADADO";
    avgSlippageLast5: number;
    avgSlippageLast10: number;
    efficiencyScore: number;
    executionDescription: string;
  };
  botHealth: {
    score: number;
    status: "OPERACIONAL" | "ATENCAO" | "RISCO_TRAVAMENTO" | "CIRCUIT_BREAKER_ALERTA";
    mutexInFlightCount: number;
    circuitBreakerRatio: number;
    healthDescription: string;
  };
}

export interface RealtimeMetricsResponse {
  timestamp: string;
  predictiveAlerts?: PredictiveAlert[];
  predictiveSummary?: PredictiveSummary;
  aiModelScores?: AIModelScores;
  globalNetPnl: {
    totalNetPnl: number;
    totalGrossPnl: number;
    totalFees: number;
    totalSlippage: number;
    intradayChangePercent: number;
    trend5mNet: number;
    trend1hNet: number;
    trend24hNet: number;
  };
  strategies: Array<{
    name: string;
    key: string;
    totalTrades: number;
    winTrades: number;
    lossTrades: number;
    drawTrades: number;
    winRateNet: number;
    grossPnl: number;
    feesPaid: number;
    slippageEstimated: number;
    netPnl: number;
    payoffRatio: number;
    maxDrawdownPercent: number;
    status: "lucrativa" | "em_calibracao" | "deficitaria";
    statusEmoji: string;
  }>;
  liveTradeFeed: Array<{
    id: string;
    executionId: string;
    symbol: string;
    entryPrice: number;
    exitPrice: number;
    quantity: number;
    total: number;
    feesPaid: number;
    slippageL2: number;
    netPnl: number;
    holdingTimeMinutes: number;
    timestamp: string;
    strategy: string;
  }>;
  executionAndRisk: {
    avgSlippageLast10Percent: number;
    dailyCumulativeFeesUsd: number;
    orderFlowImbalanceBySymbol: Record<
      string,
      {
        symbol: string;
        bestBid: number;
        bestAsk: number;
        spreadPercent: number;
        orderFlowImbalance: number;
        bidVolumeUsd: number;
        askVolumeUsd: number;
        estimatedSlippagePercent: number;
      }
    >;
    rejectedOrders: {
      slippage: number;
      ofi: number;
      depth: number;
      total: number;
    };
  };
  botHealth: {
    activeBotsCount: number;
    pausedBotsCount: number;
    totalBotsCount: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    mutexes: {
      activeBuys: number;
      activeSells: number;
      zeroDuplicatesActive: boolean;
    };
    circuitBreaker: {
      tripped: boolean;
      accumulatedDailyLossUsd: number;
      dailyLossLimitUsd: number;
      dailyLossLimitPercent: number;
      reason?: string;
    };
  };
  alerts: Array<{
    id: string;
    type: "warning" | "error" | "info" | "success";
    message: string;
    timestamp: number;
  }>;
  sqliteAuditVerification: {
    divergenceDetected: boolean;
    verifiedAgainstTable: string;
    totalTradesAudited: number;
    totalSellsAudited: number;
    consistencyStatus: string;
  };
}

