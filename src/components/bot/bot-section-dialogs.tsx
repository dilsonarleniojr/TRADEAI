"use client";

import { Activity, DollarSign, Flame, TrendingUp } from "lucide-react";
import { formatPrice } from "@/lib/format";
import type { BotInstance } from "@/lib/store";
import { BotDialog } from "./bot-dialog";
import { AIBotRecommendationsDialog } from "./ai-bot-recommendations-dialog";
import { BinanceProfitableBotsDialog } from "./binance-profitable-bots-dialog";
import { ProtectionSettingsDialog } from "./protection-settings-dialog";
import { NotificationSettingsDialog } from "./notification-settings-dialog";
import { OrphanOrdersDialog } from "./orphan-orders-dialog";
import { BotBacktestDialog } from "./bot-backtest-dialog";
import { BotRiskCockpit } from "./bot-risk-cockpit";

export function BotSectionKpiGrid({
  fleetStats,
  inPositionCount,
  totalBotsCount,
  activeBotsCount,
}: {
  fleetStats: any;
  inPositionCount: number;
  totalBotsCount: number;
  activeBotsCount: number;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
      <div className="bg-secondary/30 rounded-xl p-3 border border-border/30">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Robôs Ativos</span>
          <span className={`w-2 h-2 rounded-full ${activeBotsCount > 0 ? "bg-crypto-green animate-ping" : "bg-muted-foreground/30"}`} />
        </div>
        <div className="text-xl font-extrabold text-foreground">
          {activeBotsCount} <span className="text-xs text-muted-foreground font-normal">/ {totalBotsCount}</span>
        </div>
      </div>

      <div className="bg-secondary/30 rounded-xl p-3 border border-border/30">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Lucro Realizado</span>
          <DollarSign className={`w-3.5 h-3.5 ${fleetStats.totalPnl >= 0 ? "text-crypto-green" : "text-crypto-red"}`} />
        </div>
        <div className={`text-xl font-extrabold ${fleetStats.totalPnl >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
          {fleetStats.totalPnl >= 0 ? "+" : ""}${formatPrice(Math.abs(fleetStats.totalPnl))}
          <span className="text-xs font-normal ml-1">USDT</span>
        </div>
      </div>

      <div className="bg-secondary/30 rounded-xl p-3 border border-border/30">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Posições Abertas</span>
          <Flame className="w-3.5 h-3.5 text-crypto-gold" />
        </div>
        <div className="text-xl font-extrabold text-crypto-gold">
          {inPositionCount}
          <span className="text-xs text-muted-foreground font-normal ml-1.5">
            {inPositionCount === 1 ? "posição ativa" : "posições ativas"}
          </span>
        </div>
      </div>

      <div className="bg-secondary/30 rounded-xl p-3 border border-border/30">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Taxa de Acerto</span>
          <TrendingUp className="w-3.5 h-3.5 text-crypto-cyan" />
        </div>
        <div className="text-xl font-extrabold text-crypto-cyan">
          {fleetStats?.winRate !== null && fleetStats?.winRate !== undefined ? `${fleetStats.winRate.toFixed(1)}%` : "—"}
          <span className="text-xs text-muted-foreground font-normal ml-1">
            ({fleetStats.totalWins}V / {fleetStats.totalTrades - fleetStats.totalWins}D)
          </span>
        </div>
      </div>
    </div>
  );
}

export function BotSectionDialogs(props: {
  isDialogOpen: boolean;
  setIsDialogOpen: (v: boolean) => void;
  botToEdit: BotInstance | null;
  setBotToEdit: (b: BotInstance | null) => void;
  isAiRecommendationsOpen: boolean;
  setIsAiRecommendationsOpen: (v: boolean) => void;
  openBinanceScannerModal: boolean;
  setOpenBinanceScannerModal: (v: boolean) => void;
  openProtectionModal: boolean;
  setOpenProtectionModal: (v: boolean) => void;
  isNotificationDialogOpen: boolean;
  setIsNotificationDialogOpen: (v: boolean) => void;
  isOrphanOrdersDialogOpen: boolean;
  setIsOrphanOrdersDialogOpen: (v: boolean) => void;
  isBacktestDialogOpen: boolean;
  setIsBacktestDialogOpen: (v: boolean) => void;
  isRiskCockpitDialogOpen: boolean;
  setIsRiskCockpitDialogOpen: (v: boolean) => void;
}) {
  const {
    isDialogOpen, setIsDialogOpen, botToEdit, setBotToEdit,
    isAiRecommendationsOpen, setIsAiRecommendationsOpen,
    openBinanceScannerModal, setOpenBinanceScannerModal,
    openProtectionModal, setOpenProtectionModal,
    isNotificationDialogOpen, setIsNotificationDialogOpen,
    isOrphanOrdersDialogOpen, setIsOrphanOrdersDialogOpen,
    isBacktestDialogOpen, setIsBacktestDialogOpen,
    isRiskCockpitDialogOpen, setIsRiskCockpitDialogOpen,
  } = props;

  return (
    <>
      <BotDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} botToEdit={botToEdit} />
      <AIBotRecommendationsDialog
        open={isAiRecommendationsOpen}
        onOpenChange={setIsAiRecommendationsOpen}
        onCustomEdit={(bot) => {
          setBotToEdit(bot);
          setIsDialogOpen(true);
        }}
      />
      <BinanceProfitableBotsDialog open={openBinanceScannerModal} onOpenChange={setOpenBinanceScannerModal} />
      <ProtectionSettingsDialog open={openProtectionModal} onOpenChange={setOpenProtectionModal} />
      <NotificationSettingsDialog open={isNotificationDialogOpen} onOpenChange={setIsNotificationDialogOpen} />
      <OrphanOrdersDialog open={isOrphanOrdersDialogOpen} onOpenChange={setIsOrphanOrdersDialogOpen} />
      <BotBacktestDialog open={isBacktestDialogOpen} onOpenChange={setIsBacktestDialogOpen} />
      <BotRiskCockpit open={isRiskCockpitDialogOpen} onOpenChange={setIsRiskCockpitDialogOpen} />
    </>
  );
}
