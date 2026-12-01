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


export function BotViewDetailsPanel(props: any) {
  const {
    selectedBot, tickers, formatCurrency, formatPercent, formatPrice,
    toggleBotActive, setBotToEdit, setOpenBotCreateModal,
    setConfirmCloseBot, setConfirmDeleteBot, resetConsecutiveLossBrake,
    manualTriggerBotEntry, isManualTriggering, setActiveSection, viewTab, activeProtectionsCount, setBacktestDialogOpen, setConfirmAction, setOpenProtectionModal, setRiskCockpitOpen, setOrphanOrdersDialogOpen, setNotificationDialogOpen, setDrawerBot, handleOpenEditBot, updateBot, refreshingAiSymbol, setRefreshingAiSymbol, setBacktestSeed,
    setSelectedSymbol, toast,
  } = props;
  return (
    <>
        {/* Coluna Direita: Painel Detalhes */}
        {selectedBot && (
          <div className="lg:col-span-4 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 sm:p-7 shadow-xs space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[12px] text-muted-foreground dark:text-muted-foreground uppercase tracking-wider block font-medium">
                  Detalhes
                </span>
                <h2 className="font-sans font-semibold tracking-tight text-[32px] text-foreground dark:text-white leading-tight pt-0.5">
                  {selectedBot.name}
                </h2>
                <div className="flex items-center gap-2 pt-1 flex-wrap">
                  <ExchangeBadge exchange={selectedBot.exchange} long />
                  <p className="text-[13px] text-muted-foreground dark:text-muted-foreground">
                    {selectedBot.symbol === "AUTO" ? "Auto-Screener" : selectedBot.symbol} · {selectedBot.strategy}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setDrawerBot(selectedBot)}
                  title="Ajuste rápido"
                  className="p-2 rounded-full border border-border dark:border-white/10 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  <Sliders className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleOpenEditBot(selectedBot)}
                  title="Editar configuração completa"
                  className="p-2 rounded-full border border-border dark:border-white/10 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </div>
            </div>

            {selectedBot.position && selectedBot.position.quantity > 0 && (
              <div className="p-3.5 rounded-[14px] bg-secondary dark:bg-white/5 text-[13px] flex items-center justify-between">
                <div>
                  <span className="text-muted-foreground dark:text-muted-foreground block text-[11px]">
                    Posição aberta ({selectedBot.position.symbol})
                  </span>
                  <span className="font-semibold text-foreground dark:text-white tabular-nums">
                    Entrada {formatCurrency(selectedBot.position.entryPrice)}
                  </span>
                </div>
                <span
                  className={`font-bold tabular-nums ${
                    selectedBot.position.unrealizedPnl >= 0 ? "text-[#22C55E]" : "text-[#EF4444]"
                  }`}
                >
                  {formatPercent(selectedBot.position.unrealizedPnlPercent)}
                </span>
              </div>
            )}

            {/* Linhas Chave / Valor */}
            <div className="divide-y divide-border dark:divide-white/5 text-[14px]">
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground dark:text-muted-foreground">Corretora</span>
                <div className="inline-flex p-0.5 rounded-full bg-secondary dark:bg-secondary border border-border dark:border-white/10 text-[11px]">
                  {(["binance", "okx"] as const).map((ex) => {
                    const active = (selectedBot.exchange || "binance") === ex;
                    const hasOpenPos = !!(selectedBot.position && selectedBot.position.quantity > 0);
                    return (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => {
                          if (active) return;
                          if (hasOpenPos) {
                            toast({
                              title: "Posição aberta",
                              description: "Feche a posição atual antes de trocar a corretora deste robô.",
                              variant: "destructive",
                            });
                            return;
                          }
                          updateBot(selectedBot.id, { exchange: ex });
                          toast({
                            title: `Corretora alterada: ${ex === "okx" ? "OKX V5" : "Binance Spot"}`,
                            description: `${selectedBot.name} agora executará ordens na ${ex === "okx" ? "OKX" : "Binance"}.`,
                          });
                        }}
                        className={`px-2.5 py-0.5 rounded-full font-semibold transition-all cursor-pointer ${
                          active
                            ? ex === "okx"
                              ? "bg-sky-600 text-white shadow-xs"
                              : "bg-amber-600 text-white shadow-xs"
                            : "text-muted-foreground dark:text-muted-foreground hover:text-foreground dark:hover:text-white"
                        }`}
                      >
                        {ex === "okx" ? "OKX" : "Binance"}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Alocação</span>
                <span className="font-medium text-foreground dark:text-white tabular-nums">
                  {formatCurrency(selectedBot.allocationAmount)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Alvo de lucro</span>
                <span className="font-medium text-[#22C55E] dark:text-[#22C55E] tabular-nums">
                  +{selectedBot.takeProfit.toFixed(2).replace(".", ",")}%
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Stop loss</span>
                <span className="font-medium text-[#EF4444] dark:text-[#EF4444] tabular-nums">
                  −{selectedBot.stopLoss.toFixed(2).replace(".", ",")}%
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Trailing</span>
                <span className="font-medium text-foreground dark:text-white tabular-nums">
                  {selectedBot.trailingStop
                    ? `${(selectedBot.trailingStopDistance ?? 0.6).toFixed(2).replace(".", ",")}%`
                    : "Desativado"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Break-even a partir de</span>
                <span className="font-medium text-foreground dark:text-white tabular-nums">
                  {selectedBot.autoBreakEven
                    ? `+${(selectedBot.breakEvenTrigger ?? 2.0).toFixed(1).replace(".", ",")}%`
                    : "Desativado"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Encerrar após</span>
                <span className="font-medium text-foreground dark:text-white">
                  {selectedBot.timeStopMinutes || selectedBot.maxHoldingMinutes
                    ? `${selectedBot.timeStopMinutes ?? selectedBot.maxHoldingMinutes} min`
                    : "Sem limite"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Auto-Screener</span>
                <span className="font-medium text-foreground dark:text-white">
                  {selectedBot.useAutoScreener || selectedBot.symbol === "AUTO" ? "Sim" : "Par fixo"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">Risco por operação</span>
                <span className="font-medium text-foreground dark:text-white tabular-nums">
                  {selectedBot.riskPerTradePercent
                    ? `${selectedBot.riskPerTradePercent.toFixed(1).replace(".", ",")}%`
                    : "Padrão (1,0%)"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">BTC Gatekeeper / Livro L2</span>
                <span className="font-medium text-foreground dark:text-white">
                  {selectedBot.useBtcGatekeeper !== false ? "BTC ✓" : "BTC Off"} ·{" "}
                  {selectedBot.useOrderBookFilter !== false ? "L2 ✓" : "L2 Off"}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-muted-foreground dark:text-muted-foreground">TP Parcial / Freio 3 perdas</span>
                <span className="font-medium text-foreground dark:text-white">
                  {selectedBot.usePartialTp !== false ? "Parcial ✓" : "Parcial Off"} ·{" "}
                  {selectedBot.disableConsecutiveLossBrake ? "Freio livre" : "Freio ativo"}
                </span>
              </div>
            </div>

            {selectedBot.strategy === "AI" && selectedBot.symbol !== "AUTO" && (
              <button
                type="button"
                disabled={refreshingAiSymbol === selectedBot.symbol}
                onClick={async () => {
                  setRefreshingAiSymbol(selectedBot.symbol);
                  try {
                    const sig = await ensureFreshAiSignalForSymbol(
                      selectedBot.symbol,
                      tickers[selectedBot.symbol],
                      true
                    );
                    if (sig) {
                      toast({
                        title: `Sinal IA atualizado (${selectedBot.symbol})`,
                        description: `${sig.action} (${Math.round((sig.confidence <= 1 ? sig.confidence * 100 : sig.confidence))}%): ${sig.reasoning}`,
                      });
                    } else {
                      toast({
                        title: "Sem retorno válido da IA",
                        description: "Verifique a chave de IA em Ajustes ou a conexão com o mercado.",
                        variant: "destructive",
                      });
                    }
                  } finally {
                    setRefreshingAiSymbol(null);
                  }
                }}
                className="w-full py-2 px-3 rounded-full border border-[#1F5FD6]/30 bg-[#EEF4FF] dark:bg-blue-500/10 text-[#3B82F6] dark:text-blue-300 text-[13px] font-semibold hover:bg-[#E1ECFF] transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {refreshingAiSymbol === selectedBot.symbol ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Brain className="w-3.5 h-3.5" />
                )}
                <span>
                  {refreshingAiSymbol === selectedBot.symbol
                    ? "Consultando IA..."
                    : "Atualizar sinal IA agora"}
                </span>
              </button>
            )}

            {Array.isArray(selectedBot.stats?.entryChecks) && selectedBot.stats.entryChecks.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground block">
                  Diagnóstico ao vivo do motor
                </span>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {selectedBot.stats.entryChecks.map((chk, i) => (
                    <div
                      key={`${chk.label}-${i}`}
                      className={`p-2 rounded-[10px] text-[11px] border flex items-start gap-2 ${
                        chk.ok
                          ? "bg-[#E6F4EF]/50 border-[#BCE3D4] text-[#22C55E] dark:bg-emerald-500/10 dark:border-emerald-500/20 dark:text-emerald-300"
                          : "bg-[#FDF4F3] border-[#F1C9C5] text-[#EF4444] dark:bg-rose-500/10 dark:border-rose-500/20 dark:text-rose-300"
                      }`}
                    >
                      {chk.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-semibold">{chk.label}:</span> {chk.detail}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedBot.stats?.lastAction && (
              <p className="text-[12px] text-muted-foreground dark:text-muted-foreground leading-snug bg-secondary/50 dark:bg-white/5 rounded-[12px] p-3">
                {selectedBot.stats.lastAction}
              </p>
            )}

            {/* Botões do Rodapé do Painel */}
            <div className="space-y-2.5 pt-2">
              <button
                onClick={() => toggleBotActive(selectedBot.id)}
                className="w-full py-2.5 rounded-full bg-[#3B82F6] dark:bg-white text-white dark:text-foreground font-semibold text-[14px] hover:opacity-90 transition-opacity cursor-pointer"
              >
                {selectedBot.active ? `Pausar ${selectedBot.name}` : `Ligar ${selectedBot.name}`}
              </button>

              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => setActiveSection("history")}
                  className="py-2 rounded-full border border-border dark:border-white/20 text-foreground dark:text-white font-semibold text-[12px] hover:bg-secondary dark:hover:bg-white/5 transition-colors cursor-pointer"
                >
                  Trades ({selectedBot.stats?.totalTrades ?? 0})
                </button>
                <button
                  onClick={() => {
                    setBacktestSeed({ symbol: selectedBot.symbol, strategy: selectedBot.strategy });
                    setBacktestDialogOpen(true);
                  }}
                  className="py-2 rounded-full border border-border dark:border-white/20 text-foreground dark:text-white font-semibold text-[12px] hover:bg-secondary dark:hover:bg-white/5 transition-colors cursor-pointer flex items-center justify-center gap-1"
                >
                  <FlaskConical className="w-3 h-3" />
                  <span>Backtest</span>
                </button>
                <button
                  onClick={() => setConfirmAction({ type: "delete_one", bot: selectedBot })}
                  className="py-2 rounded-full border border-[#F1C9C5] text-[#EF4444] font-semibold text-[12px] hover:bg-[#FDF4F3] transition-colors cursor-pointer flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Excluir</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {viewTab === "engines" && (
        <div className="space-y-6">
          <EnginePanel />
          <BotActivityLog />
        </div>
      )}

      {viewTab === "pnl" && (
        <div className="space-y-6">
          <RealtimeNetPnlPanel />
          <BotPnLRegistry />
          <BotPortfolio />
          <BotPerformanceChart />
        </div>
      )}

      {viewTab === "risk" && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={() => setOpenProtectionModal(true)}
              className="px-4 py-2 rounded-full bg-[#3B82F6] dark:bg-white text-white dark:text-foreground text-[13px] font-semibold cursor-pointer flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Modos de proteção ({activeProtectionsCount}/10)</span>
            </button>
            <button
              onClick={() => setRiskCockpitOpen(true)}
              className="px-4 py-2 rounded-full border border-border dark:border-white/20 text-[13px] font-semibold text-foreground dark:text-white cursor-pointer flex items-center gap-1.5"
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>Correlação & Cockpit de Risco</span>
            </button>
            <button
              onClick={() => setOrphanOrdersDialogOpen(true)}
              className="px-4 py-2 rounded-full border border-border dark:border-white/20 text-[13px] font-semibold text-foreground dark:text-white cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Ordens órfãs Binance</span>
            </button>
            <button
              onClick={() => setNotificationDialogOpen(true)}
              className="px-4 py-2 rounded-full border border-border dark:border-white/20 text-[13px] font-semibold text-foreground dark:text-white cursor-pointer flex items-center gap-1.5"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Alertas Telegram / Discord</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function BotViewDialogs(props: any) {
  const {
    openBotCreateModal, handleBotDialogChange, botToEdit, setBotToEdit,
    openAiRecommendations, setOpenAiRecommendations,
    openBinanceScanner, setOpenBinanceScanner,
    openProtectionModal, setOpenProtectionModal, confirmAction, setConfirmAction, binanceBotsDialogOpen, setBinanceBotsDialogOpen, historyDialogOpen, setHistoryDialogOpen, notificationDialogOpen, setNotificationDialogOpen, orphanOrdersDialogOpen, setOrphanOrdersDialogOpen, backtestDialogOpen, setBacktestDialogOpen, backtestSeed, riskCockpitOpen, setRiskCockpitOpen, editingBot, setEditingBot, drawerBot, setDrawerBot, updateBot, aiDialogOpen, setAiDialogOpen, setOpenBotCreateModal, confirmDialogCopy, handleConfirmAction,
    openApiSettingsModal, setOpenApiSettingsModal,
    openDirectAiModal, setOpenDirectAiModal,
    confirmDeleteBot, setConfirmDeleteBot, deleteBot,
    confirmCloseBot, setConfirmCloseBot, manualCloseBotPosition,
    confirmPauseAll, setConfirmPauseAll, toggleAllBots, toast,
  } = props;
  return (
    <>
      <BotDialog
        open={openBotCreateModal}
        onOpenChange={handleBotDialogChange}
        botToEdit={editingBot}
      />

      <BotDrawer
        bot={drawerBot}
        open={!!drawerBot}
        onClose={() => setDrawerBot(null)}
        onSave={(botId, updates) => {
          updateBot(botId, updates);
          toast({ title: "Parâmetros atualizados", description: "As metas do robô foram salvas." });
        }}
      />

      <AIBotRecommendationsDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        onCustomEdit={(bot) => {
          setAiDialogOpen(false);
          setEditingBot(bot);
          setOpenBotCreateModal(true);
        }}
      />

      <BinanceProfitableBotsDialog
        open={binanceBotsDialogOpen}
        onOpenChange={setBinanceBotsDialogOpen}
      />

      <Dialog open={historyDialogOpen} onOpenChange={setHistoryDialogOpen}>
        <DialogContent className="w-[94vw] sm:max-w-2xl rounded-[12px] p-6 bg-white dark:bg-card border border-border dark:border-white/10 max-h-[88vh] overflow-y-auto font-sans">
          <DialogHeader>
            <DialogTitle className="font-sans font-semibold tracking-tight text-2xl text-foreground dark:text-white">
              Histórico de candles para os robôs
            </DialogTitle>
          </DialogHeader>
          <HistoryPanel />
        </DialogContent>
      </Dialog>

      <ProtectionSettingsDialog
        open={openProtectionModal}
        onOpenChange={setOpenProtectionModal}
      />

      <NotificationSettingsDialog
        open={notificationDialogOpen}
        onOpenChange={setNotificationDialogOpen}
      />

      <OrphanOrdersDialog
        open={orphanOrdersDialogOpen}
        onOpenChange={setOrphanOrdersDialogOpen}
      />

      <BotBacktestDialog
        open={backtestDialogOpen}
        onOpenChange={setBacktestDialogOpen}
        initialSymbol={backtestSeed.symbol === "AUTO" ? "BTCUSDT" : backtestSeed.symbol}
        initialStrategy={backtestSeed.strategy}
      />

      <BotRiskCockpit
        open={riskCockpitOpen}
        onOpenChange={setRiskCockpitOpen}
      />

      {/* Confirmação de Ações Críticas / Destrutivas */}
      <AlertDialog open={!!confirmAction} onOpenChange={(open) => !open && setConfirmAction(null)}>
        <AlertDialogContent className="rounded-[12px] max-w-md p-6 bg-white dark:bg-card border border-[#F1C9C5] font-sans">
          <AlertDialogHeader>
            <AlertDialogTitle
              className={`font-sans font-semibold tracking-tight text-2xl flex items-center gap-2 ${
                confirmDialogCopy?.destructive ? "text-[#EF4444]" : "text-foreground dark:text-white"
              }`}
            >
              <ShieldAlert
                className={`w-5 h-5 ${confirmDialogCopy?.destructive ? "text-[#EF4444]" : "text-foreground"}`}
              />
              {confirmDialogCopy?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground pt-2">
              {confirmDialogCopy?.desc}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="pt-4">
            <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmAction}
              className={`rounded-full font-semibold ${
                confirmDialogCopy?.destructive
                  ? "bg-[#EF4444] text-white hover:bg-[#911a10]"
                  : "bg-[#3B82F6] text-white hover:opacity-90"
              }`}
            >
              {confirmDialogCopy?.cta}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
