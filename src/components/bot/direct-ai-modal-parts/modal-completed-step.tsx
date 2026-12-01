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

export function DirectAiCompletedStep(props: any) {
  const { state, setState, session, setSession, scanStep, radarData, timeRemainingSec, progressPercent, isClosing, isActionPending, handleForceEntry, handleCancelRadar, onOpenChange, formatPrice, formatCountdown, amount, durationMinutes, isThoughtStreamOpen, setIsThoughtStreamOpen, isOrderFlowOpen, setIsOrderFlowOpen } = props;
  return (
    <>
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
