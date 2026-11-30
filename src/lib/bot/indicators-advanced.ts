import type { KlineData } from "@/lib/store";
import { calculateRSI, calculateEMA, calculateMACD, calculateADX, calculateBollinger, relativeATR, averageVolume, sma, emaSeries, fastRound6, klinesToSoA, calculateMACDFromTyped, relativeATRFromSoA, calculateADXFromSoA, type CandleSoA } from "./indicators";

export interface PivotPoints {
  pp: number;
  r1: number;
  s1: number;
  r2: number;
  s2: number;
  r3: number;
  s3: number;
}

/**
 * Calcula os Pivot Points clássicos a partir de High, Low e Close (geralmente D1 ou 24h).
 * PP = (H + L + C) / 3
 * R1 = 2*PP - L, S1 = 2*PP - H
 * R2 = PP + (H - L), S2 = PP - (H - L)
 * R3 = H + 2*(PP - L), S3 = L - 2*(H - PP)
 * Implementação Zero-Allocation com fastRound6 (elimina boxing de strings).
 */
export function calculatePivotPoints(high: number, low: number, close: number): PivotPoints {
  if (high <= 0 || low <= 0 || close <= 0 || high < low) {
    return { pp: close, r1: close, s1: close, r2: close, s2: close, r3: close, s3: close };
  }
  const pp = (high + low + close) / 3;
  const r1 = 2 * pp - low;
  const s1 = 2 * pp - high;
  const r2 = pp + (high - low);
  const s2 = pp - (high - low);
  const r3 = high + 2 * (pp - low);
  const s3 = low - 2 * (high - pp);

  return {
    pp: fastRound6(pp),
    r1: fastRound6(r1),
    s1: fastRound6(s1),
    r2: fastRound6(r2),
    s2: fastRound6(s2),
    r3: fastRound6(r3),
    s3: fastRound6(s3),
  };
}

export interface ResistanceCheck {
  safeToBuy: boolean;
  nearestLevel: string;
  levelPrice: number;
  distancePercent: number;
  warning?: string;
}

/**
 * Valida a regra anti-topo da skill technical-scanner:
 * Proíbe BUY se a cotação estiver a menos de 0.8% da resistência R1 ou R2.
 */
export function checkResistanceProximity(currentPrice: number, pivots: PivotPoints, minDistancePct = 0.8): ResistanceCheck {
  if (currentPrice <= 0 || pivots.r1 <= 0) {
    return { safeToBuy: true, nearestLevel: "Nenhum", levelPrice: 0, distancePercent: 100 };
  }

  // Verifica R1
  if (currentPrice <= pivots.r1) {
    const distR1 = ((pivots.r1 - currentPrice) / currentPrice) * 100;
    if (distR1 < minDistancePct) {
      return {
        safeToBuy: false,
        nearestLevel: "R1",
        levelPrice: pivots.r1,
        distancePercent: parseFloat(distR1.toFixed(2)),
        warning: `Preço a apenas ${distR1.toFixed(2)}% da resistência diária R1 ($${pivots.r1}) — perigo de falso rompimento/topo`,
      };
    }
  }

  // Verifica R2 se rompeu R1
  if (currentPrice > pivots.r1 && currentPrice <= pivots.r2) {
    const distR2 = ((pivots.r2 - currentPrice) / currentPrice) * 100;
    if (distR2 < minDistancePct) {
      return {
        safeToBuy: false,
        nearestLevel: "R2",
        levelPrice: pivots.r2,
        distancePercent: parseFloat(distR2.toFixed(2)),
        warning: `Preço a apenas ${distR2.toFixed(2)}% da resistência secundária R2 ($${pivots.r2}) — exaustão de compra`,
      };
    }
  }

  return {
    safeToBuy: true,
    nearestLevel: currentPrice > pivots.r1 ? "R2" : "R1",
    levelPrice: currentPrice > pivots.r1 ? pivots.r2 : pivots.r1,
    distancePercent: currentPrice > pivots.r1
      ? parseFloat((((pivots.r2 - currentPrice) / currentPrice) * 100).toFixed(2))
      : parseFloat((((pivots.r1 - currentPrice) / currentPrice) * 100).toFixed(2)),
  };
}

export type TechnicalRegime = "Trending Up" | "Trending Down" | "Ranging" | "Volatile" | "Compressing";

export interface TechnicalScannerScore {
  compositeScore: number;
  recommendation: "Strong Buy" | "Buy" | "Neutral / Wait" | "Sell" | "Strong Sell";
  regime: TechnicalRegime;
  scores: {
    emaCross: number;
    rsi: number;
    macd: number;
    bollinger: number;
    atr: number;
    volume: number;
  };
}

/**
 * Sistema de pontuação quantitativa composta da skill technical-scanner:
 * Avalia 6 indicadores em escala de -2 a +2 (Total de -12 a +12):
 * >= 6: Strong Buy | 3 a 5: Buy | -2 a 2: Neutral | -5 a -3: Sell | <= -6: Strong Sell
 */
export function calculateTechnicalScannerScore(klines: KlineData[]): TechnicalScannerScore {
  const neutralResult: TechnicalScannerScore = {
    compositeScore: 0,
    recommendation: "Neutral / Wait",
    regime: "Ranging",
    scores: { emaCross: 0, rsi: 0, macd: 0, bollinger: 0, atr: 0, volume: 0 },
  };

  if (!klines || klines.length < 30) return neutralResult;

  // Converte em passada única para Structure-of-Arrays contíguo Float64Array
  const soa = klinesToSoA(klines);
  const len = soa.length;
  const closes = soa.closes;
  const lastClose = closes[len - 1];
  const lastCandle = klines[len - 1];

  // 1. EMA Cross (9 / 21)
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  let emaScore = 0;
  if (lastClose > ema9 && ema9 > ema21) emaScore = 2;
  else if (lastClose > ema21 && ema9 >= ema21) emaScore = 1;
  else if (lastClose < ema21 && ema9 > ema21) emaScore = -1;
  else if (lastClose < ema9 && ema9 < ema21) emaScore = -2;

  // 2. RSI (14)
  const rsi = calculateRSI(closes, 14);
  let rsiScore = 0;
  if (rsi >= 52 && rsi <= 66) rsiScore = 2; // Forte impulso com espaço
  else if (rsi >= 46 && rsi < 52) rsiScore = 1; // Apoio em equilíbrio
  else if (rsi > 72) rsiScore = -2; // Sobrecompra crítica (armadilha de topo)
  else if (rsi < 35 && lastClose < ema21) rsiScore = -2; // Queda livre
  else if (rsi < 45) rsiScore = -1;

  // 3. MACD (12, 26, 9)
  const macd = calculateMACDFromTyped(closes, 12, 26, 9);
  let macdScore = 0;
  if (macd) {
    if (macd.histogram > 0 && macd.histogram > macd.prevHistogram) macdScore = 2;
    else if (macd.histogram > 0) macdScore = 1;
    else if (macd.histogram < 0 && macd.histogram < macd.prevHistogram) macdScore = -2;
    else if (macd.histogram < 0) macdScore = -1;
  }

  // 4. Bollinger Bands (20, 2)
  const bb = calculateBollinger(closes, 20, 2);
  let bbScore = 0;
  if (bb) {
    if (bb.percentB >= 0.55 && bb.percentB <= 0.85) bbScore = 2; // Alta saudável
    else if (bb.percentB > 0.85 && bb.percentB <= 1.0) bbScore = 1;
    else if (bb.percentB > 1.02) bbScore = -1; // Exaustão além da banda superior
    else if (bb.percentB < 0.2) bbScore = -2; // Pressão contra banda inferior
  }

  // 5. ATR vs Média de 20 períodos a partir de SoA sem alocação
  const relAtr = relativeATRFromSoA(soa.highs, soa.lows, soa.closes, len, 14);
  let atrScore = 1; // Normal por padrão
  if (relAtr > 0.04) atrScore = -1; // Volatilidade descontrolada (>4% por barra)
  else if (relAtr < 0.005) atrScore = 0; // Mercado parado

  // 6. Volume vs Média de 20 períodos sem .slice()
  const avgVol = averageVolume(klines, 20, 1);
  const volRatio = avgVol > 0 ? lastCandle.volume / avgVol : 1;
  const isGreenCandle = lastCandle.close >= lastCandle.open;
  let volScore = 0;
  if (volRatio >= 1.25 && isGreenCandle) volScore = 2;
  else if (volRatio >= 1.0 && isGreenCandle) volScore = 1;
  else if (volRatio >= 1.25 && !isGreenCandle) volScore = -2; // Forte volume vendedor
  else if (volRatio < 0.7) volScore = -1; // Volume fraco / sem convicção

  const compositeScore = emaScore + rsiScore + macdScore + bbScore + atrScore + volScore;

  let recommendation: TechnicalScannerScore["recommendation"] = "Neutral / Wait";
  if (compositeScore >= 6) recommendation = "Strong Buy";
  else if (compositeScore >= 3) recommendation = "Buy";
  else if (compositeScore <= -6) recommendation = "Strong Sell";
  else if (compositeScore <= -3) recommendation = "Sell";

  // Detecção de Regime de Mercado a partir de SoA sem alocações
  const adx = calculateADXFromSoA(soa.highs, soa.lows, soa.closes, len, 14) ?? 20;
  let regime: TechnicalRegime = "Ranging";
  if (lastClose > ema21 && ema9 > ema21 && adx > 25) regime = "Trending Up";
  else if (lastClose < ema21 && ema9 < ema21 && adx > 25) regime = "Trending Down";
  else if (relAtr > 0.035) regime = "Volatile";
  else if (adx < 20) regime = "Ranging";

  return {
    compositeScore,
    recommendation,
    regime,
    scores: {
      emaCross: emaScore,
      rsi: rsiScore,
      macd: macdScore,
      bollinger: bbScore,
      atr: atrScore,
      volume: volScore,
    },
  };
}

// ==========================================================
// Análise de Correlação Cruzada & Beta de Carteira (Pearson r)
// ==========================================================

/**
 * Converte uma série de preços cronológicos em retornos percentuais logarítmicos/aritméticos.
 * R_t = (P_t - P_{t-1}) / P_{t-1}
 */
export function calculateReturns(prices: number[] | Float64Array): number[] {
  if (prices.length < 2) return [];
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = prices[i - 1];
    if (prev <= 0 || isNaN(prev)) continue;
    returns.push((prices[i] - prev) / prev);
  }
  return returns;
}

/**
 * Coeficiente de Correlação Linear de Pearson (r) entre duas séries.
 * r = Cov(X, Y) / (sigma_X * sigma_Y)
 * Zero alocações de .slice() e sem conversão para string.
 */
export function calculatePearsonCorrelation(
  seriesA: number[] | Float64Array,
  seriesB: number[] | Float64Array
): number {
  const n = Math.min(seriesA.length, seriesB.length);
  if (n < 3) return 0;

  const startA = seriesA.length - n;
  const startB = seriesB.length - n;

  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += seriesA[startA + i];
    sumB += seriesB[startB + i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let num = 0;
  let denA = 0;
  let denB = 0;

  for (let i = 0; i < n; i++) {
    const da = seriesA[startA + i] - meanA;
    const db = seriesB[startB + i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }

  const den = Math.sqrt(denA * denB);
  if (den === 0 || isNaN(den)) return 0;

  const r = num / den;
  const clamped = r < -1 ? -1 : (r > 1 ? 1 : r);
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Mapeamento de Setores Cripto Institucionais para Gestão de Risco & Descorrelação.
 * Setores DePIN e RWA possuem comportamento assíncrono durante rotações setoriais.
 */
export const CRYPTO_SECTOR_MAP: Record<string, { sector: string; isAlternative: boolean }> = {
  // DePIN (Decentralized Physical Infrastructure)
  RENDER: { sector: "DePIN", isAlternative: true },
  FIL: { sector: "DePIN", isAlternative: true },
  AR: { sector: "DePIN", isAlternative: true },
  AKT: { sector: "DePIN", isAlternative: true },
  THETA: { sector: "DePIN", isAlternative: true },
  IO: { sector: "DePIN", isAlternative: true },
  HNT: { sector: "DePIN", isAlternative: true },
  LPT: { sector: "DePIN", isAlternative: true },
  JASMY: { sector: "DePIN", isAlternative: true },

  // RWA (Real World Assets & Tokenização Institucional)
  ONDO: { sector: "RWA", isAlternative: true },
  MKR: { sector: "RWA", isAlternative: true },
  PENDLE: { sector: "RWA", isAlternative: true },
  CFG: { sector: "RWA", isAlternative: true },
  TRU: { sector: "RWA", isAlternative: true },
  OM: { sector: "RWA", isAlternative: true },
  POLYX: { sector: "RWA", isAlternative: true },
  SNX: { sector: "RWA", isAlternative: true },

  // Inteligência Artificial & Computação
  FET: { sector: "IA & Big Data", isAlternative: true },
  TAO: { sector: "IA & Big Data", isAlternative: true },
  NEAR: { sector: "IA & Big Data", isAlternative: false },
  WLD: { sector: "IA & Big Data", isAlternative: true },
  ARKM: { sector: "IA & Big Data", isAlternative: true },
  GRT: { sector: "IA & Big Data", isAlternative: true },
  AGIX: { sector: "IA & Big Data", isAlternative: true },
  OCEAN: { sector: "IA & Big Data", isAlternative: true },

  // DeFi (Finanças Descentralizadas)
  UNI: { sector: "DeFi Institucional", isAlternative: false },
  AAVE: { sector: "DeFi Institucional", isAlternative: false },
  LINK: { sector: "Oráculos & DeFi", isAlternative: false },
  CRV: { sector: "DeFi Institucional", isAlternative: false },
  INJ: { sector: "DeFi Institucional", isAlternative: false },
  LDO: { sector: "Liquid Staking", isAlternative: false },
  JUP: { sector: "DEX Solana", isAlternative: false },
  RAY: { sector: "DEX Solana", isAlternative: false },
  ENA: { sector: "DeFi Institucional", isAlternative: true },
  CAKE: { sector: "DeFi Institucional", isAlternative: false },
  SUSHI: { sector: "DeFi Institucional", isAlternative: false },

  // Layer 1 / Majors (Alto Beta / Co-integrado com BTC)
  BTC: { sector: "Macro Sovereign", isAlternative: false },
  ETH: { sector: "Smart Contracts L1", isAlternative: false },
  SOL: { sector: "High-Throughput L1", isAlternative: false },
  BNB: { sector: "Exchange Ecosystem", isAlternative: false },
  AVAX: { sector: "Smart Contracts L1", isAlternative: false },
  SUI: { sector: "Next-Gen L1", isAlternative: false },
  APT: { sector: "Next-Gen L1", isAlternative: false },
  SEI: { sector: "Trading L1", isAlternative: false },
  TIA: { sector: "Modular Blockchain", isAlternative: false },
  TON: { sector: "Social Ecosystem", isAlternative: false },
  ADA: { sector: "Smart Contracts L1", isAlternative: false },
  DOT: { sector: "Interoperabilidade L0", isAlternative: false },
  KAS: { sector: "PoW DAG L1", isAlternative: true },

  // Memes / High-Beta Volatilidade
  DOGE: { sector: "Memes & High-Beta", isAlternative: false },
  SHIB: { sector: "Memes & High-Beta", isAlternative: false },
  PEPE: { sector: "Memes & High-Beta", isAlternative: false },
  WIF: { sector: "Memes & High-Beta", isAlternative: false },
  BONK: { sector: "Memes & High-Beta", isAlternative: false },
  FLOKI: { sector: "Memes & High-Beta", isAlternative: false },
  POPCAT: { sector: "Memes & High-Beta", isAlternative: false },
  BOME: { sector: "Memes & High-Beta", isAlternative: false },
};

/**
 * Identifica o setor do par e se é um ativo alternativo descorrelacionado.
 */
export function getCryptoSector(symbol: string): { sector: string; isAlternative: boolean } {
  const base = symbol.toUpperCase().replace("USDT", "").replace("BUSD", "").replace("USDC", "").trim();
  const found = CRYPTO_SECTOR_MAP[base];
  if (found) return found;
  return { sector: "Altcoin Diversificada", isAlternative: false };
}

// Re-export MultiSymbolIndicatorPool para uso institucional em robôs de HFT multi-pares
export {
  MultiSymbolIndicatorPool,
  STRIDE_INDICATOR_FLOATS,
  STRIDE_INDICATOR_BYTES,
  OFFSET_RSI_LAST_CLOSE,
  OFFSET_RSI_AVG_GAIN,
  OFFSET_RSI_AVG_LOSS,
  OFFSET_RSI_VALUE,
  OFFSET_RSI_INITIALIZED,
  OFFSET_MACD_FAST_EMA,
  OFFSET_MACD_SLOW_EMA,
  OFFSET_MACD_SIGNAL_EMA,
  OFFSET_MACD_LINE,
  OFFSET_MACD_HISTOGRAM,
  OFFSET_MACD_PREV_HISTOGRAM,
  OFFSET_MACD_INITIALIZED,
  OFFSET_EMA_9,
  OFFSET_EMA_21,
  OFFSET_EMA_50,
  OFFSET_LAST_PRICE,
} from "@/lib/performance/multi-symbol-indicator-pool";
export type { IndicatorPoolMetrics } from "@/lib/performance/multi-symbol-indicator-pool";

