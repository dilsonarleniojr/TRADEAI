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


import { CHART_PADDING, VOLUME_RATIO, type ProcessedCandle, type TooltipData, type Drawing, type MeasureAnchor } from "./chart-types-and-worker";

export function ChartSvgIndicators(props: any) {
  const {
    dimensions, chartWidth, chartHeight, priceChartHeight, volumeChartHeight,
    visibleCandles, candles, candleWidth, bodyWidth, indexToX, timeToX, priceToY, yToPrice, volumeToY,
    minPrice, maxPrice, priceRange, maxVolume, showIchimoku, showFibonacci, showVolumeProfile,
    volumeProfileData, volumeProfileMaxVol, fibonacciLevels,
    showSMA20, showSMA50, showEMA12, showEMA26, showBollinger, showVWAP, showEMARibbon,
    renderEngine, trades, activeSpoofingEvents, showSpoofingMarkers, setActiveStopHuntPopover,
    tooltip, drawings, drawingTool, pendingDrawPoint, drawMousePos,
    measureAnchor, formatPrice, legendItems, timeLabels, symbol,
    activeBotWithPosition, draggedOrderLine, setDraggedOrderLine, handleActivateBreakevenAnchor,
  } = props;
  return (
    <>
            {/* Ichimoku Cloud - rendered FIRST (behind everything else) */}
            {showIchimoku && (
              <>
                {/* Cloud fill - rendered as individual polygon segments for proper color */}
                {(() => {
                  const segments: React.ReactNode[] = [];
                  for (let i = 1; i < visibleCandles.length; i++) {
                    // At position i, the cloud values come from candle[i-26] (shifted forward 26 periods)
                    const srcIdxA = i - 26;
                    const srcIdxPrevA = (i - 1) - 26;
                    
                    if (srcIdxA < 0 || srcIdxPrevA < 0) continue;
                    if (srcIdxA >= visibleCandles.length || srcIdxPrevA >= visibleCandles.length) continue;
                    
                    const srcA = visibleCandles[srcIdxA];
                    const srcPrevA = visibleCandles[srcIdxPrevA];
                    
                    if (srcA.senkouSpanA === undefined || srcA.senkouSpanB === undefined) continue;
                    if (srcPrevA.senkouSpanA === undefined || srcPrevA.senkouSpanB === undefined) continue;
                    
                    const spanA = srcA.senkouSpanA;
                    const spanB = srcA.senkouSpanB;
                    const prevSpanA = srcPrevA.senkouSpanA;
                    const prevSpanB = srcPrevA.senkouSpanB;
                    
                    const isBullish = spanA >= spanB;
                    const fillColor = isBullish ? '#22c55e' : '#ef4444';
                    
                    const x1 = indexToX(i - 1);
                    const x2 = indexToX(i);
                    
                    segments.push(
                      <polygon
                        key={`ichimoku-cloud-${i}`}
                        points={`${x1},${priceToY(prevSpanA)} ${x2},${priceToY(spanA)} ${x2},${priceToY(spanB)} ${x1},${priceToY(prevSpanB)}`}
                        fill={fillColor}
                        opacity={0.1}
                      />
                    );
                  }
                  return segments;
                })()}

                {/* Senkou Span A line (green border) */}
                {visibleCandles.map((_, i) => {
                  const srcIdx = i - 26;
                  if (srcIdx < 0 || srcIdx >= visibleCandles.length) return null;
                  const src = visibleCandles[srcIdx];
                  if (src.senkouSpanA === undefined || i === 0) return null;
                  
                  const prevSrcIdx = (i - 1) - 26;
                  if (prevSrcIdx < 0 || prevSrcIdx >= visibleCandles.length) return null;
                  const prevSrc = visibleCandles[prevSrcIdx];
                  if (prevSrc.senkouSpanA === undefined) return null;
                  
                  return (
                    <line
                      key={`senkou-a-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prevSrc.senkouSpanA)}
                      x2={indexToX(i)}
                      y2={priceToY(src.senkouSpanA)}
                      stroke="#22c55e"
                      strokeWidth={1}
                      opacity={0.5}
                    />
                  );
                })}

                {/* Senkou Span B line (red border) */}
                {visibleCandles.map((_, i) => {
                  const srcIdx = i - 26;
                  if (srcIdx < 0 || srcIdx >= visibleCandles.length) return null;
                  const src = visibleCandles[srcIdx];
                  if (src.senkouSpanB === undefined || i === 0) return null;
                  
                  const prevSrcIdx = (i - 1) - 26;
                  if (prevSrcIdx < 0 || prevSrcIdx >= visibleCandles.length) return null;
                  const prevSrc = visibleCandles[prevSrcIdx];
                  if (prevSrc.senkouSpanB === undefined) return null;
                  
                  return (
                    <line
                      key={`senkou-b-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prevSrc.senkouSpanB)}
                      x2={indexToX(i)}
                      y2={priceToY(src.senkouSpanB)}
                      stroke="#ef4444"
                      strokeWidth={1}
                      opacity={0.5}
                    />
                  );
                })}

                {/* Tenkan-sen (Conversion Line) - blue */}
                {visibleCandles.map((candle, i) => {
                  if (candle.tenkanSen === undefined || i === 0) return null;
                  const prev = visibleCandles[i - 1];
                  if (prev.tenkanSen === undefined) return null;
                  return (
                    <line
                      key={`tenkan-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prev.tenkanSen)}
                      x2={indexToX(i)}
                      y2={priceToY(candle.tenkanSen)}
                      stroke="#3b82f6"
                      strokeWidth={1.5}
                      opacity={0.8}
                    />
                  );
                })}

                {/* Kijun-sen (Base Line) - red/maroon */}
                {visibleCandles.map((candle, i) => {
                  if (candle.kijunSen === undefined || i === 0) return null;
                  const prev = visibleCandles[i - 1];
                  if (prev.kijunSen === undefined) return null;
                  return (
                    <line
                      key={`kijun-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prev.kijunSen)}
                      x2={indexToX(i)}
                      y2={priceToY(candle.kijunSen)}
                      stroke="#dc2626"
                      strokeWidth={1.5}
                      opacity={0.8}
                    />
                  );
                })}
              </>
            )}

            {/* Fibonacci Retracement Overlay */}
            {showFibonacci && fibonacciLevels.length > 0 && (
              <>
                {/* Golden zone fill between 38.2% and 61.8% */}
                <rect
                  x={CHART_PADDING.left}
                  y={priceToY(fibonacciLevels[2].price)}
                  width={chartWidth}
                  height={Math.max(0, priceToY(fibonacciLevels[4].price) - priceToY(fibonacciLevels[2].price))}
                  fill="#fbbf24"
                  opacity={0.04}
                />
                {/* Fib level lines */}
                {fibonacciLevels.map((level, i) => {
                  const y = priceToY(level.price);
                  const isPOC = level.pct === 38.2 || level.pct === 61.8;
                  return (
                    <g key={`fib-${i}`}>
                      <line
                        x1={CHART_PADDING.left}
                        y1={y}
                        x2={dimensions.width - CHART_PADDING.right}
                        y2={y}
                        stroke={level.color}
                        strokeWidth={isPOC ? 1.2 : 0.8}
                        strokeDasharray={isPOC ? '6,3' : '4,4'}
                        opacity={isPOC ? 0.5 : 0.3}
                      />
                      <text
                        x={dimensions.width - CHART_PADDING.right + 5}
                        y={y - 3}
                        fill={level.color}
                        fontSize={8}
                        fontFamily="monospace"
                        opacity={0.8}
                      >
                        {level.label}
                      </text>
                      <text
                        x={dimensions.width - CHART_PADDING.right + 5}
                        y={y + 8}
                        fill={level.color}
                        fontSize={8}
                        fontFamily="monospace"
                        opacity={0.6}
                      >
                        {formatPrice(level.price)}
                      </text>
                    </g>
                  );
                })}
              </>
            )}

            {/* Volume Profile Overlay (on right side) */}
            {showVolumeProfile && volumeProfileData.length > 0 && (
              <>
                {volumeProfileData.map((zone, i) => {
                  const yTop = priceToY(zone.priceHigh);
                  const yBottom = priceToY(zone.priceLow);
                  const barHeight = Math.max(1, yBottom - yTop - 1);
                  const maxBarWidth = 55;
                  const isPOC = zone.totalVol === volumeProfileMaxVol && volumeProfileMaxVol > 0;
                  const barWidth = volumeProfileMaxVol > 0 ? (zone.totalVol / volumeProfileMaxVol) * maxBarWidth : 0;
                  const barX = dimensions.width - CHART_PADDING.right + 2;

                  const buyWidth = zone.totalVol > 0 ? (zone.buyVol / zone.totalVol) * barWidth : 0;
                  const sellWidth = barWidth - buyWidth;

                  return (
                    <g key={`vprof-${i}`}>
                      {/* Buy volume bar (green) */}
                      <rect
                        x={barX}
                        y={yTop + 0.5}
                        width={buyWidth}
                        height={barHeight}
                        fill={isPOC ? '#22c55e' : '#22c55e'}
                        opacity={isPOC ? 0.5 : 0.25}
                        rx={1}
                      />
                      {/* Sell volume bar (red) */}
                      <rect
                        x={barX + buyWidth}
                        y={yTop + 0.5}
                        width={sellWidth}
                        height={barHeight}
                        fill={isPOC ? '#ef4444' : '#ef4444'}
                        opacity={isPOC ? 0.5 : 0.25}
                        rx={1}
                      />
                      {/* POC indicator */}
                      {isPOC && (
                        <>
                          <rect
                            x={barX - 2}
                            y={yTop + 0.5}
                            width={barWidth + 4}
                            height={barHeight}
                            fill="none"
                            stroke="#fbbf24"
                            strokeWidth={1}
                            opacity={0.6}
                            rx={1}
                          />
                          <text
                            x={barX + barWidth + 4}
                            y={yTop + barHeight / 2 + 3}
                            fill="#fbbf24"
                            fontSize={7}
                            fontFamily="monospace"
                            opacity={0.8}
                          >
                            POC
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </>
            )}

            {/* Volume / Price separator line */}
            <line
              x1={CHART_PADDING.left}
              y1={CHART_PADDING.top + priceChartHeight}
              x2={dimensions.width - CHART_PADDING.right}
              y2={CHART_PADDING.top + priceChartHeight}
              stroke="oklch(1 0 0 / 8%)"
            />

            {/* Volume bars */}
            {visibleCandles.map((candle, i) => {
              const x = indexToX(i);
              const volY = volumeToY(candle.volume);
              const volHeight = maxVolume > 0 ? (candle.volume / maxVolume) * volumeChartHeight : 0;
              const volBottom = CHART_PADDING.top + priceChartHeight + volumeChartHeight;

              return (
                <rect
                  key={`vol-${i}`}
                  x={x - bodyWidth / 2}
                  y={volY}
                  width={bodyWidth}
                  height={Math.max(0, volHeight)}
                  fill={candle.isBullish ? 'oklch(0.65 0.2 145 / 25%)' : 'oklch(0.65 0.22 25 / 25%)'}
                  rx={1}
                />
              );
            })}

            {/* Candlesticks SVG (Fallback apenas quando WebGL2 / OffscreenCanvas indisponível) */}
            {renderEngine === 'CANVAS_2D_FALLBACK' && (
              <>
            <g key="layer-historical-candles">
              {visibleCandles.slice(0, -1).map((candle, i) => {
                const x = indexToX(i);
                const bodyTop = priceToY(Math.max(candle.open, candle.close));
                const bodyBottom = priceToY(Math.min(candle.open, candle.close));
                const bodyH = Math.max(1, bodyBottom - bodyTop);
                const color = candle.isBullish ? '#22c55e' : '#ef4444';
                const wickColor = candle.isBullish ? 'oklch(0.65 0.2 145 / 70%)' : 'oklch(0.65 0.22 25 / 70%)';

                return (
                  <g key={`candle-hist-${i}`}>
                    {/* Wick */}
                    <line
                      x1={x}
                      y1={priceToY(candle.high)}
                      x2={x}
                      y2={priceToY(candle.low)}
                      stroke={wickColor}
                      strokeWidth={1}
                    />
                    {/* Body */}
                    <rect
                      x={x - bodyWidth / 2}
                      y={bodyTop}
                      width={bodyWidth}
                      height={bodyH}
                      fill={color}
                      rx={1}
                      opacity={0.9}
                    />
                  </g>
                );
              })}
            </g>

            {/* Camada Dinâmica de Alta Frequência (Active Dirty Rect Candle) */}
            {visibleCandles.length > 0 && (() => {
              const activeIndex = visibleCandles.length - 1;
              const candle = visibleCandles[activeIndex];
              const x = indexToX(activeIndex);
              const bodyTop = priceToY(Math.max(candle.open, candle.close));
              const bodyBottom = priceToY(Math.min(candle.open, candle.close));
              const bodyH = Math.max(1, bodyBottom - bodyTop);
              const color = candle.isBullish ? '#22c55e' : '#ef4444';
              const wickColor = candle.isBullish ? 'oklch(0.65 0.2 145 / 80%)' : 'oklch(0.65 0.22 25 / 80%)';

              return (
                <g key="layer-active-dirty-candle">
                  {/* Wick */}
                  <line
                    x1={x}
                    y1={priceToY(candle.high)}
                    x2={x}
                    y2={priceToY(candle.low)}
                    stroke={wickColor}
                    strokeWidth={1.5}
                  />
                  {/* Body com contorno de alta definição */}
                  <rect
                    x={x - bodyWidth / 2}
                    y={bodyTop}
                    width={bodyWidth}
                    height={bodyH}
                    fill={color}
                    stroke={candle.isBullish ? '#86efac' : '#fca5a5'}
                    strokeWidth={0.75}
                    rx={1}
                    opacity={0.95}
                  />
                </g>
              );
            })()}
              </>
            )}

            {/* SMA 20 line */}
            {showSMA20 &&
              visibleCandles.map((candle, i) => {
                if (candle.sma20 === undefined || i === 0) return null;
                const prev = visibleCandles[i - 1];
                if (prev.sma20 === undefined) return null;
                return (
                  <line
                    key={`sma20-${i}`}
                    x1={indexToX(i - 1)}
                    y1={priceToY(prev.sma20)}
                    x2={indexToX(i)}
                    y2={priceToY(candle.sma20)}
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    opacity={0.7}
                  />
                );
              })}

            {/* SMA 50 line */}
            {showSMA50 &&
              visibleCandles.map((candle, i) => {
                if (candle.sma50 === undefined || i === 0) return null;
                const prev = visibleCandles[i - 1];
                if (prev.sma50 === undefined) return null;
                return (
                  <line
                    key={`sma50-${i}`}
                    x1={indexToX(i - 1)}
                    y1={priceToY(prev.sma50)}
                    x2={indexToX(i)}
                    y2={priceToY(candle.sma50)}
                    stroke="#8b5cf6"
                    strokeWidth={1.5}
                    opacity={0.7}
                  />
                );
              })}

            {/* EMA 12 line */}
            {showEMA12 &&
              visibleCandles.map((candle, i) => {
                if (candle.ema12 === undefined || i === 0) return null;
                const prev = visibleCandles[i - 1];
                if (prev.ema12 === undefined) return null;
                return (
                  <line
                    key={`ema12-${i}`}
                    x1={indexToX(i - 1)}
                    y1={priceToY(prev.ema12)}
                    x2={indexToX(i)}
                    y2={priceToY(candle.ema12)}
                    stroke="#06b6d4"
                    strokeWidth={1.5}
                    opacity={0.7}
                  />
                );
              })}

            {/* EMA 26 line */}
            {showEMA26 &&
              visibleCandles.map((candle, i) => {
                if (candle.ema26 === undefined || i === 0) return null;
                const prev = visibleCandles[i - 1];
                if (prev.ema26 === undefined) return null;
                return (
                  <line
                    key={`ema26-${i}`}
                    x1={indexToX(i - 1)}
                    y1={priceToY(prev.ema26)}
                    x2={indexToX(i)}
                    y2={priceToY(candle.ema26)}
                    stroke="#f97316"
                    strokeWidth={1.5}
                    opacity={0.7}
                  />
                );
              })}

            {/* Bollinger Bands */}
            {showBollinger && (
              <>
                {/* Fill area between bands */}
                <path
                  d={(() => {
                    const upperPoints: string[] = [];
                    const lowerPoints: string[] = []
                    for (let i = 0; i < visibleCandles.length; i++) {
                      const c = visibleCandles[i];
                      if (c.bbUpper === undefined || c.bbLower === undefined) continue;
                      const x = indexToX(i);
                      upperPoints.push(`${x},${priceToY(c.bbUpper)}`);
                      lowerPoints.push(`${x},${priceToY(c.bbLower)}`);
                    }
                    if (upperPoints.length < 2) return '';
                    return `M ${upperPoints.join(' L ')} L ${lowerPoints.reverse().join(' L ')} Z`;
                  })()}
                  fill="oklch(0.75 0.15 195 / 5%)"
                  stroke="none"
                />
                {/* Upper band */}
                {visibleCandles.map((candle, i) => {
                  if (candle.bbUpper === undefined || i === 0) return null;
                  const prev = visibleCandles[i - 1];
                  if (prev.bbUpper === undefined) return null;
                  return (
                    <line
                      key={`bb-upper-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prev.bbUpper)}
                      x2={indexToX(i)}
                      y2={priceToY(candle.bbUpper)}
                      stroke="#06b6d4"
                      strokeWidth={1}
                      opacity={0.4}
                      strokeDasharray="4,2"
                    />
                  );
                })}
                {/* Lower band */}
                {visibleCandles.map((candle, i) => {
                  if (candle.bbLower === undefined || i === 0) return null;
                  const prev = visibleCandles[i - 1];
                  if (prev.bbLower === undefined) return null;
                  return (
                    <line
                      key={`bb-lower-${i}`}
                      x1={indexToX(i - 1)}
                      y1={priceToY(prev.bbLower)}
                      x2={indexToX(i)}
                      y2={priceToY(candle.bbLower)}
                      stroke="#06b6d4"
                      strokeWidth={1}
                      opacity={0.4}
                      strokeDasharray="4,2"
                    />
                  );
                })}
              </>
            )}

            {/* VWAP line */}
            {showVWAP &&
              visibleCandles.map((candle, i) => {
                if (candle.vwap === undefined || i === 0) return null;
                const prev = visibleCandles[i - 1];
                if (prev.vwap === undefined) return null;
                return (
                  <line
                    key={`vwap-${i}`}
                    x1={indexToX(i - 1)}
                    y1={priceToY(prev.vwap)}
                    x2={indexToX(i)}
                    y2={priceToY(candle.vwap)}
                    stroke="#22d3ee"
                    strokeWidth={1.5}
                    opacity={0.8}
                  />
                );
              })}

            {/* EMA Ribbon */}
            {showEMARibbon &&
              (() => {
                const ribbonPeriods = [20, 25, 30, 35, 40, 45, 50, 55];
                const ribbonColors = [
                  '#818cf8', '#6366f1', '#4f46e5', '#4338ca',
                  '#3730a3', '#312e81', '#2e1065', '#1e1b4b'
                ];
                return ribbonPeriods.map((period, ribbonIdx) => {
                  const propName = `ema${period}` as keyof ProcessedCandle;
                  return visibleCandles.map((candle, i) => {
                    if (i === 0) return null;
                    const val = candle[propName] as number | undefined;
                    const prevVal = visibleCandles[i - 1][propName] as number | undefined;
                    if (val === undefined || prevVal === undefined) return null;
                    return (
                      <line
                        key={`ribbon-${period}-${i}`}
                        x1={indexToX(i - 1)}
                        y1={priceToY(prevVal)}
                        x2={indexToX(i)}
                        y2={priceToY(val)}
                        stroke={ribbonColors[ribbonIdx]}
                        strokeWidth={1}
                        opacity={0.4}
                      />
                    );
                  });
                });
              })()}


    </>
  );
}
