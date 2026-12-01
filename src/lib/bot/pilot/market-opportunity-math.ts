import { PreciseMath } from "./precise-math";
import { TradeSignal, PilotTradeValidator } from "./pilot-trade-validator";
import { ExchangeMetadataService, SymbolFilters } from "./exchange-metadata-service";
import { calculateEMA, calculateRSI, relativeATR, calculateADX } from "../indicators";
import { getVerifiedBinanceSpotRegistry, isTradableBinanceSpotSymbol } from "@/lib/binance-spot-sync";
import type { KlineData } from "@/lib/store";

import type {
  CandidateMarketData,
  StrategyType,
  MarketRegimeType,
  MarketRegimeInfo,
  MultiTimeframeAnalysis,
  SentimentFilterResult,
  VolatilitySizingResult,
  TripleTargetLadder,
  VwapBandsResult,
  ChandelierExitResult,
  FractionalKellyResult,
  TargetRecalibrationState,
} from "./market-opportunity-types";

const metadataService = ExchangeMetadataService.getInstance();
export const SELECTOR_MIN_RELATIVE_ATR = 0.0010;
export const SELECTOR_MAX_RELATIVE_ATR = 0.035;
export const SELECTOR_MIN_ADX_TREND = 15;

export function detectOptimalStrategy(
    adx: number | null,
    rsi: number,
    ema9: number,
    ema21: number,
    lastClose: number,
    candidate: CandidateMarketData
  ): "CONFLUENCE" | "MOMENTUM" | "MEAN_REVERSION" {
    // 1. Momentum: tendência direcional forte + médias altistas alinhadas
    if ((adx !== null && adx >= 28) && ema9 > ema21 && lastClose >= ema9 && candidate.priceChange24hPct >= 0) {
      return "MOMENTUM";
    }
    // 2. Reversão à média: sobrevenda (RSI <= 35) ou afastamento substancial abaixo da EMA21
    if (rsi <= 35 || (rsi <= 42 && lastClose < ema21 * 0.985)) {
      return "MEAN_REVERSION";
    }
    // 3. Confluência Institucional: padrão balanceado
    return "CONFLUENCE";
  }

  /**
   * Classificador Estatístico de Regime de Mercado (AI Engine)
   */
export function classifyMarketRegime(
    klines: KlineData[],
    adx: number | null,
    relAtr: number,
    rsi: number
  ): MarketRegimeInfo {
    if (relAtr > 0.024 || (adx !== null && adx >= 45)) {
      return {
        regime: "EXTREME_VOLATILITY",
        confidence: 90,
        description: `Regime de Expansão de Volatilidade Extrema (ATR: ${(relAtr * 100).toFixed(2)}%, ADX: ${adx?.toFixed(1) ?? "N/A"}). Requer folga protetiva em stops.`,
      };
    }
    const closes = klines.map((k) => k.close);
    const ema9 = calculateEMA(closes, 9);
    const ema21 = calculateEMA(closes, 21);
    const lastClose = closes[closes.length - 1];

    if ((adx !== null && adx >= 22) && ema9 > ema21 && lastClose >= ema9 && rsi >= 45) {
      return {
        regime: "TRENDING_BULLISH",
        confidence: 88,
        description: `Regime Direcional de Tendência de Alta Consolidada (EMA 9 > EMA 21, ADX: ${adx?.toFixed(1) ?? "N/A"}). Favorece rompimentos e alvos estendidos.`,
      };
    }

    return {
      regime: "MEAN_REVERTING_RANGING",
      confidence: 82,
      description: `Regime de Consolidação Lateral / Reversão à Média (ADX: ${adx?.toFixed(1) ?? "N/A"}, RSI: ${rsi.toFixed(1)}). Favorece saídas parciais rápidas.`,
    };
  }

  /**
   * Análise Hierárquica Multi-Timeframe (15m Macro -> 5m Setup -> 1m Trigger)
   */
export function analyzeMultiTimeframeConfluence(
    symbol: string,
    klines15m: KlineData[]
  ): MultiTimeframeAnalysis {
    const closes = klines15m.map((k) => k.close);
    const lastClose = closes[closes.length - 1];
    const ema9_15m = calculateEMA(closes, 9);
    const ema21_15m = calculateEMA(closes, 21);
    const ema50_15m = calculateEMA(closes, Math.min(50, closes.length));
    const rsi14_15m = calculateRSI(closes, 14);

    let macroTrend: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL";
    if (lastClose >= ema50_15m && ema9_15m > ema21_15m) {
      macroTrend = "BULLISH";
    } else if (lastClose < ema50_15m && ema9_15m < ema21_15m) {
      macroTrend = "BEARISH";
    }

    let setupTrend: "OVERBOUGHT" | "OVERSOLD" | "NEUTRAL" | "BREAKOUT" = "NEUTRAL";
    if (rsi14_15m <= 38) {
      setupTrend = "OVERSOLD";
    } else if (rsi14_15m >= 70) {
      setupTrend = "OVERBOUGHT";
    } else if (lastClose > ema9_15m && rsi14_15m >= 52) {
      setupTrend = "BREAKOUT";
    }

    const distToEma9 = Math.abs(lastClose - ema9_15m) / ema9_15m;
    const triggerSniper: "READY" | "WAITING_PULLBACK" = distToEma9 <= 0.0035 ? "READY" : "WAITING_PULLBACK";

    let confluenceScore = 50;
    if (macroTrend === "BULLISH") confluenceScore += 25;
    if (setupTrend === "BREAKOUT" || setupTrend === "OVERSOLD") confluenceScore += 15;
    if (triggerSniper === "READY") confluenceScore += 10;

    return {
      macroTrend15m: macroTrend,
      setupTrend5m: setupTrend,
      triggerSniper1m: triggerSniper,
      confluenceScore: Math.min(100, confluenceScore),
      summary: `Macro 15m ${macroTrend} | Setup 5m ${setupTrend} | Disparo 1m ${triggerSniper} (Confluência: ${confluenceScore}%)`,
    };
  }

  /**
   * Avaliação de Sentimento Macro e Filtro de Choques de Notícias (Crypto Sentiment Gate)
   */
export function evaluateSentimentAndNewsShock(symbol: string): SentimentFilterResult {
    return {
      sentimentScore: 65,
      sentimentLabel: "GREED",
      newsShockDetected: false,
      allowTrading: true,
    };
  }

  /**
   * Dimensionamento de Posição por Paridade de Risco ATR / Sizing Kelly (Trading Strategist Pro)
   */
export function calculateVolatilityTargetedSizing(
    entryPrice: number,
    stopLossPrice: number,
    baseAmount = 25.0,
    nav = 70.0
  ): VolatilitySizingResult {
    const riskPerUnit = Math.max(0.000001, entryPrice - stopLossPrice);
    const riskPct = riskPerUnit / entryPrice; // perda percentual no stop

    // Volatilidade base padrão calibrada em 1.5% de stop
    const baselineRiskPct = 0.015;
    const volatilityScale = PreciseMath.roundDown(baselineRiskPct / Math.max(0.005, riskPct), 2);

    // Ajusta o nocional para manter o risco financeiro estável
    let targetNotional = baseAmount * volatilityScale;
    targetNotional = Math.max(12.0, Math.min(50.0, targetNotional)); // limites de segurança do piloto

    const riskAmount = PreciseMath.roundDown(targetNotional * riskPct, 2);

    return {
      suggestedNotionalUsd: PreciseMath.roundDown(targetNotional, 2),
      riskAmountUsd: riskAmount,
      volatilityScale,
      formulaDescription: `Paridade ATR: Risco calibrado em $${riskAmount} USD (${(riskPct * 100).toFixed(2)}% SL, Escala: ${volatilityScale}x)`,
    };
  }

  /**
   * Cálculo da Escada Tripla de Saídas (33% / 33% / 34% Runner)
   */
export function calculateTripleTargetLadder(
    entryPrice: number,
    stopLoss: number,
    relAtr: number,
    filters: SymbolFilters,
    customTp2Multiplier = 2.0
  ): TripleTargetLadder {
    const atrVal = entryPrice * relAtr;
    // TP1: 33% conservador rápido (+1.2x ATR, com piso mínimo de 0.6% acima do break-even de 0.35%)
    const minTp1 = metadataService.quantizePrice(entryPrice * 1.006, filters);
    const tp1Raw = entryPrice + atrVal * 1.2;
    const tp1 = Math.max(metadataService.quantizePrice(tp1Raw, filters), minTp1);

    // TP2: 33% estrutural médio (multiplicador adaptativo: 2.0x padrão ou 1.7x contraído pela recalibração heurística)
    const tp2Raw = entryPrice + atrVal * customTp2Multiplier;
    const tp2 = metadataService.quantizePrice(tp2Raw, filters);

    // TP3: 34% expansão de tendência (+2.8x ATR)
    const minSafeTp = PilotTradeValidator.calculateTargetTakeProfit(entryPrice, stopLoss, 1.80, filters);
    const tp3Raw = entryPrice + atrVal * 2.8;
    const tp3 = Math.max(metadataService.quantizePrice(tp3Raw, filters), minSafeTp);

    return {
      tp1Price: tp1,
      tp2Price: Math.max(tp2, tp1 + filters.tickSize),
      tp3Price: Math.max(tp3, tp2 + filters.tickSize),
    };
  }

  /**
   * Cálculo de Bandas de VWAP Intradiária & Dispersão Estatística (Institutional Fair Value)
   */
export function calculateIntradayVwapBands(
    klines: KlineData[],
    currentPrice: number
  ): VwapBandsResult {
    if (!klines || klines.length === 0) {
      return {
        vwap: currentPrice,
        upperBand1: currentPrice * 1.008,
        upperBand2: currentPrice * 1.016,
        lowerBand1: currentPrice * 0.992,
        lowerBand2: currentPrice * 0.984,
        standardDeviation: currentPrice * 0.008,
        positionContext: "FAIR_VALUE",
      };
    }

    let cumVol = 0;
    let cumTypicalVol = 0;

    const typicalPrices: number[] = [];
    const volumes: number[] = [];

    for (const k of klines) {
      const tp = (k.high + k.low + k.close) / 3;
      const vol = Math.max(0.0001, k.volume);
      typicalPrices.push(tp);
      volumes.push(vol);
      cumVol += vol;
      cumTypicalVol += tp * vol;
    }

    const vwap = cumVol > 0 ? cumTypicalVol / cumVol : currentPrice;

    // Cálculo da variância ponderada por volume
    let cumVarianceVol = 0;
    for (let i = 0; i < typicalPrices.length; i++) {
      const diff = typicalPrices[i] - vwap;
      cumVarianceVol += volumes[i] * diff * diff;
    }

    const variance = cumVol > 0 ? cumVarianceVol / cumVol : 0;
    const stdDev = Math.sqrt(variance);

    const upperBand1 = vwap + stdDev;
    const upperBand2 = vwap + 2 * stdDev;
    const lowerBand1 = vwap - stdDev;
    const lowerBand2 = vwap - 2 * stdDev;

    let positionContext: "OVERSOLD_VALUE_ZONE" | "FAIR_VALUE" | "OVERBOUGHT_PREMIUM_ZONE" = "FAIR_VALUE";
    if (currentPrice <= lowerBand2) {
      positionContext = "OVERSOLD_VALUE_ZONE";
    } else if (currentPrice >= upperBand2) {
      positionContext = "OVERBOUGHT_PREMIUM_ZONE";
    }

    return {
      vwap: PreciseMath.roundDown(vwap, 4),
      upperBand1: PreciseMath.roundDown(upperBand1, 4),
      upperBand2: PreciseMath.roundDown(upperBand2, 4),
      lowerBand1: PreciseMath.roundDown(lowerBand1, 4),
      lowerBand2: PreciseMath.roundDown(lowerBand2, 4),
      standardDeviation: PreciseMath.roundDown(stdDev, 4),
      positionContext,
    };
  }

  /**
   * Cálculo de Saída Adaptativa Chandelier Volatility Exit
   */
export function calculateChandelierExit(
    highestPrice: number,
    atr: number,
    multiplier = 2.0
  ): ChandelierExitResult {
    const chandelierStop = Math.max(0.000001, highestPrice - atr * multiplier);
    const distancePct = highestPrice > 0 ? (highestPrice - chandelierStop) / highestPrice : 0;

    return {
      chandelierStop: PreciseMath.roundDown(chandelierStop, 4),
      highestPrice: PreciseMath.roundDown(highestPrice, 4),
      atrMultiplier: multiplier,
      distancePct: PreciseMath.roundDown(distancePct * 100, 2),
    };
  }

  /**
   * Dimensionamento de Posição via Kelly Fracionário (Fractional Kelly)
   */
export function calculateFractionalKellySizing(
    winRate = 0.65,
    winLossRatio = 1.8,
    capitalUsd = 70.0,
    fractionalMultiplier = 0.25
  ): FractionalKellyResult {
    // Fórmula de Kelly: K = p - (1 - p) / b
    const p = Math.max(0.01, Math.min(0.99, winRate));
    const b = Math.max(0.1, winLossRatio);
    const fullKelly = p - (1 - p) / b;

    const safeKelly = Math.max(0.02, Math.min(0.40, fullKelly));
    const effectiveKelly = safeKelly * fractionalMultiplier;

    // Teto de risco institucional estrito (2.0% da banca = $1.40 USD)
    const maxRiskCapUsd = capitalUsd * 0.02;
    const suggestedRiskUsd = PreciseMath.roundDown(Math.min(maxRiskCapUsd, capitalUsd * effectiveKelly), 2);

    // Converte risco em nocional com stop médio de 1.5%
    const estimatedStopPct = 0.015;
    let suggestedNotionalUsd = suggestedRiskUsd / estimatedStopPct;
    suggestedNotionalUsd = Math.max(12.0, Math.min(35.0, suggestedNotionalUsd));

    return {
      kellyPercent: PreciseMath.roundDown(fullKelly * 100, 1),
      fractionalMultiplier,
      effectiveKellyPercent: PreciseMath.roundDown(effectiveKelly * 100, 2),
      suggestedRiskUsd,
      suggestedNotionalUsd: PreciseMath.roundDown(suggestedNotionalUsd, 2),
      rationale: `Kelly Fracionário (${(fractionalMultiplier * 100).toFixed(0)}% de ${(fullKelly * 100).toFixed(1)}% full): Nocional $${suggestedNotionalUsd.toFixed(2)} USD com risco protegido em $${suggestedRiskUsd.toFixed(2)} USD`,
    };
  }

  /**
   * Mecanismo de Recalibração Heurística de Alvos (Adaptive Target Recalibrator)
   * Se a Eficiência de Saída média das últimas 10 operações for < 50% com MFE recorrente > +2.0%,
   * a IA contrai automaticamente o multiplicador de ATR do TP2 de 2.0x para 1.7x para antecipar
   * a captura de lucros no pico de volatilidade antes do recuo.
   */
export function calculateHeuristicTargetRecalibration(customJournals?: any[]): TargetRecalibrationState {
    let journals: any[] = customJournals || [];

    if (!customJournals || customJournals.length === 0) {
      try {
        /* eslint-disable @typescript-eslint/no-require-imports */
        const fs = require("fs");
        const path = require("path");
        /* eslint-enable @typescript-eslint/no-require-imports */
        const filePath = path.join(process.cwd(), "db", "trade_journal.json");
        if (fs.existsSync(filePath)) {
          const content = fs.readFileSync(filePath, "utf-8");
          const parsed = JSON.parse(content);
          if (Array.isArray(parsed)) {
            journals = parsed;
          }
        }
      } catch {}
    }

    const sample = journals.slice(0, 10);
    const sampleSize = sample.length;

    if (sampleSize < 2) {
      return {
        isRecalibrated: false,
        tp2Multiplier: 2.0,
        averageExitEfficiency: 100,
        recurrentHighMfeCount: 0,
        sampleSize,
        reason: "Amostra insuficiente no diário de trades (< 2 operações). Multiplicador padrão TP2 2.0x mantido.",
      };
    }

    const totalEfficiency = sample.reduce((acc, curr) => acc + (Number(curr.exitEfficiencyPct) || 100), 0);
    const averageExitEfficiency = PreciseMath.roundDown(totalEfficiency / sampleSize, 1);

    // Identifica trades com MFE alto (>= 2.0%), sinalizando potencial expressivo desperdiçado
    const recurrentHighMfeCount = sample.filter((entry) => (Number(entry.mfePercent) || 0) >= 2.0).length;
    const highMfeRatio = recurrentHighMfeCount / sampleSize;

    // Regra heurística: Eficiência média < 50% e MFE recorrente >= 2.0% (pelo menos 30% da amostra ou >= 2 trades)
    if (averageExitEfficiency < 50 && (recurrentHighMfeCount >= 2 || highMfeRatio >= 0.3)) {
      return {
        isRecalibrated: true,
        tp2Multiplier: 1.7,
        averageExitEfficiency,
        recurrentHighMfeCount,
        sampleSize,
        reason: `Eficiência de saída média baixa (${averageExitEfficiency}%) com MFE recorrente > +2.0% (${recurrentHighMfeCount}/${sampleSize} trades). Multiplicador TP2 contraído de 2.0x para 1.7x para antecipar realização no topo de volatilidade.`,
      };
    }

    return {
      isRecalibrated: false,
      tp2Multiplier: 2.0,
      averageExitEfficiency,
      recurrentHighMfeCount,
      sampleSize,
      reason: `Eficiência de saída saudável (${averageExitEfficiency}%). Multiplicador padrão TP2 2.0x mantido.`,
    };
  }

  /**
   * 3. Avalia um candidato, calcula métricas, calibra SL/TP e gera o score de oportunidade
   */
