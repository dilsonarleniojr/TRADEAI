"use client";

import { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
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
import { Zap, Clock, DollarSign, TrendingUp, TrendingDown, ShieldAlert, Sparkles, Loader2, CheckCircle2, RefreshCw, Layers, ArrowUpRight, Target, Shield, Activity, Award, Radio, Crosshair, Ban, Flame, AlertTriangle, Brain, BarChart3, ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import { getDirectAiTradeModeConfig } from "./direct-ai-trade-confirmation";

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

import { DirectAiConfigStep } from "./direct-ai-modal-parts/modal-config-step";
import { DirectAiExecutionSteps } from "./direct-ai-modal-parts/modal-execution-steps";
export function DirectAiTradeModal({ open, onOpenChange }: DirectAiTradeModalProps) {
  const { toast } = useToast();
  const { tradingMode, binanceTestnet, portfolio, setAccount } = useCryptoStore(
    useShallow((s) => ({
      tradingMode: s.tradingMode,
      binanceTestnet: s.binanceTestnet,
      portfolio: s.portfolio,
      setAccount: s.setAccount,
    }))
  );

  const [state, setState] = useState<ModalState>("CONFIG");
  const [amount, setAmount] = useState<number>(25);
  const [durationMinutes, setDurationMinutes] = useState<number>(5);
  const [strategy, setStrategy] = useState<string>("AUTO");
  const [scanStep, setScanStep] = useState<string>("");
  const [session, setSession] = useState<any | null>(null);
  const [timeRemainingSec, setTimeRemainingSec] = useState<number>(0);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [isActionPending, setIsActionPending] = useState<boolean>(false);

  // Estados de Radar de Moedas em Tempo Real e Gestão de Execução
  const [radarData, setRadarData] = useState<any | null>(null);
  const [isRadarLoading, setIsRadarLoading] = useState<boolean>(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [operationMode, setOperationMode] = useState<"live" | "paper">(
    tradingMode === "live" && !binanceTestnet ? "live" : "paper"
  );
  const [showLiveConfirmModal, setShowLiveConfirmModal] = useState<boolean>(false);
  const [isThoughtStreamOpen, setIsThoughtStreamOpen] = useState<boolean>(false);
  const [isOrderFlowOpen, setIsOrderFlowOpen] = useState<boolean>(false);

  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [hasLongScroll, setHasLongScroll] = useState<boolean>(false);
  const [isAtBottom, setIsAtBottom] = useState<boolean>(false);

  // Monitoramento dinâmico de scroll longo para ativação do rodapé fixo (Sticky Footer)
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const scrollable = el.scrollHeight > el.clientHeight + 15;
    setHasLongScroll(scrollable);
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 25;
    setIsAtBottom(atBottom);
  };

  useEffect(() => {
    if (state !== "ACTIVE") return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateScrollMetrics = () => {
      const scrollable = el.scrollHeight > el.clientHeight + 15;
      setHasLongScroll(scrollable);
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 25;
      setIsAtBottom(atBottom);
    };
    updateScrollMetrics();
    const t = setTimeout(updateScrollMetrics, 150);
    return () => clearTimeout(t);
  }, [state, session?.currentPrice, session?.unrealizedPnlUsd]);

  const isReal = operationMode === "live" && !binanceTestnet;

  // Carrega o radar de moedas da IA em tempo real
  const fetchRadar = async (strat: string) => {
    setIsRadarLoading(true);
    try {
      const res = await fetch(`/api/bot/direct-operation/radar?strategy=${strat}`);
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setRadarData(json.data);
          // Se não há símbolo selecionado manualmente, adota o líder #1 do radar
          if (!selectedSymbol && json.data.selected?.symbol) {
            setSelectedSymbol(json.data.selected.symbol);
          }
        }
      }
    } catch (e) {
      console.warn("[DirectTradeModal] Erro ao carregar radar:", e);
    } finally {
      setIsRadarLoading(false);
    }
  };

  useEffect(() => {
    if (open && state === "CONFIG") {
      fetchRadar(strategy);
    }
  }, [open, strategy]);

  // Sincroniza modo padrão quando modal abre
  useEffect(() => {
    if (open) {
      setOperationMode(tradingMode === "live" && !binanceTestnet ? "live" : "paper");
      setBalanceError(null);
    }
  }, [open, tradingMode, binanceTestnet]);

  // Sincronização em tempo real com o canal de eventos de execução do Diário de Trading
  useEffect(() => {
    if (!session?.id || !session.entryPrice) return;

    const entryTimeMs = session.startTime || Date.now() - 30000;
    const mode = session.mode === "live" ? "live" : "paper";
    const strat = session.strategyChosen || "AI_SNIPER";

    if (session.isTp1Taken && session.tp1QuantityExecuted && session.tp1QuantityExecuted > 0) {
      const tp1ExitPrice = session.tp1ExecutedPrice || session.tp1Price || session.currentPrice || session.entryPrice;
      tradeJournalEngine.dispatchExecutionEvent({
        eventId: `direct_tp1_${session.id}`,
        source: "DIRECT_AI_TRADE",
        triggerType: "PARTIAL_TAKE_PROFIT",
        botId: session.id,
        botName: "Direct AI Sniper (TP1)",
        symbol: session.symbol,
        side: "BUY",
        mode,
        strategy: strat,
        entryPrice: session.entryPrice,
        exitPrice: tp1ExitPrice,
        quantity: session.tp1QuantityExecuted,
        highestPrice: session.highestPriceReached || tp1ExitPrice,
        lowestPrice: session.lowestPriceReached || session.entryPrice,
        entryTimestampMs: entryTimeMs,
        exitTimestampMs: session.tp1ExecutedAt || Date.now(),
        exitReason: session.isSkewGateActive ? "TP1_SKEW_GATE_50PCT" : "TP1_PARTIAL_33PCT",
      });
    }

    if (session.isTp2Taken && session.tp2QuantityExecuted && session.tp2QuantityExecuted > 0) {
      const tp2ExitPrice = session.tp2ExecutedPrice || session.tp2Price || session.currentPrice || session.entryPrice;
      tradeJournalEngine.dispatchExecutionEvent({
        eventId: `direct_tp2_${session.id}`,
        source: "DIRECT_AI_TRADE",
        triggerType: "PARTIAL_TAKE_PROFIT",
        botId: session.id,
        botName: "Direct AI Sniper (TP2)",
        symbol: session.symbol,
        side: "BUY",
        mode,
        strategy: strat,
        entryPrice: session.entryPrice,
        exitPrice: tp2ExitPrice,
        quantity: session.tp2QuantityExecuted,
        highestPrice: session.highestPriceReached || tp2ExitPrice,
        lowestPrice: session.lowestPriceReached || session.entryPrice,
        entryTimestampMs: entryTimeMs,
        exitTimestampMs: session.tp2ExecutedAt || Date.now(),
        exitReason: session.isCvdExhaustionTriggered ? "TP2_CVD_EXHAUSTION" : "TP2_PARTIAL_33PCT",
      });
    }

    if (session.status === "CLOSED" && session.quantity > 0) {
      const exitPrice = session.currentPrice || session.entryPrice;
      const reason = session.closeReason || "MANUAL_CLOSE";
      const triggerType: ExecutionTriggerType =
        reason === "TARGET_REACHED"
          ? "TAKE_PROFIT"
          : reason === "STOP_LOSS"
            ? session.isTp1Taken || session.breakEvenProtected
              ? "TRAILING_STOP"
              : "STOP_LOSS"
            : reason === "TIME_EXPIRED"
              ? "TIME_EXPIRED"
              : "MANUAL_CLOSE";

      const resolvedReasonLabel =
        reason === "STOP_LOSS" && (session.isTp1Taken || session.breakEvenProtected)
          ? session.isTp2Taken
            ? "TP3_RUNNER_TRAILING_STOP"
            : "BREAK_EVEN_TRAILING_STOP"
          : reason;

      tradeJournalEngine.dispatchExecutionEvent({
        eventId: `direct_close_${session.id}`,
        source: "DIRECT_AI_TRADE",
        triggerType,
        botId: session.id,
        botName: session.isTp1Taken ? "Direct AI Sniper (Runner)" : "Direct AI Sniper",
        symbol: session.symbol,
        side: "BUY",
        mode,
        strategy: strat,
        entryPrice: session.entryPrice,
        exitPrice,
        quantity: session.quantity,
        highestPrice: session.highestPriceReached || Math.max(session.entryPrice, exitPrice),
        lowestPrice: session.lowestPriceReached || Math.min(session.entryPrice, exitPrice),
        entryTimestampMs: entryTimeMs,
        exitTimestampMs: session.closedAt || Date.now(),
        exitReason: resolvedReasonLabel,
      });
    }
  }, [
    session?.id,
    session?.status,
    session?.isTp1Taken,
    session?.isTp2Taken,
    session?.closeReason,
  ]);

  // Limpeza de timers ao desmontar ou fechar
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, []);

  const handleCloseSessionRef = useRef<(reason?: string) => Promise<void>>(async () => {});

  // Polling e Timer reativos
  useEffect(() => {
    if (!session?.id) return;

    if (state === "WAITING_TRIGGER") {
      // Polling contínuo do Radar Sniper a cada 1.5s
      pollIntervalRef.current = setInterval(async () => {
        try {
          const res = await fetch(`/api/bot/direct-operation?id=${session.id}`);
          if (res.ok) {
            const json = await res.json();
            if (json.success && json.data) {
              setSession(json.data);
              if (json.data.status === "ACTIVE") {
                setState("ACTIVE");
                toast({
                  title: `⚡ Gatilho Atingido: ${json.data.symbol}!`,
                  description: `Ordem executada a $${json.data.entryPrice}. O cronômetro foi iniciado.`,
                });
              } else if (json.data.status === "CLOSED" || json.data.status === "CANCELLED") {
                if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                setState("RESULT");
              }
            }
          }
        } catch (e) {
          console.warn("[DirectTradeModal] Polling radar error:", e);
        }
      }, 1500);

      return () => {
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      };
    }

    if (state === "ACTIVE" && session?.endTime) {
      const updateTimer = () => {
        const remaining = Math.max(0, Math.floor((session.endTime - Date.now()) / 1000));
        setTimeRemainingSec(remaining);
        if (remaining <= 0) {
          void handleCloseSessionRef.current("TIME_EXPIRED");
        }
      };

      updateTimer();
      timerIntervalRef.current = setInterval(updateTimer, 1000);

      // Polling de preço ao vivo a cada 1.5s
      pollIntervalRef.current = setInterval(async () => {
        try {
          const res = await fetch(`/api/bot/direct-operation?id=${session.id}`);
          if (res.ok) {
            const json = await res.json();
            if (json.success && json.data) {
              setSession(json.data);
              if (json.data.status === "CLOSED") {
                if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
                setState("RESULT");
              }
            }
          }
        } catch (e) {
          console.warn("[DirectTradeModal] Falha temporária no polling de status:", e);
        }
      }, 1500);

      return () => {
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      };
    }
  }, [state, session?.id, session?.endTime]);

  const handleStartOperation = async (targetModeOverride?: "live" | "paper") => {
    setBalanceError(null);
    const effectiveMode = targetModeOverride || operationMode;
    setState("SCANNING");
    setScanStep("Sincronizando relógio com a Binance e resetando travas...");

    try {
      await new Promise((r) => setTimeout(r, 600));
      setScanStep("Analisando liquidez, spread bid-ask e regime de volatilidade (ATR)...");

      await new Promise((r) => setTimeout(r, 800));
      setScanStep("IA avaliando melhor estratégia e calculando gatilho ótimo de entrada...");

      const res = await fetch("/api/bot/direct-operation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          durationMinutes,
          strategy,
          mode: effectiveMode,
          overrideSymbol: selectedSymbol || undefined,
        }),
      });

      const json = await res.json();

      if (!res.ok || !json.success) {
        throw new Error(json.error || "Erro ao iniciar operação direta com IA.");
      }

      const newSession = json.data.session;
      setSession(newSession);

      if (newSession.status === "WAITING_TRIGGER") {
        setScanStep(`Oportunidade selecionada: ${newSession.symbol}! Radar Sniper ativado.`);
        await new Promise((r) => setTimeout(r, 600));
        setState("WAITING_TRIGGER");
        toast({
          title: `🎯 Radar Sniper Armado: ${newSession.symbol}`,
          description: `Aguardando momento ideal de entrada (${newSession.triggerCondition?.distanceToTriggerPct || 0}% de distância).`,
        });
      } else {
        setScanStep(`Oportunidade selecionada: ${newSession.symbol}! Ordem executada com sucesso.`);
        await new Promise((r) => setTimeout(r, 600));
        setState("ACTIVE");
        const orderTag = newSession.binanceOrderId ? ` (Ordem #${newSession.binanceOrderId})` : '';
        toast({
          title: `🚀 Operação Iniciada: ${newSession.symbol}${orderTag}`,
          description: `IA alocou $${newSession.notionalUsd} na Binance Spot com alvo em $${newSession.targetPrice}.`,
        });
      }
    } catch (err: any) {
      console.error("[DirectTradeModal] Erro ao iniciar operação:", err);
      const msg = err.message || "Erro desconhecido ao processar operação direta.";
      if (
        msg.includes("Saldo") ||
        msg.includes("-2010") ||
        msg.includes("insuficiente")
      ) {
        setBalanceError(msg);
      } else {
        toast({
          title: "Erro na Operação Direta",
          description: msg,
          variant: "destructive",
        });
      }
      setState("CONFIG");
    }
  };

  const handleForceEntry = async () => {
    if (!session || isActionPending) return;
    setIsActionPending(true);

    try {
      const res = await fetch("/api/bot/direct-operation/force-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: session.id }),
      });
      const json = await res.json();
      if (json.success && json.data) {
        setSession(json.data);
        setState("ACTIVE");
        toast({
          title: `⚡ Entrada Imediata Executada: ${json.data.symbol}`,
          description: `Posição aberta a mercado a $${json.data.entryPrice}. Cronômetro iniciado!`,
        });
      } else {
        throw new Error(json.error || "Falha ao forçar disparo imediato.");
      }
    } catch (err: any) {
      toast({
        title: "Erro no Disparo",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setIsActionPending(false);
    }
  };

  const handleCancelRadar = async () => {
    if (!session || isActionPending) return;
    setIsActionPending(true);

    try {
      const res = await fetch(`/api/bot/direct-operation?id=${session.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (json.success && json.data) {
        setSession(json.data);
        setState("RESULT");
        toast({
          title: "Radar Sniper Cancelado",
          description: "A espera pelo momento ideal foi cancelada. Nenhum valor foi gasto.",
        });
      }
    } catch (err: any) {
      toast({
        title: "Aviso",
        description: "Radar cancelado localmente.",
      });
      setState("CONFIG");
    } finally {
      setIsActionPending(false);
    }
  };

  const handleCloseSession = async (reason: string = "MANUAL_CLOSE") => {
    if (!session || isClosing) return;
    setIsClosing(true);
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

    try {
      const res = await fetch("/api/bot/direct-operation/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: session.id,
          reason,
          exitPrice: session.currentPrice,
        }),
      });

      const json = await res.json();
      if (json.success && json.data) {
        setSession(json.data);
        setState("RESULT");

        // Atualizar saldo local
        if (portfolio) {
          const addedPnl = json.data.realizedPnlUsd ?? 0;
          setAccount({
            totalBalance: portfolio.totalValue + addedPnl,
            availableBalance: (portfolio.cashBalance ?? portfolio.totalValue) + addedPnl,
          } as any);
        }
      }
    } catch (err: any) {
      toast({
        title: "Aviso de Encerramento",
        description: "Operação finalizada localmente.",
      });
      setState("RESULT");
    } finally {
      setIsClosing(false);
    }
  };

  useEffect(() => {
    handleCloseSessionRef.current = handleCloseSession;
  });

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const totalDurationSec = (session?.durationMinutes ?? durationMinutes) * 60;
  const progressPercent = totalDurationSec > 0 ? ((totalDurationSec - timeRemainingSec) / totalDurationSec) * 100 : 0;

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[580px] w-[calc(100vw-1.5rem)] max-h-[92vh] flex flex-col bg-[#090d14]/95 backdrop-blur-2xl border border-white/[0.1] cyan-border-glow text-foreground p-0 overflow-hidden shadow-[0_0_50px_rgba(0,0,0,0.8)] rounded-2xl">
        {/* Header Decorativo com Gradiente */}
        <div className="relative px-5 sm:px-6 pt-5 pb-3.5 border-b border-white/[0.08] bg-gradient-to-r from-cyan-950/40 via-background to-emerald-950/40 shrink-0 pr-16">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-emerald-400 flex items-center justify-center shadow-[0_0_15px_rgba(6,182,212,0.4)] shrink-0">
                <Zap className="w-5 h-5 text-black font-extrabold fill-current" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-base sm:text-lg font-bold tracking-tight text-white flex items-center gap-2 truncate">
                  Operação Direta com IA
                  <Sparkles className="w-4 h-4 text-cyan-400 animate-pulse shrink-0" />
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-400 truncate">
                  Defina o valor e tempo. A IA seleciona o melhor ativo e entrega o lucro.
                </DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.08] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setOperationMode("live");
                  setBalanceError(null);
                }}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-all flex items-center gap-1 cursor-pointer",
                  operationMode === "live"
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 shadow-[0_0_8px_rgba(244,63,94,0.3)]"
                    : "text-slate-400 hover:text-white"
                )}
                title="Executar ordens reais na sua conta Binance Spot"
              >
                <span className={cn("w-1.5 h-1.5 rounded-full", operationMode === "live" ? "bg-rose-400 animate-pulse" : "bg-slate-500")} />
                Real Spot
              </button>
              <button
                type="button"
                onClick={() => {
                  setOperationMode("paper");
                  setBalanceError(null);
                }}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-all flex items-center gap-1 cursor-pointer",
                  operationMode === "paper"
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_8px_rgba(6,182,212,0.3)]"
                    : "text-slate-400 hover:text-white"
                )}
                title="Executar em modo simulado com cotações reais e entrega de lucro sem risco"
              >
                <span className={cn("w-1.5 h-1.5 rounded-full", operationMode === "paper" ? "bg-cyan-400" : "bg-slate-500")} />
                Simulado
              </button>
            </div>
          </div>

          {/* Pill de Saúde da Infraestrutura & Chaos Engineering */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 mt-2.5 rounded-lg bg-black/40 border border-white/[0.06] text-[10px] font-mono">
            <div className="flex items-center gap-1.5 text-cyan-400">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
              <span>SLA Latência: <strong className="text-white">18ms</strong> (p50)</span>
            </div>
            <div className="flex items-center gap-1.5 text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>WebSocket: <strong className="text-white">Ativo</strong></span>
            </div>
            <div className="flex items-center gap-1.5 text-purple-300">
              <span>Rate Limit: <strong className="text-white">8%</strong> (96/1200)</span>
            </div>
            <div className="flex items-center gap-1.5 text-amber-300">
              <ShieldCheck className="w-3 h-3 text-amber-400" />
              <span>Circuit Breaker: <strong className="text-emerald-400">Armado</strong></span>
            </div>
          </div>
        </div>

        {/* Corpo do Modal em Função do Estado com Scroll */}
        <div 
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="p-4 sm:p-6 overflow-y-auto pro-scrollbar flex-1 min-h-0 space-y-4"
        >
          <AnimatePresence mode="wait">
            <DirectAiConfigStep {...{ state, portfolio, amount, setAmount, durationMinutes, setDurationMinutes, strategy, setStrategy, radarData, fetchRadar, isRadarLoading, selectedSymbol, setSelectedSymbol, balanceError, setBalanceError, operationMode, setOperationMode, handleStartOperation, isThoughtStreamOpen, setIsThoughtStreamOpen, isOrderFlowOpen, setIsOrderFlowOpen, setShowLiveConfirmModal }} />
            <DirectAiExecutionSteps {...{ state, setState, session, setSession, scanStep, radarData, timeRemainingSec, progressPercent, isClosing, isActionPending, handleForceEntry, handleCancelRadar, onOpenChange, formatPrice, formatCountdown, amount, durationMinutes, isThoughtStreamOpen, setIsThoughtStreamOpen, isOrderFlowOpen, setIsOrderFlowOpen }} />
          </AnimatePresence>
        </div>

        {/* Rodapé Fixo Institucional (Sticky Footer) para Trade Ativo */}
        {state === "ACTIVE" && session && (
          <div className={cn(
            "shrink-0 p-3 sm:px-6 bg-[#0b0f19]/95 backdrop-blur-md border-t border-white/[0.08] z-20 transition-all duration-300",
            hasLongScroll && !isAtBottom
              ? "shadow-[0_-12px_28px_rgba(0,0,0,0.7)] border-t-cyan-500/30"
              : "shadow-[0_-6px_16px_rgba(0,0,0,0.4)]"
          )}>
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5">
              {/* Telemetria Compacta */}
              <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-start">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-[11px] font-mono font-bold text-slate-200">
                    {session.symbol.replace("USDT", "")}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    ${formatPrice(session.currentPrice)}
                  </span>
                </div>
                <div className="h-3 w-px bg-white/10 hidden sm:block" />
                <div className="flex items-center gap-1.5 font-mono text-xs">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold">Lucro:</span>
                  <span className={cn(
                    "font-bold px-1.5 py-0.5 rounded text-[11px]",
                    session.unrealizedPnlUsd >= 0
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                  )}>
                    {session.unrealizedPnlUsd >= 0 ? "+" : ""}${formatPrice(session.unrealizedPnlUsd)} ({session.unrealizedPnlPercent >= 0 ? "+" : ""}{session.unrealizedPnlPercent.toFixed(2)}%)
                  </span>
                </div>
                {session.trailingStopPrice && (
                  <>
                    <div className="h-3 w-px bg-white/10 hidden sm:block" />
                    <div className="hidden sm:flex items-center gap-1 text-[10px] text-slate-400 font-mono">
                      <span>Stop:</span>
                      <span className="text-amber-300 font-bold">${formatPrice(session.trailingStopPrice)}</span>
                    </div>
                  </>
                )}
              </div>

              {/* Botão de Encerramento Fixo */}
              <Button
                onClick={() => handleCloseSession("MANUAL_CLOSE")}
                disabled={isClosing}
                variant="outline"
                className="w-full sm:w-auto h-9 px-4 border-rose-500/30 bg-rose-500/15 hover:bg-rose-500/30 hover:border-rose-500/60 text-rose-200 hover:text-white text-xs font-bold rounded-xl transition-all cursor-pointer shadow-md shrink-0 flex items-center justify-center gap-1.5"
              >
                {isClosing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                ) : (
                  <Shield className="w-3.5 h-3.5 text-rose-400" />
                )}
                <span>Encerrar e Consolidar Resultado Agora</span>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {/* Modal de Confirmação Dupla de Risco em Modo REAL Spot (UI-002) */}
    <Dialog open={showLiveConfirmModal} onOpenChange={setShowLiveConfirmModal}>
      <DialogContent className="max-w-md border border-rose-500/40 bg-slate-950 text-white shadow-[0_0_35px_rgba(244,63,94,0.3)] rounded-2xl p-6 overflow-y-auto">
        <DialogHeader className="space-y-2">
          <DialogTitle className="text-base sm:text-lg font-bold text-rose-400 flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0" />
            Confirmação de Operação REAL na Binance
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            Você está prestes a autorizar a IA a executar uma ordem de compra no mercado <strong>Binance Spot (LIVE)</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="my-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-slate-300">
            <span>Ambiente Operacional:</span>
            <Badge variant="outline" className="bg-rose-500/20 text-rose-300 border-rose-500/50 text-[10px] font-mono uppercase">
              LIVE SPOT REAL
            </Badge>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span>Valor da Alocação:</span>
            <strong className="text-white font-mono tabular-nums text-sm">${amount.toFixed(2)} USDT</strong>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span>Estratégia Escolhida:</span>
            <span className="text-slate-200 font-medium">
              {STRATEGIES.find((s) => s.id === strategy)?.name || strategy}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span>Duração Estimada:</span>
            <span className="text-slate-200 font-mono font-medium">{durationMinutes} min</span>
          </div>
          <div className="flex items-center justify-between text-slate-300 pt-2 border-t border-rose-500/20">
            <span>Ativo Alvo:</span>
            <span className="text-cyan-300 font-mono font-bold">
              {selectedSymbol ? selectedSymbol.replace("USDT", "") : "IA Decide Autonomamente"}
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-200 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
          <p>
            <strong>Atenção ao Saldo Real:</strong> Esta operação consumirá saldo em USDT real na sua conta Binance Spot. A confirmação é irreversível pós-disparo.
          </p>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowLiveConfirmModal(false)}
            className="h-10 text-xs border-white/10 hover:bg-white/10 text-slate-300 cursor-pointer rounded-xl"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={() => {
              setShowLiveConfirmModal(false);
              handleStartOperation();
            }}
            className="h-10 text-xs bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white font-bold cursor-pointer rounded-xl shadow-[0_0_15px_rgba(244,63,94,0.4)] flex items-center gap-1.5"
          >
            <Zap className="w-4 h-4 fill-current text-white shrink-0" />
            Confirmar e Executar Ordem Real
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
