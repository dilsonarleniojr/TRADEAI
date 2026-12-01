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


import { renderThoughtStreamCard, renderOrderFlowCard, renderRegimeBadges } from "./modal-charts";

export function DirectAiConfigStep(props: any) {
  const { state, portfolio, amount, setAmount, durationMinutes, setDurationMinutes, strategy, setStrategy, radarData, fetchRadar, isRadarLoading, selectedSymbol, setSelectedSymbol, balanceError, setBalanceError, operationMode, setOperationMode, handleStartOperation, isThoughtStreamOpen, setIsThoughtStreamOpen, isOrderFlowOpen, setIsOrderFlowOpen, setShowLiveConfirmModal } = props;
  return (
    <>
            {/* ETAPA 1: CONFIGURAÇÃO */}
            {state === "CONFIG" && (
              <motion.div
                key="config"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-5"
              >
                {/* 1. Seleção de Valor */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <DollarSign className="w-3.5 h-3.5 text-cyan-400" />
                      Valor a Investir (USD)
                    </Label>
                    <span className="text-[11px] text-slate-400">
                      Saldo: <strong className="text-white">${portfolio?.totalValue ? formatPrice(portfolio.totalValue) : "70.00"}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {AMOUNT_PRESETS.map((p) => (
                      <Button
                        key={p}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setAmount(p)}
                        className={cn(
                          "h-9 font-mono text-xs rounded-lg transition-all",
                          amount === p
                            ? "bg-cyan-500/20 text-cyan-300 border-cyan-400/50 shadow-[0_0_12px_rgba(6,182,212,0.2)]"
                            : "bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.06]"
                        )}
                      >
                        ${p}
                      </Button>
                    ))}
                  </div>

                  <div className="relative mt-2">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-mono">$</span>
                    <Input
                      type="number"
                      min={11}
                      max={500}
                      step={1}
                      value={amount}
                      onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                      className="pl-7 h-9 text-xs font-mono bg-white/[0.03] border-white/[0.08] focus:border-cyan-400 text-white rounded-lg"
                      placeholder="Valor personalizado (mínimo $11)"
                    />
                  </div>
                  <span className="text-[10px] text-slate-500 block">
                    *Mínimo $11.00 USD para garantia do filtro MIN_NOTIONAL da Binance.
                  </span>
                </div>

                {/* 2. Seleção de Tempo / Duração */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-emerald-400" />
                    Tempo da Operação (Horizonte)
                  </Label>

                  <div className="grid grid-cols-5 gap-1.5">
                    {DURATION_PRESETS.map((d) => (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => setDurationMinutes(d.value)}
                        className={cn(
                          "p-2 rounded-lg text-center flex flex-col items-center justify-center border transition-all cursor-pointer",
                          durationMinutes === d.value
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/50 shadow-[0_0_12px_rgba(16,185,129,0.2)]"
                            : "bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.06]"
                        )}
                      >
                        <span className="text-xs font-bold font-mono">{d.label}</span>
                        <span className="text-[9px] text-slate-400 truncate w-full">{d.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 3. Seleção de Estratégia da IA */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                      Critério de Seleção da IA
                    </Label>
                    <span className="text-[10px] text-cyan-400 font-medium">
                      IA decide regime e momento ideal
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {STRATEGIES.map((s) => {
                      const Icon = s.icon;
                      const isSelected = strategy === s.id;
                      const isAuto = s.id === "AUTO";
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setStrategy(s.id)}
                          className={cn(
                            "p-2.5 rounded-xl text-left flex flex-col gap-1 border transition-all cursor-pointer relative overflow-hidden",
                            isSelected
                              ? isAuto
                                ? "bg-cyan-500/15 text-cyan-200 border-cyan-400/60 shadow-[0_0_15px_rgba(6,182,212,0.25)]"
                                : "bg-purple-500/20 text-purple-200 border-purple-400/50 shadow-[0_0_12px_rgba(168,85,247,0.2)]"
                              : "bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.06]"
                          )}
                        >
                          {isAuto && (
                            <span className="absolute top-1.5 right-1.5 text-[8px] font-bold px-1.5 py-0.2 rounded-full bg-cyan-400/20 text-cyan-300 border border-cyan-400/30">
                              AUTO
                            </span>
                          )}
                          <div className="flex items-center gap-1.5 font-semibold text-xs text-white">
                            <Icon className={cn("w-3.5 h-3.5", isAuto ? "text-cyan-400" : "text-purple-400")} />
                            <span className="truncate pr-8">{s.name}</span>
                          </div>
                          <span className="text-[9px] text-slate-400 leading-tight line-clamp-2">
                            {s.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Badges de Regime de Mercado & Confluência MTF */}
                {renderRegimeBadges(
                  radarData?.selected?.marketRegime?.regime || radarData?.marketRegime?.regime,
                  radarData?.selected?.multiTimeframe || radarData?.multiTimeframe,
                  radarData?.selected?.volatilitySizing || radarData?.volatilitySizing
                )}

                {/* 4. Moedas no Radar da IA Agora (Top 3 Oportunidades) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-amber-400 fill-amber-400/30" />
                      Moedas no Radar da IA Agora (Top 3)
                    </Label>
                    <div className="flex items-center gap-2">
                      {radarData?.isCooldownApplied && (
                        <Badge variant="outline" className="text-[9px] bg-cyan-500/10 text-cyan-300 border-cyan-500/30 font-mono py-0">
                          <RefreshCw className="w-2.5 h-2.5 mr-1 animate-spin" style={{ animationDuration: '4s' }} />
                          Rotação Ativa
                        </Badge>
                      )}
                      <button
                        type="button"
                        onClick={() => fetchRadar(strategy)}
                        disabled={isRadarLoading}
                        className="text-[10px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <RefreshCw className={cn("w-3 h-3", isRadarLoading && "animate-spin")} />
                        Atualizar
                      </button>
                    </div>
                  </div>

                  {isRadarLoading && !radarData ? (
                    <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-center gap-2 text-xs text-slate-400 font-mono">
                      <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                      <span>Varrendo 40 pares Binance Spot em tempo real...</span>
                    </div>
                  ) : radarData?.topRanked && radarData.topRanked.length > 0 ? (
                    <div className="grid grid-cols-3 gap-2">
                      {radarData.topRanked.slice(0, 3).map((item: any, idx: number) => {
                        const isChosen = selectedSymbol === item.symbol;
                        const isLeader = idx === 0;
                        return (
                          <button
                            key={item.symbol}
                            type="button"
                            onClick={() => setSelectedSymbol(item.symbol)}
                            className={cn(
                              "p-2.5 rounded-xl border text-left transition-all relative overflow-hidden cursor-pointer",
                              isChosen
                                ? "bg-gradient-to-b from-cyan-950/50 via-emerald-950/20 to-slate-900/60 border-cyan-400/70 shadow-[0_0_15px_rgba(6,182,212,0.25)] ring-1 ring-cyan-400/40"
                                : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/[0.12]"
                            )}
                          >
                            {isLeader && (
                              <span className="absolute top-1.5 right-1.5 text-[8px] font-bold px-1.5 py-0.2 rounded-full bg-cyan-400/20 text-cyan-300 border border-cyan-400/40 uppercase tracking-wider">
                                #1 IA
                              </span>
                            )}
                            <div className="flex items-center gap-1 mb-1">
                              <span className="text-xs font-bold font-mono text-white">
                                {item.symbol.replace("USDT", "")}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">/USDT</span>
                            </div>
                            <div className="flex items-center justify-between text-[10px] font-mono">
                              <span className={item.priceChange24hPct >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                                {item.priceChange24hPct >= 0 ? "+" : ""}{item.priceChange24hPct?.toFixed(1) ?? "0.0"}%
                              </span>
                              <span className={cn(
                                "text-[9px] font-bold px-1 rounded",
                                isChosen ? "bg-cyan-500/20 text-cyan-300" : "bg-white/[0.05] text-slate-400"
                              )}>
                                {typeof item.score === "number" ? Math.round(item.score) : item.score} pts
                              </span>
                            </div>
                            <div className="flex items-center justify-between mt-1 text-[9px] font-mono">
                              <span className="text-slate-400 truncate max-w-[60px]">
                                {item.strategy}
                              </span>
                              {isChosen && (
                                <span className="text-[8px] font-bold text-cyan-400 uppercase tracking-wider">
                                  ✓ Ativo
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.08] text-center text-xs text-slate-400">
                      Varrendo oportunidades de mercado...
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono px-0.5">
                    <span>Ativo alvo: <strong className="text-white">{selectedSymbol ? selectedSymbol.replace("USDT", "") : "IA Decide"}</strong></span>
                    <span className="text-slate-500">*Clique na moeda para fixar</span>
                  </div>
                </div>

                {/* 5. Calibração Heurística de Alvos Ativa */}
                {radarData?.selected?.targetRecalibration?.isRecalibrated && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2 text-left">
                    <Sparkles className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                    <div className="text-[11px] text-amber-200">
                      <strong className="text-amber-300 font-semibold block">
                        🎯 Recalibração Heurística de Alvos Ativa
                      </strong>
                      <span className="text-slate-300">
                        {radarData.selected.targetRecalibration.reason}
                      </span>
                    </div>
                  </div>
                )}

                {/* 6. Raciocínio da IA & Order Flow L2 em Tempo Real */}
                {radarData?.selected?.aiThoughtStream && renderThoughtStreamCard(radarData.selected.aiThoughtStream, isThoughtStreamOpen, setIsThoughtStreamOpen)}
                {radarData?.selected?.orderFlowMetrics && renderOrderFlowCard(radarData.selected.orderFlowMetrics, isOrderFlowOpen, setIsOrderFlowOpen)}

                {/* Alerta Amigável se houver Erro de Saldo Spot */}
                {balanceError && (
                  <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-500/40 space-y-2.5 text-left animate-in fade-in duration-300">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                      <div className="text-xs text-amber-200">
                        <strong className="text-white block mb-0.5 font-bold">Saldo Insuficiente na Carteira Spot da Binance</strong>
                        {balanceError}
                      </div>
                    </div>
                    <div className="pt-2 border-t border-amber-500/20 flex items-center justify-between flex-wrap gap-2">
                      <Button
                        size="sm"
                        type="button"
                        onClick={() => {
                          setBalanceError(null);
                          setOperationMode("paper");
                          handleStartOperation("paper");
                        }}
                        className="h-8 text-xs bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black font-bold rounded-lg cursor-pointer shadow-[0_0_12px_rgba(6,182,212,0.3)]"
                      >
                        <Zap className="w-3.5 h-3.5 mr-1 fill-current" />
                        Executar em Modo Simulado (Paper) Agora
                      </Button>
                      <button
                        type="button"
                        onClick={() => setBalanceError(null)}
                        className="text-[11px] text-slate-400 hover:text-white transition-colors cursor-pointer"
                      >
                        Dispensar
                      </button>
                    </div>
                  </div>
                )}

                {/* Indicador Inequívoco de Modo (REAL vs SIMULADO) */}
                {(() => {
                  const modeConfig = getDirectAiTradeModeConfig(operationMode, amount);
                  return (
                    <div className={cn("p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-all text-xs font-medium", modeConfig.colorClass)}>
                      <div className="flex items-center gap-2 min-w-0">
                        {modeConfig.isReal ? (
                          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                        ) : (
                          <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
                        )}
                        <span className="truncate">{modeConfig.warningText}</span>
                      </div>
                      <Badge variant="outline" className={cn("text-[10px] font-mono shrink-0 uppercase px-2 py-0.5", modeConfig.badgeClass)}>
                        {modeConfig.badgeLabel}
                      </Badge>
                    </div>
                  );
                })()}

                {/* Botão de Disparo */}
                {(() => {
                  const modeConfig = getDirectAiTradeModeConfig(operationMode, amount);
                  return (
                    <Button
                      onClick={() => {
                        if (modeConfig.requiresConfirmation) {
                          setShowLiveConfirmModal(true);
                        } else {
                          handleStartOperation();
                        }
                      }}
                      disabled={amount < 11}
                      className={cn(
                        "w-full h-11 text-sm tracking-wide rounded-xl transition-all cursor-pointer font-extrabold flex items-center justify-center",
                        modeConfig.buttonClass
                      )}
                    >
                      {modeConfig.isReal ? (
                        <ShieldAlert className="w-4 h-4 mr-2 fill-current text-white shrink-0" />
                      ) : (
                        <Zap className="w-4 h-4 mr-2 fill-current shrink-0" />
                      )}
                      {modeConfig.buttonText}
                    </Button>
                  );
                })()}
              </motion.div>
            )}


    </>
  );
}
