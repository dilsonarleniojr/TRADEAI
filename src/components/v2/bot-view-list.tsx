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


export function BotViewKpiStrip(props: any) {
  const {
    activeCount, botsCount, inPositionCount, totalRealizedPnl, unifiedMetrics, botExposurePct, setOpenProtectionModal, circuitBreakerStatus, circuitBreakerBots, activeProtectionsCount,
    realizedPnlUsd, unrealizedPnlUsd, winRate, formatCurrency, formatPercent,
  } = props;
  return (

      <div className="bg-card rounded-[12px] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/50">
        <div className="px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground block">
            Robôs Ativos
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums">
            {activeCount} <span className="text-xs font-normal text-muted-foreground">/ {botsCount}</span>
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
  );
}

export function BotViewListPanel(props: any) {
  const {
    filter, setFilter, exchangeFilter, setExchangeFilter,
    filteredBots, selectedBot, setSelectedBotId, tickers, formatCurrency, formatPercent,
    toggleBotActive, setOpenBotCreateModal, bots, activeCount, pausedCount, binanceCount, okxCount, handleOpenNewBot, setAiDialogOpen,
  } = props;
  return (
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
        </div>

  );
}
