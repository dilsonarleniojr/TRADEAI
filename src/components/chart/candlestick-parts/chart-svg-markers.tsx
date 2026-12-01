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

export function ChartSvgMarkers(props: any) {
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
            {/* Trade execution markers */}
            {(() => {
              const activeTrades = trades.filter((t) => t.symbol === symbol);
              return activeTrades.map((trade) => {
                const tradeTime = new Date(trade.timestamp).getTime();
                
                // Find the closest candle
                if (candles.length === 0) return null;
                let closestIdx = 0;
                let minDiff = Infinity;
                for (let j = 0; j < candles.length; j++) {
                  const diff = Math.abs(candles[j].time - tradeTime);
                  if (diff < minDiff) {
                    minDiff = diff;
                    closestIdx = j;
                  }
                }
                
                // Check if in visible window
                const startOfVisible = candles.length - visibleCandles.length;
                const relIndex = closestIdx - startOfVisible;
                if (relIndex < 0 || relIndex >= visibleCandles.length) return null;
                
                const x = indexToX(relIndex);
                const y = priceToY(trade.price);
                const isBuy = trade.side === "BUY";
                const color = isBuy ? "#10b981" : "#ef4444";
                
                    const pnlStr = typeof trade.pnl === 'number' && Number.isFinite(trade.pnl)
                      ? `${trade.pnl >= 0 ? '+' : ''}${trade.pnl.toFixed(2)} USD`
                      : 'N/A';
                    const modeStr = (trade.mode || 'LIVE').toUpperCase();
                    const symStr = (trade.symbol || symbol || '').replace("USDT", "");
                    
                    return (
                      <g key={`marker-${trade.id}`} className="cursor-help">
                        {isBuy ? (
                          // Upward pointing green caret/triangle
                          <polygon
                            points={`${x},${y - 12} ${x - 6},${y - 4} ${x + 6},${y - 4}`}
                            fill="#22c55e"
                            stroke="#10b981"
                            strokeWidth={1}
                          />
                        ) : (
                          // Downward pointing red caret/triangle
                          <polygon
                            points={`${x},${y + 12} ${x - 6},${y + 4} ${x + 6},${y + 4}`}
                            fill="#ef4444"
                            stroke="#f43f5e"
                            strokeWidth={1}
                          />
                        )}
                        {/* Vertical line connecting to trade price */}
                        <line
                          x1={x}
                          y1={y}
                          x2={x}
                          y2={isBuy ? y - 4 : y + 4}
                          stroke={color}
                          strokeWidth={1}
                          strokeDasharray="2,2"
                          opacity={0.6}
                        />
                        <title>{`Execução ${trade.side === 'BUY' ? 'Compra' : 'Venda'}\nQtd: ${trade.quantity} ${symStr}\nPreço: ${formatPrice(trade.price)}\nPnL: ${pnlStr}\nEstratégia: ${trade.strategy || 'AI'}\nModo: ${modeStr}`}</title>
                      </g>
                    );
                  });
                })()}

            {/* Liquidity Spoofing Evasion Markers & Candle Highlighting */}
            {showSpoofingMarkers && (() => {
              if (activeSpoofingEvents.length === 0 || candles.length === 0) return null;
              const startOfVisible = candles.length - visibleCandles.length;

              return activeSpoofingEvents.map((event) => {
                const eventTime = event.timestamp;

                // Encontra o candle mais próximo temporalmente
                let closestIdx = 0;
                let minDiff = Infinity;
                for (let j = 0; j < candles.length; j++) {
                  const diff = Math.abs(candles[j].time - eventTime);
                  if (diff < minDiff) {
                    minDiff = diff;
                    closestIdx = j;
                  }
                }

                const relIndex = closestIdx - startOfVisible;
                if (relIndex < 0 || relIndex >= visibleCandles.length) return null;

                const candle = visibleCandles[relIndex];
                const x = indexToX(relIndex);
                const colWidth = Math.max(bodyWidth + 12, candleWidth * 0.95);
                const colX = x - colWidth / 2;
                const colY = CHART_PADDING.top;
                const colHeight = priceChartHeight;

                const candleHighY = priceToY(candle.high);
                const candleLowY = priceToY(candle.low);

                // Posicionamento do marcador de escudo (por padrão acima do topo do candle)
                const placeAbove = candleHighY - 26 >= CHART_PADDING.top + 10;
                const badgeY = placeAbove ? candleHighY - 24 : candleLowY + 24;
                const pillY = placeAbove ? badgeY - 14 : badgeY + 14;

                const isRecent = Date.now() - event.timestamp < 180000;
                const isBidSpoof = event.side === 'BID';
                const dropPctFormatted = event.dropPct ? event.dropPct.toFixed(1) : '30.0';
                const eventRefPrice = event.price ?? candle.close;
                const wickCalc = calculateWickPenetration({
                  entryPrice: eventRefPrice,
                  candleHigh: candle.high,
                  candleLow: candle.low,
                  candleOpen: candle.open,
                  candleClose: candle.close,
                  candleVolume: candle.volume,
                  side: event.side,
                  stopLossPct: 1.8,
                  timeDeltaMs: event.timeDeltaMs,
                });

                const stopLossY = priceToY(wickCalc.theoreticalStopPrice);
                const wickTipY = priceToY(wickCalc.manipulatedWickPrice);
                const huntTopY = Math.min(stopLossY, wickTipY);
                const huntHeight = Math.max(Math.abs(stopLossY - wickTipY), 4);
                const huntWidth = Math.max(colWidth * 1.3, 14);
                const huntX = x - huntWidth / 2;

                return (
                  <g key={`spoof-marker-${event.id}`} className="cursor-pointer">
                    {/* 1. Faixa Vertical Translúcida de Fundo Destacando o Candle */}
                    <rect
                      x={colX}
                      y={colY}
                      width={colWidth}
                      height={colHeight}
                      fill="url(#spoof-column-gradient)"
                      rx={3}
                      stroke="#10b981"
                      strokeWidth={1}
                      strokeDasharray="3 3"
                      strokeOpacity={0.4}
                    />

                    {/* 1.1 Zona de Liquidação Evitada (Hunt Zone): Sombreado vermelho translúcido entre o Stop Teórico e o Pavio */}
                    {wickCalc.didBreachStop && (
                      <g
                        className="cursor-pointer transition-transform hover:scale-105"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveStopHuntPopover((curr) =>
                            curr?.id === event.id
                              ? null
                              : {
                                  id: event.id,
                                  x: huntX + huntWidth / 2,
                                  y: huntTopY,
                                  rejection: wickCalc.rejection,
                                  orderFlow: wickCalc.orderFlow,
                                  candle,
                                  eventPrice: eventRefPrice,
                                  stopLossPrice: wickCalc.theoreticalStopPrice,
                                  savedLossUsd: wickCalc.savedLossUsd,
                                  narrative: wickCalc.narrative,
                                  side: wickCalc.side,
                                }
                          );
                        }}
                        onMouseEnter={() => {
                          setActiveStopHuntPopover({
                            id: event.id,
                            x: huntX + huntWidth / 2,
                            y: huntTopY,
                            rejection: wickCalc.rejection,
                            orderFlow: wickCalc.orderFlow,
                            candle,
                            eventPrice: eventRefPrice,
                            stopLossPrice: wickCalc.theoreticalStopPrice,
                            savedLossUsd: wickCalc.savedLossUsd,
                            narrative: wickCalc.narrative,
                            side: wickCalc.side,
                          });
                        }}
                      >
                        <title>{`⚡ VELOCIDADE DE REJEIÇÃO DO PAVIO (STOP HUNT)
Classificação: ${wickCalc.rejection.label}
Tempo de Rejeição: ${wickCalc.rejection.rejectionTimeMs}ms
Velocidade de Absorção: $${wickCalc.rejection.rejectionVelocityUsdPerSec}/s
Absorção do Pavio: ${wickCalc.rejection.absorptionPct}% (~${wickCalc.rejection.estimatedTicks} ticks)

Order Flow & Delta Agressor (Pé do Pavio):
 • Driver: ${wickCalc.orderFlow.driverTitle}
 • Razão Delta Agressivo: ${wickCalc.orderFlow.aggressiveDeltaRatio}x (${wickCalc.orderFlow.volumeDeltaPct >= 0 ? '+' : ''}${wickCalc.orderFlow.volumeDeltaPct}% Delta)
 • Taker Buy vs Sell: ${wickCalc.orderFlow.buyPressurePct}% Comprador / ${wickCalc.orderFlow.sellPressurePct}% Vendedor
 • Diagnóstico: ${wickCalc.orderFlow.driverDescription}

${wickCalc.rejection.summary}

Clique para fixar o mini-popover de telemetria.`}</title>
                        <rect
                          x={huntX}
                          y={huntTopY}
                          width={huntWidth}
                          height={huntHeight}
                          fill="url(#hunt-zone-gradient)"
                          rx={3}
                          stroke="#f43f5e"
                          strokeWidth={1}
                          strokeDasharray="2 2"
                          strokeOpacity={0.85}
                        />
                        {/* Nível do Stop Loss Teórico */}
                        <line
                          x1={huntX - 4}
                          y1={stopLossY}
                          x2={huntX + huntWidth + 4}
                          y2={stopLossY}
                          stroke="#f43f5e"
                          strokeWidth={1.5}
                          strokeDasharray="2 2"
                        />
                        {/* Micro-etiqueta STOP HUNT com fundo sólido para clique */}
                        <rect
                          x={huntX + huntWidth / 2 - 25}
                          y={huntTopY + huntHeight / 2 - 6}
                          width={50}
                          height={12}
                          rx={2.5}
                          fill="#881337"
                          fillOpacity={0.9}
                          stroke="#f43f5e"
                          strokeWidth={0.8}
                        />
                        <text
                          x={huntX + huntWidth / 2}
                          y={huntTopY + huntHeight / 2 + 2.5}
                          textAnchor="middle"
                          fontSize="7"
                          fontFamily="monospace"
                          fontWeight="bold"
                          fill="#fecdd3"
                          opacity={0.95}
                          className="select-none pointer-events-none"
                        >
                          STOP HUNT
                        </text>
                      </g>
                    )}

                    {/* 2. Destaque Especial no Pavio / Absorção da Vela */}
                    <line
                      x1={x}
                      y1={candleHighY}
                      x2={x}
                      y2={candleLowY}
                      stroke="#10b981"
                      strokeWidth={3}
                      opacity={0.8}
                      strokeLinecap="round"
                    />
                    {/* Ticks nas extremidades do pavio (Máxima e Mínima) */}
                    <line
                      x1={x - 4}
                      y1={candleHighY}
                      x2={x + 4}
                      y2={candleHighY}
                      stroke="#34d399"
                      strokeWidth={2}
                    />
                    <line
                      x1={x - 4}
                      y1={candleLowY}
                      x2={x + 4}
                      y2={candleLowY}
                      stroke="#34d399"
                      strokeWidth={2}
                    />

                    {/* 3. Linha Conectora Tracejada entre o Pavio e o Escudo */}
                    <line
                      x1={x}
                      y1={placeAbove ? candleHighY : candleLowY}
                      x2={x}
                      y2={badgeY}
                      stroke="#10b981"
                      strokeWidth={1.5}
                      strokeDasharray="2 2"
                      opacity={0.85}
                    />

                    {/* 4. Anel Pulsante de Radar (ativo se recente) */}
                    {isRecent && (
                      <circle
                        cx={x}
                        cy={badgeY}
                        r={14}
                        fill="#10b981"
                        className="animate-ping"
                        opacity={0.35}
                      />
                    )}

                    {/* 5. Círculo Escudo Esmeralda com Ícone */}
                    <circle
                      cx={x}
                      cy={badgeY}
                      r={11}
                      fill="#022c22"
                      stroke="#10b981"
                      strokeWidth={1.5}
                      filter="url(#spoof-glow-emerald)"
                    />
                    <text
                      x={x}
                      y={badgeY + 4}
                      textAnchor="middle"
                      fontSize="12"
                      className="select-none pointer-events-none"
                    >
                      🛡️
                    </text>

                    {/* 6. Pill Tag Superior Informativa */}
                    <g transform={`translate(${x}, ${pillY})`}>
                      <rect
                        x={-30}
                        y={-8}
                        width={60}
                        height={16}
                        rx={4}
                        fill="#064e3b"
                        stroke="#10b981"
                        strokeWidth={1}
                        opacity={0.95}
                      />
                      <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight="bold"
                        fontFamily="monospace"
                        fill="#a7f3d0"
                      >
                        -{dropPctFormatted}% SPOOF
                      </text>
                    </g>

                    {/* 7. Tooltip Nativo SVG com Dados de Auditoria e Filtro de Pavio */}
                    <title>{`🛡️ EVASÃO DE SPOOFING (IA DEFENSE)
Horário: ${new Date(event.timestamp).toLocaleTimeString()}
Lado Manipulado: ${isBidSpoof ? 'BID (Suporte Falso Cancelado)' : 'ASK (Resistência Falsa Cancelada)'}
Parede Retirada: -${dropPctFormatted}% do Book L2
Preço no Evento: ${formatPrice(eventRefPrice)}

Candle Auditado:
 • Máxima: ${formatPrice(candle.high)}
 • Mínima: ${formatPrice(candle.low)}
 • Abertura: ${formatPrice(candle.open)} | Fechamento: ${formatPrice(candle.close)}
 • Volume: ${formatVolume(candle.volume)}
 • Amplitude do Pavio: ${( ((candle.high - candle.low) / (candle.low || 1)) * 100 ).toFixed(2)}%

Filtro de Liquidação de Pavio:
 • Stop Loss Teórico: ${formatPrice(wickCalc.theoreticalStopPrice)} (-${wickCalc.stopLossPct.toFixed(1)}%)
 • Pavio Manipulado (${isBidSpoof ? 'Mínima' : 'Máxima'}): ${formatPrice(wickCalc.manipulatedWickPrice)}
 • Distância Pavio vs Stop: $${wickCalc.distanceToStopUsd.toFixed(2)} (${wickCalc.distanceToStopPct.toFixed(2)}%) ${wickCalc.didBreachStop ? '[Pavio Perfurou Stop]' : '[Pavio Próximo ao Stop]'}
 • ${wickCalc.narrative}

Ação da IA: Disparo a mercado retido por 3s. Evitou falso rompimento e adverse slippage.`}</title>
                  </g>
                );
              });
            })()}

            {/* Time labels */}
            {timeLabels.map((label, i) => (
              <text
                key={`time-${i}`}
                x={label.x}
                y={dimensions.height - 5}
                fill="oklch(0.55 0 0)"
                fontSize={10}
                fontFamily="monospace"
                textAnchor="middle"
              >
                {label.label}
              </text>
            ))}

            {/* R:R Measurement Box & Projection Overlay */}
            {measureAnchor && tooltip && (() => {
              const currentPrice = tooltip.snappedPrice ?? tooltip.candle.close;
              const deltaPrice = currentPrice - measureAnchor.price;
              const pctChange = (deltaPrice / measureAnchor.price) * 100;
              const isGain = deltaPrice >= 0;

              const riskDist = Math.abs(measureAnchor.price - (isGain ? tooltip.candle.low : tooltip.candle.high));
              const safeRisk = riskDist > 0 ? riskDist : (measureAnchor.price * 0.005);
              const rewardDist = Math.abs(deltaPrice);
              const rrRatio = (rewardDist / safeRisk).toFixed(2);

              const boxX = Math.min(measureAnchor.x, tooltip.x);
              const boxW = Math.max(Math.abs(tooltip.x - measureAnchor.x), 2);
              const boxY = Math.min(measureAnchor.y, tooltip.y);
              const boxH = Math.max(Math.abs(tooltip.y - measureAnchor.y), 2);

              return (
                <g key="rr-measurement-overlay">
                  {/* Projection fill area */}
                  <rect
                    x={boxX}
                    y={boxY}
                    width={boxW}
                    height={boxH}
                    fill={isGain ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)'}
                    stroke={isGain ? '#22c55e' : '#ef4444'}
                    strokeWidth={1}
                    strokeDasharray="4,4"
                  />
                  {/* Anchor connection line */}
                  <line
                    x1={measureAnchor.x}
                    y1={measureAnchor.y}
                    x2={tooltip.x}
                    y2={tooltip.y}
                    stroke={isGain ? '#22c55e' : '#ef4444'}
                    strokeWidth={1.5}
                  />
                  <circle cx={measureAnchor.x} cy={measureAnchor.y} r={4} fill="#fbbf24" stroke="#ffffff" strokeWidth={1} />
                  {/* Measurement Badge */}
                  <g transform={`translate(${Math.max(CHART_PADDING.left + 5, Math.min(dimensions.width - 240, tooltip.x + 10))}, ${Math.max(CHART_PADDING.top + 5, tooltip.y - 45)})`}>
                    <rect
                      width={185}
                      height={42}
                      fill="oklch(0.12 0.015 260 / 95%)"
                      stroke={isGain ? '#22c55e' : '#ef4444'}
                      strokeWidth={1}
                      rx={4}
                    />
                    <text x={8} y={16} fill="white" fontSize={10} fontWeight={600} fontFamily="monospace">
                      Δ: {deltaPrice >= 0 ? '+' : ''}{deltaPrice.toFixed(2)} ({pctChange >= 0 ? '+' : ''}{pctChange.toFixed(2)}%)
                    </text>
                    <text x={8} y={32} fill="#38bdf8" fontSize={9} fontFamily="monospace">
                      R:R EST: <tspan fill="#facc15" fontWeight={700}>1 : {rrRatio}</tspan> | [ESC] limpa
                    </text>
                  </g>
                </g>
              );
            })()}


    </>
  );
}
