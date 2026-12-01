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



export function ChartStopHuntPopover(props: any) {
  const { activeStopHuntPopover, setActiveStopHuntPopover, formatPrice, dimensions } = props;
  return (
    <>
          {/* Mini-Popover Flutuante: Velocidade de Rejeição do Pavio (Stop Hunt) & Order Flow */}
          <AnimatePresence>
            {activeStopHuntPopover && (() => {
              const popWidth = 320;
              const popHeight = 330;
              const popLeft = Math.max(12, Math.min(dimensions.width - popWidth - 12, activeStopHuntPopover.x - popWidth / 2));
              const popTop = activeStopHuntPopover.y - popHeight - 12 < 12
                ? Math.min(dimensions.height - popHeight - 12, activeStopHuntPopover.y + 16)
                : activeStopHuntPopover.y - popHeight - 12;
              const rej = activeStopHuntPopover.rejection;
              const of = activeStopHuntPopover.orderFlow ?? rej.orderFlow;

              return (
                <motion.div
                  key="stop-hunt-popover"
                  initial={{ opacity: 0, scale: 0.92, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.92, y: 6 }}
                  transition={{ duration: 0.15, ease: "easeOut" }}
                  className="absolute z-50 p-3.5 rounded-xl bg-slate-950/95 border border-rose-500/40 shadow-2xl backdrop-blur-xl pointer-events-auto"
                  style={{
                    left: `${popLeft}px`,
                    top: `${popTop}px`,
                    width: `${popWidth}px`,
                    boxShadow: "0 10px 25px -5px rgba(244, 63, 94, 0.3), 0 0 15px rgba(244, 63, 94, 0.15)",
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between pb-2 border-b border-rose-500/20">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                      <Zap className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                      <span>Velocidade de Rejeição do Pavio</span>
                    </div>
                    <button
                      onClick={() => setActiveStopHuntPopover(null)}
                      className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                      aria-label="Fechar popover"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="mt-2 space-y-2 text-[10px] font-mono">
                    {/* Badge de Classificação */}
                    <div className="flex items-center justify-between px-2 py-1 rounded bg-rose-950/60 border border-rose-500/30 text-[9px] font-semibold text-rose-200">
                      <span>{rej.label}</span>
                      <span className="text-emerald-400 font-bold">
                        {activeStopHuntPopover.savedLossUsd > 0 ? `-$${activeStopHuntPopover.savedLossUsd.toFixed(2)}` : '-1.8%'} EVITADO
                      </span>
                    </div>

                    {/* Grid 2x2 com Métricas Quantitativas de Rejeição */}
                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      <div className="p-1.5 rounded-lg bg-slate-900/80 border border-white/5 space-y-0.5">
                        <span className="text-[9px] text-slate-400 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5 text-cyan-400" />
                          Tempo de Rejeição
                        </span>
                        <div className="font-bold text-cyan-300 text-xs">
                          {rej.rejectionTimeMs} ms
                        </div>
                      </div>

                      <div className="p-1.5 rounded-lg bg-slate-900/80 border border-white/5 space-y-0.5">
                        <span className="text-[9px] text-slate-400 flex items-center gap-1">
                          <Activity className="w-2.5 h-2.5 text-emerald-400" />
                          Velocidade
                        </span>
                        <div className="font-bold text-emerald-300 text-xs">
                          ${rej.rejectionVelocityUsdPerSec} /s
                        </div>
                      </div>

                      <div className="p-1.5 rounded-lg bg-slate-900/80 border border-white/5 space-y-0.5">
                        <span className="text-[9px] text-slate-400 flex items-center gap-1">
                          <Sparkles className="w-2.5 h-2.5 text-amber-400" />
                          Absorção do Pavio
                        </span>
                        <div className="font-bold text-amber-300 text-xs">
                          {rej.absorptionPct}%
                        </div>
                      </div>

                      <div className="p-1.5 rounded-lg bg-slate-900/80 border border-white/5 space-y-0.5">
                        <span className="text-[9px] text-slate-400 flex items-center gap-1">
                          <Gauge className="w-2.5 h-2.5 text-purple-400" />
                          Ticks de Absorção
                        </span>
                        <div className="font-bold text-purple-300 text-xs">
                          ~{rej.estimatedTicks} ticks
                        </div>
                      </div>
                    </div>

                    {/* Calibração de Reversão por Volume Delta (Order Flow Confluence) */}
                    {of && (
                      <div className="p-2 rounded-lg bg-slate-900/90 border border-white/10 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] font-semibold text-slate-300 flex items-center gap-1">
                            {of.driver === 'AGGRESSIVE_MARKET_SWEEP' ? (
                              <Flame className="w-2.5 h-2.5 text-amber-400" />
                            ) : (
                              <Shield className="w-2.5 h-2.5 text-cyan-400" />
                            )}
                            Order Flow & Delta Agressor
                          </span>
                          <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold ${
                            of.volumeDeltaPct >= 0 
                              ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40' 
                              : 'bg-rose-950/80 text-rose-300 border border-rose-500/40'
                          }`}>
                            {of.aggressiveDeltaRatio}x ({of.volumeDeltaPct >= 0 ? '+' : ''}{of.volumeDeltaPct}% Delta)
                          </span>
                        </div>

                        {/* Driver Banner */}
                        <div className={`p-1.5 rounded border text-[9px] font-medium leading-tight flex items-start gap-1.5 ${
                          of.driver === 'AGGRESSIVE_MARKET_SWEEP'
                            ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-200'
                            : 'bg-cyan-950/50 border-cyan-500/30 text-cyan-200'
                        }`}>
                          <div className="mt-0.5">
                            {of.driver === 'AGGRESSIVE_MARKET_SWEEP' ? (
                              <Zap className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <Shield className="w-3 h-3 text-cyan-400 shrink-0" />
                            )}
                          </div>
                          <div>
                            <div className="font-bold">{of.driverTitle}</div>
                            <div className="text-[8px] text-slate-300 mt-0.5">{of.driverDescription}</div>
                          </div>
                        </div>

                        {/* Split Bar: Taker Buy vs Taker Sell */}
                        <div className="space-y-1 pt-0.5">
                          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden flex">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${Math.max(of.buyPressurePct, 5)}%` }}
                              title={`Taker Buy: ${of.buyPressurePct}%`}
                            />
                            <div
                              className="h-full bg-rose-500 transition-all duration-300"
                              style={{ width: `${Math.max(of.sellPressurePct, 5)}%` }}
                              title={`Taker Sell: ${of.sellPressurePct}%`}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[8px] text-slate-400">
                            <span className="text-emerald-400 font-semibold">Taker Buy: {of.buyPressurePct}%</span>
                            <span className="text-rose-400 font-semibold">Taker Sell: {of.sellPressurePct}%</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Resumo Institucional */}
                    <p className="text-[8.5px] text-slate-400 leading-tight bg-white/[0.02] p-1.5 rounded border border-white/5">
                      {rej.summary}
                    </p>
                  </div>
                </motion.div>
              );
            })()}
          </AnimatePresence>
    </>
  );
}
