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

export function ChartSvgDrawings(props: any) {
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
            {/* Crosshair + Tooltip */}
            {tooltip && (
              <>
                {/* Horizontal crosshair */}
                <line
                  x1={CHART_PADDING.left}
                  y1={tooltip.y}
                  x2={dimensions.width - CHART_PADDING.right}
                  y2={tooltip.y}
                  stroke="oklch(0.75 0.15 195 / 30%)"
                  strokeDasharray="4,4"
                  strokeWidth={1}
                />
                {/* Vertical crosshair */}
                <line
                  x1={tooltip.x}
                  y1={CHART_PADDING.top}
                  x2={tooltip.x}
                  y2={CHART_PADDING.top + chartHeight}
                  stroke="oklch(0.75 0.15 195 / 30%)"
                  strokeDasharray="4,4"
                  strokeWidth={1}
                />
                {/* Price label on Y axis */}
                <rect
                  x={dimensions.width - CHART_PADDING.right}
                  y={tooltip.y - 10}
                  width={CHART_PADDING.right}
                  height={20}
                  fill={tooltip.snappedField ? "#0284c7" : "#06b6d4"}
                  rx={3}
                />
                <text
                  x={dimensions.width - CHART_PADDING.right + 4}
                  y={tooltip.y + 4}
                  fill="white"
                  fontSize={10}
                  fontFamily="monospace"
                  fontWeight={600}
                >
                  {formatPrice(tooltip.snappedPrice ?? tooltip.candle.close)}
                </text>

                {/* Magnetic Snap Marker */}
                {tooltip.snappedField && (
                  <g>
                    <circle
                      cx={tooltip.x}
                      cy={tooltip.y}
                      r={4}
                      fill="#06b6d4"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <rect
                      x={tooltip.x + 6}
                      y={tooltip.y - 8}
                      width={24}
                      height={15}
                      fill="#0284c7"
                      rx={3}
                    />
                    <text
                      x={tooltip.x + 18}
                      y={tooltip.y + 3}
                      fill="white"
                      fontSize={8}
                      fontWeight={700}
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      {tooltip.snappedField.toUpperCase()}
                    </text>
                  </g>
                )}

                {/* Tooltip info box */}
                <g>
                  <rect
                    x={tooltip.x + 15}
                    y={CHART_PADDING.top + 5}
                    width={150}
                    height={tooltip.snappedField ? 116 : 100}
                    fill="oklch(0.17 0.015 260 / 95%)"
                    stroke="oklch(1 0 0 / 10%)"
                    rx={6}
                  />
                  <text x={tooltip.x + 25} y={CHART_PADDING.top + 22} fill="oklch(0.55 0 0)" fontSize={9}>
                    O: <tspan fill="oklch(0.95 0 0)">{formatPrice(tooltip.candle.open)}</tspan>
                  </text>
                  <text x={tooltip.x + 25} y={CHART_PADDING.top + 38} fill="oklch(0.55 0 0)" fontSize={9}>
                    H: <tspan fill="oklch(0.95 0 0)">{formatPrice(tooltip.candle.high)}</tspan>
                  </text>
                  <text x={tooltip.x + 25} y={CHART_PADDING.top + 54} fill="oklch(0.55 0 0)" fontSize={9}>
                    L: <tspan fill="oklch(0.95 0 0)">{formatPrice(tooltip.candle.low)}</tspan>
                  </text>
                  <text x={tooltip.x + 25} y={CHART_PADDING.top + 70} fill="oklch(0.55 0 0)" fontSize={9}>
                    C:{' '}
                    <tspan fill={tooltip.candle.isBullish ? '#22c55e' : '#ef4444'}>
                      {formatPrice(tooltip.candle.close)}
                    </tspan>
                  </text>
                  <text x={tooltip.x + 25} y={CHART_PADDING.top + 86} fill="oklch(0.55 0 0)" fontSize={9}>
                    Vol: <tspan fill="oklch(0.95 0 0)">{formatVolume(tooltip.candle.volume)}</tspan>
                  </text>
                  {tooltip.snappedField && (
                    <text x={tooltip.x + 25} y={CHART_PADDING.top + 102} fill="#38bdf8" fontSize={9} fontWeight={600}>
                      SNAP: {tooltip.snappedField.toUpperCase()} ({formatPrice(tooltip.snappedPrice!)})
                    </text>
                  )}
                </g>
              </>
            )}

            {/* Legend for indicators */}
            {legendItems.map((item, i) => {
              const xBase = CHART_PADDING.left + 10 + i * 70;
              return (
                <g key={`legend-${i}`}>
                  <line
                    x1={xBase}
                    y1={CHART_PADDING.top + 8}
                    x2={xBase + 20}
                    y2={CHART_PADDING.top + 8}
                    stroke={item.color}
                    strokeWidth={2}
                    opacity={item.opacity}
                    strokeDasharray={item.dashArray}
                  />
                  <text
                    x={xBase + 24}
                    y={CHART_PADDING.top + 11}
                    fill="oklch(0.65 0 0)"
                    fontSize={9}
                  >
                    {item.label}
                  </text>
                </g>
              );
            })}

            {/* Drawing: Horizontal Lines */}
            {drawings.filter((d) => d.type === 'horizontal' && d.price !== undefined).map((drawing) => {
              const y = priceToY(drawing.price!);
              return (
                <g key={drawing.id}>
                  <line
                    x1={CHART_PADDING.left}
                    y1={y}
                    x2={dimensions.width - CHART_PADDING.right}
                    y2={y}
                    stroke="#fbbf24"
                    strokeWidth={1.5}
                    strokeDasharray="8,4"
                    opacity={0.8}
                    filter="url(#drawing-glow-gold)"
                  />
                  {/* Price label on right side */}
                  <rect
                    x={dimensions.width - CHART_PADDING.right + 1}
                    y={y - 8}
                    width={CHART_PADDING.right - 2}
                    height={16}
                    fill="#fbbf24"
                    opacity={0.2}
                    rx={3}
                  />
                  <text
                    x={dimensions.width - CHART_PADDING.right + 5}
                    y={y + 3}
                    fill="#fbbf24"
                    fontSize={9}
                    fontFamily="monospace"
                    fontWeight={600}
                  >
                    {formatPrice(drawing.price!)}
                  </text>
                </g>
              );
            })}

            {/* Drawing: Trendlines */}
            {drawings.filter((d) => d.type === 'trendline' && d.startTime !== undefined && d.endTime !== undefined).map((drawing) => {
              const x1 = timeToX(drawing.startTime!);
              const y1 = priceToY(drawing.startPrice!);
              const x2 = timeToX(drawing.endTime!);
              const y2 = priceToY(drawing.endPrice!);
              return (
                <g key={drawing.id}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="#06b6d4"
                    strokeWidth={1.5}
                    strokeDasharray="6,3"
                    opacity={0.8}
                    filter="url(#drawing-glow-cyan)"
                  />
                  {/* Start point dot */}
                  <circle cx={x1} cy={y1} r={3} fill="#06b6d4" opacity={0.8} />
                  {/* End point dot */}
                  <circle cx={x2} cy={y2} r={3} fill="#06b6d4" opacity={0.8} />
                </g>
              );
            })}

            {/* Drawing Preview: Pending trendline */}
            {pendingDrawPoint && drawingTool === 'trendline' && drawMousePos && (
              <line
                x1={timeToX(pendingDrawPoint.time)}
                y1={priceToY(pendingDrawPoint.price)}
                x2={drawMousePos.x}
                y2={drawMousePos.y}
                stroke="#06b6d4"
                strokeWidth={1.5}
                strokeDasharray="6,3"
                opacity={0.5}
              />
            )}

            {/* Drawing Preview: Pending start point indicator */}
            {pendingDrawPoint && drawingTool === 'trendline' && (
              <circle
                cx={timeToX(pendingDrawPoint.time)}
                cy={priceToY(pendingDrawPoint.price)}
                r={4}
                fill="#06b6d4"
                opacity={0.6}
                stroke="#06b6d4"
                strokeWidth={1}
              />
            )}

            {/* Drawing Preview: Horizontal line preview */}
            {drawingTool === 'horizontal' && drawMousePos && (
              <line
                x1={CHART_PADDING.left}
                y1={drawMousePos.y}
                x2={dimensions.width - CHART_PADDING.right}
                y2={drawMousePos.y}
                stroke="#fbbf24"
                strokeWidth={1}
                strokeDasharray="8,4"
                opacity={0.4}
              />
            )}

            {/* Linhas Interativas de Execução e Drag-and-Drop de SL / TP (Módulo 3) */}
            {activeBotWithPosition && activeBotWithPosition.position && (() => {
              const pos = activeBotWithPosition.position;
              const entryPrice = pos.entryPrice;
              const qty = pos.quantity;

              const currentTp = draggedOrderLine?.type === 'TP'
                ? draggedOrderLine.currentPrice
                : (pos.dynamicTakeProfit || entryPrice * (1 + (activeBotWithPosition.takeProfit || 3) / 100));

              const currentSl = draggedOrderLine?.type === 'SL'
                ? draggedOrderLine.currentPrice
                : (pos.dynamicStopLoss || entryPrice * (1 - (activeBotWithPosition.stopLoss || 2) / 100));

              const entryY = priceToY(entryPrice);
              const tpY = priceToY(currentTp);
              const slY = priceToY(currentSl);

              const tpGainUsd = (currentTp - entryPrice) * qty;
              const tpGainPct = ((currentTp - entryPrice) / entryPrice) * 100;
              const slLossUsd = (currentSl - entryPrice) * qty;
              const slLossPct = ((currentSl - entryPrice) / entryPrice) * 100;

              // Breakeven Automático Interativo (BE Anchor) com Custo Total de Taxas (0.25% líquido)
              const roundTripFeePercent = 0.25;
              const bePrice = pos.breakEvenPrice || parseFloat((entryPrice * (1 + roundTripFeePercent / 100)).toFixed(4));
              const beY = priceToY(bePrice);
              const isStopAtBreakeven = Boolean(
                (pos.isBreakEvenArmed && currentSl >= entryPrice) ||
                Math.abs(currentSl - bePrice) / entryPrice < 0.0008
              );

              const slBadgeWidth = isStopAtBreakeven ? 215 : 180;
              const slBadgeX = dimensions.width - CHART_PADDING.right - slBadgeWidth - 22;

              return (
                <g key="interactive-position-overlay">
                  {/* 1. LINHA DE PREÇO MÉDIO DE ENTRADA (Azul / Cyan) */}
                  <line
                    x1={CHART_PADDING.left}
                    y1={entryY}
                    x2={dimensions.width - CHART_PADDING.right}
                    y2={entryY}
                    stroke="#06b6d4"
                    strokeWidth={1.5}
                    strokeDasharray="4,2"
                    opacity={0.85}
                  />
                  {/* Badge de Entrada */}
                  <rect
                    x={CHART_PADDING.left + 8}
                    y={entryY - 10}
                    width={130}
                    height={20}
                    fill="#083344"
                    stroke="#06b6d4"
                    strokeWidth={1}
                    rx={4}
                  />
                  <text
                    x={CHART_PADDING.left + 14}
                    y={entryY + 4}
                    fill="#22d3ee"
                    fontSize={10}
                    fontFamily="monospace"
                    fontWeight={700}
                  >
                    ENTRADA: {qty} @ ${formatPrice(entryPrice)}
                  </text>

                  {/* 1.1 LINHA DE ÂNCORA DE BREAKEVEN (BE Anchor Reference Line - Dourado / Âmbar) */}
                  {!isStopAtBreakeven && (
                    <g
                      className="cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleActivateBreakevenAnchor(activeBotWithPosition);
                      }}
                    >
                      <line
                        x1={CHART_PADDING.left + 142}
                        y1={beY}
                        x2={dimensions.width - CHART_PADDING.right}
                        y2={beY}
                        stroke="#f59e0b"
                        strokeWidth={1.2}
                        strokeDasharray="3,3"
                        opacity={0.65}
                      />
                      {/* Badge da Âncora BE */}
                      <rect
                        x={CHART_PADDING.left + 142}
                        y={beY - 9}
                        width={132}
                        height={18}
                        fill="#451a03"
                        stroke="#f59e0b"
                        strokeWidth={1}
                        rx={3}
                        className="group-hover:fill-amber-900 transition-colors"
                      />
                      <text
                        x={CHART_PADDING.left + 148}
                        y={beY + 3.5}
                        fill="#fbbf24"
                        fontSize={9}
                        fontFamily="monospace"
                        fontWeight={700}
                      >
                        ⚓ BE ANCHOR: ${formatPrice(bePrice)}
                      </text>
                      <title>
                        Âncora de Breakeven Líquido (+0.25% para cobrir taxas Maker/Taker + slippage). Dê duplo clique no Stop Loss ou clique aqui para travar risco zero instantaneamente.
                      </title>
                    </g>
                  )}

                  {/* 2. LINHA DE TAKE-PROFIT (Verde / Emerald) */}
                  <line
                    x1={CHART_PADDING.left}
                    y1={tpY}
                    x2={dimensions.width - CHART_PADDING.right}
                    y2={tpY}
                    stroke="#10b981"
                    strokeWidth={draggedOrderLine?.type === 'TP' ? 2.5 : 1.5}
                    strokeDasharray="6,3"
                    opacity={0.9}
                  />
                  {/* Handle de Drag TP */}
                  <circle
                    cx={dimensions.width - CHART_PADDING.right - 14}
                    cy={tpY}
                    r={7}
                    fill="#065f46"
                    stroke="#34d399"
                    strokeWidth={2}
                    className="cursor-ns-resize hover:scale-125 transition-transform"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setDraggedOrderLine({
                        botId: activeBotWithPosition.id,
                        type: 'TP',
                        currentPrice: currentTp,
                        initialPrice: currentTp,
                        entryPrice,
                        quantity: qty,
                      });
                    }}
                  />
                  {/* Badge TP */}
                  <rect
                    x={dimensions.width - CHART_PADDING.right - 180}
                    y={tpY - 10}
                    width={160}
                    height={20}
                    fill="#064e3b"
                    stroke="#10b981"
                    strokeWidth={1}
                    rx={4}
                  />
                  <text
                    x={dimensions.width - CHART_PADDING.right - 174}
                    y={tpY + 4}
                    fill="#6ee7b7"
                    fontSize={10}
                    fontFamily="monospace"
                    fontWeight={700}
                  >
                    TP: ${formatPrice(currentTp)} (+${(Number.isFinite(tpGainUsd) ? tpGainUsd : 0).toFixed(2)} | +${(Number.isFinite(tpGainPct) ? tpGainPct : 0).toFixed(1)}%)
                  </text>

                  {/* 3. LINHA DE STOP-LOSS (Vermelha / Rose OU Dourada se Breakeven Armado) */}
                  <line
                    x1={CHART_PADDING.left}
                    y1={slY}
                    x2={dimensions.width - CHART_PADDING.right}
                    y2={slY}
                    stroke={isStopAtBreakeven ? "#eab308" : "#f43f5e"}
                    strokeWidth={draggedOrderLine?.type === 'SL' ? 2.5 : (isStopAtBreakeven ? 2 : 1.5)}
                    strokeDasharray={isStopAtBreakeven ? "4,2" : "6,3"}
                    opacity={0.95}
                    className="cursor-ns-resize hover:opacity-100"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      handleActivateBreakevenAnchor(activeBotWithPosition);
                    }}
                  >
                    <title>
                      {isStopAtBreakeven
                        ? "Stop Loss travado em Breakeven Protegido (Risco Zero com taxas cobertas). Arraste para mover."
                        : "Stop Loss. DUPLO CLIQUE para travar instantaneamente no Breakeven Líquido (+0.25% taxas). Arraste para reposicionar."}
                    </title>
                  </line>

                  {/* Handle de Drag SL com suporte a duplo clique para BE Anchor */}
                  <circle
                    cx={dimensions.width - CHART_PADDING.right - 14}
                    cy={slY}
                    r={7}
                    fill={isStopAtBreakeven ? "#713f12" : "#881337"}
                    stroke={isStopAtBreakeven ? "#facc15" : "#fb7185"}
                    strokeWidth={2}
                    className="cursor-ns-resize hover:scale-125 transition-transform"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setDraggedOrderLine({
                        botId: activeBotWithPosition.id,
                        type: 'SL',
                        currentPrice: currentSl,
                        initialPrice: currentSl,
                        entryPrice,
                        quantity: qty,
                      });
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      handleActivateBreakevenAnchor(activeBotWithPosition);
                    }}
                  >
                    <title>
                      {isStopAtBreakeven
                        ? "Stop Loss em BE (Protegido). Arraste para ajustar ou duplo clique para rearmar."
                        : "DUPLO CLIQUE para travar no Breakeven Líquido (Risco Zero). Arraste para mover."}
                    </title>
                  </circle>

                  {/* Botão de Atalho Rápido Pill: Fixar BE Anchor com 1 Clique ou Duplo Clique */}
                  {!isStopAtBreakeven && (
                    <g
                      className="cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleActivateBreakevenAnchor(activeBotWithPosition);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        handleActivateBreakevenAnchor(activeBotWithPosition);
                      }}
                    >
                      <rect
                        x={slBadgeX - 68}
                        y={slY - 10}
                        width={62}
                        height={20}
                        fill="#713f12"
                        stroke="#eab308"
                        strokeWidth={1}
                        rx={4}
                        className="group-hover:fill-amber-700 transition-colors"
                      />
                      <text
                        x={slBadgeX - 63}
                        y={slY + 4}
                        fill="#fef08a"
                        fontSize={9}
                        fontFamily="monospace"
                        fontWeight={700}
                      >
                        ⚡ FIXAR BE
                      </text>
                      <title>Clique ou Duplo clique para travar o Stop Loss no Breakeven Líquido (+0.25% taxas)</title>
                    </g>
                  )}

                  {/* Badge SL com suporte a duplo clique */}
                  <g
                    className="cursor-pointer"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      handleActivateBreakevenAnchor(activeBotWithPosition);
                    }}
                  >
                    <rect
                      x={slBadgeX}
                      y={slY - 10}
                      width={slBadgeWidth}
                      height={20}
                      fill={isStopAtBreakeven ? "#422006" : "#4c0519"}
                      stroke={isStopAtBreakeven ? "#eab308" : "#f43f5e"}
                      strokeWidth={1}
                      rx={4}
                    />
                    <text
                      x={slBadgeX + 6}
                      y={slY + 4}
                      fill={isStopAtBreakeven ? "#fde047" : "#fda4af"}
                      fontSize={10}
                      fontFamily="monospace"
                      fontWeight={700}
                    >
                      {isStopAtBreakeven
                        ? `🛡️ SL (BE PROTEGIDO): $${formatPrice(currentSl)}`
                        : `SL: $${formatPrice(currentSl)} (-$${Math.abs(Number.isFinite(slLossUsd) ? slLossUsd : 0).toFixed(2)} | ${(Number.isFinite(slLossPct) ? slLossPct : 0).toFixed(1)}%)`}
                    </text>
                    <title>
                      {isStopAtBreakeven
                        ? "Stop Loss protegido em Breakeven. Duplo clique para recalcular."
                        : "DUPLO CLIQUE para travar no Breakeven Líquido (+0.25% taxas)."}
                    </title>
                  </g>
                </g>
              );
            })()}

    </>
  );
}
