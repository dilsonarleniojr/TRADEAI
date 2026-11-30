// Indicadores técnicos puros usados pelo motor dos robôs e pelo painel de Motores.
// Todas as funções recebem séries em ordem cronológica (mais antigo -> mais recente).

import type { KlineData } from "@/lib/store";

/**
 * Estrutura de Arrays (SoA) em Float64Array contíguos de memória.
 * Elimina completamente a sobrecarga de objetos e ponteiros da V8 no hot path de trading.
 */
export interface CandleSoA {
  timestamps: Float64Array;
  opens: Float64Array;
  highs: Float64Array;
  lows: Float64Array;
  closes: Float64Array;
  volumes: Float64Array;
  length: number;
}

/** Cria uma estrutura SoA pré-alocada */
export function createCandleSoA(capacity: number): CandleSoA {
  return {
    timestamps: new Float64Array(capacity),
    opens: new Float64Array(capacity),
    highs: new Float64Array(capacity),
    lows: new Float64Array(capacity),
    closes: new Float64Array(capacity),
    volumes: new Float64Array(capacity),
    length: 0,
  };
}

/** Converte Array de objetos KlineData para CandleSoA em passada única */
export function klinesToSoA(klines: KlineData[]): CandleSoA {
  const len = klines.length;
  const soa = createCandleSoA(len);
  for (let i = 0; i < len; i++) {
    const k = klines[i];
    soa.timestamps[i] = (k as any).openTime ?? k.time ?? 0;
    soa.opens[i] = k.open;
    soa.highs[i] = k.high;
    soa.lows[i] = k.low;
    soa.closes[i] = k.close;
    soa.volumes[i] = k.volume;
  }
  soa.length = len;
  return soa;
}

/** Arredondamento rápido para 6 casas decimais sem boxing de string */
export function fastRound6(val: number): number {
  return Math.round(val * 1000000) / 1000000;
}

export function sma(values: number[] | Float64Array, period: number): number {
  const len = values.length;
  if (len === 0) return 0;
  const n = Math.min(len, period);
  let sum = 0;
  for (let i = len - n; i < len; i++) {
    sum += values[i];
  }
  return sum / n;
}

/** Série completa de EMA (mesmo comprimento da entrada). */
export function emaSeries(values: number[] | Float64Array, period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

/** Cálculo de EMA sem alocação transitória de array O(1) heap. */
export function calculateEMA(closes: number[] | Float64Array, period: number): number {
  const len = closes.length;
  if (len === 0) return 0;
  if (len < period) return closes[len - 1];
  const k = 2 / (period + 1);
  let ema = closes[0];
  for (let i = 1; i < len; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return ema;
}

/** Atualização incremental O(1) de EMA para o hot path de ticks. */
export function calculateIncrementalEMA(currentPrice: number, previousEma: number, period: number): number {
  const k = 2 / (period + 1);
  return currentPrice * k + previousEma * (1 - k);
}

/** Estado incremental de RSI para atualização O(1) contínua */
export interface IncrementalRsiState {
  lastClose: number;
  avgGain: number;
  avgLoss: number;
  isInitialized: boolean;
}

/** Inicializa o estado de RSI a partir de uma série histórica */
export function initIncrementalRSI(closes: number[] | Float64Array, period = 14): IncrementalRsiState {
  const len = closes.length;
  if (len < period + 1) {
    return {
      lastClose: len > 0 ? closes[len - 1] : 0,
      avgGain: 0,
      avgLoss: 0,
      isInitialized: false,
    };
  }
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < len; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  return {
    lastClose: closes[len - 1],
    avgGain,
    avgLoss,
    isInitialized: true,
  };
}

/**
 * Atualização estritamente incremental O(1) de RSI de Wilder por tick.
 * Zero alocações de arrays no loop.
 */
export function calculateIncrementalRSI(
  currentClose: number,
  prevState: IncrementalRsiState,
  period = 14
): { rsi: number; state: IncrementalRsiState } {
  if (!prevState.isInitialized) {
    return {
      rsi: 50,
      state: {
        lastClose: currentClose,
        avgGain: 0,
        avgLoss: 0,
        isInitialized: true,
      },
    };
  }
  const diff = currentClose - prevState.lastClose;
  const gain = diff > 0 ? diff : 0;
  const loss = diff < 0 ? -diff : 0;
  const avgGain = (prevState.avgGain * (period - 1) + gain) / period;
  const avgLoss = (prevState.avgLoss * (period - 1) + loss) / period;
  let rsi: number;
  if (avgLoss === 0) {
    rsi = 100;
  } else {
    const rs = avgGain / avgLoss;
    rsi = 100 - (100 / (1 + rs));
  }
  return {
    rsi,
    state: {
      lastClose: currentClose,
      avgGain,
      avgLoss,
      isInitialized: true,
    },
  };
}

/** RSI de Wilder. Retorna 50 (neutro) quando não há candles suficientes. */
export function calculateRSI(closes: number[] | Float64Array, period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export interface MacdResult {
  macd: number;
  signal: number;
  histogram: number;
  prevHistogram: number;
}

/** Estado incremental de MACD para atualização O(1) contínua */
export interface IncrementalMacdState {
  fastEma: number;
  slowEma: number;
  signalEma: number;
  prevHistogram: number;
  isInitialized: boolean;
}

/**
 * Cálculo de MACD sem alocações transitórias a partir de TypedArray ou array numérico.
 */
export function calculateMACDFromTyped(
  closes: Float64Array | number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): MacdResult | null {
  const len = closes.length;
  if (len < slow + signalPeriod) return null;

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSignal = 2 / (signalPeriod + 1);

  // Calcula séries de EMA em Float64Array único contíguo
  let fastEma = closes[0];
  let slowEma = closes[0];

  const macdBuffer = new Float64Array(len);
  macdBuffer[0] = 0;

  for (let i = 1; i < len; i++) {
    fastEma = closes[i] * kFast + fastEma * (1 - kFast);
    slowEma = closes[i] * kSlow + slowEma * (1 - kSlow);
    macdBuffer[i] = fastEma - slowEma;
  }

  let signalEma = macdBuffer[0];
  let prevSignal = macdBuffer[0];
  for (let i = 1; i < len; i++) {
    prevSignal = signalEma;
    signalEma = macdBuffer[i] * kSignal + signalEma * (1 - kSignal);
  }

  const n = len - 1;
  const currentMacd = macdBuffer[n];
  const prevMacd = macdBuffer[n - 1];

  return {
    macd: currentMacd,
    signal: signalEma,
    histogram: currentMacd - signalEma,
    prevHistogram: prevMacd - prevSignal,
  };
}

/** Inicializa o estado incremental de MACD a partir de série histórica */
export function initIncrementalMACD(
  closes: number[] | Float64Array,
  fast = 12,
  slow = 26,
  signalPeriod = 9
): IncrementalMacdState {
  const len = closes.length;
  if (len < slow + signalPeriod) {
    return {
      fastEma: len > 0 ? closes[len - 1] : 0,
      slowEma: len > 0 ? closes[len - 1] : 0,
      signalEma: 0,
      prevHistogram: 0,
      isInitialized: false,
    };
  }

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSignal = 2 / (signalPeriod + 1);

  let fastEma = closes[0];
  let slowEma = closes[0];
  const macdBuffer = new Float64Array(len);
  macdBuffer[0] = 0;

  for (let i = 1; i < len; i++) {
    fastEma = closes[i] * kFast + fastEma * (1 - kFast);
    slowEma = closes[i] * kSlow + slowEma * (1 - kSlow);
    macdBuffer[i] = fastEma - slowEma;
  }

  let signalEma = macdBuffer[0];
  let prevHist = 0;
  for (let i = 1; i < len; i++) {
    const prevSignal = signalEma;
    signalEma = macdBuffer[i] * kSignal + signalEma * (1 - kSignal);
    if (i === len - 2) {
      prevHist = macdBuffer[i] - signalEma;
    }
  }

  return {
    fastEma,
    slowEma,
    signalEma,
    prevHistogram: prevHist,
    isInitialized: true,
  };
}

/**
 * Atualização estritamente incremental O(1) de MACD por tick.
 */
export function calculateIncrementalMACD(
  currentClose: number,
  prevState: IncrementalMacdState,
  fast = 12,
  slow = 26,
  signalPeriod = 9
): { result: MacdResult; state: IncrementalMacdState } {
  if (!prevState.isInitialized) {
    return {
      result: { macd: 0, signal: 0, histogram: 0, prevHistogram: 0 },
      state: {
        fastEma: currentClose,
        slowEma: currentClose,
        signalEma: 0,
        prevHistogram: 0,
        isInitialized: true,
      },
    };
  }

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSignal = 2 / (signalPeriod + 1);

  const newFast = currentClose * kFast + prevState.fastEma * (1 - kFast);
  const newSlow = currentClose * kSlow + prevState.slowEma * (1 - kSlow);
  const newMacd = newFast - newSlow;
  const newSignal = newMacd * kSignal + prevState.signalEma * (1 - kSignal);
  const newHistogram = newMacd - newSignal;

  const result: MacdResult = {
    macd: newMacd,
    signal: newSignal,
    histogram: newHistogram,
    prevHistogram: prevState.prevHistogram,
  };

  return {
    result,
    state: {
      fastEma: newFast,
      slowEma: newSlow,
      signalEma: newSignal,
      prevHistogram: newHistogram,
      isInitialized: true,
    },
  };
}

export function calculateMACD(closes: number[] | Float64Array, fast = 12, slow = 26, signalPeriod = 9): MacdResult | null {
  return calculateMACDFromTyped(closes, fast, slow, signalPeriod);
}

export interface BollingerResult {
  upper: number;
  middle: number;
  lower: number;
  /** Posição do preço na banda: 0 = banda inferior, 1 = banda superior. */
  percentB: number;
}

export function calculateBollinger(closes: number[] | Float64Array, period = 20, mult = 2): BollingerResult | null {
  const len = closes.length;
  if (len < period) return null;
  const start = len - period;
  let sum = 0;
  for (let i = start; i < len; i++) {
    sum += closes[i];
  }
  const middle = sum / period;
  let varianceSum = 0;
  for (let i = start; i < len; i++) {
    const diff = closes[i] - middle;
    varianceSum += diff * diff;
  }
  const std = Math.sqrt(varianceSum / period);
  const upper = middle + mult * std;
  const lower = middle - mult * std;
  const last = closes[len - 1];
  const width = upper - lower;
  return { upper, middle, lower, percentB: width > 0 ? (last - lower) / width : 0.5 };
}

/** ATR médio relativo ao último fechamento (ex.: 0.02 = 2%). Zero-allocation. */
export function relativeATR(klines: KlineData[], period = 14): number {
  const len = klines.length;
  if (len < 2) return 0;
  const windowCount = Math.min(len - 1, period);
  const start = len - windowCount;
  let trSum = 0;
  for (let i = start; i < len; i++) {
    const k = klines[i];
    const prev = klines[i - 1];
    trSum += Math.max(k.high - k.low, Math.abs(k.high - prev.close), Math.abs(k.low - prev.close));
  }
  const atr = trSum / windowCount;
  return atr / (klines[len - 1].close || 1);
}

/**
 * ATR médio relativo a partir de vetores contíguos SoA em passada única.
 * Zero alocações em heap.
 */
export function relativeATRFromSoA(
  highs: Float64Array,
  lows: Float64Array,
  closes: Float64Array,
  count: number,
  period = 14
): number {
  if (count < 2) return 0;
  const windowCount = Math.min(count - 1, period);
  const start = count - windowCount;
  let trSum = 0;
  for (let i = start; i < count; i++) {
    const h = highs[i];
    const l = lows[i];
    const prevClose = closes[i - 1];
    const hl = h - l;
    const hc = Math.abs(h - prevClose);
    const lc = Math.abs(l - prevClose);
    trSum += (hl > hc ? (hl > lc ? hl : lc) : (hc > lc ? hc : lc));
  }
  const atr = trSum / windowCount;
  const lastClose = closes[count - 1];
  return atr / (lastClose > 0 ? lastClose : 1);
}

/**
 * ADX de Wilder a partir de vetores contíguos SoA com zero alocações transitórias.
 */
export function calculateADXFromSoA(
  highs: Float64Array,
  lows: Float64Array,
  closes: Float64Array,
  len: number,
  period = 14
): number | null {
  if (len < period * 2 + 1) return null;

  const diffCount = len - 1;
  const tr = new Float64Array(diffCount);
  const plusDM = new Float64Array(diffCount);
  const minusDM = new Float64Array(diffCount);

  for (let i = 1; i < len; i++) {
    const idx = i - 1;
    const h = highs[i];
    const l = lows[i];
    const prevClose = closes[i - 1];
    const prevHigh = highs[i - 1];
    const prevLow = lows[i - 1];

    const hl = h - l;
    const hc = Math.abs(h - prevClose);
    const lc = Math.abs(l - prevClose);
    tr[idx] = (hl > hc ? (hl > lc ? hl : lc) : (hc > lc ? hc : lc));

    const up = h - prevHigh;
    const down = prevLow - l;
    plusDM[idx] = (up > down && up > 0) ? up : 0;
    minusDM[idx] = (down > up && down > 0) ? down : 0;
  }

  // Wilder Smoothing com acumuladores escalares
  let sTR = 0;
  let sPlus = 0;
  let sMinus = 0;
  for (let i = 0; i < period; i++) {
    sTR += tr[i];
    sPlus += plusDM[i];
    sMinus += minusDM[i];
  }

  const dxLen = diffCount - period + 1;
  const dx = new Float64Array(dxLen);
  let pdi = sTR > 0 ? (sPlus / sTR) * 100 : 0;
  let mdi = sTR > 0 ? (sMinus / sTR) * 100 : 0;
  let sum = pdi + mdi;
  dx[0] = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;

  let dxIdx = 1;
  for (let i = period; i < diffCount; i++) {
    sTR = sTR - (sTR / period) + tr[i];
    sPlus = sPlus - (sPlus / period) + plusDM[i];
    sMinus = sMinus - (sMinus / period) + minusDM[i];

    pdi = sTR > 0 ? (sPlus / sTR) * 100 : 0;
    mdi = sTR > 0 ? (sMinus / sTR) * 100 : 0;
    sum = pdi + mdi;
    dx[dxIdx++] = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;
  }

  if (dxLen < period) return null;
  let adx = 0;
  for (let i = 0; i < period; i++) {
    adx += dx[i];
  }
  adx /= period;

  for (let i = period; i < dxLen; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
  }
  return adx;
}

/** ADX de Wilder (suavizado). Retorna null sem candles suficientes. */
export function calculateADX(klines: KlineData[], period = 14): number | null {
  if (klines.length < period * 2 + 1) return null;
  const soa = klinesToSoA(klines);
  return calculateADXFromSoA(soa.highs, soa.lows, soa.closes, soa.length, period);
}

/** Volume médio sem alocação transitória de array .slice() */
export function averageVolume(klines: KlineData[], period = 20, skipLast = 1): number {
  const len = klines.length;
  if (len === 0) return 0;
  const start = Math.max(0, len - period - skipLast);
  const end = Math.max(0, len - skipLast);
  const count = end - start;
  if (count <= 0) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    sum += klines[i].volume;
  }
  return sum / count;
}

// ===========================================================================
// SKILL: technical-scanner — Multi-Timeframe Key Levels, Composite Scoring & Regime
// ===========================================================================

export * from "./indicators-advanced";