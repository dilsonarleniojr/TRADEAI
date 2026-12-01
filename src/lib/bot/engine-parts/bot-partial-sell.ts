import {
  type MultiBotEngineCallbacks, getCircuitBreakerStatus, checkCircuitBreaker, recordRejection,
  getActiveExchange, getExchangeLabel, refreshLiveAccountInBackground,
  registerRestingMakerOrder, clearRestingMakerOrder, getMaxSimultaneousPositions,
  inFlightBuys, inFlightSells, botErrorCooldown, botConsecutiveFailures, botConsecutiveLosses,
  botSymbolLossCooldown, symbolLossTimestamps, symbolTradeTimestamps,
  partialRetryCooldown, partialRetryCount, inFlightAiSignalRequests, aiSignalRefreshCooldown,
  AI_SIGNAL_MAX_AGE_MS, AI_SIGNAL_FETCH_COOLDOWN_MS, circuitBreakerState,
} from "./engine-state";
import { useCryptoStore, type AISignalData, type BotInstance, type BotPosition, type TickerData, type TradeData } from "@/lib/store";
import type { BotExecutionReport, MarketSnapshot, RiskParams, BotEntryCheck } from "@/lib/store/types";
import { calculateRSI, calculateEMA } from "../indicators";
import { evaluateEntry } from "../entry-engine";
import { getSymbolKlines } from "../kline-cache";
import { scanHotCoins, type HotCoinCandidate } from "../quant-engine";
import { getOrderBookAnalysis, estimateDepthSlippage } from "@/lib/bot/order-book-cache";
import { getCostBasisForSymbol } from "../cost-basis";
import { riskManager, RiskManager } from "../risk-manager";
import { dispatchNotification } from "@/lib/notifications/notification-service";
import { latencyTelemetry } from "../latency-telemetry";
import { flightRecorder } from "@/lib/telemetry/flight-recorder";
import { structuredLogger } from "@/lib/telemetry/structured-logger";
import { playOrderExecutedSound, playTakeProfitHitSound, playStopLossOrKillSwitchSound } from "@/lib/sound/sound-effects";
import { tradeJournalEngine, type ExecutionTriggerType } from "@/lib/journal/trade-journal-engine";
import { telegramNotificationService } from "@/lib/telegram/telegram-service";
import { orderFlowAnomalyScanner } from "@/lib/order-flow/anomaly-scanner";
import { normalizeTradingSymbol } from "@/lib/binance-spot-sync";

// Registro dos Comandos Remotos do Telegram (/status, /pause, /resume, /kill)
telegramNotificationService.registerCommandHandlers({
  onStatus: () => {
    const s = useCryptoStore.getState();
    const activeBots = s.bots.filter((b) => b.active);
    const openPositions = s.bots.filter((b) => b.position && b.position.quantity > 0);
    const totalUnrealizedPnl = openPositions.reduce((acc, b) => acc + (b.position?.unrealizedPnl || 0), 0);
    const cbStatus = getCircuitBreakerStatus();
    return {
      activeBotsCount: activeBots.length,
      openPositionsCount: openPositions.length,
      totalUnrealizedPnl: parseFloat(totalUnrealizedPnl.toFixed(2)),
      dailyRealizedPnl: parseFloat(s.portfolio.realizedPnl?.toFixed(2) || "0"),
      circuitBreakerActive: cbStatus.tripped,
      emergencyMode: cbStatus.tripped,
    };
  },
  onPause: () => {
    const s = useCryptoStore.getState();
    s.bots.forEach((b) => {
      if (b.active) {
        s.updateBot(b.id, { active: false, status: "idle" });
      }
    });
    s.addBotLog({ message: "⏸️ [Telegram Remoto] Todos os robôs foram pausados pelo operador.", type: "warning" });
  },
  onResume: () => {
    const s = useCryptoStore.getState();
    s.bots.forEach((b) => {
      s.updateBot(b.id, { active: true, status: "scanning" });
    });
    s.addBotLog({ message: "▶️ [Telegram Remoto] Operação dos robôs retomada pelo operador.", type: "info" });
  },
  onKillSwitch: (reason: string) => {
    const s = useCryptoStore.getState();
    s.bots.forEach((b) => {
      s.updateBot(b.id, { active: false, status: "stopped" });
    });
    s.addBotLog({ message: `🚨 [Telegram Remoto Kill Switch] ${reason}`, type: "error" });
  },
});


export async function executeBotPartialSell({
  bot,
  position,
  sellPrice,
  gainPercent,
  callbacks,
}: {
  bot: BotInstance;
  position: BotPosition;
  sellPrice: number;
  gainPercent: number;
  callbacks?: MultiBotEngineCallbacks;
}): Promise<boolean> {
  const store = useCryptoStore.getState();
  const { tradingMode } = store;
  const execSymbol = position.symbol || bot.symbol;
  const sellLockKey = `${bot.id}_${execSymbol}`;
  if (inFlightSells.has(sellLockKey)) {
    return false;
  }
  if (position.partialTpExecuted) {
    return false;
  }
  inFlightSells.add(sellLockKey);

  try {
    const partialRatio = (bot.partialTpPercent ?? 50) / 100;
    const sellQty = parseFloat((position.quantity * partialRatio).toFixed(6));
    const remainingQty = parseFloat((position.quantity - sellQty).toFixed(6));
    const partialCost = parseFloat((position.totalCost * partialRatio).toFixed(2));
    const remainingCost = parseFloat((position.totalCost - partialCost).toFixed(2));
    const partialTotal = parseFloat((sellQty * sellPrice).toFixed(2));
    const partialPnl = parseFloat((partialTotal - partialCost).toFixed(2));

    // Binance spot order requires min $5 notional
    if (tradingMode === "live" && partialTotal < 5.20) {
      // Se a fatia calculada for inferior a $5.20, desativa a parcial nesta posição
      // para evitar loops infinitos a cada segundo. A operação seguirá protegida até o Take Profit total ou Stop Loss.
      store.updateBotPosition(bot.id, {
        ...position,
        partialTpExecuted: true,
      });
      partialRetryCount.delete(bot.id);
      partialRetryCooldown.delete(bot.id);

      store.addBotLog({
        message: `ℹ️ [${bot.name}] Parcial desativada: fatia ($${partialTotal.toFixed(2)} USDT) é inferior ao lote mínimo de $5 da Binance. A posição continuará aberta até o Take Profit total ou Stop Loss.`,
        type: "info",
        botId: bot.id,
        botName: bot.name,
      });
      return false;
    }

  const activeExchange = getActiveExchange(bot);
  const exchangeLabel = getExchangeLabel(activeExchange);
  const executionId = `exec_partial_${bot.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const trade: TradeData = {
    id: `trade-partial-${bot.id}-${Date.now()}`,
    executionId,
    algorithmVersion: bot.algorithmVersion || "v2.5.0-institutional",
    symbol: execSymbol,
    side: "SELL",
    price: sellPrice,
    quantity: sellQty,
    total: partialTotal,
    strategy: `${bot.strategy} (🎯 PARCIAL ${Math.round(partialRatio * 100)}%)`,
    mode: tradingMode,
    pnl: partialPnl,
    timestamp: new Date().toISOString(),
    botId: bot.id,
    botName: bot.name,
    sellAll: false,
    exchange: activeExchange,
    riskParams: {
      riskPerTradePercent: bot.riskPerTradePercent || 35.0,
      maxOrderUsd: 150.0,
      slippageTolerancePercent: bot.slippageTolerance || 0.35,
      stopLossPercent: bot.stopLoss,
      takeProfitPercent: bot.takeProfit,
      holdingTimeLimitMinutes: bot.timeStopMinutes || bot.maxHoldingMinutes || 60,
    },
    marketSnapshot: {
      refPrice: sellPrice,
      timestamp: Date.now(),
    },
  };

  if (tradingMode === "live") {
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trade),
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        const errMsg = result.error || "Ordem rejeitada";
        const errCode = result.code || "";

        // 1. Caso Posição Órfã / Saldo Zerado na exchange (apenas se confirmado NO_BALANCE ou saldo estritamente inexistente)
        const isZeroBalance =
          errCode === "NO_BALANCE" ||
          errMsg.includes("não possui saldo");

        if (isZeroBalance) {
          store.updateBotPosition(bot.id, null);
          store.updateBot(bot.id, {
            status: "scanning",
            stats: {
              ...bot.stats,
              lastAction: `⚠️ Posição órfã de ${execSymbol.replace("USDT", "")} ($0.00 na ${exchangeLabel}) encerrada automaticamente`,
              lastActionTime: new Date().toISOString(),
            },
          });
          partialRetryCount.delete(bot.id);
          partialRetryCooldown.delete(bot.id);

          store.addBotLog({
            message: `⚠️ [${bot.name}] Posição órfã de ${execSymbol.replace("USDT", "")} encerrada no robô: saldo na ${exchangeLabel} é $0.00 USDT. Robô liberado para novas varreduras.`,
            type: "warning",
            botId: bot.id,
            botName: bot.name,
          });

          callbacks?.onToast?.({
            title: `⚠️ Posição Órfã Limpa [${bot.name}]`,
            description: `Saldo de ${execSymbol.replace("USDT", "")} era $0.00 na ${exchangeLabel}. Robô liberado para novas operações.`,
            variant: "default",
          });
          return false;
        }

        // 2. Caso Dust / Fatia inferior ao mínimo da exchange (mas com saldo existente)
        const isDustOrMinNotional =
          errCode === "MIN_NOTIONAL_DUST" ||
          errMsg.includes("inferior ao mínimo");

        if (isDustOrMinNotional) {
          // Desativa a realização parcial para que a posição inteira possa ser vendida no Take Profit total ou Stop Loss
          store.updateBotPosition(bot.id, {
            ...position,
            partialTpExecuted: true,
          });
          partialRetryCount.delete(bot.id);
          partialRetryCooldown.delete(bot.id);

          store.addBotLog({
            message: `ℹ️ [${bot.name}] Parcial desativada: fatia de ${execSymbol.replace("USDT", "")} é inferior ao lote mínimo na ${exchangeLabel}. A posição continuará aberta até o Take Profit total ou Stop Loss.`,
            type: "info",
            botId: bot.id,
            botName: bot.name,
          });
          return false;
        }

        // 3. Caso Rate Limit (Too many requests) ou erro transitório de rede
        const retries = (partialRetryCount.get(bot.id) || 0) + 1;
        partialRetryCount.set(bot.id, retries);

        if (retries >= 3) {
          partialRetryCount.delete(bot.id);
          partialRetryCooldown.delete(bot.id);
          store.updateBotPosition(bot.id, {
            ...position,
            partialTpExecuted: true,
          });

          store.addBotLog({
            message: `⚠️ [${bot.name}] Parcial desativada após 3 tentativas sem sucesso (${errMsg}). Operação continuará até o Take Profit total.`,
            type: "warning",
            botId: bot.id,
            botName: bot.name,
          });
        } else {
          const waitSeconds = retries === 1 ? 20 : 45;
          partialRetryCooldown.set(bot.id, Date.now() + waitSeconds * 1000);

          store.addBotLog({
            message: `⚠️ [${bot.name}] Parcial não executada na ${exchangeLabel} (${errMsg}). Aguardando ${waitSeconds}s antes de tentar novamente (tentativa ${retries}/3).`,
            type: "warning",
            botId: bot.id,
            botName: bot.name,
          });
        }

        return false;
      }

      // Sucesso na parcial
      partialRetryCount.delete(bot.id);
      partialRetryCooldown.delete(bot.id);

      const executedTrade: TradeData = {
        ...trade,
        price: result.data?.price ?? result.trade?.price ?? trade.price,
        quantity: result.data?.quantity ?? result.trade?.quantity ?? trade.quantity,
        total: result.data?.total ?? result.trade?.total ?? trade.total,
        id: result.data?.id ?? result.trade?.id ?? trade.id,
      };

      store.addTrade(executedTrade);
      store.applyTradeToPortfolio(executedTrade);
      if (result.account) store.setAccount(result.account);
      else refreshLiveAccountInBackground(activeExchange);
    } catch (e: any) {
      const retries = (partialRetryCount.get(bot.id) || 0) + 1;
      partialRetryCount.set(bot.id, retries);

      if (retries >= 3) {
        partialRetryCount.delete(bot.id);
        partialRetryCooldown.delete(bot.id);
        store.updateBotPosition(bot.id, {
          ...position,
          partialTpExecuted: true,
        });

        store.addBotLog({
          message: `⚠️ [${bot.name}] Parcial desativada após 3 falhas de rede: ${e.message}. Operação continuará até o Take Profit total.`,
          type: "warning",
          botId: bot.id,
          botName: bot.name,
        });
      } else {
        const waitSeconds = retries === 1 ? 20 : 45;
        partialRetryCooldown.set(bot.id, Date.now() + waitSeconds * 1000);

        store.addBotLog({
          message: `⚠️ [${bot.name}] Erro de rede ao executar parcial: ${e.message}. Aguardando ${waitSeconds}s (tentativa ${retries}/3).`,
          type: "warning",
          botId: bot.id,
          botName: bot.name,
        });
      }
      return false;
    }
  } else {
    // Paper mode
    try {
      fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trade),
      })
        .then((res) => res.json())
        .then((result) => {
          if (result.success && result.account) {
            useCryptoStore.getState().setAccount(result.account);
          }
        })
        .catch(() => {});
    } catch {}

    store.addTrade(trade);
    store.applyTradeToPortfolio(trade);
  }

  // Trava imediata de Break-Even nos 50% restantes (Preço de entrada + buffer para cobrir taxas)
  const beBuffer = bot.breakEvenBuffer ?? 0.25;
  const breakEvenPrice = position.entryPrice * (1 + beBuffer / 100);

  const updatedPosition: BotPosition = {
    ...position,
    quantity: remainingQty,
    totalCost: remainingCost,
    partialTpExecuted: true,
    partialTpSoldQty: sellQty,
    partialTpRealizedPnl: partialPnl,
    isBreakEvenArmed: true,
    breakEvenPrice,
  };

  store.updateBotPosition(bot.id, updatedPosition);
  store.recordBotTrade(bot.id, trade, partialPnl);

  // Dispara evento de realização parcial em tempo real para o TradeJournalEngine (BroadcastChannel + CustomEvent)
  tradeJournalEngine.dispatchExecutionEvent({
    eventId: trade.id,
    source: "LIVE_FLEET",
    triggerType: "PARTIAL_TAKE_PROFIT",
    botId: bot.id,
    botName: bot.name,
    symbol: execSymbol,
    side: "BUY",
    mode: tradingMode === "live" ? "live" : "paper",
    strategy: bot.strategy,
    entryPrice: position.entryPrice,
    exitPrice: sellPrice,
    quantity: sellQty,
    highestPrice: position.highestPrice || Math.max(position.entryPrice, sellPrice),
    lowestPrice: position.lowestPrice || Math.min(position.entryPrice, sellPrice),
    entryTime: position.entryTime,
    exitTime: trade.timestamp,
    entryTimestampMs: position.entryTimestampMs,
    exitTimestampMs: Date.now(),
    exitReason: `TP_PARCIAL_${Math.round(partialRatio * 100)}PCT`,
    commissionRate: 0.001,
    notes: `Realização parcial (${Math.round(partialRatio * 100)}%) com trava Break-Even em $${breakEvenPrice.toFixed(4)}`,
  });

  const modeTag = tradingMode === "live" ? "🟢 [REAL]" : "🔷 [SIMULADO]";
  store.addBotLog({
    message: `🎯 ${modeTag} [${bot.name}] REALIZAÇÃO PARCIAL (${Math.round(partialRatio * 100)}%) CONCLUÍDA! Lucro embolsado: +$${partialPnl.toFixed(2)} USDT (+${gainPercent.toFixed(2)}%). Restante travado no Break-Even ($${breakEvenPrice.toFixed(4)}) com risco ZERO!`,
    type: "profit",
    botId: bot.id,
    botName: bot.name,
  });

  callbacks?.onToast?.({
    title: `🎯 Lucro Parcial [${bot.name}]`,
    description: `50% realizado (+${gainPercent.toFixed(2)}%). Restante protegido no Break-Even!`,
    variant: "default",
  });

  // 🛡️ Parcial concluída: posição residual continua aberta e protegida no Break-Even (sem travas artificiais de cooldown)

    return true;
  } finally {
    inFlightSells.delete(sellLockKey);
  }
}

/**
 * Executes a SELL trade (Take Profit / Stop Loss) to bank profits and close bot position.
 */
