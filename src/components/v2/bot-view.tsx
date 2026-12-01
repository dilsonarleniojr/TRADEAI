"use client";

import React, { useState, useMemo } from "react";
import { useCryptoStore, type BotInstance } from "@/lib/store";
import { useDataProvider } from "@/lib/data-provider";
import { AppSwitch } from "./atoms";
import { BotDrawer } from "./bot-drawer";
import { BotDialog } from "@/components/bot/bot-dialog";
import { AIBotRecommendationsDialog } from "@/components/bot/ai-bot-recommendations-dialog";
import { BinanceProfitableBotsDialog } from "@/components/bot/binance-profitable-bots-dialog";
import { HistoryPanel } from "@/components/bot/history-panel";
import { ProtectionSettingsDialog } from "@/components/bot/protection-settings-dialog";
import { NotificationSettingsDialog } from "@/components/bot/notification-settings-dialog";
import { OrphanOrdersDialog } from "@/components/bot/orphan-orders-dialog";
import { BotBacktestDialog } from "@/components/bot/bot-backtest-dialog";
import { BotRiskCockpit } from "@/components/bot/bot-risk-cockpit";
import { BotCockpit } from "@/components/bot/bot-cockpit";
import { ExchangeConnection } from "@/components/bot/exchange-connection";
import { EnginePanel } from "@/components/bot/engine-panel";
import { BotReadinessBar } from "@/components/bot/bot-readiness";
import { ExchangeBadge } from "@/components/bot/exchange-badge";
import { BotActivityLog } from "@/components/bot/bot-activity-log";
import { BotPortfolio } from "@/components/bot/bot-portfolio";
import { BotPerformanceChart } from "@/components/bot/bot-performance-chart";
import { RealtimeNetPnlPanel } from "@/components/bot/realtime-net-pnl-panel";
import { BotPnLRegistry } from "@/components/bot/bot-pnl-registry";
import { calculateRiskMetrics } from "@/lib/bot/risk-metrics";
import {
  ensureFreshAiSignalForSymbol,
  getCircuitBreakerStatus,
  resetGlobalCircuitBreaker,
  syncCustodyPositionsWithBots,
} from "@/lib/bot/multi-bot-engine";
import {
  useBackgroundSettings,
  MIN_BACKGROUND_MINUTES,
  MAX_BACKGROUND_MINUTES,
} from "@/lib/bot/background-settings";
import { formatCurrency, formatPercent } from "@/lib/format";
import { useUnifiedPortfolioMetrics } from "@/hooks/use-unified-portfolio-metrics";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Activity,
  BarChart3,
  Bell,
  Brain,
  CheckCircle2,
  ChevronDown,
  FlaskConical,
  Gauge,
  Layers,
  Loader2,
  Pencil,
  Plug,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";

type ConfirmActionType =
  | null
  | "emergency"
  | "delete_all"
  | "reset_stats"
  | "clear_sim"
  | { type: "delete_one"; bot: BotInstance };

import { BotViewDetailsPanel, BotViewDialogs } from "./bot-view-parts";
export function BotView() {
  const { toast } = useToast();
  const { syncOkxCoins } = useDataProvider();
  const [syncingOkxPairs, setSyncingOkxPairs] = useState(false);
  const {
    bots,
    portfolio,
    trades,
    tickers,
    toggleBotActive,
    toggleAllBots,
    updateBot,
    removeBot,
    removeAllBots,
    resetAllBotStats,
    clearSimulatedData,
    setActiveSection,
    tradingMode,
    openBotCreateModal,
    setOpenBotCreateModal,
    openProtectionModal,
    setOpenProtectionModal,
    setOpenApiSettingsModal,
    selectedExchange,
    setSelectedExchange,
    okxConnected,
    okxSimulated,
    binanceConnected,
    protectionSettings,
    updateProtectionSettings,
    resetConsecutiveLossBrake,
    activateTopProfitableBots,
  } = useCryptoStore(
    useShallow((s) => ({
      bots: s.bots,
      portfolio: s.portfolio,
      trades: s.trades,
      tickers: s.tickers,
      toggleBotActive: s.toggleBotActive,
      toggleAllBots: s.toggleAllBots,
      updateBot: s.updateBot,
      removeBot: s.removeBot,
      removeAllBots: s.removeAllBots,
      resetAllBotStats: s.resetAllBotStats,
      clearSimulatedData: s.clearSimulatedData,
      setActiveSection: s.setActiveSection,
      tradingMode: s.tradingMode,
      openBotCreateModal: s.openBotCreateModal,
      setOpenBotCreateModal: s.setOpenBotCreateModal,
      openProtectionModal: s.openProtectionModal,
      setOpenProtectionModal: s.setOpenProtectionModal,
      setOpenApiSettingsModal: s.setOpenApiSettingsModal,
      selectedExchange: s.selectedExchange,
      setSelectedExchange: s.setSelectedExchange,
      okxConnected: s.okxConnected,
      okxSimulated: s.okxSimulated,
      binanceConnected: s.binanceConnected,
      protectionSettings: s.protectionSettings,
      updateProtectionSettings: s.updateProtectionSettings,
      resetConsecutiveLossBrake: s.resetConsecutiveLossBrake,
      activateTopProfitableBots: s.activateTopProfitableBots,
    }))
  );

  const bgEnabled = useBackgroundSettings((s) => s.enabled);
  const bgLimit = useBackgroundSettings((s) => s.limitMinutes);
  const setBgEnabled = useBackgroundSettings((s) => s.setEnabled);
  const setBgLimit = useBackgroundSettings((s) => s.setLimitMinutes);

  const [viewTab, setViewTab] = useState<"fleet" | "engines" | "pnl" | "risk">("fleet");
  const [filter, setFilter] = useState<"todos" | "ligados" | "pausados">("todos");
  const [exchangeFilter, setExchangeFilter] = useState<"todas" | "binance" | "okx">("todas");
  const [selectedBotId, setSelectedBotId] = useState<string>(bots[0]?.id || "");
  const [confirmAction, setConfirmAction] = useState<ConfirmActionType>(null);
  const [editingBot, setEditingBot] = useState<BotInstance | null>(null);
  const [drawerBot, setDrawerBot] = useState<BotInstance | null>(null);
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [binanceBotsDialogOpen, setBinanceBotsDialogOpen] = useState(false);
  const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
  const [notificationDialogOpen, setNotificationDialogOpen] = useState(false);
  const [orphanOrdersDialogOpen, setOrphanOrdersDialogOpen] = useState(false);
  const [backtestDialogOpen, setBacktestDialogOpen] = useState(false);
  const [backtestSeed, setBacktestSeed] = useState<{ symbol?: string; strategy?: BotInstance["strategy"] }>({});
  const [riskCockpitOpen, setRiskCockpitOpen] = useState(false);
  const [refreshingAiSymbol, setRefreshingAiSymbol] = useState<string | null>(null);

  const activeCount = bots.filter((b) => b.active).length;
  const pausedCount = bots.filter((b) => !b.active).length;
  const binanceCount = bots.filter((b) => (b.exchange || "binance") === "binance").length;
  const okxCount = bots.filter((b) => b.exchange === "okx").length;
  const openPositionsCount = bots.filter((b) => b.position && b.position.quantity > 0).length;

  const unifiedMetrics = useUnifiedPortfolioMetrics();
  const totalRealizedPnl = unifiedMetrics.realizedPnl;

  const dailyLossLimit = useMemo(() => {
    const equity = portfolio?.totalValue || portfolio?.cashBalance || 0;
    const pct = protectionSettings?.maxDailyDrawdownPct ?? 0.03;
    return equity > 0 ? equity * pct : 0;
  }, [portfolio, protectionSettings]);

  const riskMetrics = useMemo(
    () => calculateRiskMetrics(trades, portfolio?.totalValue || 100),
    [trades, portfolio?.totalValue]
  );

  const circuitBreakerStatus = getCircuitBreakerStatus();
  const circuitBreakerBots = useMemo(
    () =>
      bots.filter(
        (b) =>
          !b.active &&
          (b.stats?.lastAction?.includes("3 perdas seguidas") ||
            b.stats?.lastAction?.includes("Circuit Breaker") ||
            b.stats?.lastAction?.includes("Kill Switch") ||
            b.stats?.lastAction?.includes("Quarentena"))
      ),
    [bots]
  );

  const activeProtectionsCount = useMemo(
    () =>
      Object.values(protectionSettings || {}).filter(
        (v) => typeof v === "boolean" && v === true
      ).length,
    [protectionSettings]
  );

  const filteredBots = useMemo(() => {
    return bots.filter((b) => {
      if (filter === "ligados" && !b.active) return false;
      if (filter === "pausados" && b.active) return false;
      const exch = b.exchange === "okx" ? "okx" : "binance";
      if (exchangeFilter !== "todas" && exch !== exchangeFilter) return false;
      return true;
    });
  }, [bots, filter, exchangeFilter]);

  const selectedBot = bots.find((b) => b.id === selectedBotId) || filteredBots[0] || bots[0] || null;

  const handleOpenNewBot = () => {
    setEditingBot(null);
    setOpenBotCreateModal(true);
  };

  const handleOpenEditBot = (bot: BotInstance) => {
    setEditingBot(bot);
    setOpenBotCreateModal(true);
  };

  const handleBotDialogChange = (open: boolean) => {
    setOpenBotCreateModal(open);
    if (!open) {
      setEditingBot(null);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    if (confirmAction === "emergency") {
      toggleAllBots(false);
      toast({ title: "Parada de emergência executada", description: "Todos os robôs foram pausados." });
    } else if (confirmAction === "delete_all") {
      removeAllBots();
      toast({ title: "Robôs removidos", description: "Todos os robôs foram excluídos da frota." });
    } else if (confirmAction === "reset_stats") {
      resetAllBotStats();
      toast({ title: "Métricas zeradas", description: "As estatísticas acumuladas dos robôs foram reiniciadas." });
    } else if (confirmAction === "clear_sim") {
      await clearSimulatedData();
      toast({ title: "Simulação limpa", description: "Dados e posições simuladas foram limpos." });
    } else if (typeof confirmAction === "object" && confirmAction.type === "delete_one") {
      removeBot(confirmAction.bot.id);
      toast({ title: "Robô excluído", description: `${confirmAction.bot.name} foi removido.` });
    }
    setConfirmAction(null);
  };

  const confirmDialogCopy = useMemo(() => {
    if (confirmAction === "emergency") {
      return {
        title: "Parada de Emergência",
        desc: "Esta ação pausa imediatamente todos os robôs e interrompe novas entradas. Posições já preenchidas continuarão ativas até que sejam encerradas manualmente.",
        cta: "Executar parada",
        destructive: true,
      };
    }
    if (confirmAction === "delete_all") {
      return {
        title: "Excluir todos os robôs",
        desc: "Todos os robôs configurados serão removidos permanentemente da sua lista. Essa ação não pode ser desfeita.",
        cta: "Excluir todos",
        destructive: true,
      };
    }
    if (confirmAction === "reset_stats") {
      return {
        title: "Zerar métricas dos robôs",
        desc: "Os contadores de trades, taxa de acerto e PnL acumulado de todos os robôs serão zerados.",
        cta: "Zerar métricas",
        destructive: false,
      };
    }
    if (confirmAction === "clear_sim") {
      return {
        title: "Limpar dados simulados",
        desc: "As posições simuladas e o histórico de simulação serão limpos.",
        cta: "Limpar simulação",
        destructive: false,
      };
    }
    if (confirmAction && typeof confirmAction === "object" && confirmAction.type === "delete_one") {
      return {
        title: `Excluir ${confirmAction.bot.name}`,
        desc: `O robô ${confirmAction.bot.name} (${confirmAction.bot.symbol}) será removido permanentemente.`,
        cta: "Excluir robô",
        destructive: true,
      };
    }
    return null;
  }, [confirmAction]);

  const activeExchangeLabel = selectedExchange === "okx" ? "OKX V5" : "BINANCE SPOT";
  const activeExchangeOnline = selectedExchange === "okx" ? okxConnected : binanceConnected;
  const botExposurePct =
    unifiedMetrics.totalBalance > 0
      ? Math.min(100, Math.max(0, (unifiedMetrics.allocatedBalance / unifiedMetrics.totalBalance) * 100))
      : 0;

  return (
    <div className="space-y-4 font-sans">
      {/* 1. COMPACT TRADING DESK HEADER (-45% altura) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[24px] font-semibold tracking-tight text-foreground leading-none">
            Robôs
          </h1>

          {/* Corretora Ativa Compacta + Menu Contextual */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-2 h-8 px-2.5 rounded-[8px] bg-card hover:bg-secondary text-xs font-semibold text-foreground transition-colors duration-150 cursor-pointer"
                title="Alternar corretora ou configurar chaves API"
              >
                <span className="tracking-wide">{activeExchangeLabel}</span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#22C55E]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      activeExchangeOnline ? "bg-[#22C55E]" : "bg-[#F59E0B]"
                    }`}
                  />
                  {activeExchangeOnline ? (selectedExchange === "okx" && okxSimulated ? "Demo" : "Online") : "Configurar"}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56 p-1.5 rounded-[12px] bg-card border border-border shadow-sm">
              <DropdownMenuLabel className="text-[11px] text-muted-foreground px-2 py-1">
                Corretora Ativa
              </DropdownMenuLabel>
              <DropdownMenuItem onClick={() => setSelectedExchange("binance")} className="text-xs cursor-pointer rounded-[6px] justify-between">
                <span>Binance Spot</span>
                <span className={binanceConnected ? "text-[#22C55E]" : "text-muted-foreground"}>
                  {binanceConnected ? "Online" : "Off"}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setSelectedExchange("okx")} className="text-xs cursor-pointer rounded-[6px] justify-between">
                <span>OKX V5 Unified</span>
                <span className={okxConnected ? "text-[#22C55E]" : "text-muted-foreground"}>
                  {okxConnected ? (okxSimulated ? "Demo" : "Online") : "Off"}
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setOpenApiSettingsModal(true)} className="text-xs cursor-pointer rounded-[6px]">
                Configurar Chaves API
              </DropdownMenuItem>
              {selectedExchange === "okx" && (
                <DropdownMenuItem
                  onClick={async () => {
                    setSyncingOkxPairs(true);
                    try {
                      const res = await syncOkxCoins();
                      toast({
                        title: res.success ? "Pares OKX sincronizados" : "Falha ao sincronizar OKX",
                        description: res.success ? `${res.count} pares Spot ativos.` : "Erro ao consultar OKX.",
                        variant: res.success ? "default" : "destructive",
                      });
                    } finally {
                      setSyncingOkxPairs(false);
                    }
                  }}
                  className="text-xs cursor-pointer rounded-[6px]"
                >
                  {syncingOkxPairs ? "Sincronizando OKX..." : "Sincronizar Pares OKX"}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="text-xs text-muted-foreground hidden sm:inline">
            Modo {tradingMode === "paper" ? "Simulado" : "Real"}
          </span>
        </div>

        {/* Toolbar Compacta: Novo robô | Ligar/Pausar | Ações ▾ */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenNewBot}
            className="h-9 px-3.5 rounded-[8px] bg-[#3B82F6] hover:bg-[#2563EB] text-[#FAFAFA] text-xs font-semibold transition-colors duration-150 cursor-pointer"
          >
            Novo robô
          </button>

          <button
            type="button"
            onClick={() => toggleAllBots(activeCount === 0)}
            disabled={bots.length === 0}
            className="h-9 px-3.5 rounded-[8px] bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {activeCount === 0 ? `Ligar todos (${bots.length})` : "Pausar todos"}
          </button>

          {/* Menu Ações (consolida Sugestões IA, Proteções, Exchange e Mais) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="h-9 px-3 rounded-[8px] bg-card hover:bg-secondary text-foreground text-xs font-medium transition-colors duration-150 cursor-pointer flex items-center gap-1.5"
              >
                <span>Ações</span>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64 p-2 rounded-[12px] bg-card border border-border shadow-sm font-sans"
            >
              <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground px-2 py-1">
                Ações Rápidas
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setAiDialogOpen(true)}
                className="cursor-pointer text-xs font-medium rounded-[6px]"
              >
                Sugestões da IA
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setOpenProtectionModal(true)}
                className="cursor-pointer text-xs font-medium rounded-[6px] justify-between"
              >
                <span>Proteções Globais</span>
                <span className="text-[#22C55E] tabular-nums">{activeProtectionsCount}/10</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  const cur = protectionSettings?.maxSimultaneousPositions || 5;
                  updateProtectionSettings({ maxSimultaneousPositions: cur >= 10 ? 3 : cur + 1 });
                }}
                className="cursor-pointer text-xs font-medium rounded-[6px] justify-between"
              >
                <span>Posições simultâneas</span>
                <span className="font-mono">{protectionSettings?.maxSimultaneousPositions || 5}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setBgEnabled(!bgEnabled)}
                className="cursor-pointer text-xs font-medium rounded-[6px] justify-between"
              >
                <span>Execução em 2º plano</span>
                <span>{bgEnabled ? `${bgLimit}m` : "Off"}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground px-2 py-1">
                Estratégia & Dados
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setBinanceBotsDialogOpen(true)}
                className="cursor-pointer text-xs font-medium rounded-[6px]"
              >
                Scanner de pares Binance
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  const limit = protectionSettings?.maxSimultaneousPositions || 5;
                  const res = activateTopProfitableBots(limit);
                  toast({
                    title: `Frota otimizada (Top ${limit})`,
                    description:
                      res.activated.length > 0
                        ? `${res.activated.length} robô(s) priorizados por lucratividade.`
                        : "Os robôs mais lucrativos já estão ativos.",
                  });
                }}
                disabled={bots.length === 0}
                className="cursor-pointer text-xs font-medium rounded-[6px]"
              >
                Priorizar Top lucrativos
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setHistoryDialogOpen(true)}
                className="cursor-pointer text-xs font-medium rounded-[6px]"
              >
                Baixar candles (Histórico)
              </DropdownMenuItem>

              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground px-2 py-1">
                Gestão, Risco & Ferramentas
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setRiskCockpitOpen(true)}
                className="cursor-pointer text-xs font-medium rounded-[6px]"
              >
                Cockpit de risco & correlação
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setActiveSection("institutional")}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Cockpit Pro (Tela completa)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setBacktestSeed({ symbol: selectedBot?.symbol, strategy: selectedBot?.strategy });
                  setBacktestDialogOpen(true);
                }}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Backtest Express
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setOrphanOrdersDialogOpen(true)}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Ordens órfãs Binance
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setNotificationDialogOpen(true)}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Notificações (Telegram / Discord)
              </DropdownMenuItem>

              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground px-2 py-1">
                Manutenção
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => {
                  syncCustodyPositionsWithBots();
                  toast({
                    title: "Frota reconciliada",
                    description: "As posições dos robôs foram sincronizadas com a carteira.",
                  });
                }}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Reconciliar com portfólio
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  resetGlobalCircuitBreaker();
                  resetConsecutiveLossBrake();
                  toast({
                    title: "Travas destravadas",
                    description: "Circuit Breaker e freio de perdas consecutivas foram resetados.",
                  });
                }}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Destravar Circuit Breaker / 3 perdas
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => toggleAllBots(false)}
                disabled={bots.length === 0}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Pausar todos
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setConfirmAction("reset_stats")}
                disabled={bots.length === 0}
                className="cursor-pointer text-sm font-medium rounded-[10px]"
              >
                Zerar métricas
              </DropdownMenuItem>
              {tradingMode === "paper" && (
                <DropdownMenuItem
                  onClick={() => setConfirmAction("clear_sim")}
                  className="cursor-pointer text-sm font-medium rounded-[10px]"
                >
                  Limpar simulação
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setConfirmAction("delete_all")}
                disabled={bots.length === 0}
                className="cursor-pointer text-sm font-medium text-[#EF4444] hover:bg-[#FDF4F3] rounded-[10px]"
              >
                Excluir todos os robôs
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setConfirmAction("emergency")}
                className="cursor-pointer text-sm font-medium text-[#EF4444] hover:bg-[#FDF4F3] rounded-[10px] font-semibold"
              >
                Parada de emergência
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 2. FAIXA PREMIUM DE 5 KPIs INSTITUCIONAIS */}
      <div className="bg-card rounded-[12px] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/50">
        <div className="px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            Robôs Ativos
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {activeCount} <span className="text-xs font-normal text-muted-foreground">/ {bots.length}</span>
          </span>
        </div>

        <div className="px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            Capital Alocado
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {formatCurrency(unifiedMetrics.allocatedBalance)}
          </span>
        </div>

        <div className="px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            PnL Total
          </span>
          <span
            className={`text-lg font-semibold tabular-nums ${
              unifiedMetrics.netPnl >= 0 ? "text-[#22C55E]" : "text-[#EF4444]"
            }`}
          >
            {unifiedMetrics.netPnlFormatted}
          </span>
        </div>

        <div className="px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            Exposição
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {botExposurePct.toFixed(1)}%
          </span>
        </div>

        <button
          type="button"
          onClick={() => setOpenProtectionModal(true)}
          className="px-4 py-3 text-left hover:bg-secondary/40 transition-colors duration-150 cursor-pointer rounded-r-[12px]"
        >
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            Proteções Ativas
          </span>
          <span
            className={`text-lg font-semibold tabular-nums ${
              circuitBreakerStatus.tripped || circuitBreakerBots.length > 0
                ? "text-[#EF4444]"
                : "text-[#22C55E]"
            }`}
          >
            {activeProtectionsCount}/10
          </span>
        </button>
      </div>

      {/* 3. SUB-NAVEGAÇÃO COMPACTA + STATUS OPERACIONAL */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 bg-secondary rounded-[8px] text-xs shrink-0">
          {[
            { id: "fleet", label: "Visão da Frota", icon: Layers },
            { id: "engines", label: "Motores & Logs", icon: Activity },
            { id: "pnl", label: "PnL & Portfólio", icon: BarChart3 },
            { id: "risk", label: "Risco & Conexão", icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = viewTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewTab(tab.id as "fleet" | "engines" | "pnl" | "risk")}
                className={`px-3 py-1.5 rounded-[6px] transition-colors duration-150 cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? "bg-card text-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <BotReadinessBar />

      {/* Banner Global de Circuit Breaker / Trava de Perdas Consecutivas */}
      {(circuitBreakerStatus.tripped || circuitBreakerBots.length > 0) && (
        <div className="rounded-[12px] border border-[#F1C9C5] bg-[#FDF4F3] dark:bg-rose-500/10 dark:border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#EF4444] dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-[14px] font-bold text-[#EF4444] dark:text-rose-300">
                {circuitBreakerStatus.tripped
                  ? "Circuit Breaker Global Ativo"
                  : `Trava de Proteção Ativa (${circuitBreakerBots.length} robô(s))`}
              </h4>
              <p className="text-[12px] text-muted-foreground dark:text-rose-200/80 mt-0.5">
                {circuitBreakerStatus.reason ||
                  "Os robôs atingiram a trava de perdas consecutivas/quarentena para preservar capital."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                resetGlobalCircuitBreaker();
                resetConsecutiveLossBrake();
                toggleAllBots(true);
                toast({
                  title: "Travas removidas",
                  description: "Circuit Breaker e freios resetados; frota reativada.",
                });
              }}
              className="px-4 py-2 rounded-full bg-[#0A7A59] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
            >
              Retirar travas e iniciar
            </button>
            <button
              onClick={() => setOpenProtectionModal(true)}
              className="px-4 py-2 rounded-full border border-border bg-white dark:bg-transparent text-[13px] font-semibold text-foreground dark:text-white cursor-pointer"
            >
              Ajustar proteção
            </button>
          </div>
        </div>
      )}

      {/* 2. METRICSTRIP EM CARTÃO BRANCO + MÉTRICAS QUANTITATIVAS */}
      <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] sm:rounded-[12px] p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-xs">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border dark:divide-white/10">
          <div className="pb-3 sm:pb-0 sm:pr-6">
            <span className="text-[13px] text-muted-foreground dark:text-muted-foreground block">Ligados</span>
            <span className="font-sans font-semibold tracking-tight text-[26px] xs:text-[30px] sm:text-[36px] md:text-[40px] text-foreground dark:text-white tabular-nums font-bold">
              {activeCount} <span className="text-[20px] font-normal text-muted-foreground">de {bots.length}</span>
            </span>
          </div>

          <div className="py-3 sm:py-0 sm:px-6">
            <span className="text-[13px] text-muted-foreground dark:text-muted-foreground block">Resultado realizado</span>
            <span
              className={`font-sans font-semibold tracking-tight text-[26px] xs:text-[30px] sm:text-[36px] md:text-[40px] tabular-nums font-bold ${
                totalRealizedPnl > 0
                  ? "text-[#22C55E] dark:text-[#22C55E]"
                  : totalRealizedPnl < 0
                    ? "text-[#EF4444] dark:text-[#EF4444]"
                    : "text-foreground dark:text-white"
              }`}
            >
              {formatCurrency(totalRealizedPnl)}
            </span>
          </div>

          <div className="py-3 sm:py-0 sm:px-6">
            <span className="text-[13px] text-muted-foreground dark:text-muted-foreground block">Posições abertas</span>
            <span className="font-sans font-semibold tracking-tight text-[26px] xs:text-[30px] sm:text-[36px] md:text-[40px] text-foreground dark:text-white tabular-nums font-bold">
              {openPositionsCount}
            </span>
          </div>

          <div className="pt-3 sm:pt-0 sm:pl-6">
            <span className="text-[13px] text-muted-foreground dark:text-muted-foreground block">Limite de perda diária</span>
            <span className="font-sans font-semibold tracking-tight text-[26px] xs:text-[30px] sm:text-[36px] md:text-[40px] text-foreground dark:text-white tabular-nums font-bold">
              {dailyLossLimit > 0 ? formatCurrency(dailyLossLimit) : "—"}
            </span>
          </div>
        </div>

        <div className="pt-3 sm:pt-4 border-t border-border dark:border-white/10 grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-5 gap-2.5 sm:gap-3 text-[11px] sm:text-[12px]">
          <div>
            <span className="text-muted-foreground dark:text-muted-foreground block">Sharpe anualizado</span>
            <span className="font-semibold text-foreground dark:text-white tabular-nums">
              {riskMetrics.closedTradesCount >= 2 ? riskMetrics.sharpeRatio.toFixed(2) : "—"}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground dark:text-muted-foreground block">Sortino</span>
            <span className="font-semibold text-foreground dark:text-white tabular-nums">
              {riskMetrics.closedTradesCount >= 2 ? riskMetrics.sortinoRatio.toFixed(2) : "—"}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground dark:text-muted-foreground block">Fator de lucro</span>
            <span className="font-semibold text-foreground dark:text-white tabular-nums">
              {riskMetrics.closedTradesCount >= 1 ? `${riskMetrics.profitFactor.toFixed(2)}x` : "—"}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground dark:text-muted-foreground block">Expectativa / trade</span>
            <span
              className={`font-semibold tabular-nums ${
                riskMetrics.expectancy >= 0 ? "text-[#22C55E]" : "text-[#EF4444]"
              }`}
            >
              {riskMetrics.closedTradesCount >= 1
                ? formatCurrency(riskMetrics.expectancy, { showSign: true })
                : "—"}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground dark:text-muted-foreground block">Queda máxima</span>
            <span className="font-semibold text-[#EF4444] dark:text-[#EF4444] tabular-nums">
              {riskMetrics.closedTradesCount >= 1
                ? formatPercent(-Math.abs(riskMetrics.maxDrawdownPercent))
                : "—"}
            </span>
          </div>
        </div>
      </div>

      {viewTab === "fleet" && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Coluna Esquerda: Filtros e Lista */}
        <div className="lg:col-span-8 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs space-y-4">
          {/* Pílulas de Filtro (Estado + Corretora) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 bg-secondary dark:bg-secondary rounded-full border border-border dark:border-white/10 text-[13px]">
              {[
                { id: "todos", label: `Todos (${bots.length})` },
                { id: "ligados", label: `Ligados (${activeCount})` },
                { id: "pausados", label: `Pausados (${pausedCount})` },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id as "todos" | "ligados" | "pausados")}
                  className={`px-3.5 py-1 rounded-full transition-all cursor-pointer ${
                    filter === f.id
                      ? "bg-[#3B82F6] text-white font-semibold shadow-xs"
                      : "text-muted-foreground dark:text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="inline-flex p-1 bg-secondary dark:bg-secondary rounded-full border border-border dark:border-white/10 text-[12px]">
              {[
                { id: "todas", label: "Todas" },
                { id: "binance", label: `Binance (${binanceCount})` },
                { id: "okx", label: `OKX (${okxCount})` },
              ].map((ex) => (
                <button
                  key={ex.id}
                  onClick={() => setExchangeFilter(ex.id as "todas" | "binance" | "okx")}
                  className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                    exchangeFilter === ex.id
                      ? ex.id === "okx"
                        ? "bg-sky-600 text-white font-semibold shadow-xs"
                        : ex.id === "binance"
                          ? "bg-amber-600 text-white font-semibold shadow-xs"
                          : "bg-[#3B82F6] text-white font-semibold shadow-xs"
                      : "text-muted-foreground dark:text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>

          {/* Linhas da Lista de Robôs ou Estado Vazio */}
          {filteredBots.length > 0 ? (
            <div className="space-y-2 pt-2">
              {filteredBots.map((bot) => {
                const isSelected = selectedBot?.id === bot.id;
                const botResult = (bot.stats?.realizedPnl ?? 0) + (bot.position?.unrealizedPnl ?? 0);
                const displaySymbol =
                  bot.position?.symbol ||
                  (bot.overrideSymbol && bot.overrideSymbol !== "AUTO" ? bot.overrideSymbol : bot.symbol);
                return (
                  <div
                    key={bot.id}
                    onClick={() => setSelectedBotId(bot.id)}
                    className={`p-4 rounded-[12px] transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 border ${
                      isSelected
                        ? "bg-secondary dark:bg-white/10 border-transparent"
                        : "bg-transparent border-transparent hover:bg-secondary/50 dark:hover:bg-white/5"
                    }`}
                  >
                    <div className="space-y-0.5 min-w-[200px]">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="font-bold text-[15px] text-foreground dark:text-white">
                          {bot.name}
                        </span>
                        <ExchangeBadge exchange={bot.exchange} />
                        <span className="text-[12px] text-muted-foreground dark:text-muted-foreground uppercase font-mono">
                          {displaySymbol === "AUTO" ? "Auto" : displaySymbol}
                        </span>
                        {bot.position && bot.position.quantity > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-[#E6F4EF] text-[#22C55E] text-[11px] font-semibold">
                            Em posição
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-muted-foreground dark:text-muted-foreground truncate max-w-[340px]">
                        {bot.strategy}
                        {bot.stats?.lastAction ? ` · ${bot.stats.lastAction}` : ""}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2 sm:gap-4 text-left sm:text-right shrink-0 text-[12px] sm:text-[13px] w-full sm:w-auto">
                      <div>
                        <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Alocação</span>
                        <span className="font-medium text-foreground dark:text-white tabular-nums">
                          {formatCurrency(bot.allocationAmount)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Alvo / Stop</span>
                        <span className="font-medium text-foreground dark:text-white tabular-nums">
                          +{bot.takeProfit.toFixed(1).replace(".", ",")}% / −{bot.stopLoss.toFixed(1).replace(".", ",")}%
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Resultado</span>
                        <span
                          className={`font-medium tabular-nums ${
                            botResult > 0
                              ? "text-[#22C55E] dark:text-[#22C55E]"
                              : botResult < 0
                                ? "text-[#EF4444] dark:text-[#EF4444]"
                                : "text-foreground dark:text-white"
                          }`}
                        >
                          {formatCurrency(botResult)}
                        </span>
                      </div>
                    </div>

                    <div onClick={(e) => e.stopPropagation()} className="shrink-0 self-end sm:self-center">
                      <AppSwitch
                        checked={bot.active}
                        onCheckedChange={() => toggleBotActive(bot.id)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-secondary/50 dark:bg-white/5 border border-border dark:border-white/10 rounded-[12px] p-6 space-y-3 text-center sm:text-left">
              <h3 className="font-bold text-[15px] text-foreground dark:text-white">
                {bots.length === 0 ? "Nenhum robô configurado ainda" : "Nenhum robô neste filtro"}
              </h3>
              <p className="text-[13px] text-muted-foreground dark:text-muted-foreground">
                {bots.length === 0
                  ? "Crie um robô manualmente com seus parâmetros de risco ou gere recomendações prontas com a IA."
                  : "Alterne o filtro acima para visualizar seus robôs."}
              </p>
              {bots.length === 0 && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    onClick={handleOpenNewBot}
                    className="px-5 py-2.5 rounded-full bg-[#3B82F6] dark:bg-white text-white dark:text-foreground font-semibold text-[14px] hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Criar primeiro robô
                  </button>
                  <button
                    onClick={() => setAiDialogOpen(true)}
                    className="px-5 py-2.5 rounded-full border border-border dark:border-white/20 text-foreground dark:text-white font-semibold text-[14px] hover:bg-secondary dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    Gerar com IA
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

          <BotViewDetailsPanel {...{ selectedBot, tickers, formatCurrency, formatPercent, toggleBotActive, setOpenBotCreateModal, resetConsecutiveLossBrake, setActiveSection, viewTab, activeProtectionsCount, setBacktestDialogOpen, setConfirmAction, setOpenProtectionModal, setRiskCockpitOpen, setOrphanOrdersDialogOpen, setNotificationDialogOpen, setDrawerBot, handleOpenEditBot, updateBot, refreshingAiSymbol, setRefreshingAiSymbol, setBacktestSeed, toast }} />
          <BotCockpit />
          <ExchangeConnection />
        </div>
      )}

      {/* Diálogos e Drawers Reais de Criação/Edição/Sugestões */}
      <BotViewDialogs {...{ openBotCreateModal, handleBotDialogChange, openProtectionModal, setOpenProtectionModal, confirmAction, setConfirmAction, binanceBotsDialogOpen, setBinanceBotsDialogOpen, historyDialogOpen, setHistoryDialogOpen, notificationDialogOpen, setNotificationDialogOpen, orphanOrdersDialogOpen, setOrphanOrdersDialogOpen, backtestDialogOpen, setBacktestDialogOpen, backtestSeed, riskCockpitOpen, setRiskCockpitOpen, editingBot, setEditingBot, drawerBot, setDrawerBot, updateBot, aiDialogOpen, setAiDialogOpen, setOpenBotCreateModal, confirmDialogCopy, handleConfirmAction, setOpenApiSettingsModal, toast }} />
    </div>
  );
}
