'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useCryptoStore, type SpoofingChartMarker } from '@/lib/store';
import { formatPrice, formatVolume, formatTime } from '@/lib/format';
import { calculateWickPenetration, type WickRejectionMetrics, type OrderFlowConfluence } from '@/lib/order-book-imbalance';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { motion, AnimatePresence } from 'framer-motion';
import { ZoomIn, ZoomOut, Maximize2, Zap, X, Activity, Sparkles, Gauge, Clock, Shield, Flame, Layers, AlertTriangle } from 'lucide-react';
import { structuredLogger } from '@/lib/telemetry/structured-logger';
import { vSyncCoalescer, connectChartToWorker } from '@/hooks/use-binance-stream';
import { OffscreenChartController, type RenderEngineType } from '@/lib/performance/offscreen-chart-controller';
import { playTakeProfitHitSound } from '@/lib/sound/sound-effects';
import { RenderTelemetryHUD } from '@/components/telemetry/render-telemetry-hud';


export function ChartLatencyBadge() {
  const [e2eLatencyMs, setE2eLatencyMs] = useState(1);

  useEffect(() => {
    const update = () => {
      const last = useCryptoStore.getState().lastMarketUpdate;
      setE2eLatencyMs(Math.max(1, Date.now() - (last || Date.now())));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <div className={`w-2 h-2 rounded-full ${e2eLatencyMs < 40 ? 'bg-emerald-500 animate-pulse' : e2eLatencyMs < 120 ? 'bg-amber-500' : 'bg-rose-500'}`} />
      <span className="text-muted-foreground font-semibold">TICK E2E:</span>
      <span className={`font-bold ${e2eLatencyMs < 40 ? 'text-emerald-400' : e2eLatencyMs < 120 ? 'text-amber-400' : 'text-rose-400'}`}>
        {e2eLatencyMs.toFixed(0)}ms
      </span>
    </>
  );
}

export const EMPTY_SPOOFING_MARKERS: SpoofingChartMarker[] = [];

export type DrawingTool = 'crosshair' | 'trendline' | 'horizontal';

export interface Drawing {
  id: string;
  type: 'trendline' | 'horizontal';
  // Trendline points
  startTime?: number;
  startPrice?: number;
  endTime?: number;
  endPrice?: number;
  // Horizontal line price
  price?: number;
  color: string;
}

export interface KlineRaw {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
  quoteVolume: string;
  trades: number;
}

export interface ProcessedCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isBullish: boolean;
  sma20?: number;
  sma50?: number;
  bbUpper?: number;
  bbMiddle?: number;
  bbLower?: number;
  ema12?: number;
  ema26?: number;
  tenkanSen?: number;
  kijunSen?: number;
  senkouSpanA?: number;
  senkouSpanB?: number;
  vwap?: number;
  ema20?: number;
  ema25?: number;
  ema30?: number;
  ema35?: number;
  ema40?: number;
  ema45?: number;
  ema50?: number;
  ema55?: number;
}

export interface TooltipData {
  candle: ProcessedCandle;
  x: number;
  y: number;
  snappedPrice?: number;
  snappedField?: 'open' | 'high' | 'low' | 'close';
  snappedY?: number;
}

export interface MeasureAnchor {
  candle: ProcessedCandle;
  price: number;
  x: number;
  y: number;
}

export interface CandlestickChartProps {
  symbol: string;
  interval: string;
  showSMA20?: boolean;
  showSMA50?: boolean;
  showBollinger?: boolean;
  showFibonacci?: boolean;
  showEMA12?: boolean;
  showEMA26?: boolean;
  showVolumeProfile?: boolean;
  showIchimoku?: boolean;
  showVWAP?: boolean;
  showEMARibbon?: boolean;
  drawingTool?: DrawingTool;
  drawings?: Drawing[];
  onDrawingAdd?: (drawing: Drawing) => void;
  spoofingEvents?: SpoofingChartMarker[];
  showSpoofingMarkers?: boolean;
}

export const CHART_PADDING = { top: 20, right: 90, bottom: 30, left: 10 };
export const VOLUME_RATIO = 0.2; // Volume section takes 20% of chart height

export function calculateSMA(closes: number[], period: number): (number | undefined)[] {
  const sma: (number | undefined)[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      sma.push(undefined);
    } else {
      const sum = closes.slice(i - period + 1, i + 1).reduce((a, b) => a + b, 0);
      sma.push(sum / period);
    }
  }
  return sma;
}

export function calculateEMA(closes: number[], period: number): (number | undefined)[] {
  const ema: (number | undefined)[] = [];
  const multiplier = 2 / (period + 1);

  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      ema.push(undefined);
    } else if (i === period - 1) {
      // First EMA value is SMA of the period
      const sum = closes.slice(0, period).reduce((a, b) => a + b, 0);
      ema.push(sum / period);
    } else {
      const prevEMA = ema[i - 1];
      if (prevEMA !== undefined) {
        ema.push((closes[i] - prevEMA) * multiplier + prevEMA);
      } else {
        ema.push(undefined);
      }
    }
  }
  return ema;
}

// Ichimoku helper: calculate the midpoint of (period-high + period-low) / 2
export function calculateMidpointHL(highs: number[], lows: number[], period: number): (number | undefined)[] {
  const result: (number | undefined)[] = [];
  for (let i = 0; i < highs.length; i++) {
    if (i < period - 1) {
      result.push(undefined);
    } else {
      const highSlice = highs.slice(i - period + 1, i + 1);
      const lowSlice = lows.slice(i - period + 1, i + 1);
      const periodHigh = Math.max(...highSlice);
      const periodLow = Math.min(...lowSlice);
      result.push((periodHigh + periodLow) / 2);
    }
  }
  return result;
}

// Singleton persistente do Web Worker de indicadores técnicos (evita recriar/destruir threads por troca de par)
let sharedIndicatorsWorker: Worker | null = null;
let indicatorReqCounter = 0;
export const pendingIndicatorTasks = new Map<
  number,
  { resolve: (val: any) => void; generation: number }
>();
export let activeIndicatorGeneration = 0;

export function getOrCreateIndicatorsWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (!sharedIndicatorsWorker) {
    try {
      sharedIndicatorsWorker = new Worker(
        new URL('../../../workers/indicators.worker.ts', import.meta.url)
      );
      sharedIndicatorsWorker.onmessage = (e: MessageEvent) => {
        const { id, success, result } = e.data || {};
        const pending = pendingIndicatorTasks.get(id);
        if (!pending) return;
        pendingIndicatorTasks.delete(id);
        if (pending.generation !== activeIndicatorGeneration) {
          pending.resolve(null);
          return;
        }
        pending.resolve(success ? result : null);
      };
      sharedIndicatorsWorker.onerror = () => {
        for (const [id, pending] of pendingIndicatorTasks.entries()) {
          pending.resolve(null);
          pendingIndicatorTasks.delete(id);
        }
      };
    } catch {
      sharedIndicatorsWorker = null;
    }
  }
  return sharedIndicatorsWorker;
}

export function terminateIndicatorsWorkerSingleton(): void {
  activeIndicatorGeneration++;
  for (const [id, pending] of pendingIndicatorTasks.entries()) {
    pending.resolve(null);
    pendingIndicatorTasks.delete(id);
  }
  if (sharedIndicatorsWorker) {
    sharedIndicatorsWorker.terminate();
    sharedIndicatorsWorker = null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', terminateIndicatorsWorkerSingleton);
}

export function cancelPendingIndicatorTasks(): number {
  activeIndicatorGeneration++;
  for (const [id, pending] of pendingIndicatorTasks.entries()) {
    pending.resolve(null);
    pendingIndicatorTasks.delete(id);
  }
  return activeIndicatorGeneration;
}

export function runIndicatorTask<T>(type: string, payload: any, generation: number): Promise<T | null> {
  const worker = getOrCreateIndicatorsWorker();
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = ++indicatorReqCounter;
    pendingIndicatorTasks.set(id, { resolve, generation });
    try {
      worker.postMessage({ id, type, payload });
    } catch {
      pendingIndicatorTasks.delete(id);
      resolve(null);
    }
  });
}

