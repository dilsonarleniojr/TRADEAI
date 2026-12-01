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


import { renderThoughtStreamCard, renderOrderFlowCard, renderRegimeBadges, renderMiniTrajectoryChart } from "./modal-charts";

export function DirectAiExecutionSteps(props: any) {
  const { state, setState, session, setSession, scanStep, radarData, timeRemainingSec, progressPercent, isClosing, isActionPending, handleForceEntry, handleCancelRadar, onOpenChange, formatPrice, formatCountdown, amount, durationMinutes, isThoughtStreamOpen, setIsThoughtStreamOpen, isOrderFlowOpen, setIsOrderFlowOpen } = props;
  return (
    <>
            {/* ETAPA 2: SCANNING E SELEÇÃO PELA IA */}
            {state === "SCANNING" && (
              <motion.div
                key="scanning"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="py-10 flex flex-col items-center justify-center space-y-6 text-center"
              >
                <div className="relative">
                  <div className="w-20 h-20 rounded-full border-2 border-cyan-400/30 border-t-cyan-400 animate-spin flex items-center justify-center shadow-[0_0_30px_rgba(6,182,212,0.3)]">
                    <Loader2 className="w-8 h-8 text-cyan-400 animate-pulse" />
                  </div>
                  <Sparkles className="w-5 h-5 text-emerald-400 absolute -top-1 -right-1 animate-bounce" />
                </div>

                <div className="space-y-2 max-w-sm">
                  <h4 className="text-sm font-bold text-white tracking-wide">
                    IA Analisando Mercado em Tempo Real
                  </h4>
                  <p className="text-xs text-slate-400 font-mono animate-pulse min-h-[36px]">
                    {scanStep}
                  </p>
                </div>

                <div className="flex gap-2">
                  <Badge variant="outline" className="text-[10px] bg-white/[0.04] border-white/[0.1] text-slate-300">
                    ADX & Volatilidade ATR
                  </Badge>
                  <Badge variant="outline" className="text-[10px] bg-white/[0.04] border-white/[0.1] text-slate-300">
                    Spreads &lt; 0.05%
                  </Badge>
                  <Badge variant="outline" className="text-[10px] bg-white/[0.04] border-white/[0.1] text-slate-300">
                    Radar Sniper L2
                  </Badge>
                </div>
              </motion.div>
            )}

            {/* ETAPA 2.5: RADAR SNIPER ATIVO (AGUARDANDO OPORTUNIDADE ÓTIMA) */}
            {state === "WAITING_TRIGGER" && session && (
              <motion.div
                key="waiting_trigger"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="space-y-4"
              >
                {/* Radar Visual Header */}
                <div className="relative p-5 rounded-2xl bg-gradient-to-b from-cyan-950/40 via-slate-900/60 to-background border border-cyan-500/30 overflow-hidden text-center shadow-[0_0_30px_rgba(6,182,212,0.15)]">
                  {/* Círculos concêntricos do Radar */}
                  <div className="relative w-24 h-24 mx-auto my-1 flex items-center justify-center">
                    <span className="absolute inset-0 rounded-full border border-cyan-400/20 animate-ping opacity-75" />
                    <span className="absolute inset-2 rounded-full border border-cyan-400/30 animate-pulse" />
                    <span className="absolute inset-4 rounded-full border border-cyan-500/40" />
                    <div className="w-12 h-12 rounded-full bg-cyan-500/20 border border-cyan-400 flex items-center justify-center shadow-[0_0_20px_rgba(6,182,212,0.6)]">
                      <Crosshair className="w-6 h-6 text-cyan-300 animate-spin" style={{ animationDuration: '6s' }} />
                    </div>
                    <Radio className="w-4 h-4 text-emerald-400 absolute top-1 right-1 animate-bounce" />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                      <h4 className="text-sm font-bold text-white uppercase tracking-wider">
                        Radar Sniper Armado — {session.symbol}
                      </h4>
                    </div>
                    <p className="text-xs text-cyan-200/90 font-medium max-w-md mx-auto">
                      {session.triggerCondition?.conditionDescription || session.rationale}
                    </p>
                  </div>

                  {/* Informações de Preço e Gatilho */}
                  <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-white/[0.08] text-center">
                    <div className="bg-white/[0.02] p-2 rounded-xl">
                      <span className="text-[10px] text-slate-400 block font-mono">Preço Atual</span>
                      <span className="text-xs font-mono font-bold text-white">
                        ${formatPrice(session.currentPrice)}
                      </span>
                    </div>
                    <div className="bg-cyan-500/10 border border-cyan-500/30 p-2 rounded-xl">
                      <span className="text-[10px] text-cyan-300 block font-mono font-bold">Gatilho Alvo</span>
                      <span className="text-xs font-mono font-bold text-cyan-200">
                        ${formatPrice(session.targetEntryPrice || session.entryPrice)}
                      </span>
                    </div>
                    <div className="bg-white/[0.02] p-2 rounded-xl">
                      <span className="text-[10px] text-slate-400 block font-mono">Distância</span>
                      <span className="text-xs font-mono font-bold text-amber-300">
                        {session.triggerCondition?.distanceToTriggerPct ?? 0}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* Badges de Regime de Mercado & Confluência MTF */}
                {renderRegimeBadges(
                  session.marketRegime,
                  session.multiTimeframeSummary ? { summary: session.multiTimeframeSummary } : undefined,
                  session.volatilitySizingUsd ? { recommendedAllocationUsd: session.volatilitySizingUsd } : undefined,
                  session.executionLatencyMs
                )}

                {/* Nota de Segurança e Capital Intacto */}
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                  <div className="text-[11px] text-slate-300 leading-relaxed">
                    <strong className="text-emerald-300">Capital 100% Protegido:</strong> Nenhuma ordem foi enviada à Binance. A compra de <strong>${session.notionalUsd} USD</strong> só será disparada quando as condições ideais forem atingidas.
                  </div>
                </div>

                {/* Alerta de Proteção Anti-Spoofing Ativa no Radar Sniper */}
                {(session.isSpoofingProtectionTriggered || (typeof session.spoofingEvasionsCount === "number" && session.spoofingEvasionsCount > 0)) && (
                  <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 flex items-start gap-2.5 shadow-[0_0_15px_rgba(16,185,129,0.15)] animate-pulse">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                    <div className="text-[11px] text-slate-300 leading-relaxed flex-1">
                      <div className="flex items-center justify-between mb-0.5">
                        <strong className="text-emerald-300 font-semibold flex items-center gap-1.5">
                          Armadilha de Spoofing Evitada pela IA
                          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[9px] font-mono px-1.5 py-0">
                            {session.spoofingEvasionsCount || 1} {session.spoofingEvasionsCount === 1 ? "evasão" : "evasões"}
                          </Badge>
                        </strong>
                        {session.isSpoofingProtectionTriggered && (
                          <span className="text-[10px] font-mono text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                            Pausa de Defesa: 3s
                          </span>
                        )}
                      </div>
                      <p className="text-slate-300">
                        Queda abrupta de liquidez fantasma detectada no topo do book. O robô pausou o disparo para reavaliar a profundidade real e prevenir adverse slippage.
                      </p>
                    </div>
                  </div>
                )}

                {/* Cockpit de Ranking: Top 3 Oportunidades no Radar da IA */}
                {session.topRanked && session.topRanked.length > 0 && (
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>Top 3 Oportunidades no Radar da IA</span>
                      </div>
                      {session.isCooldownApplied && (
                        <Badge variant="outline" className="text-[9px] bg-cyan-500/10 text-cyan-300 border-cyan-500/30 font-mono py-0">
                          <RefreshCw className="w-2.5 h-2.5 mr-1 animate-spin" style={{ animationDuration: '4s' }} />
                          Rotação Ativa
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {session.topRanked.slice(0, 3).map((item: any, idx: number) => {
                        const isChosen = item.symbol === session.symbol;
                        return (
                          <div
                            key={item.symbol}
                            className={cn(
                              "p-2 rounded-lg border text-left transition-all relative overflow-hidden",
                              isChosen
                                ? "bg-emerald-500/10 border-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.15)]"
                                : "bg-white/[0.01] border-white/[0.05] opacity-75"
                            )}
                          >
                            <div className="flex items-center justify-between mb-0.5">
                              <span className="text-[10px] font-bold text-slate-200">
                                #{idx + 1} {item.symbol.replace("USDT", "")}
                              </span>
                              <span className={cn(
                                "text-[9px] font-mono font-bold px-1 rounded",
                                isChosen ? "bg-emerald-500/20 text-emerald-300" : "bg-white/[0.05] text-slate-400"
                              )}>
                                {typeof item.score === "number" ? Math.round(item.score) : item.score} pts
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[9px] text-slate-400 font-mono">
                              <span className="truncate max-w-[55px]">{item.strategy}</span>
                              <span className={item.priceChange24hPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                                {item.priceChange24hPct >= 0 ? "+" : ""}{item.priceChange24hPct?.toFixed(1) ?? "0.0"}%
                              </span>
                            </div>
                            {isChosen && (
                              <span className="mt-1 block text-[8px] font-bold text-emerald-400 uppercase tracking-wider">
                                ✓ Selecionado
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Raciocínio da IA & Order Flow L2 em Tempo Real */}
                {session.aiThoughtStream && renderThoughtStreamCard(session.aiThoughtStream, isThoughtStreamOpen, setIsThoughtStreamOpen)}
                {session.orderFlowMetrics && renderOrderFlowCard(session.orderFlowMetrics, isOrderFlowOpen, setIsOrderFlowOpen)}

                {/* Botões de Ação Rápida */}
                <div className="space-y-2">
                  <Button
                    onClick={handleForceEntry}
                    disabled={isActionPending}
                    className="w-full h-11 bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black font-bold text-xs tracking-wide rounded-xl shadow-[0_0_20px_rgba(6,182,212,0.3)] transition-all cursor-pointer"
                  >
                    {isActionPending ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin text-black" />
                    ) : (
                      <Zap className="w-4 h-4 mr-2 fill-current" />
                    )}
                    Entrar a Mercado Agora (Disparo Imediato)
                  </Button>

                  <Button
                    onClick={handleCancelRadar}
                    disabled={isActionPending}
                    variant="ghost"
                    className="w-full h-9 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 text-xs rounded-xl transition-all cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5 mr-1.5" />
                    Cancelar Radar (Desarmar sem Custo)
                  </Button>
                </div>
              </motion.div>
            )}

            {/* ETAPA 3: OPERAÇÃO ATIVA AO VIVO */}
            {state === "ACTIVE" && session && (
              <motion.div
                key="active"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-5"
              >
                {/* Header da Sessão */}
                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center font-mono font-bold text-cyan-400 text-sm">
                      {session.symbol.replace("USDT", "")}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white text-sm">{session.symbol}</span>
                        <Badge className="bg-emerald-500/20 text-emerald-400 border-none text-[10px] font-mono">
                          Score IA: {typeof session.aiScore === 'number' ? Math.round(session.aiScore) : Math.round(Number(session.aiScore) || 0)}/100
                        </Badge>
                        {session.strategyChosen && (
                          <Badge variant="outline" className="bg-purple-500/10 text-purple-300 border-purple-500/30 text-[10px] font-mono">
                            {session.strategyChosen}
                          </Badge>
                        )}
                        {session.binanceOrderId && (
                          <Badge variant="outline" className="bg-cyan-500/10 text-cyan-300 border-cyan-500/30 text-[10px] font-mono">
                            Binance #{session.binanceOrderId}
                          </Badge>
                        )}
                        {typeof session.spoofingEvasionsCount === "number" && session.spoofingEvasionsCount > 0 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Badge
                                variant="outline"
                                className="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/40 text-[10px] font-mono cursor-help flex items-center gap-1 shadow-[0_0_12px_rgba(16,185,129,0.25)] transition-colors"
                              >
                                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                                <span>
                                  {session.spoofingEvasionsCount}{" "}
                                  {session.spoofingEvasionsCount === 1
                                    ? "Armadilha de Spoofing Evitada"
                                    : "Armadilhas de Spoofing Evitadas"}
                                </span>
                              </Badge>
                            </TooltipTrigger>
                            <TooltipContent
                              side="bottom"
                              className="max-w-xs bg-slate-900/95 border border-emerald-500/30 text-slate-200 p-2.5 shadow-2xl backdrop-blur-md"
                            >
                              <div className="space-y-1.5 text-left">
                                <div className="font-semibold text-emerald-400 flex items-center gap-1.5 text-xs">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>Proteção Institucional Anti-Spoofing</span>
                                </div>
                                <p className="text-[11px] leading-relaxed text-slate-300">
                                  A IA detectou paredes falsas de liquidez canceladas no topo do book antes do despacho a mercado. Ao pausar temporariamente a execução por 3 segundos, a IA blindou a operação contra adverse selection e derrapagem predatória de preço.
                                </p>
                                <div className="pt-1.5 border-t border-white/[0.08] flex items-center justify-between text-[10px] font-mono">
                                  <span className="text-slate-400">Slippage Economizado:</span>
                                  <span className="text-emerald-300 font-bold">
                                    ~{(session.spoofingEvasionsCount * 0.45).toFixed(2)}% (+${((session.notionalUsd || 0) * session.spoofingEvasionsCount * 0.0045).toFixed(2)} USD)
                                  </span>
                                </div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 font-mono">
                        Entrada: ${formatPrice(session.entryPrice)} | Nocional: ${session.notionalUsd}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block">Tempo Restante</span>
                    <span className="text-base font-bold font-mono text-cyan-300">
                      {formatCountdown(timeRemainingSec)}
                    </span>
                  </div>
                </div>

                {/* Badges de Regime, Confluência MTF & Telemetria */}
                {renderRegimeBadges(
                  session.marketRegime,
                  session.multiTimeframeSummary ? { summary: session.multiTimeframeSummary } : undefined,
                  session.volatilitySizingUsd ? { recommendedAllocationUsd: session.volatilitySizingUsd } : undefined,
                  session.executionLatencyMs
                )}

                {/* Barra de Progresso Temporal */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                    <span>Progresso do Horizonte</span>
                    <span>{progressPercent.toFixed(0)}%</span>
                  </div>
                  <Progress value={progressPercent} className="h-1.5 bg-white/[0.06]" />
                </div>

                {/* Banner de Parcial Concluída: TP2 (66%) ou TP1 (33%) */}
                {session.isTp2Taken ? (
                  <div className="p-3.5 rounded-xl bg-gradient-to-r from-emerald-950/70 via-teal-950/50 to-slate-900 border border-teal-400/50 space-y-1.5 shadow-[0_0_20px_rgba(20,184,166,0.25)] animate-in fade-in duration-300">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-teal-400/20 border border-teal-400/40 flex items-center justify-center">
                          <CheckCircle2 className="w-3.5 h-3.5 text-teal-300" />
                        </div>
                        <span className="text-xs font-bold text-white tracking-wide">
                          🚀 Parciais de 66% (TP1 + TP2) Garantidas no Bolso!
                        </span>
                      </div>
                      <Badge className="bg-teal-500/20 text-teal-300 border-teal-500/40 font-mono text-[10px]">
                        +${formatPrice(session.partialRealizedPnlUsd ?? 0)} USD
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-teal-200/90 pl-8">
                      <ShieldCheck className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                      <span>
                        Trailing Stop apertado a 0.8% da máxima (${formatPrice(session.trailingStopPrice || session.stopLossPrice)}). Lucro travado no topo!
                      </span>
                    </div>
                  </div>
                ) : session.isTp1Taken ? (
                  <div className="p-3.5 rounded-xl bg-gradient-to-r from-emerald-950/60 via-amber-950/40 to-slate-900 border border-emerald-400/40 space-y-1.5 shadow-[0_0_20px_rgba(16,185,129,0.2)] animate-in fade-in duration-300">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-emerald-400/20 border border-emerald-400/40 flex items-center justify-center">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                        </div>
                        <span className="text-xs font-bold text-white tracking-wide">
                          🎉 Parcial de 33% (TP1) Garantida no Bolso!
                        </span>
                      </div>
                      <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-mono text-[10px]">
                        +${formatPrice(session.tp1RealizedPnlUsd || session.partialRealizedPnlUsd || 0)} USD
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-200/90 pl-8">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        Stop movido para <strong>Break-Even Protegido</strong> (${formatPrice(session.stopLossPrice)}). Risco zero na operação!
                      </span>
                    </div>
                  </div>
                ) : null}

                {/* Card de PnL em Tempo Real */}
                <div className={cn(
                  "p-4 rounded-xl border text-center transition-all duration-300",
                  session.unrealizedPnlUsd >= 0
                    ? "bg-emerald-950/20 border-emerald-500/30 shadow-[0_0_20px_rgba(16,185,129,0.15)]"
                    : "bg-rose-950/20 border-rose-500/30 shadow-[0_0_20px_rgba(244,63,94,0.15)]"
                )}>
                  <span className="text-[10px] uppercase font-semibold text-slate-400 tracking-wider block mb-1">
                    Lucro Flutuante em Tempo Real
                  </span>
                  <div className="flex items-center justify-center gap-2">
                    {session.unrealizedPnlUsd >= 0 ? (
                      <TrendingUp className="w-6 h-6 text-emerald-400" />
                    ) : (
                      <TrendingDown className="w-6 h-6 text-rose-400" />
                    )}
                    <span className={cn(
                      "text-2xl font-black font-mono tracking-tight",
                      session.unrealizedPnlUsd >= 0 ? "text-emerald-400" : "text-rose-400"
                    )}>
                      {session.unrealizedPnlUsd >= 0 ? "+" : ""}${formatPrice(session.unrealizedPnlUsd)}
                    </span>
                    <span className={cn(
                      "text-sm font-bold font-mono px-1.5 py-0.5 rounded",
                      session.unrealizedPnlPercent >= 0 ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                    )}>
                      {session.unrealizedPnlPercent >= 0 ? "+" : ""}{session.unrealizedPnlPercent.toFixed(2)}%
                    </span>
                  </div>

                  {/* Grid de 4 Marcos: Preço Atual, TP1 (33%), TP2 (33%), TP3 Runner */}
                  <div className="grid grid-cols-4 gap-1.5 mt-3 pt-3 border-t border-white/[0.06] text-left">
                    <div className="bg-white/[0.02] p-1.5 rounded-lg">
                      <span className="text-[9px] text-slate-400 block truncate">Preço Atual</span>
                      <span className="text-xs font-mono font-bold text-white">${formatPrice(session.currentPrice)}</span>
                    </div>
                    <div className={cn(
                      "p-1.5 rounded-lg border",
                      session.isTp1Taken
                        ? (session as any).isSkewGateActive
                          ? "bg-violet-500/15 border-violet-500/30"
                          : "bg-emerald-500/15 border-emerald-500/30"
                        : "bg-white/[0.02] border-white/[0.05]"
                    )}>
                      <span className={cn(
                        "text-[9px] block truncate flex items-center gap-0.5",
                        (session as any).isSkewGateActive ? "text-violet-400 font-semibold" : "text-emerald-400"
                      )} title={(session as any).isSkewGateActive ? `Order Book Skew Gate: 50% liquidado devido a pressão vendedora L2 (Bid/Ask ${(session as any).orderBookSkewRatio?.toFixed(2) ?? '0.40'} <= 0.40)` : "Alvo TP1: Realização parcial"}>
                        TP1 ({(session as any).isSkewGateActive ? "50% ⚡" : "33%"}) {session.isTp1Taken && "✓"}
                      </span>
                      <span className={cn(
                        "text-xs font-mono font-bold",
                        (session as any).isSkewGateActive ? "text-violet-300" : "text-emerald-300"
                      )}>
                        ${formatPrice(session.tp1Price || session.partialTargetPrice || session.targetPrice)}
                      </span>
                    </div>
                    <div className={cn(
                      "p-1.5 rounded-lg border",
                      session.isTp2Taken
                        ? (session as any).isCvdExhaustionTriggered
                          ? "bg-amber-500/15 border-amber-500/30"
                          : "bg-teal-500/15 border-teal-500/30"
                        : session.targetRecalibration?.isRecalibrated
                        ? "bg-amber-500/10 border-amber-500/30"
                        : "bg-white/[0.02] border-white/[0.05]"
                    )}>
                      <span className={cn(
                        "text-[9px] block truncate flex items-center gap-0.5",
                        (session as any).isCvdExhaustionTriggered
                          ? "text-amber-400 font-semibold"
                          : session.targetRecalibration?.isRecalibrated
                          ? "text-amber-400 font-semibold"
                          : "text-teal-400"
                      )} title={
                        (session as any).isCvdExhaustionTriggered
                          ? `Filtro de Desaceleração de Momentum (CVD Exhaustion): TP2 antecipado a mercado a menos de 0.20% do alvo por divergência de volume comprador (CVD Delta ${(session as any).cvdDeltaAtTp2Pct?.toFixed(2) ?? 'negativo'}%)`
                          : session.targetRecalibration?.reason
                      }>
                        TP2 ({
                          (session as any).isCvdExhaustionTriggered
                            ? "Antecipado ⚡"
                            : session.targetRecalibration?.isRecalibrated
                            ? "1.7x 🎯"
                            : "33%"
                        }) {session.isTp2Taken && "✓"}
                      </span>
                      <span className={cn(
                        "text-xs font-mono font-bold",
                        (session as any).isCvdExhaustionTriggered
                          ? "text-amber-300"
                          : session.targetRecalibration?.isRecalibrated
                          ? "text-amber-300"
                          : "text-teal-300"
                      )}>
                        ${formatPrice(session.tp2Price || session.targetPrice * 0.99)}
                      </span>
                    </div>
                    <div className={cn(
                      "p-1.5 rounded-lg border",
                      (session as any).isRunnerClimaxTighteningActive
                        ? "bg-emerald-500/10 border-emerald-500/30 ring-1 ring-emerald-500/20"
                        : (session as any).isRunnerAccelerationActive
                        ? "bg-purple-500/10 border-purple-500/30 ring-1 ring-purple-500/20"
                        : (session as any).isTp3HardFloorActive
                        ? "bg-cyan-500/10 border-cyan-500/30 ring-1 ring-cyan-500/20"
                        : "bg-white/[0.02] border-white/[0.05]"
                    )}>
                      <span className={cn(
                        "text-[9px] block truncate flex items-center gap-0.5",
                        (session as any).isRunnerClimaxTighteningActive
                          ? "text-emerald-300 font-semibold"
                          : (session as any).isRunnerAccelerationActive
                          ? "text-purple-300 font-semibold"
                          : (session as any).isTp3HardFloorActive
                          ? "text-cyan-300 font-semibold"
                          : "text-cyan-400"
                      )} title={
                        (session as any).isRunnerClimaxTighteningActive
                          ? `Clímax do Runner Travado: Trailing Stop apertado para 0.5% da máxima após exaustão volumétrica`
                          : (session as any).isRunnerAccelerationActive
                          ? `Aceleração do Runner: Trailing afrouxado para 1.2% sob Spike de Volume (${(session as any).runnerVolumeRatio ?? '2.5'}x) e Upper BB, com piso rígido garantido`
                          : (session as any).isTp3HardFloorActive
                          ? `TP3 Hard Floor Ativo: Piso irrevogável travado em $${formatPrice((session as any).tp3HardFloorPrice)} (+${(session as any).tp3HardFloorPct ?? 1.0}% acima da entrada)`
                          : undefined
                      }>
                        TP3 Runner {
                          (session as any).isRunnerClimaxTighteningActive
                            ? "(Clímax 🔒)"
                            : (session as any).isRunnerAccelerationActive
                            ? "(Aceleração 🚀)"
                            : (session as any).isTp3HardFloorActive
                            ? "(Piso 🛡️)"
                            : ""
                        }
                      </span>
                      <span className="text-xs font-mono font-bold text-cyan-300">
                        ${formatPrice(session.tp3Price || session.targetPrice)}
                      </span>
                    </div>
                  </div>

                  {/* Linha de Proteção Dinâmica */}
                  <div className="mt-2 pt-2 border-t border-white/[0.04] flex items-center justify-between text-[10px] font-mono px-1">
                    <span className="text-slate-400 flex items-center gap-1">
                      <Shield className={cn(
                        "w-3 h-3",
                        (session as any).isRunnerClimaxTighteningActive
                          ? "text-emerald-400 animate-pulse"
                          : (session as any).isRunnerAccelerationActive
                          ? "text-purple-400 animate-pulse"
                          : (session as any).isTp3HardFloorActive
                          ? "text-cyan-400 animate-pulse"
                          : (session as any).isAggressiveBreakEvenActive
                          ? "text-amber-400 animate-pulse"
                          : "text-emerald-400"
                      )} />
                      {(session as any).isRunnerClimaxTighteningActive ? (
                        <span className="text-emerald-300 font-semibold flex items-center gap-1">
                          Trailing Clímax (-0.5% 🔒):
                          <span className="text-[9px] text-emerald-400/80 font-normal">
                            (Piso ${formatPrice((session as any).tp3HardFloorPrice)})
                          </span>
                        </span>
                      ) : (session as any).isRunnerAccelerationActive ? (
                        <span className="text-purple-300 font-semibold flex items-center gap-1">
                          Trailing Aceleração (-1.2% 🚀):
                          <span className="text-[9px] text-purple-400/80 font-normal">
                            (Vol {(session as any).runnerVolumeRatio ?? '2.5'}x)
                          </span>
                        </span>
                      ) : (session as any).isTp3HardFloorActive ? (
                        <span className="text-cyan-300 font-semibold flex items-center gap-1">
                          TP3 Hard Floor (+{(session as any).tp3HardFloorPct ?? 1.0}% min 🛡️):
                          <span className="text-[9px] text-cyan-400/80 font-normal">
                            (Piso ${formatPrice((session as any).tp3HardFloorPrice)})
                          </span>
                        </span>
                      ) : (session as any).isAggressiveBreakEvenActive ? (
                        <span className="text-amber-300 font-semibold flex items-center gap-1">
                          Break-Even Agressivo (+0.60% 🛡️):
                          <span className="text-[9px] text-amber-400/80 font-normal">
                            (MAE {(session as any).initialMaeAtTp1Pct ?? -0.6}%)
                          </span>
                        </span>
                      ) : session.trailingStopPrice ? (
                        "Trailing Stop Ativo:"
                      ) : session.breakEvenProtected ? (
                        "Break-Even Protegido (+0.35%):"
                      ) : (
                        "Stop Loss Inicial:"
                      )}
                    </span>
                    <span className={cn(
                      "font-bold",
                      (session as any).isRunnerClimaxTighteningActive
                        ? "text-emerald-300 drop-shadow-[0_0_8px_rgba(16,185,129,0.5)]"
                        : (session as any).isRunnerAccelerationActive
                        ? "text-purple-300 drop-shadow-[0_0_8px_rgba(168,85,247,0.5)]"
                        : (session as any).isTp3HardFloorActive
                        ? "text-cyan-300 drop-shadow-[0_0_8px_rgba(6,182,212,0.5)]"
                        : (session as any).isAggressiveBreakEvenActive
                        ? "text-amber-300 drop-shadow-[0_0_8px_rgba(245,158,11,0.5)]"
                        : session.breakEvenProtected
                        ? "text-emerald-300"
                        : "text-rose-300"
                    )}>
                      ${formatPrice(session.trailingStopPrice || session.stopLossPrice)}
                    </span>
                  </div>
                </div>

                {/* Mini-Gráfico SVG de Trajetória e Alvos Dinâmicos */}
                {renderMiniTrajectoryChart(
                  session.priceHistory,
                  session.entryPrice,
                  session.tp1Price || session.partialTargetPrice,
                  session.tp2Price,
                  session.tp3Price || session.targetPrice,
                  session.trailingStopPrice || session.stopLossPrice,
                  session.currentPrice,
                  session.vwapPrice,
                  session.spoofingEvents,
                  session.spoofingEvasionsCount,
                  session.notionalUsd
                )}

                {/* Cockpit de Ranking: Top 3 Oportunidades no Radar da IA */}
                {session.topRanked && session.topRanked.length > 0 && (
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>Top 3 Oportunidades no Radar da IA</span>
                      </div>
                      {session.isCooldownApplied && (
                        <Badge variant="outline" className="text-[9px] bg-cyan-500/10 text-cyan-300 border-cyan-500/30 font-mono py-0">
                          <RefreshCw className="w-2.5 h-2.5 mr-1 animate-spin" style={{ animationDuration: '4s' }} />
                          Rotação Ativa
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {session.topRanked.slice(0, 3).map((item: any, idx: number) => {
                        const isChosen = item.symbol === session.symbol;
                        return (
                          <div
                            key={item.symbol}
                            className={cn(
                              "p-2 rounded-lg border text-left transition-all relative overflow-hidden",
                              isChosen
                                ? "bg-emerald-500/10 border-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.15)]"
                                : "bg-white/[0.01] border-white/[0.05] opacity-75"
                            )}
                          >
                            <div className="flex items-center justify-between mb-0.5">
                              <span className="text-[10px] font-bold text-slate-200">
                                #{idx + 1} {item.symbol.replace("USDT", "")}
                              </span>
                              <span className={cn(
                                "text-[9px] font-mono font-bold px-1 rounded",
                                isChosen ? "bg-emerald-500/20 text-emerald-300" : "bg-white/[0.05] text-slate-400"
                              )}>
                                {typeof item.score === "number" ? Math.round(item.score) : item.score} pts
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[9px] text-slate-400 font-mono">
                              <span className="truncate max-w-[55px]">{item.strategy}</span>
                              <span className={item.priceChange24hPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                                {item.priceChange24hPct >= 0 ? "+" : ""}{item.priceChange24hPct?.toFixed(1) ?? "0.0"}%
                              </span>
                            </div>
                            {isChosen && (
                              <span className="mt-1 block text-[8px] font-bold text-emerald-400 uppercase tracking-wider">
                                ✓ Selecionado
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Nota de Auditoria no Fim do Scroll */}
                <div className="pt-2 pb-1 text-center">
                  <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05] text-[10px] text-slate-400 flex items-center justify-center gap-1.5 font-mono">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Execução protegida por Trailing Stop & Circuit Breaker institucional</span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ETAPA 4: ENTREGA DO LUCRO / RESULTADO FINAL */}
            {state === "RESULT" && session && (
              <motion.div
                key="result"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="space-y-5"
              >
                {session.status === "CANCELLED" || session.closeReason === "RADAR_CANCELLED" ? (
                  <div className="text-center space-y-3 py-4">
                    <div className="w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center mx-auto shadow-[0_0_20px_rgba(6,182,212,0.3)]">
                      <Ban className="w-6 h-6 text-cyan-300" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-white tracking-wide">
                        Radar Sniper Cancelado com Sucesso
                      </h3>
                      <p className="text-xs text-slate-400 max-w-sm mx-auto">
                        O monitoramento foi desarmado antes de qualquer disparo. Nenhum capital foi comprometido e nenhuma taxa foi cobrada.
                      </p>
                    </div>
                    <div className="p-3 bg-white/[0.02] border border-white/[0.08] rounded-xl text-xs text-slate-300 font-mono">
                      Saldo Intacto: <strong className="text-emerald-400">$0.00 de custo operacional</strong>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="text-center space-y-1">
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-400 to-cyan-400 flex items-center justify-center mx-auto shadow-[0_0_25px_rgba(16,185,129,0.4)]">
                        <Award className="w-7 h-7 text-black fill-current" />
                      </div>
                      <h3 className="text-base font-bold text-white tracking-wide pt-2">
                        Operação Finalizada — Entrega de Resultado
                      </h3>
                      <p className="text-xs text-slate-400">
                        O ciclo programado pela IA foi concluído e os valores foram consolidados na sua carteira.
                      </p>
                    </div>

                    {/* Card de Lucro Líquido Entregue */}
                    <div className={cn(
                      "p-5 rounded-2xl border text-center relative overflow-hidden",
                      (session.realizedPnlUsd ?? 0) >= 0
                        ? "bg-gradient-to-b from-emerald-950/40 to-background border-emerald-500/40 shadow-[0_0_30px_rgba(16,185,129,0.2)]"
                        : "bg-gradient-to-b from-rose-950/40 to-background border-rose-500/40 shadow-[0_0_30px_rgba(244,63,94,0.2)]"
                    )}>
                      <span className="text-xs uppercase font-bold text-slate-300 tracking-wider block">
                        Lucro Líquido Realizado
                      </span>
                      <div className="flex items-center justify-center gap-2 mt-1">
                        <span className={cn(
                          "text-3xl font-black font-mono",
                          (session.realizedPnlUsd ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                        )}>
                          {(session.realizedPnlUsd ?? 0) >= 0 ? "+" : ""}${formatPrice(session.realizedPnlUsd ?? 0)} USD
                        </span>
                      </div>
                      <span className={cn(
                        "inline-block mt-2 text-xs font-bold font-mono px-2 py-0.5 rounded-full",
                        (session.realizedPnlPercent ?? 0) >= 0 ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                      )}>
                        ROI: {(session.realizedPnlPercent ?? 0) >= 0 ? "+" : ""}{(session.realizedPnlPercent ?? 0).toFixed(2)}%
                      </span>
                    </div>

                    {/* Breakdown de Execução */}
                    <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2 text-xs">
                      <div className="flex justify-between text-slate-400">
                        <span>Ativo Selecionado pela IA:</span>
                        <strong className="text-white font-mono">{session.symbol}</strong>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Capital Investido:</span>
                        <strong className="text-white font-mono">${session.notionalUsd} USD</strong>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Preço de Entrada / Saída:</span>
                        <strong className="text-white font-mono">
                          ${formatPrice(session.entryPrice)} → ${formatPrice(session.currentPrice)}
                        </strong>
                      </div>
                      {session.isPartialProfitTaken && (
                        <div className="flex justify-between text-slate-400">
                          <span>Parcial de 50% Garantida:</span>
                          <strong className="text-emerald-400 font-mono">
                            +${formatPrice(session.partialRealizedPnlUsd ?? 0)} USD (Garantido no Bolso)
                          </strong>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-400">
                        <span>Taxas de Corretagem Deduzidas:</span>
                        <strong className="text-amber-400 font-mono">-${session.feeDeductedUsd ?? "0.02"} USD</strong>
                      </div>
                      {session.binanceOrderId && (
                        <div className="flex justify-between text-slate-400">
                          <span>Ordem de Compra Binance:</span>
                          <strong className="text-cyan-400 font-mono">#{session.binanceOrderId}</strong>
                        </div>
                      )}
                      {session.closeBinanceOrderId && (
                        <div className="flex justify-between text-slate-400">
                          <span>Ordem de Venda Binance:</span>
                          <strong className="text-cyan-400 font-mono">#{session.closeBinanceOrderId}</strong>
                        </div>
                      )}
                      {typeof session.spoofingEvasionsCount === "number" && session.spoofingEvasionsCount > 0 && (
                        <div className="flex justify-between items-center text-slate-400">
                          <span className="flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Armadilhas de Spoofing Evitadas:</span>
                          </span>
                          <div className="flex items-center gap-1.5 font-mono">
                            <Badge variant="outline" className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                              {session.spoofingEvasionsCount} {session.spoofingEvasionsCount === 1 ? "evasão" : "evasões"}
                            </Badge>
                            <span className="text-[11px] text-emerald-400 font-bold">
                              (~${((session.notionalUsd || 0) * session.spoofingEvasionsCount * 0.0045).toFixed(2)} USD preservados)
                            </span>
                          </div>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-400">
                        <span>Motivo de Encerramento:</span>
                        <Badge variant="outline" className="text-[10px] border-white/[0.1] text-slate-300">
                          {session.closeReason === "TARGET_REACHED"
                            ? "🎯 Alvo de Lucro (TP) Atingido"
                            : session.closeReason === "TIME_EXPIRED"
                            ? "⏱️ Tempo Estipulado Concluído"
                            : session.closeReason === "STOP_LOSS"
                            ? "🛡️ Stop Loss de Proteção Acionado"
                            : "⏹️ Saída Antecipada Manual"}
                        </Badge>
                      </div>
                    </div>

                    {/* Mini-Gráfico SVG de Trajetória Consolidada com Marcador de Spoofing */}
                    {session.priceHistory && session.priceHistory.length >= 2 && (
                      renderMiniTrajectoryChart(
                        session.priceHistory,
                        session.entryPrice,
                        session.tp1Price || session.partialTargetPrice,
                        session.tp2Price,
                        session.tp3Price || session.targetPrice,
                        session.trailingStopPrice || session.stopLossPrice,
                        session.currentPrice,
                        session.vwapPrice,
                        session.spoofingEvents,
                        session.spoofingEvasionsCount,
                        session.notionalUsd
                      )
                    )}

                    {/* Auto-Reflexão Pós-Trade da IA & MFE/MAE Tearsheet */}
                    {session.postTradeJournal && (
                      <div className="p-3.5 rounded-xl bg-purple-950/20 border border-purple-500/20 space-y-2.5">
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className="flex items-center gap-1.5 text-purple-300">
                            <Brain className="w-3.5 h-3.5 text-purple-400" />
                            Auto-Reflexão Pós-Trade da IA (AI Journal)
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px] font-mono font-bold",
                              session.postTradeJournal.rating === "OPTIMAL"
                                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                                : session.postTradeJournal.rating === "ACCEPTABLE"
                                ? "bg-cyan-500/10 text-cyan-300 border-cyan-500/30"
                                : session.postTradeJournal.rating === "DEFENSIVE_EXIT"
                                ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                                : "bg-rose-500/10 text-rose-300 border-rose-500/30"
                            )}
                          >
                            Classificação: {session.postTradeJournal.rating}
                          </Badge>
                        </div>

                        {/* Métricas de Eficiência e Excursão */}
                        <div className="grid grid-cols-3 gap-2 text-center text-xs">
                          <div className="p-2 rounded-lg bg-black/40 border border-white/[0.05]">
                            <span className="text-[10px] text-slate-400 block">Pico MFE (Máx)</span>
                            <strong className="text-emerald-400 font-mono">
                              +{session.postTradeJournal.mfePercent}%
                            </strong>
                          </div>
                          <div className="p-2 rounded-lg bg-black/40 border border-white/[0.05]">
                            <span className="text-[10px] text-slate-400 block">Recuo MAE (Pior)</span>
                            <strong className="text-rose-400 font-mono">
                              {session.postTradeJournal.maePercent}%
                            </strong>
                          </div>
                          <div className="p-2 rounded-lg bg-black/40 border border-white/[0.05]">
                            <span className="text-[10px] text-slate-400 block">Eficiência de Saída</span>
                            <strong className="text-cyan-400 font-mono">
                              {session.postTradeJournal.exitEfficiencyPct}%
                            </strong>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-300 leading-relaxed bg-black/30 p-2.5 rounded-lg border border-white/[0.04] italic">
                          "{session.postTradeJournal.aiReflection}"
                        </p>

                        {session.postTradeJournal.lessonsLearned && session.postTradeJournal.lessonsLearned.length > 0 && (
                          <div className="space-y-1 text-[10px] text-slate-400">
                            <span className="font-semibold text-slate-300">Lições Institucionais:</span>
                            <ul className="list-disc list-inside space-y-0.5 text-slate-400">
                              {session.postTradeJournal.lessonsLearned.map((lesson, idx) => (
                                <li key={idx} className="text-slate-300">{lesson}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Ações Finais */}
                <div className="flex gap-2">
                  <Button
                    onClick={() => {
                      setState("CONFIG");
                      setSession(null);
                    }}
                    className="flex-1 h-10 bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs rounded-xl cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                    Nova Operação Direta
                  </Button>
                  <Button
                    onClick={() => onOpenChange(false)}
                    variant="outline"
                    className="h-10 border-white/[0.1] hover:bg-white/[0.05] text-slate-300 text-xs rounded-xl cursor-pointer"
                  >
                    Fechar
                  </Button>
                </div>
              </motion.div>
            )}

    </>
  );
}
