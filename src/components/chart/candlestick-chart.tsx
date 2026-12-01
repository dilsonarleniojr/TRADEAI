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


import { ChartStopHuntPopover } from "./candlestick-parts/chart-stop-hunt-popover";
import { useChartMouseHandlers } from "./candlestick-parts/use-chart-mouse";
export * from "./candlestick-parts/chart-types-and-worker";
import { ChartSvgIndicators } from "./candlestick-parts/chart-svg-indicators";
import { ChartSvgMarkers } from "./candlestick-parts/chart-svg-markers";
import { ChartSvgDrawings } from "./candlestick-parts/chart-svg-drawings";
import { ChartLatencyBadge, EMPTY_SPOOFING_MARKERS, type DrawingTool, type Drawing, type KlineRaw, type ProcessedCandle, type TooltipData, type MeasureAnchor, type CandlestickChartProps, CHART_PADDING, VOLUME_RATIO, calculateSMA, calculateEMA, calculateMidpointHL, getOrCreateIndicatorsWorker, terminateIndicatorsWorkerSingleton, cancelPendingIndicatorTasks, runIndicatorTask, activeIndicatorGeneration } from "./candlestick-parts/chart-types-and-worker";

export function CandlestickChart({
  symbol,
  interval,
  showSMA20 = true,
  showSMA50 = true,
  showBollinger = false,
  showFibonacci = false,
  showEMA12 = false,
  showEMA26 = false,
  showVolumeProfile = false,
  showIchimoku = false,
  showVWAP = false,
  showEMARibbon = false,
  drawingTool = 'crosshair',
  drawings = [],
  onDrawingAdd,
  spoofingEvents,
  showSpoofingMarkers = true,
}: CandlestickChartProps) {
  const trades = useCryptoStore((s) => s.trades);
  const bots = useCryptoStore((s) => s.bots);
  const updateBotPosition = useCryptoStore((s) => s.updateBotPosition);
  const addBotLog = useCryptoStore((s) => s.addBotLog);
  const isMarketDataStale = useCryptoStore((s) => s.isMarketDataStale);

  // Bot com posição aberta no par atual
  const activeBotWithPosition = useMemo(() => {
    return bots.find((b) => b.position && b.position.symbol === symbol && b.position.quantity > 0);
  }, [bots, symbol]);

  // Estado de Drag-and-Drop interativo de Stop-Loss e Take-Profit
  const [draggedOrderLine, setDraggedOrderLine] = useState<{
    botId: string;
    type: 'TP' | 'SL';
    currentPrice: number;
    initialPrice: number;
    entryPrice: number;
    quantity: number;
  } | null>(null);

  const storeSpoofingMarkers = useCryptoStore((s) => s.spoofingMarkers[symbol] ?? EMPTY_SPOOFING_MARKERS);
  const activeSpoofingEvents = spoofingEvents ?? storeSpoofingMarkers;
  const [candles, setCandles] = useState<ProcessedCandle[]>([]);
  const [loading, setLoading] = useState(true);
  const [tooltip, setTooltip] = useState<TooltipData | null>(null);
  const [zoom, setZoom] = useState(1);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartControllerRef = useRef<OffscreenChartController | null>(null);
  const [renderEngine, setRenderEngine] = useState<RenderEngineType>('CANVAS_2D_FALLBACK');
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 400 });

  // Drawing state
  const [pendingDrawPoint, setPendingDrawPoint] = useState<{ time: number; price: number } | null>(null);
  const [drawMousePos, setDrawMousePos] = useState<{ x: number; y: number } | null>(null);
  const [measureAnchor, setMeasureAnchor] = useState<MeasureAnchor | null>(null);

  const currentTicker = useCryptoStore((s) => s.tickers[symbol]);
  const [renderMetrics, setRenderMetrics] = useState({ fps: 60, lastFrameDurationMs: 16.6 });

  useEffect(() => {
    const timer = setInterval(() => {
      setRenderMetrics(vSyncCoalescer.getMetrics());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Inicializa pipeline de renderização WebGL2 / OffscreenCanvas dedicado fora da reconciliação React/SVG
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new OffscreenChartController({ candleWidthPx: 6, wickWidthPx: 1.5 });
    const engine = controller.attach(canvas);
    chartControllerRef.current = controller;
    setRenderEngine(engine);

    if (engine === 'OFFSCREEN_WEBGL2') {
      connectChartToWorker(controller);
    }

    return () => {
      controller.destroy();
      chartControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMeasureAnchor(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Stop Hunt Popover state (Velocidade de Rejeição do Pavio & Order Flow)
  const [activeStopHuntPopover, setActiveStopHuntPopover] = useState<{
    id: string;
    x: number;
    y: number;
    rejection: WickRejectionMetrics;
    orderFlow: OrderFlowConfluence;
    candle: ProcessedCandle;
    eventPrice: number;
    stopLossPrice: number;
    savedLossUsd: number;
    narrative: string;
    side: 'BID' | 'ASK';
  } | null>(null);

  // Resize observer
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        const newW = Math.max(Math.round(width), 300);
        const newH = Math.max(Math.round(height), 200);
        setDimensions((prev) => (prev.width === newW && prev.height === newH ? prev : { width: newW, height: newH }));
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Fetch klines data
  const fetchKlines = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/market/klines?symbol=${symbol}&interval=${interval}&limit=100`
      );
      if (!res.ok) throw new Error('Failed to fetch');
      const json = await res.json();
      const rawData: KlineRaw[] = json.data || [];

      const processed: ProcessedCandle[] = rawData.map((k) => ({
        time: k.openTime,
        open: parseFloat(k.open),
        high: parseFloat(k.high),
        low: parseFloat(k.low),
        close: parseFloat(k.close),
        volume: parseFloat(k.volume),
        isBullish: parseFloat(k.close) >= parseFloat(k.open),
      }));

      // Calculate moving averages
      const closes = processed.map((c) => c.close);
      const highs = processed.map((c) => c.high);
      const lows = processed.map((c) => c.low);
      const sma20 = calculateSMA(closes, 20);
      const sma50 = calculateSMA(closes, 50);

      // Calculate EMA
      const ema12 = calculateEMA(closes, 12);
      const ema26 = calculateEMA(closes, 26);

      // Offload de indicadores pesados (Bollinger, Ichimoku, VWAP, EMA Ribbon) para Web Worker persistente
      const generation = cancelPendingIndicatorTasks();
      const [bbWorkerData, ichimokuWorkerData, vwapData, ribbonData] = await Promise.all([
        runIndicatorTask<{ middle: number[]; upper: number[]; lower: number[] }>(
          'bollinger',
          { prices: closes, period: 20, multiplier: 2 },
          generation
        ),
        runIndicatorTask<{
          tenkanSen: (number | undefined)[];
          kijunSen: (number | undefined)[];
          senkouSpanA: (number | undefined)[];
          senkouSpanB: (number | undefined)[];
        }>('ichimoku', { highs, lows }, generation),
        runIndicatorTask<number[]>('vwap', { klines: processed }, generation),
        runIndicatorTask<Record<number, number[]>>('ema_ribbon', { prices: closes }, generation),
      ]);

      // Se uma nova requisição foi iniciada durante o cálculo, descarta resultado obsoleto
      if (generation !== activeIndicatorGeneration) return;

      // Fallback síncrono seguro apenas se o ambiente não suportar Worker (ou retorno nulo)
      if (bbWorkerData) {
        for (let i = 0; i < processed.length; i++) {
          if (i >= 19) {
            processed[i].bbUpper = bbWorkerData.upper[i];
            processed[i].bbMiddle = bbWorkerData.middle[i];
            processed[i].bbLower = bbWorkerData.lower[i];
          }
        }
      } else {
        const bbPeriod = 20;
        const bbMultiplier = 2;
        for (let i = 0; i < processed.length; i++) {
          if (i >= bbPeriod - 1) {
            const slice = closes.slice(i - bbPeriod + 1, i + 1);
            const mean = slice.reduce((a, b) => a + b, 0) / bbPeriod;
            const variance = slice.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / bbPeriod;
            const stdDev = Math.sqrt(variance);
            processed[i].bbUpper = mean + bbMultiplier * stdDev;
            processed[i].bbMiddle = mean;
            processed[i].bbLower = mean - bbMultiplier * stdDev;
          }
        }
      }

      if (ichimokuWorkerData) {
        for (let i = 0; i < processed.length; i++) {
          processed[i].tenkanSen = ichimokuWorkerData.tenkanSen[i];
          processed[i].kijunSen = ichimokuWorkerData.kijunSen[i];
          processed[i].senkouSpanA = ichimokuWorkerData.senkouSpanA[i];
          processed[i].senkouSpanB = ichimokuWorkerData.senkouSpanB[i];
        }
      } else {
        const tenkanSen = calculateMidpointHL(highs, lows, 9);
        const kijunSen = calculateMidpointHL(highs, lows, 26);
        const senkouSpanB = calculateMidpointHL(highs, lows, 52);
        for (let i = 0; i < processed.length; i++) {
          processed[i].tenkanSen = tenkanSen[i];
          processed[i].kijunSen = kijunSen[i];
          if (tenkanSen[i] !== undefined && kijunSen[i] !== undefined) {
            processed[i].senkouSpanA = (tenkanSen[i]! + kijunSen[i]!) / 2;
          }
          processed[i].senkouSpanB = senkouSpanB[i];
        }
      }

      processed.forEach((c, i) => {
        c.sma20 = sma20[i];
        c.sma50 = sma50[i];
        c.ema12 = ema12[i];
        c.ema26 = ema26[i];
        if (vwapData && vwapData[i] !== undefined) {
          c.vwap = vwapData[i];
        }
        if (ribbonData) {
          c.ema20 = ribbonData[20]?.[i];
          c.ema25 = ribbonData[25]?.[i];
          c.ema30 = ribbonData[30]?.[i];
          c.ema35 = ribbonData[35]?.[i];
          c.ema40 = ribbonData[40]?.[i];
          c.ema45 = ribbonData[45]?.[i];
          c.ema50 = ribbonData[50]?.[i];
          c.ema55 = ribbonData[55]?.[i];
        }
      });

      setCandles(processed);
    } catch (err) {
      console.error('Failed to fetch klines:', err);
      setCandles([]);
    } finally {
      setLoading(false);
    }
  }, [symbol, interval]);

  useEffect(() => {
    fetchKlines();
  }, [fetchKlines]);

  // Chart calculations
  const visibleCandles = useMemo(() => {
    const zoomedCount = Math.max(20, Math.floor(candles.length / zoom));
    return candles.slice(-zoomedCount);
  }, [candles, zoom]);

  const chartMetrics = useMemo(() => {
    if (visibleCandles.length === 0) {
      return { minPrice: 0, maxPrice: 100, maxVolume: 0, priceRange: 100 };
    }

    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let maxVolume = 0;

    for (const c of visibleCandles) {
      if (c.low < minPrice) minPrice = c.low;
      if (c.high > maxPrice) maxPrice = c.high;
      if (c.volume > maxVolume) maxVolume = c.volume;
      if (c.sma20 !== undefined && c.sma20 < minPrice) minPrice = c.sma20;
      if (c.sma20 !== undefined && c.sma20 > maxPrice) maxPrice = c.sma20;
      if (c.sma50 !== undefined && c.sma50 < minPrice) minPrice = c.sma50;
      if (c.sma50 !== undefined && c.sma50 > maxPrice) maxPrice = c.sma50;
      if (c.bbUpper !== undefined && c.bbUpper > maxPrice) maxPrice = c.bbUpper;
      if (c.bbLower !== undefined && c.bbLower < minPrice) minPrice = c.bbLower;
      if (c.ema12 !== undefined && c.ema12 < minPrice) minPrice = c.ema12;
      if (c.ema12 !== undefined && c.ema12 > maxPrice) maxPrice = c.ema12;
      if (c.ema26 !== undefined && c.ema26 < minPrice) minPrice = c.ema26;
      if (c.ema26 !== undefined && c.ema26 > maxPrice) maxPrice = c.ema26;

      if (showVWAP && c.vwap !== undefined) {
        if (c.vwap < minPrice) minPrice = c.vwap;
        if (c.vwap > maxPrice) maxPrice = c.vwap;
      }
      if (showEMARibbon) {
        const ribbonVals = [c.ema20, c.ema25, c.ema30, c.ema35, c.ema40, c.ema45, c.ema50, c.ema55];
        for (const v of ribbonVals) {
          if (v !== undefined) {
            if (v < minPrice) minPrice = v;
            if (v > maxPrice) maxPrice = v;
          }
        }
      }
    }

    // Include Ichimoku Senkou Span values in price range (shifted: at position i, cloud comes from candle[i-26])
    if (showIchimoku) {
      for (let i = 0; i < visibleCandles.length; i++) {
        const srcIdx = i - 26;
        if (srcIdx >= 0 && srcIdx < visibleCandles.length) {
          const srcCandle = visibleCandles[srcIdx];
          if (srcCandle.senkouSpanA !== undefined) {
            if (srcCandle.senkouSpanA < minPrice) minPrice = srcCandle.senkouSpanA;
            if (srcCandle.senkouSpanA > maxPrice) maxPrice = srcCandle.senkouSpanA;
          }
          if (srcCandle.senkouSpanB !== undefined) {
            if (srcCandle.senkouSpanB < minPrice) minPrice = srcCandle.senkouSpanB;
            if (srcCandle.senkouSpanB > maxPrice) maxPrice = srcCandle.senkouSpanB;
          }
        }
      }
    }

    const padding = (maxPrice - minPrice) * 0.05;
    minPrice -= padding;
    maxPrice += padding;
    const priceRange = maxPrice - minPrice || 1;

    return { minPrice, maxPrice, maxVolume, priceRange };
  }, [visibleCandles, showIchimoku]);

  const { minPrice, maxPrice, maxVolume, priceRange } = chartMetrics;

  // Sincroniza dados e bounds com OffscreenChartController (WebGL2 / OffscreenCanvas)
  useEffect(() => {
    const controller = chartControllerRef.current;
    if (!controller || renderEngine === 'CANVAS_2D_FALLBACK') return;
    controller.resize(dimensions.width, dimensions.height);
    if (candles.length > 0) {
      const glCandles = candles.map((c, i) => ({
        index: i,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        timestamp: c.time,
      }));
      controller.setCandleData(glCandles);
      const startIdx = Math.max(0, candles.length - visibleCandles.length);
      const endIdx = candles.length - 1;
      controller.render({
        minPrice,
        maxPrice,
        maxVolume,
        startIndex: startIdx,
        endIndex: endIdx,
        visibleCount: visibleCandles.length,
      });
    }
  }, [candles, visibleCandles.length, minPrice, maxPrice, maxVolume, dimensions.width, dimensions.height, renderEngine]);

  // Layout calculations
  const chartWidth = dimensions.width - CHART_PADDING.left - CHART_PADDING.right;
  const chartHeight = dimensions.height - CHART_PADDING.top - CHART_PADDING.bottom;
  const priceChartHeight = chartHeight * (1 - VOLUME_RATIO);
  const volumeChartHeight = chartHeight * VOLUME_RATIO;
  const candleWidth = Math.max(2, chartWidth / visibleCandles.length);
  const bodyWidth = Math.max(1, candleWidth * 0.65);

  // Helper functions
  const priceToY = useCallback(
    (price: number) =>
      CHART_PADDING.top + priceChartHeight - ((price - minPrice) / priceRange) * priceChartHeight,
    [minPrice, priceRange, priceChartHeight]
  );

  const volumeToY = useCallback(
    (vol: number) =>
      CHART_PADDING.top + priceChartHeight + volumeChartHeight - (maxVolume > 0 ? (vol / maxVolume) * volumeChartHeight : 0),
    [maxVolume, volumeChartHeight, priceChartHeight]
  );

  const indexToX = useCallback(
    (index: number) => CHART_PADDING.left + index * candleWidth + candleWidth / 2,
    [candleWidth]
  );

  // Convert candle time to X position (works even for off-screen candles)
  const timeToX = useCallback(
    (time: number) => {
      const startOfVisible = candles.length - visibleCandles.length;
      const fullIndex = candles.findIndex((c) => c.time === time);
      if (fullIndex === -1) return -100; // Off-screen
      const relIndex = fullIndex - startOfVisible;
      return CHART_PADDING.left + relIndex * candleWidth + candleWidth / 2;
    },
    [candles, visibleCandles, candleWidth]
  );

  // Convert pixel Y to price
  const yToPrice = useCallback(
    (y: number) => {
      const price = minPrice + ((CHART_PADDING.top + priceChartHeight - y) / priceChartHeight) * priceRange;
      return price;
    },
    [minPrice, priceRange, priceChartHeight]
  );

  // Chart click handler for drawing and R:R measurement
  const { handleChartClick, handleMouseMove, handleMouseUp, handleActivateBreakevenAnchor, handleMouseLeave, priceGridLines, timeLabels } = useChartMouseHandlers({
    svgRef, dimensions, chartWidth, chartHeight, priceChartHeight,
    visibleCandles, candleWidth, indexToX, timeToX, priceToY, yToPrice,
    minPrice, maxPrice, priceRange,
    drawingTool, pendingDrawPoint, setPendingDrawPoint, drawings, onDrawingAdd,
    measureAnchor, setMeasureAnchor, candles,
    setTooltip, setDrawMousePos, setActiveStopHuntPopover,
    draggedOrderLine, setDraggedOrderLine, activeBotWithPosition,
    bots, updateBotPosition, addBotLog, symbol,
    structuredLogger, playTakeProfitHitSound, formatTime,
  });
  const fibonacciLevels = useMemo(() => {
    if (!showFibonacci || visibleCandles.length === 0) return [];

    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (const c of visibleCandles) {
      if (c.high > highestHigh) highestHigh = c.high;
      if (c.low < lowestLow) lowestLow = c.low;
    }

    const diff = highestHigh - lowestLow;
    const levels = [
      { pct: 0, price: highestHigh, color: '#fbbf24', label: '0%' },
      { pct: 23.6, price: highestHigh - diff * 0.236, color: '#f59e0b', label: '23.6%' },
      { pct: 38.2, price: highestHigh - diff * 0.382, color: '#d97706', label: '38.2%' },
      { pct: 50, price: highestHigh - diff * 0.5, color: '#b45309', label: '50%' },
      { pct: 61.8, price: highestHigh - diff * 0.618, color: '#d97706', label: '61.8%' },
      { pct: 78.6, price: highestHigh - diff * 0.786, color: '#f59e0b', label: '78.6%' },
      { pct: 100, price: lowestLow, color: '#fbbf24', label: '100%' },
    ];

    return levels;
  }, [showFibonacci, visibleCandles]);

  // Volume profile data
  const volumeProfileData = useMemo(() => {
    if (!showVolumeProfile || visibleCandles.length === 0) return [];

    const numZones = 12;
    const zoneHeight = priceRange / numZones;
    const zones: { priceLow: number; priceHigh: number; buyVol: number; sellVol: number; totalVol: number }[] = [];

    for (let i = 0; i < numZones; i++) {
      const priceLow = minPrice + i * zoneHeight;
      const priceHigh = priceLow + zoneHeight;
      let buyVol = 0;
      let sellVol = 0;

      for (const c of visibleCandles) {
        // Check if candle overlaps this zone
        if (c.high >= priceLow && c.low <= priceHigh) {
          // Proportional allocation based on overlap
          const overlapLow = Math.max(c.low, priceLow);
          const overlapHigh = Math.min(c.high, priceHigh);
          const overlapRatio = (overlapHigh - overlapLow) / (c.high - c.low || 1);

          if (c.isBullish) {
            buyVol += c.volume * overlapRatio;
          } else {
            sellVol += c.volume * overlapRatio;
          }
        }
      }

      zones.push({
        priceLow,
        priceHigh,
        buyVol,
        sellVol,
        totalVol: buyVol + sellVol,
      });
    }

    return zones;
  }, [showVolumeProfile, visibleCandles, minPrice, priceRange]);

  // Find POC (Point of Control) - zone with highest volume
  const volumeProfileMaxVol = useMemo(() => {
    if (volumeProfileData.length === 0) return 0;
    return Math.max(...volumeProfileData.map((z) => z.totalVol));
  }, [volumeProfileData]);

  if (loading) {
    return (
      <Card className="bg-card/50 border-border">
        <CardContent className="p-4">
          <div className="space-y-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-[300px] w-full" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (visibleCandles.length === 0) {
    return (
      <Card className="bg-card/50 border-border">
        <CardContent className="p-8 text-center text-muted-foreground">
          No candlestick data available for {symbol}
        </CardContent>
      </Card>
    );
  }

  // Compute legend items with sequential x positioning
  const legendItems: { label: string; color: string; opacity: number; dashArray?: string }[] = [];
  if (showSMA20) legendItems.push({ label: 'SMA 20', color: '#f59e0b', opacity: 0.7 });
  if (showSMA50) legendItems.push({ label: 'SMA 50', color: '#8b5cf6', opacity: 0.7 });
  if (showBollinger) legendItems.push({ label: 'BB (20,2)', color: '#06b6d4', opacity: 0.4, dashArray: '4,2' });
  if (showEMA12) legendItems.push({ label: 'EMA 12', color: '#06b6d4', opacity: 0.7 });
  if (showEMA26) legendItems.push({ label: 'EMA 26', color: '#f97316', opacity: 0.7 });
  if (showIchimoku) {
    legendItems.push({ label: 'Tenkan', color: '#3b82f6', opacity: 0.8 });
    legendItems.push({ label: 'Kijun', color: '#dc2626', opacity: 0.8 });
    legendItems.push({ label: 'Cloud A', color: '#22c55e', opacity: 0.5 });
    legendItems.push({ label: 'Cloud B', color: '#ef4444', opacity: 0.5 });
  }
  if (showVWAP) legendItems.push({ label: 'VWAP', color: '#06b6d4', opacity: 0.8 });
  if (showEMARibbon) legendItems.push({ label: 'Ribbon (20-55)', color: '#6366f1', opacity: 0.6 });

  const svgProps = {
    dimensions, chartWidth, chartHeight, priceChartHeight, volumeChartHeight,
    visibleCandles, candles, candleWidth, bodyWidth, indexToX, timeToX, priceToY, yToPrice, volumeToY,
    minPrice, maxPrice, priceRange, maxVolume, showIchimoku, showFibonacci, showVolumeProfile,
    volumeProfileData, volumeProfileMaxVol, fibonacciLevels,
    showSMA20, showSMA50, showEMA12, showEMA26, showBollinger, showVWAP, showEMARibbon,
    renderEngine, trades, activeSpoofingEvents, showSpoofingMarkers, setActiveStopHuntPopover,
    tooltip, drawings, drawingTool, pendingDrawPoint, drawMousePos,
    measureAnchor, formatPrice, legendItems, timeLabels, symbol,
    activeBotWithPosition, draggedOrderLine, setDraggedOrderLine, handleActivateBreakevenAnchor,
  };
  return (
    <div ref={containerRef} className="w-full h-full min-h-[350px] relative">
      <AnimatePresence mode="wait">
        <motion.div
          key={`${symbol}-${interval}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="w-full h-full"
        >
          {/* Indicador Numérico de Latência E2E e Telemetria de Render V-Sync (µs e Jank) */}
          <div className="absolute top-2 left-2 z-10 flex items-center gap-2 select-none">
            <div className="flex items-center gap-2 bg-background/85 backdrop-blur-md px-2.5 py-1 rounded-md border border-border/50 text-[10px] font-mono shadow-sm">
              <ChartLatencyBadge />
              {measureAnchor && (
                <>
                  <span className="text-muted-foreground/40">|</span>
                  <span className="text-amber-400 font-bold bg-amber-500/10 px-1 rounded border border-amber-500/20">
                    RÉGUA R:R ATIVA
                  </span>
                </>
              )}
            </div>

            {/* HUD de Telemetria de Frametime e CPU */}
            <RenderTelemetryHUD />
          </div>

          {/* Zoom controls */}
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={() => setZoom((z) => Math.min(z * 1.5, 5))}
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={() => setZoom((z) => Math.max(z / 1.5, 0.5))}
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Banner de alerta de dados de mercado obsoletos (FeedWatchdog) */}
          {isMarketDataStale && (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-bold flex items-center gap-1.5 backdrop-blur-md shadow-lg animate-pulse">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span>MARKET DATA STALE (&gt;3s) - ENTRADAS AUTOMÁTICAS SUSPENSAS</span>
            </div>
          )}

          <div className="relative rounded-lg overflow-hidden" style={{ backgroundColor: 'oklch(0.14 0.012 260)' }}>
            <canvas
              ref={canvasRef}
              width={dimensions.width}
              height={dimensions.height}
              className="absolute inset-0 pointer-events-none"
            />
            <svg
              ref={svgRef}
              width={dimensions.width}
              height={dimensions.height}
              className="relative select-none"
            style={{ cursor: draggedOrderLine ? 'ns-resize' : drawingTool !== 'crosshair' ? 'crosshair' : 'default' }}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            onMouseUp={handleMouseUp}
            onClick={handleChartClick}
          >
            {/* Glow filter for drawing lines */}
            <defs>
              <filter id="drawing-glow-cyan" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feFlood floodColor="#06b6d4" floodOpacity="0.6" result="color" />
                <feComposite in="color" in2="blur" operator="in" result="glow" />
                <feMerge>
                  <feMergeNode in="glow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="drawing-glow-gold" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feFlood floodColor="#fbbf24" floodOpacity="0.6" result="color" />
                <feComposite in="color" in2="blur" operator="in" result="glow" />
                <feMerge>
                  <feMergeNode in="glow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              {/* Spoofing Evasion highlight filters */}
              <linearGradient id="spoof-column-gradient" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.25" />
                <stop offset="35%" stopColor="#10b981" stopOpacity="0.12" />
                <stop offset="70%" stopColor="#10b981" stopOpacity="0.05" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
              </linearGradient>
              <filter id="spoof-glow-emerald" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feFlood floodColor="#10b981" floodOpacity="0.65" result="color" />
                <feComposite in="color" in2="blur" operator="in" result="glow" />
                <feMerge>
                  <feMergeNode in="glow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              {/* Liquidation Hunt Zone Gradient */}
              <linearGradient id="hunt-zone-gradient" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#ef4444" stopOpacity="0.12" />
              </linearGradient>
            </defs>
            {/* Background transparente quando WebGL2/OffscreenCanvas está ativo */}
            <rect
              x={0}
              y={0}
              width={dimensions.width}
              height={dimensions.height}
              fill={renderEngine === 'CANVAS_2D_FALLBACK' ? 'oklch(0.14 0.012 260)' : 'transparent'}
              rx={8}
            />

            {/* Static Price grid lines layer (Zero-DOM reflow) */}
            <g className="static-grid-layer" style={{ pointerEvents: 'none' }}>
              {priceGridLines.map((price, i) => {
                const y = priceToY(price);
                return (
                  <g key={`grid-${i}`}>
                    <line
                      x1={CHART_PADDING.left}
                      y1={y}
                      x2={dimensions.width - CHART_PADDING.right}
                      y2={y}
                      stroke="oklch(1 0 0 / 5%)"
                      strokeDasharray="3,3"
                    />
                    <text
                      x={dimensions.width - CHART_PADDING.right + 5}
                      y={y + 3}
                      fill="oklch(0.55 0 0)"
                      fontSize={10}
                      fontFamily="monospace"
                    >
                      {formatPrice(price)}
                    </text>
                  </g>
                );
              })}
            </g>

            <ChartSvgIndicators {...svgProps} />
            <ChartSvgMarkers {...svgProps} />
            <ChartSvgDrawings {...svgProps} />
          </svg>
          </div>

          <ChartStopHuntPopover {...{ activeStopHuntPopover, setActiveStopHuntPopover, formatPrice, dimensions }} />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
