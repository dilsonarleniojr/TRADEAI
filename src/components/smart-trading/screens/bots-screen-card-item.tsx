"use client";

import React from "react";
import { SmartBotStatusCard, type BotSemanticState } from "../trading/bot-status-card";
import type { BotInstance } from "@/lib/store";

interface BotsScreenCardItemProps {
  bot: BotInstance;
  displaySymbol: string;
  semanticState: BotSemanticState;
  uPnl: number;
  trades: number;
  wr: string;
  hasPos: boolean;
  currentPrice: number;
  onToggleBotActive: (id: string) => void;
  onResetBotStats: (id: string) => void;
  onResetCooldown: (id: string) => void;
  onManualClose: (id: string) => Promise<void>;
  onUpdateBot: (id: string, patch: Partial<BotInstance>) => void;
  toast: (opts: any) => void;
}

export function BotsScreenCardItem({
  bot,
  displaySymbol,
  semanticState,
  uPnl,
  trades,
  wr,
  hasPos,
  currentPrice,
  onToggleBotActive,
  onResetBotStats,
  onResetCooldown,
  onManualClose,
  onUpdateBot,
  toast,
}: BotsScreenCardItemProps) {
  return (
    <SmartBotStatusCard
      botId={bot.id}
      name={bot.name}
      strategy={bot.strategy}
      symbol={displaySymbol}
      status={bot.active ? "active" : "paused"}
      semanticState={semanticState}
      profitToday={`${(bot.stats?.realizedPnl || 0) >= 0 ? "+" : ""}$${(bot.stats?.realizedPnl || 0).toFixed(2)}`}
      profitPercent={parseFloat(
        (((bot.stats?.realizedPnl || 0) / Math.max(1, bot.allocationAmount || 15)) * 100).toFixed(2)
      )}
      unrealizedPnlUsd={uPnl}
      tradesCount={trades}
      winRate={wr}
      drawdown={`${bot.stats?.lossTrades || 0} perdas seguidas`}
      lastAction={bot.stats?.lastAction || "Aguardando oportunidade"}
      positionInfo={
        hasPos && bot.position
          ? {
              quantity: bot.position.quantity,
              entryPrice: bot.position.entryPrice,
              currentPrice,
              side: bot.position.side,
            }
          : undefined
      }
      onToggleStatus={() => {
        const willBeActive = !bot.active;
        onToggleBotActive(bot.id);
        toast({
          title: willBeActive ? `Robô ${bot.name} Ativado` : `Robô ${bot.name} Pausado`,
          description: willBeActive
            ? `O robô foi iniciado e está monitorando o par ${bot.symbol.replace("USDT", "/USDT")}.`
            : "O robô foi pausado com sucesso. Nenhuma nova ordem será aberta.",
        });
      }}
      onResetStats={() => {
        onResetBotStats(bot.id);
        toast({ title: bot.name, description: "Estatísticas zeradas com sucesso." });
      }}
      onResetCooldown={() => {
        onResetCooldown(bot.id);
        toast({ title: bot.name, description: "Cooldown de perdas consecutivas cancelado." });
      }}
      onClosePositionMarket={async () => {
        try {
          await onManualClose(bot.id);
          toast({ title: bot.name, description: "Posição fechada a mercado com sucesso." });
        } catch (err: any) {
          toast({ variant: "destructive", title: "Erro ao Fechar Posição", description: err.message });
        }
      }}
      onConfigure={() => {
        const newSl = prompt(`Ajustar Stop Loss (%) para ${bot.name}:`, String(bot.stopLoss || 1.5));
        if (newSl !== null) {
          const slNum = parseFloat(newSl);
          if (!isNaN(slNum) && slNum > 0) {
            onUpdateBot(bot.id, { stopLoss: slNum });
            toast({ title: bot.name, description: `Stop loss ajustado para ${slNum}%.` });
          }
        }
      }}
    />
  );
}
