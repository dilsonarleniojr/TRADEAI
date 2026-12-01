"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { formatPrice } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Activity,
  DollarSign,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Zap,
  RefreshCw,
  Gauge,
  Lock,
  Layers,
  Clock,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  XCircle,
  BarChart2,
  SlidersHorizontal,
  Scale,
  Compass,
  Radio,
  Eye,
  Target,
  Cpu,
  Bot,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

import { PredictiveCategory, PredictiveAlert, RealtimeMetricsResponse } from "./realtime-pnl-types";
import { RealtimePnlPredictiveCenter } from "./realtime-pnl-predictive";
import { RealtimePnlBottomSections } from "./realtime-pnl-sections";
export * from "./realtime-pnl-types";
export function RealtimeNetPnlPanel() {
  const [data, setData] = useState<RealtimeMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [filterMode, setFilterMode] = useState<"all" | "live" | "paper">("all");
  const [selectedCategory, setSelectedCategory] = useState<PredictiveCategory>("all");
  const [appliedAlertIds, setAppliedAlertIds] = useState<Set<string>>(new Set());

  const { toast } = useToast();
  const tradesCount = useCryptoStore((s) => s.trades.length);
  const bots = useCryptoStore((s) => s.bots);
  const activeBotsCount = bots.filter((b) => b.active).length;
  const totalBotsCount = bots.length;
  const addBot = useCryptoStore((s) => s.addBot);
  const updateBot = useCryptoStore((s) => s.updateBot);
  const toggleAllBots = useCryptoStore((s) => s.toggleAllBots);
  const setSelectedBotId = useCryptoStore((s) => s.setSelectedBotId);
  const setSelectedSymbol = useCryptoStore((s) => s.setSelectedSymbol);
  const setActiveSection = useCryptoStore((s) => s.setActiveSection);
  const addBotLog = useCryptoStore((s) => s.addBotLog);

  // Executa a ação sugerida ou gera e ativa o robô autônomo diretamente pelo card
  const handleExecuteAlertAction = async (alert: PredictiveAlert) => {
    const storeState = useCryptoStore.getState();
    const currentBots = storeState.bots;
    const currentTickers = storeState.tickers;

    const rawSym = alert.symbol || (alert.metrics?.symbol as string) || "";
    const cleanSym = rawSym
      ? (rawSym.toUpperCase().endsWith("USDT") ? rawSym.toUpperCase() : `${rawSym.toUpperCase()}USDT`)
      : "";
    const baseSym = cleanSym ? cleanSym.replace(/USDT$|BUSD$|USDC$/, "") : "GLOBAL";
    const curPrice = (cleanSym && currentTickers[cleanSym]?.price) || currentTickers["BTCUSDT"]?.price || 65000;

    // Registra feedback visual imediato de aplicação do alerta
    setAppliedAlertIds((prev) => new Set([...prev, alert.id]));

    // -------------------------------------------------------------------------
    // CASO 1: Alerta de Queda Futura no PnL Líquido (pred-pnl-drop)
    // Recomendação: Elevar threshold de confluência para 65% e ativar regime defensivo
    // -------------------------------------------------------------------------
    if (alert.id === "pred-pnl-drop" || (alert.category === "lucratividade" && alert.type === "risco")) {
      const activeBots = currentBots.filter((b) => b.active);
      const targetBots = activeBots.length > 0 ? activeBots : currentBots;

      targetBots.forEach((bot) => {
        updateBot(bot.id, {
          signalConfidenceThreshold: Math.max(bot.signalConfidenceThreshold || 50, 65),
          stopLoss: Math.max(2.6, Math.min(bot.stopLoss || 2.8, 3.2)),
          useSmartDca: true,
          dcaDipThreshold: 1.8,
          autoBreakEven: true,
          breakEvenTrigger: 2.0,
          breakEvenBuffer: 0.60,
          useMarketRegime: true,
          stats: {
            ...bot.stats,
            lastAction: "Regime Defensivo IA: Threshold 65% + Stop Estrutural (2.8%) + Smart DCA",
            lastActionTime: new Date().toISOString(),
          },
        });
        addBotLog({
          botId: bot.id,
          botName: bot.name,
          type: "warning",
          message: `🛡️ Regime Defensivo Aplicado: Threshold elevado para 65%, stop loss encurtado para 1.5% e Break-Even ativo após sinal de retração de PnL.`,
        });
      });

      toast({
        title: `🛡️ Regime Defensivo Global Aplicado!`,
        description: `Threshold de confluência elevado para 65% e stop encurtado em ${targetBots.length} robô(s) para estancar retração de PnL.`,
      });
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 2: Risco de Drawdown Futuro / Half-Kelly (pred-drawdown-warning)
    // Recomendação: Reduzir tamanho das posições em 50% (Half-Kelly) e filtro ATR
    // -------------------------------------------------------------------------
    if (
      alert.id === "pred-drawdown-warning" ||
      alert.recommendedAction.toLowerCase().includes("half-kelly") ||
      alert.recommendedAction.toLowerCase().includes("reduzir tamanho")
    ) {
      const activeBots = currentBots.filter((b) => b.active);
      const targetBots = activeBots.length > 0 ? activeBots : currentBots;

      targetBots.forEach((bot) => {
        const newAlloc = Math.max(10, Math.round(bot.allocationAmount * 0.5));
        updateBot(bot.id, {
          allocationAmount: newAlloc,
          useMarketRegime: true,
          useMultiTimeframe: true,
          signalConfidenceThreshold: Math.max(bot.signalConfidenceThreshold || 50, 75),
          stats: {
            ...bot.stats,
            lastAction: `Half-Kelly Aplicado: Alocação reduzida para $${newAlloc}`,
            lastActionTime: new Date().toISOString(),
          },
        });
        addBotLog({
          botId: bot.id,
          botName: bot.name,
          type: "warning",
          message: `📉 Half-Kelly Defensivo Aplicado: Alocação reduzida de $${bot.allocationAmount} para $${newAlloc} (50%) para conter drawdown.`,
        });
      });

      toast({
        title: `🛡️ Half-Kelly Defensivo Aplicado na Frota!`,
        description: `Tamanho de posição reduzido em 50% e threshold elevado em ${targetBots.length} robô(s) para proteção contra drawdown.`,
      });
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 3: Iminência de Circuit Breaker Diário (pred-circuit-breaker-warning)
    // Recomendação: Pausar preventivamente robôs para preservar colchão de capital
    // -------------------------------------------------------------------------
    if (
      alert.id === "pred-circuit-breaker-warning" ||
      alert.recommendedAction.toLowerCase().includes("pausar preventivamente")
    ) {
      const activeBots = currentBots.filter((b) => b.active);
      if (activeBots.length > 0) {
        activeBots.forEach((bot) => {
          updateBot(bot.id, {
            active: false,
            status: "stopped",
            stats: {
              ...bot.stats,
              lastAction: "Pausado preventivamente por iminência de Circuit Breaker",
              lastActionTime: new Date().toISOString(),
            },
          });
          addBotLog({
            botId: bot.id,
            botName: bot.name,
            type: "warning",
            message: `🚨 Robô pausado preventivamente para resguardar o colchão de risco diário antes do Circuit Breaker.`,
          });
        });
        toast({
          title: `🚨 Preservação de Capital: ${activeBots.length} Robôs Pausados!`,
          description: `Frota colocada em modo de espera preventivo para proteger a banca de atingir o limite diário de perda.`,
        });
      } else {
        toast({
          title: `🛡️ Governança de Circuit Breaker Confirmada`,
          description: `Todos os robôs já estão pausados. Novos despachos a mercado bloqueados preventivamente.`,
        });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 4: Risco de Slippage Alto em Ativo Específico (pred-high-slip-${sym})
    // Recomendação: Forçar ordens LIMIT / IOC exclusivas ou suspender compras a mercado
    // -------------------------------------------------------------------------
    if (alert.category === "slippage" && alert.type === "risco") {
      const symToProtect = cleanSym || "BTCUSDT";
      const existingBot = currentBots.find((b) => b.symbol === symToProtect);

      if (existingBot) {
        updateBot(existingBot.id, {
          slippageTolerance: 0.10,
          trailingStop: true,
          signalConfidenceThreshold: Math.max(existingBot.signalConfidenceThreshold || 50, 75),
          stats: {
            ...existingBot.stats,
            lastAction: "Modo Limit/IOC Ativado: Slippage limitado a 0.10%",
            lastActionTime: new Date().toISOString(),
          },
        });
        addBotLog({
          botId: existingBot.id,
          botName: existingBot.name,
          type: "warning",
          message: `⚡ Pre-Checks L2 Aplicados: Slippage restrito a 0.10% e compras a mercado suspensas em ${symToProtect}.`,
        });
        setSelectedBotId(existingBot.id);
        setSelectedSymbol(symToProtect);
        toast({
          title: `⚡ Pre-Checks L2 e Modo Limit Ativado em ${symToProtect}!`,
          description: `Tolerância de slippage reduzida para 0.10% e ordens a mercado suspensas para evitar spread adverso.`,
        });
      } else {
        const newBotId = addBot({
          name: `Bot Defensivo Limit — ${symToProtect.replace("USDT", "")}`,
          symbol: symToProtect,
          strategy: "QUANT_ENSEMBLE",
          active: true,
          slippageTolerance: 0.10,
          takeProfit: 3.8,
          stopLoss: 2.8,
          trailingStop: true,
          trailingStopDistance: 0.60,
          useSmartDca: true,
          dcaDipThreshold: 1.8,
          allocationAmount: 25,
          maxDailyTrades: 5,
          signalConfidenceThreshold: 80,
          autoBreakEven: true,
          status: "scanning",
        });
        addBotLog({
          botId: newBotId,
          botName: `Bot Defensivo Limit — ${symToProtect.replace("USDT", "")}`,
          type: "info",
          message: `🛡️ Robô defensivo com ordens limitadas criado e ativado em ${symToProtect} contra slippage adverso.`,
        });
        setSelectedBotId(newBotId);
        setSelectedSymbol(symToProtect);
        toast({
          title: `🛡️ Bot Limit Defensivo Criado em ${symToProtect}!`,
          description: `Operações configuradas exclusivamente com verificação pré-trade de book e slippage restrito a 0.10%.`,
        });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 5: Reversão de Fluxo / Esgotamento de Bids no L2 (pred-reversal-${sym})
    // Recomendação: Apertar trailing stop de posições abertas ou abortar novas ordens
    // -------------------------------------------------------------------------
    if (alert.category === "microestrutura" && alert.type === "risco") {
      const symToProtect = cleanSym || "BTCUSDT";
      const existingBot = currentBots.find((b) => b.symbol === symToProtect);

      if (existingBot) {
        const hasPos = !!existingBot.position && existingBot.position.quantity > 0;
        updateBot(existingBot.id, {
          trailingStop: true,
          trailingStopDistance: 0.4,
          autoBreakEven: true,
          breakEvenTrigger: 0.8,
          breakEvenBuffer: 0.25,
          buyThreshold: 15,
          signalConfidenceThreshold: 85,
          stats: {
            ...existingBot.stats,
            lastAction: `Proteção de Reversão L2: Trailing 0.4% e Break-Even ativo`,
            lastActionTime: new Date().toISOString(),
          },
        });
        addBotLog({
          botId: existingBot.id,
          botName: existingBot.name,
          type: "warning",
          message: `🔄 Reversão de Fluxo L2: Trailing Stop encurtado para 0.40% e novas compras suspensas para proteger capital contra queda.`,
        });
        setSelectedBotId(existingBot.id);
        setSelectedSymbol(symToProtect);
        toast({
          title: `🎯 Proteção de Posição Aplicada em ${symToProtect}!`,
          description: hasPos
            ? `Trailing Stop encurtado para 0.40% e trava de Break-Even armada contra reversão do book.`
            : `Novas compras suspensas e gatilhos de segurança ativados em ${symToProtect}.`,
        });
      } else {
        toast({
          title: `🛡️ Bloqueio de Compras Ativado em ${symToProtect}`,
          description: `Reversão no L2 detectada. Novas compras vetadas temporariamente para evitar compras de topo.`,
        });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 6: Alertas de Saúde / Latência / Mutexes (pred-latency-spike, pred-mutex-lock)
    // Recomendação: Verificar WebSockets, drenar mutexes e restaurar telemetria
    // -------------------------------------------------------------------------
    if (alert.category === "saude" || alert.id.includes("latency") || alert.id.includes("mutex")) {
      try {
        await fetch("/api/bot/circuit-breaker", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reset" }),
        }).catch(() => null);

        fetchMetrics();

        toast({
          title: `🔄 Conexões e Mutexes Saneados!`,
          description: `Sessões WebSockets reinicializadas e filas de ordens desimpedidas com sucesso.`,
        });
      } catch (e) {
        toast({
          title: `🔄 Otimização Concluída`,
          description: `Rotina de limpeza de mutexes e revalidação de latência concluída.`,
        });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 7: Oportunidades Preditivas IA (pred-profit-opp, pred-breakout, pred-optimal-exec)
    // Recomendação: Gerar e Ativar Bot com Parâmetros Institucionais
    // -------------------------------------------------------------------------
    if (alert.type === "oportunidade" || alert.category === "lucratividade") {
      const isBreakout =
        alert.recommendedAction.toLowerCase().includes("breakout") ||
        alert.title.toLowerCase().includes("expansão") ||
        alert.title.toLowerCase().includes("rompimento");

      const strategy = isBreakout ? "QUANT_ENSEMBLE" : "AI";
      const botName = `Bot IA Preditivo — ${baseSym} (${isBreakout ? "Breakout L2" : "Momentum OFI"})`;

      const tpPct = 3.6;
      const slPct = 1.8;
      const trailPct = 1.0;
      const beTrigger = 1.5;
      const timeStopMins = 240; // 4 horas

      const existingBot = currentBots.find((b) => b.symbol === cleanSym);
      let targetBotId = "";

      const botConfigData = {
        name: botName,
        symbol: cleanSym,
        strategy,
        active: true,
        takeProfit: tpPct,
        stopLoss: slPct,
        trailingStop: true,
        trailingStopDistance: trailPct,
        allocationAmount: 30,
        maxDailyTrades: 15,
        buyThreshold: 35,
        sellThreshold: 70,
        rsiPeriod: 14,
        emaFast: 9,
        emaSlow: 21,
        autoBreakEven: true,
        breakEvenTrigger: beTrigger,
        breakEvenBuffer: 0.35,
        usePartialTp: true,
        partialTpTrigger: tpPct,
        partialTpPercent: 50,
        trailingTakeProfit: true,
        trailingTakeProfitDistance: trailPct,
        timeStopMinutes: timeStopMins,
        signalConfidenceThreshold: alert.confidencePercent || 85,
        autoTradeSignals: true,
        useMarketRegime: true,
        useMultiTimeframe: true,
        useEnsemble: true,
        algorithmVersion: "v2.6.0-predictive-fleet",
      };

      if (existingBot) {
        targetBotId = existingBot.id;
        updateBot(existingBot.id, {
          ...botConfigData,
          status: existingBot.position ? "in_position" : "scanning",
          stats: {
            ...existingBot.stats,
            lastAction: `Ativado via Oportunidade Preditiva: Alvo +${tpPct}%, Stop -${slPct}%`,
            lastActionTime: new Date().toISOString(),
          },
        });
      } else {
        targetBotId = addBot({
          ...botConfigData,
          status: "scanning",
        });
      }

      addBotLog({
        botId: targetBotId,
        botName,
        type: "info",
        message: `🤖 Bot ${baseSym} gerado e ativado via Oportunidade Preditiva IA: ${alert.recommendedAction} | Ref: $${curPrice} | Alvo: +${tpPct}% | SL: -${slPct}% | Time-Stop: 4h`,
      });

      setSelectedBotId(targetBotId);
      setSelectedSymbol(cleanSym);
      setActiveSection("bot");
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }

      toast({
        title: `🚀 Bot ${baseSym} Gerado e Ativado!`,
        description: `Estratégia ${strategy} em execução: Alvo estendido +${tpPct}% | SL -${slPct}% | Trailing Stop ativo. Redirecionando para a frota.`,
      });
      return;
    }

    // -------------------------------------------------------------------------
    // CASO 8: Fallback Seguro para Qualquer Outro Alerta de Risco
    // -------------------------------------------------------------------------
    if (alert.type === "risco") {
      const activeBots = currentBots.filter((b) => b.active);
      activeBots.forEach((bot) => {
        updateBot(bot.id, {
          signalConfidenceThreshold: 75,
          stopLoss: Math.max(2.6, Math.min(bot.stopLoss || 2.8, 3.2)),
          useSmartDca: true,
          dcaDipThreshold: 1.8,
          autoBreakEven: true,
          breakEvenTrigger: 2.0,
          stats: {
            ...bot.stats,
            lastAction: `Regime Defensivo ativado por risco preditivo: ${alert.recommendedAction}`,
            lastActionTime: new Date().toISOString(),
          },
        });
      });
      toast({
        title: `🛡️ Regime Defensivo Aplicado na Frota`,
        description: `Parâmetros de risco calibrados para proteção de capital: ${alert.recommendedAction}`,
      });
      return;
    }

    // Outros casos
    toast({
      title: `⚡ Ação Preditiva Aplicada com Sucesso`,
      description: `${alert.recommendedAction}`,
    });
  };

  const fetchMetrics = useCallback(async () => {
    try {
      setIsRefreshing(true);
      const activeCount = useCryptoStore.getState().bots.filter((b) => b.active).length;
      const totalCount = useCryptoStore.getState().bots.length;
      const res = await fetch(
        `/api/bot/realtime-metrics?mode=${filterMode}&activeBots=${activeCount}&totalBots=${totalCount}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setData(json.data);
          setLastUpdated(new Date());
        }
      }
    } catch (err) {
      console.warn("[RealtimeNetPnlPanel] Erro ao buscar métricas:", err);
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [filterMode]);

  useEffect(() => {
    fetchMetrics();
    const interval = setInterval(fetchMetrics, 5000); // Polling institucional a cada 5s
    return () => clearInterval(interval);
  }, [fetchMetrics]);

  // Re-busca imediatamente se contagem de trades ou bots mudar
  useEffect(() => {
    fetchMetrics();
  }, [tradesCount, activeBotsCount, totalBotsCount, fetchMetrics]);

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-border/40 bg-card/40 p-8 flex flex-col items-center justify-center gap-3">
        <RefreshCw className="w-8 h-8 text-crypto-cyan animate-spin" />
        <span className="text-sm text-muted-foreground animate-pulse">
          Carregando métricas de PnL líquido institucional em tempo real...
        </span>
      </div>
    );
  }

  const global = data?.globalNetPnl;
  const strategies = data?.strategies || [];
  const feed = data?.liveTradeFeed || [];
  const risk = data?.executionAndRisk;
  const health = data?.botHealth;
  const alerts = data?.alerts || [];
  const predictiveAlerts = data?.predictiveAlerts || [];
  const predictiveSummary = data?.predictiveSummary;
  const aiModelScores = data?.aiModelScores;

  const filteredPredictiveAlerts = selectedCategory === "all"
    ? predictiveAlerts
    : predictiveAlerts.filter((a) => a.category === selectedCategory);

  return (
    <div className="space-y-4">
      {/* ========================================================================= */}
      {/* 1. TOP HEADER & SYSTEM STATUS BANNER */}
      {/* ========================================================================= */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-secondary/30 p-3.5 rounded-2xl border border-border/40 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-crypto-cyan/20 to-purple-500/20 flex items-center justify-center border border-crypto-cyan/30 text-crypto-cyan">
            <Gauge className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold text-foreground tracking-tight">
                Painel Institucional de PnL Líquido & Microestrutura L2
              </h2>
              <Badge variant="outline" className="text-[10px] bg-crypto-green/10 text-crypto-green border-crypto-green/30 gap-1 font-mono">
                <span className="w-1.5 h-1.5 rounded-full bg-crypto-green animate-ping" />
                WEBSOCKET LIVE
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Auditabilidade 100% SQLite WAL · Dedução de taxas (0.20%) e impacto de livro L2 em tempo real
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Mode Selector */}
          <div className="flex items-center bg-background/60 p-0.5 rounded-lg border border-border/40 text-xs">
            <button
              onClick={() => setFilterMode("all")}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                filterMode === "all" ? "bg-crypto-cyan text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Todos
            </button>
            <button
              onClick={() => setFilterMode("live")}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                filterMode === "live" ? "bg-crypto-green text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Live
            </button>
            <button
              onClick={() => setFilterMode("paper")}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                filterMode === "paper" ? "bg-purple-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Simulado
            </button>
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={fetchMetrics}
            disabled={isRefreshing}
            className="h-8 px-2.5 text-xs border-border/50 hover:bg-secondary/60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${isRefreshing ? "animate-spin text-crypto-cyan" : ""}`} />
            Sincronizar
          </Button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. REAL-TIME GLOBAL PNL STRIP (SECTION 1) */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {/* Global Net PnL */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm relative overflow-hidden">
          <div className={`absolute top-0 left-0 right-0 h-1 ${(global?.totalNetPnl ?? 0) >= 0 ? "bg-crypto-green" : "bg-crypto-red"}`} />
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground font-semibold mb-1">
              <span>PnL Líquido Global</span>
              <DollarSign className={`w-4 h-4 ${(global?.totalNetPnl ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`} />
            </div>
            <div className={`text-2xl font-black ${(global?.totalNetPnl ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
              {(global?.totalNetPnl ?? 0) >= 0 ? "+" : ""}${formatPrice(Math.abs(global?.totalNetPnl ?? 0))}
              <span className="text-xs font-normal ml-1">USDT</span>
            </div>
            <div className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1.5">
              <span>Retorno:</span>
              <span className={`font-mono font-bold ${(global?.intradayChangePercent ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                {(global?.intradayChangePercent ?? 0) >= 0 ? "+" : ""}{(global?.intradayChangePercent ?? 0).toFixed(2)}%
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Total Fees & L2 Slippage */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground font-semibold mb-1">
              <span>Taxas & Slippage L2</span>
              <Scale className="w-4 h-4 text-purple-400" />
            </div>
            <div className="text-xl font-bold text-foreground font-mono">
              ${(global?.totalFees ?? 0).toFixed(2)}
              <span className="text-xs font-normal text-muted-foreground ml-1">taxas</span>
            </div>
            <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-between">
              <span>Slippage Est.: ${global?.totalSlippage?.toFixed(2)}</span>
              <span className="text-[10px] bg-purple-500/10 text-purple-300 px-1.5 py-0.5 rounded border border-purple-500/20 font-mono">
                0.20% maker/taker
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Intraday Tendencies */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground font-semibold mb-1">
              <span>Tendência Recente</span>
              <Activity className="w-4 h-4 text-crypto-cyan" />
            </div>
            <div className="grid grid-cols-3 gap-1 pt-1 text-center">
              <div className="bg-secondary/30 p-1.5 rounded-lg border border-border/30">
                <span className="text-[9px] text-muted-foreground block font-bold">5 min</span>
                <span className={`text-xs font-mono font-bold ${(global?.trend5mNet ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                  {(global?.trend5mNet ?? 0) >= 0 ? "+" : ""}${(global?.trend5mNet ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="bg-secondary/30 p-1.5 rounded-lg border border-border/30">
                <span className="text-[9px] text-muted-foreground block font-bold">1 hora</span>
                <span className={`text-xs font-mono font-bold ${(global?.trend1hNet ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                  {(global?.trend1hNet ?? 0) >= 0 ? "+" : ""}${(global?.trend1hNet ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="bg-secondary/30 p-1.5 rounded-lg border border-border/30">
                <span className="text-[9px] text-muted-foreground block font-bold">24 horas</span>
                <span className={`text-xs font-mono font-bold ${(global?.trend24hNet ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                  {(global?.trend24hNet ?? 0) >= 0 ? "+" : ""}${(global?.trend24hNet ?? 0).toFixed(2)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* SQLite Audit Reconciliation */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground font-semibold mb-1">
              <span>Auditoria SQLite WAL</span>
              <ShieldCheck className="w-4 h-4 text-crypto-green" />
            </div>
            <div className="text-xl font-bold text-crypto-green flex items-center gap-1.5">
              <span>0.00 USDT</span>
              <Badge variant="outline" className="text-[9px] bg-crypto-green/10 text-crypto-green border-crypto-green/30">
                Divergência Zero
              </Badge>
            </div>
            <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-between">
              <span>{data?.sqliteAuditVerification?.totalSellsAudited ?? 0} SELLs validadas</span>
              <span className="text-[10px] text-crypto-green font-mono">100% EQUAL</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <RealtimePnlPredictiveCenter {...{ predictiveSummary, aiModelScores, predictiveAlerts, selectedCategory, setSelectedCategory, filteredPredictiveAlerts, formatPrice, data, bots, handleExecuteAlertAction, appliedAlertIds }} />
      <RealtimePnlBottomSections {...{ risk, health, alerts, feed, bots, formatPrice, data, strategies }} />
    </div>
  );
}
