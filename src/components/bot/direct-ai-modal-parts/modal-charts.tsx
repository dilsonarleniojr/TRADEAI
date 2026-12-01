"use client";

import { useState, useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useCryptoStore } from "@/lib/store";
import { formatPrice } from "@/lib/format";
import { calculateWickPenetration } from "@/lib/order-book-imbalance";
import { tradeJournalEngine, type ExecutionTriggerType } from "@/lib/journal/trade-journal-engine";
import {
  Zap,
  Clock,
  DollarSign,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Sparkles,
  Loader2,
  CheckCircle2,
  RefreshCw,
  Layers,
  ArrowUpRight,
  Target,
  Shield,
  Activity,
  Award,
  Radio,
  Crosshair,
  Ban,
  Flame,
  AlertTriangle,
  Brain,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import { getDirectAiTradeModeConfig } from "../direct-ai-trade-confirmation";

export interface DirectAiTradeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type ModalState = "CONFIG" | "SCANNING" | "WAITING_TRIGGER" | "ACTIVE" | "RESULT";

const AMOUNT_PRESETS = [15, 25, 50, 70];
const DURATION_PRESETS = [
  { label: "1 min", value: 1, desc: "Turbo Scalp" },
  { label: "3 min", value: 3, desc: "Micro Scalp" },
  { label: "5 min", value: 5, desc: "Scalp Pro" },
  { label: "15 min", value: 15, desc: "Day Trade" },
  { label: "30 min", value: 30, desc: "Intraday" },
];

const STRATEGIES = [
  {
    id: "AUTO",
    name: "IA Autônoma (Recomendado)",
    desc: "A IA analisa o regime do ativo, escolhe a estratégia e espera o gatilho ótimo",
    icon: Sparkles,
  },
  {
    id: "CONFLUENCE",
    name: "Confluência Máxima",
    desc: "ADX > 20 + ATR Dinâmico + Livro de Ofertas L2",
    icon: Target,
  },
  {
    id: "MOMENTUM",
    name: "Momentum Breakout",
    desc: "Rompimento de volume e fluxo comprador agressivo",
    icon: Zap,
  },
  {
    id: "MEAN_REVERSION",
    name: "Reversão à Média",
    desc: "Exaustão estatística em Bollinger Bands + RSI",
    icon: Activity,
  },
];


export const renderThoughtStreamCard = (thoughts?: any[], isThoughtStreamOpen = false, setIsThoughtStreamOpen?: (v: boolean) => void) => {
    if (!thoughts || thoughts.length === 0) return null;
    return (
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] overflow-hidden transition-all">
        <button
          type="button"
          onClick={() => setIsThoughtStreamOpen?.(!isThoughtStreamOpen)}
          className="w-full p-2.5 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded-md bg-purple-500/20 border border-purple-400/40 flex items-center justify-center">
              <Brain className="w-3 h-3 text-purple-300" />
            </div>
            <span className="text-xs font-semibold text-white">
              🧠 Raciocínio da IA ao Vivo (Chain of Thought)
            </span>
            <Badge variant="outline" className="text-[9px] bg-purple-500/10 text-purple-300 border-purple-500/30 font-mono py-0">
              {thoughts.length} Fases
            </Badge>
          </div>
          <div className="text-slate-400">
            {isThoughtStreamOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </div>
        </button>

        {isThoughtStreamOpen && (
          <div className="px-3 pb-3 pt-1 border-t border-white/[0.06] space-y-2 text-xs">
            {thoughts.map((step: any, index: number) => {
              const phaseBadge =
                step.phase === "LIQUIDITY_SCAN"
                  ? { label: "Varredura L2", color: "text-cyan-300 bg-cyan-500/10 border-cyan-500/30" }
                  : step.phase === "TECHNICAL_CONFLUENCE"
                  ? { label: "Confluência", color: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30" }
                  : step.phase === "RISK_GATE"
                  ? { label: "Trava de Risco", color: "text-amber-300 bg-amber-500/10 border-amber-500/30" }
                  : { label: "Gatilho Sniper", color: "text-purple-300 bg-purple-500/10 border-purple-500/30" };

              return (
                <div key={step.id || index} className="p-2 rounded-lg bg-black/30 border border-white/[0.05] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 inline-block" />
                      {step.title}
                    </span>
                    <Badge variant="outline" className={cn("text-[8px] font-mono py-0", phaseBadge.color)}>
                      {phaseBadge.label}
                    </Badge>
                  </div>
                  <p className="text-[10px] text-slate-400 font-mono leading-relaxed pl-3">
                    {step.description}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

export const renderOrderFlowCard = (orderFlow?: any, isOrderFlowOpen = false, setIsOrderFlowOpen?: (v: boolean) => void) => {
    if (!orderFlow) return null;
    const bidPct = Math.round((orderFlow.bookImbalanceRatio ?? 0.5) * 100);
    const askPct = 100 - bidPct;
    const isBuyBias = orderFlow.cvdAggressionBias === "BUY_PRESSURE";
    const isSellBias = orderFlow.cvdAggressionBias === "SELL_PRESSURE";

    return (
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] overflow-hidden transition-all">
        <button
          type="button"
          onClick={() => setIsOrderFlowOpen?.(!isOrderFlowOpen)}
          className="w-full p-2.5 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded-md bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center">
              <BarChart3 className="w-3 h-3 text-cyan-300" />
            </div>
            <span className="text-xs font-semibold text-white">
              Microestrutura L2 & Order Flow (CVD)
            </span>
            <Badge
              variant="outline"
              className={cn(
                "text-[9px] font-mono py-0",
                isBuyBias
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                  : isSellBias
                  ? "bg-rose-500/10 text-rose-300 border-rose-500/30"
                  : "bg-slate-500/10 text-slate-300 border-slate-500/30"
              )}
            >
              {isBuyBias ? "Fluxo Comprador" : isSellBias ? "Fluxo Vendedor" : "Neutro"}
            </Badge>
          </div>
          <div className="text-slate-400">
            {isOrderFlowOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </div>
        </button>

        {isOrderFlowOpen && (
          <div className="px-3 pb-3 pt-1 border-t border-white/[0.06] space-y-2.5 text-xs">
            {/* Barra de Imbalance Top 20 */}
            <div>
              <div className="flex justify-between text-[10px] text-slate-400 font-mono mb-1">
                <span className="text-emerald-400 font-bold">Bids: {bidPct}%</span>
                <span className="text-slate-500">Pressão Livro L2 (Top 20)</span>
                <span className="text-rose-400 font-bold">Asks: {askPct}%</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden flex bg-white/[0.05]">
                <div style={{ width: `${bidPct}%` }} className="bg-emerald-500 transition-all duration-500" />
                <div style={{ width: `${askPct}%` }} className="bg-rose-500 transition-all duration-500" />
              </div>
            </div>

            {/* CVD Delta e Paredes */}
            <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[10px]">
              <div className="p-1.5 rounded-lg bg-black/30 border border-white/[0.05]">
                <span className="text-slate-400 block text-[9px]">CVD 24h</span>
                <span className={cn("font-bold text-[11px]", orderFlow.cvdDeltaPct >= 0 ? "text-emerald-300" : "text-rose-300")}>
                  {orderFlow.cvdDeltaPct >= 0 ? "+" : ""}{orderFlow.cvdDeltaPct?.toFixed(2) ?? "0.00"}%
                </span>
              </div>
              <div className="p-1.5 rounded-lg bg-black/30 border border-white/[0.05]">
                <span className="text-emerald-400 block text-[9px]">Parede Compra</span>
                <span className="font-bold text-slate-200">
                  {orderFlow.bidWallPrice ? `$${formatPrice(orderFlow.bidWallPrice)}` : "Dinâmica"}
                </span>
              </div>
              <div className="p-1.5 rounded-lg bg-black/30 border border-white/[0.05]">
                <span className="text-rose-400 block text-[9px]">Parede Venda</span>
                <span className="font-bold text-slate-200">
                  {orderFlow.askWallPrice ? `$${formatPrice(orderFlow.askWallPrice)}` : "Dinâmica"}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

export const renderRegimeBadges = (
    regime?: string,
    mtf?: any,
    sizing?: any,
    latencyMs?: number
  ) => {
    if (!regime && !mtf && !sizing && !latencyMs) return null;

    const isBull = regime === "TRENDING_BULLISH";
    const isRange = regime === "MEAN_REVERTING_RANGING";

    return (
      <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] flex items-center justify-between flex-wrap gap-2 text-[10px] font-mono shadow-sm">
        <div className="flex items-center gap-1.5 flex-wrap">
          {regime && (
            <span
              className={cn(
                "px-2 py-0.5 rounded-md font-bold uppercase tracking-wider border",
                isBull
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  : isRange
                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/30"
              )}
            >
              {isBull ? "🔥 " : isRange ? "⚡ " : "⚠️ "}
              {regime.replace(/_/g, " ")}
            </span>
          )}

          {mtf?.summary && (
            <span className="px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 border border-purple-500/30 font-semibold">
              MTF: {mtf.summary}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-slate-400">
          {sizing?.recommendedAllocationUsd && (
            <span>Parity: <strong className="text-white">${typeof sizing.recommendedAllocationUsd === "number" ? sizing.recommendedAllocationUsd.toFixed(2) : sizing.recommendedAllocationUsd}</strong></span>
          )}
          {latencyMs !== undefined && latencyMs > 0 && (
            <span className="text-cyan-400 font-bold bg-cyan-500/10 px-1.5 py-0.5 rounded border border-cyan-500/20">
              ⚡ {Math.round(latencyMs)}ms
            </span>
          )}
        </div>
      </div>
    );
  };

export const renderMiniTrajectoryChart = (
    priceHistory?: { price: number; timestamp: number }[],
    entryPrice: number = 0,
    tp1Price?: number,
    tp2Price?: number,
    tp3Price?: number,
    stopLossPrice?: number,
    currentPrice: number = 0,
    vwapPrice?: number,
    spoofingEvents?: { timestamp: number; price?: number; dropPct?: number; side?: 'BID' | 'ASK' | 'NONE' | 'BUY' | 'SELL' }[],
    spoofingEvasionsCount?: number,
    notionalUsd?: number
  ) => {
    const points = priceHistory && priceHistory.length >= 2
      ? priceHistory
      : [
          { price: entryPrice || currentPrice, timestamp: Date.now() - 30000 },
          { price: currentPrice || entryPrice, timestamp: Date.now() },
        ];

    const allPrices = [
      ...points.map((p) => p.price),
      entryPrice,
      tp1Price || entryPrice * 1.015,
      tp2Price || entryPrice * 1.025,
      tp3Price || entryPrice * 1.035,
      stopLossPrice || entryPrice * 0.98,
      currentPrice,
      vwapPrice || entryPrice,
    ].filter((p) => typeof p === "number" && !isNaN(p) && p > 0);

    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    const range = maxP - minP || 1;

    const width = 360;
    const height = 90;
    const padding = 14;

    const getY = (val: number) => {
      return height - padding - ((val - minP) / range) * (height - padding * 2);
    };

    const getX = (idx: number, total: number) => {
      if (total <= 1) return width / 2;
      return padding + (idx / (total - 1)) * (width - padding * 2);
    };

    // Mapeamento temporal para eventos de spoofing no eixo X
    const firstTime = points[0].timestamp;
    const lastTime = points[points.length - 1].timestamp;
    const timeSpan = lastTime - firstTime;

    const getXForTime = (time: number) => {
      if (timeSpan <= 0) return padding + 12;
      if (time <= firstTime) return padding + 12;
      if (time >= lastTime) return width - padding - 12;
      const ratio = (time - firstTime) / timeSpan;
      return padding + ratio * (width - padding * 2);
    };

    const rawEvents = (spoofingEvents && spoofingEvents.length > 0)
      ? spoofingEvents
      : (typeof spoofingEvasionsCount === "number" && spoofingEvasionsCount > 0)
        ? [{ timestamp: firstTime, price: entryPrice || currentPrice, dropPct: 35 }]
        : [];

    const spoofMarkers = rawEvents.map((evt, idx) => {
      const rawX = getXForTime(evt.timestamp);
      const clampedX = Math.max(padding + 10, Math.min(width - padding - 10, rawX));
      const rawY = getY(evt.price || entryPrice);
      const clampedY = Math.max(padding + 8, Math.min(height - padding - 12, rawY));
      return {
        ...evt,
        x: clampedX,
        y: clampedY,
        id: idx,
      };
    });

    const pathData = points
      .map((pt, i) => `${i === 0 ? "M" : "L"} ${getX(i, points.length).toFixed(1)} ${getY(pt.price).toFixed(1)}`)
      .join(" ");

    const entryY = getY(entryPrice);
    const currentY = getY(currentPrice);
    const tp1Y = tp1Price ? getY(tp1Price) : null;
    const tp2Y = tp2Price ? getY(tp2Price) : null;
    const tp3Y = tp3Price ? getY(tp3Price) : null;
    const slY = stopLossPrice ? getY(stopLossPrice) : null;
    const vwapY = vwapPrice ? getY(vwapPrice) : null;

    const isProfitable = currentPrice >= entryPrice;

    return (
      <div className="p-3 rounded-xl bg-slate-950/70 border border-white/[0.08] relative overflow-hidden backdrop-blur-md space-y-1.5 shadow-inner">
        <div className="flex items-center justify-between text-[10px] font-mono">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
            <span className="font-bold text-slate-200">Trajetória e Alvos Dinâmicos (SVG)</span>
          </div>
          <div className="flex items-center gap-2 text-[9px] flex-wrap">
            <span className="text-emerald-400 font-bold">● TP3</span>
            <span className="text-teal-400 font-bold">● TP2</span>
            <span className="text-cyan-400 font-bold">● TP1</span>
            {vwapY !== null && <span className="text-purple-400 font-bold">● VWAP</span>}
            <span className="text-slate-400">⋯ Entrada</span>
            <span className="text-rose-400">● SL</span>
            {spoofMarkers.length > 0 && (
              <span className="text-emerald-400 font-bold flex items-center gap-1 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/30 font-mono shadow-[0_0_8px_rgba(16,185,129,0.2)]">
                🛡️ Spoofing Evitado ({spoofMarkers.length})
              </span>
            )}
          </div>
        </div>

        <div className="w-full relative h-[90px] overflow-hidden rounded-lg bg-black/40 border border-white/[0.04]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-full overflow-visible"
            preserveAspectRatio="none"
          >
            {/* Linha guia central */}
            <line x1={padding} y1={height / 2} x2={width - padding} y2={height / 2} stroke="#ffffff" strokeOpacity="0.05" strokeDasharray="3 3" />

            {/* Linha VWAP (Institutional Fair Value) */}
            {vwapY !== null && (
              <g>
                <line x1={padding} y1={vwapY} x2={width - padding} y2={vwapY} stroke="#c084fc" strokeWidth="1" strokeDasharray="3 2" strokeOpacity="0.75" />
                <text x={padding + 48} y={vwapY - 2} fill="#c084fc" fontSize="7" fontFamily="monospace">VWAP</text>
              </g>
            )}

            {/* Linhas de Alvo */}
            {tp3Y !== null && (
              <g>
                <line x1={padding} y1={tp3Y} x2={width - padding} y2={tp3Y} stroke="#10b981" strokeWidth="1" strokeDasharray="2 2" strokeOpacity="0.7" />
                <text x={width - padding} y={tp3Y - 2} fill="#10b981" fontSize="7" textAnchor="end" fontFamily="monospace">TP3</text>
              </g>
            )}
            {tp2Y !== null && (
              <g>
                <line x1={padding} y1={tp2Y} x2={width - padding} y2={tp2Y} stroke="#14b8a6" strokeWidth="1" strokeDasharray="2 2" strokeOpacity="0.7" />
                <text x={width - padding} y={tp2Y - 2} fill="#14b8a6" fontSize="7" textAnchor="end" fontFamily="monospace">TP2</text>
              </g>
            )}
            {tp1Y !== null && (
              <g>
                <line x1={padding} y1={tp1Y} x2={width - padding} y2={tp1Y} stroke="#06b6d4" strokeWidth="1" strokeDasharray="2 2" strokeOpacity="0.7" />
                <text x={width - padding} y={tp1Y - 2} fill="#06b6d4" fontSize="7" textAnchor="end" fontFamily="monospace">TP1</text>
              </g>
            )}

            {/* Linha de Entrada */}
            <line x1={padding} y1={entryY} x2={width - padding} y2={entryY} stroke="#94a3b8" strokeWidth="1" strokeDasharray="3 3" strokeOpacity="0.5" />
            <text x={padding + 2} y={entryY - 2} fill="#94a3b8" fontSize="7" fontFamily="monospace">Entrada</text>

            {/* Linha de Stop Loss */}
            {slY !== null && (
              <g>
                <line x1={padding} y1={slY} x2={width - padding} y2={slY} stroke="#f43f5e" strokeWidth="1" strokeDasharray="2 2" strokeOpacity="0.7" />
                <text x={width - padding} y={slY + 8} fill="#f43f5e" fontSize="7" textAnchor="end" fontFamily="monospace">SL</text>
              </g>
            )}

            {/* Área sombreada */}
            <path
              d={`${pathData} L ${getX(points.length - 1, points.length).toFixed(1)} ${height - padding} L ${getX(0, points.length).toFixed(1)} ${height - padding} Z`}
              className={isProfitable ? "svg-fill-emerald" : "svg-fill-rose"}
            />

            {/* Linha da trajetória */}
            <path
              d={pathData}
              fill="none"
              stroke={isProfitable ? "#34d399" : "#fb7185"}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Marcadores de Evasão de Spoofing (🛡️ Liquidity Spoofing Guard) */}
            {spoofMarkers.map((m) => {
              const refPrice = m.price || entryPrice || currentPrice;
              const wickCalc = calculateWickPenetration({
                entryPrice: refPrice,
                candleHigh: maxP,
                candleLow: minP,
                side: m.side,
                customStopLossPrice: stopLossPrice,
                notionalUsd: notionalUsd ?? 50,
                stopLossPct: 1.8,
              });

              const stopLossY = getY(wickCalc.theoreticalStopPrice);
              const wickY = getY(wickCalc.manipulatedWickPrice);
              const huntTopY = Math.min(stopLossY, wickY);
              const huntHeight = Math.max(Math.abs(stopLossY - wickY), 3);
              const huntWidth = 22;
              const huntX = m.x - huntWidth / 2;

              return (
                <g key={`spoof-marker-${m.id}`} className="cursor-help">
                  <title>
                    {`🛡️ Armadilha de Spoofing Evitada pela IA\n` +
                     `Momento: ${new Date(m.timestamp).toLocaleTimeString()}\n` +
                     `Queda súbita de liquidez no book${m.dropPct ? ` (-${m.dropPct}%)` : ''}\n` +
                     `Stop Loss Teórico: $${wickCalc.theoreticalStopPrice.toFixed(2)} (-${wickCalc.stopLossPct.toFixed(1)}%)\n` +
                     `Pavio Manipulado: $${wickCalc.manipulatedWickPrice.toFixed(2)}\n` +
                     `Distância Pavio vs Stop: $${wickCalc.distanceToStopUsd.toFixed(2)} (${wickCalc.distanceToStopPct.toFixed(2)}%) ${wickCalc.didBreachStop ? '[Pavio Perfurou Stop]' : '[Pavio Próximo ao Stop]'}\n` +
                     `Quantificação: ${wickCalc.narrative}\n` +
                     `Ação: Ordem pausada por 3s evitando derrapagem severa (adverse slippage).`}
                  </title>

                {/* Zona de Liquidação Evitada (Sombreado Vermelho Translúcido entre Stop e Pavio) */}
                {wickCalc.didBreachStop && (
                  <g className="animate-pulse cursor-help">
                    <title>{`⚡ VELOCIDADE DE REJEIÇÃO DO PAVIO (STOP HUNT)\nClassificação: ${wickCalc.rejection.label}\nTempo: ${wickCalc.rejection.rejectionTimeMs}ms | Velocidade: $${wickCalc.rejection.rejectionVelocityUsdPerSec}/s\nAbsorção: ${wickCalc.rejection.absorptionPct}% (~${wickCalc.rejection.estimatedTicks} ticks)\n\nOrder Flow Confluence:\n • ${wickCalc.orderFlow.driverTitle}\n • Ratio Delta: ${wickCalc.orderFlow.aggressiveDeltaRatio}x (${wickCalc.orderFlow.buyPressurePct}% Compra / ${wickCalc.orderFlow.sellPressurePct}% Venda)\n • ${wickCalc.orderFlow.driverDescription}\n\n${wickCalc.rejection.summary}`}</title>
                    <rect
                      x={huntX}
                      y={huntTopY}
                      width={huntWidth}
                      height={huntHeight}
                      fill="rgba(244, 63, 94, 0.22)"
                      rx={2}
                      stroke="#f43f5e"
                      strokeWidth={0.8}
                      strokeDasharray="2 2"
                      strokeOpacity={0.85}
                    />
                    <line
                      x1={huntX - 3}
                      y1={stopLossY}
                      x2={huntX + huntWidth + 3}
                      y2={stopLossY}
                      stroke="#f43f5e"
                      strokeWidth={1}
                      strokeDasharray="1.5 1.5"
                    />
                  </g>
                )}

                {/* Linha vertical tracejada verde esmeralda no exato segundo da evasão */}
                <line
                  x1={m.x}
                  y1={padding}
                  x2={m.x}
                  y2={height - padding}
                  stroke="#10b981"
                  strokeWidth="1.2"
                  strokeDasharray="2 2"
                  strokeOpacity="0.75"
                />

                {/* Pulso de radar esmeralda no ponto da cotação */}
                <circle
                  cx={m.x}
                  cy={m.y}
                  r="7.5"
                  fill="#10b981"
                  fillOpacity="0.25"
                  className="animate-ping"
                />

                {/* Círculo do marcador */}
                <circle
                  cx={m.x}
                  cy={m.y}
                  r="6"
                  fill="#022c22"
                  stroke="#10b981"
                  strokeWidth="1.5"
                />

                {/* Escudo Esmeralda no ponto */}
                <text
                  x={m.x}
                  y={m.y + 3}
                  textAnchor="middle"
                  fontSize="7"
                  style={{ userSelect: "none" }}
                >
                  🛡️
                </text>

                {/* Pill indicativo no topo do eixo temporal */}
                <rect
                  x={Math.max(padding, Math.min(width - padding - 48, m.x - 24))}
                  y={2}
                  width="48"
                  height="11"
                  rx="3.5"
                  fill="#022c22"
                  stroke="#10b981"
                  strokeWidth="0.8"
                />
                <text
                  x={Math.max(padding + 24, Math.min(width - padding - 24, m.x))}
                  y={9.5}
                  textAnchor="middle"
                  fontSize="6"
                  fontFamily="monospace"
                  fontWeight="bold"
                  fill="#6ee7b7"
                >
                  {m.dropPct ? `-${m.dropPct}% SPOOF` : "🛡️ SPOOF EVITADO"}
                </text>
              </g>
            );
          })}

            {/* Ponto do Preço Atual */}
            <circle
              cx={getX(points.length - 1, points.length)}
              cy={currentY}
              r="3.5"
              fill={isProfitable ? "#10b981" : "#f43f5e"}
              className="animate-pulse"
            />
            <circle
              cx={getX(points.length - 1, points.length)}
              cy={currentY}
              r="6"
              fill="none"
              stroke={isProfitable ? "#10b981" : "#f43f5e"}
              strokeWidth="1"
              opacity="0.5"
            />
          </svg>
        </div>
      </div>
    );
  };

