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


export async function executeBotSell({
  bot,
  position,
  sellPrice,
  pnl,
  gainPercent,
  reason,
  logType,
  callbacks,
}: {
  bot: BotInstance;
  position: BotPosition;
  sellPrice: number;
  pnl: number;
  gainPercent: number;
  reason: string;
  logType: "profit" | "loss" | "warning";
  callbacks?: MultiBotEngineCallbacks;
}) {
  const store = useCryptoStore.getState();
  const { tradingMode } = store;
  const execSymbol = position.symbol || bot.symbol;
  const sellLockKey = `${bot.id}_${execSymbol}`;
  if (inFlightSells.has(sellLockKey)) {
    return;
  }
  inFlightSells.add(sellLockKey);

  try {
    const total = parseFloat((position.quantity * sellPrice).toFixed(2));

    // Cálculos financeiros e custos operacionais reais (Taxa padrão Binance Spot: 0.10% compra + 0.10% venda)
    const totalInvested = parseFloat((position.totalCost || position.quantity * position.entryPrice).toFixed(2));
    const totalReturned = total;
    const grossPnl = parseFloat(pnl.toFixed(2));
    const buyFee = parseFloat((totalInvested * 0.001).toFixed(4));
    const sellFee = parseFloat((totalReturned * 0.001).toFixed(4));
    const totalFees = parseFloat((buyFee + sellFee).toFixed(4));
    const netPnl = parseFloat((grossPnl - totalFees).toFixed(2));
    const netGainPercent = totalInvested > 0
      ? parseFloat((((totalReturned - totalFees - totalInvested) / totalInvested) * 100).toFixed(2))
      : parseFloat(gainPercent.toFixed(2));

    const activeExchange = getActiveExchange(bot);
    const exchangeLabel = getExchangeLabel(activeExchange);
    const executionId = `exec_exit_${bot.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const trade: TradeData = {
      id: `trade-${bot.id}-${Date.now()}`,
      executionId,
      algorithmVersion: bot.algorithmVersion || "v2.5.0-institutional",
      symbol: execSymbol,
      side: "SELL",
      price: sellPrice,
      quantity: position.quantity,
      total,
      strategy: `${bot.strategy} (${reason.split(" ")[0]})`,
      mode: tradingMode,
      pnl: netPnl,
      netPnl,
      timestamp: new Date().toISOString(),
      botId: bot.id,
      botName: bot.name,
      sellAll: true, // Vender 100% de todo o saldo livre na exchange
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
    const dispatchStart = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(trade),
      });
      const dispatchDuration = (typeof performance !== "undefined" ? performance.now() : Date.now()) - dispatchStart;
      latencyTelemetry.recordDispatchOnly(execSymbol, dispatchDuration);

      const result = await res.json();
      if (!res.ok || !result.success) {
        // Se a posição for resíduo / inferior ao mínimo da exchange (MIN_NOTIONAL_DUST):
        // Encerra a posição no robô para desobstruí-lo e não travar o usuário
        if (
          result.code === "MIN_NOTIONAL_DUST" ||
          result.error?.includes("inferior ao mínimo") ||
          result.code === "NO_BALANCE" ||
          result.error?.includes("não possui saldo")
        ) {
          store.updateBotPosition(bot.id, null);
          store.recordBotTrade(bot.id, trade, netPnl);

          tradeJournalEngine.dispatchExecutionEvent({
            eventId: trade.id,
            source: "LIVE_FLEET",
            triggerType: logType === "profit" ? "TAKE_PROFIT" : "STOP_LOSS",
            botId: bot.id,
            botName: bot.name,
            symbol: execSymbol,
            side: "BUY",
            mode: tradingMode === "live" ? "live" : "paper",
            strategy: bot.strategy,
            entryPrice: position.entryPrice,
            exitPrice: sellPrice,
            quantity: position.quantity,
            highestPrice: position.highestPrice || Math.max(position.entryPrice, sellPrice),
            lowestPrice: position.lowestPrice || Math.min(position.entryPrice, sellPrice),
            entryTime: position.entryTime,
            exitTime: trade.timestamp,
            entryTimestampMs: position.entryTimestampMs,
            exitTimestampMs: Date.now(),
            exitReason: `${reason} (MIN_NOTIONAL_DUST)`,
            commissionRate: 0.001,
            notes: `Encerramento residual via ${reason}`,
          });

          store.addBotLog({
            message: `⚠️ [${bot.name}] Posição encerrada no robô. A quantidade em carteira (${position.quantity.toFixed(4)} ${execSymbol.replace("USDT", "")}) vale menos que o lote mínimo da ${exchangeLabel} para venda direta. O saldo residual permanece seguro na sua conta ${exchangeLabel}.`,
            type: "warning",
            botId: bot.id,
            botName: bot.name,
          });

          callbacks?.onToast?.({
            title: `⚠️ Posição Finalizada (${bot.name})`,
            description: `Posição encerrada no robô. O valor residual (< mínimo ${exchangeLabel}) permanece seguro na sua conta ${exchangeLabel}.`,
            variant: "default",
          });
          return;
        }

        botErrorCooldown.set(bot.id, Date.now() + 15_000);
        store.addBotLog({
          message: `🔴 [${bot.name}] Falha na ordem de venda ${exchangeLabel}: ${result.error || "Erro"} (novo teste em 15s)`,
          type: "error",
          botId: bot.id,
          botName: bot.name,
        });
        return;
      }

      const executedTrade: TradeData = {
        ...trade,
        price: result.data?.price ?? result.trade?.price ?? trade.price,
        quantity: result.data?.quantity ?? result.trade?.quantity ?? trade.quantity,
        total: result.data?.total ?? result.trade?.total ?? trade.total,
        id: result.data?.id ?? result.trade?.id ?? trade.id,
      };

      store.addTrade(executedTrade);
      store.applyTradeToPortfolio(executedTrade);

      if (result.account) {
        store.setAccount(result.account);
      } else {
        refreshLiveAccountInBackground(activeExchange);
      }
    } catch (e: any) {
      botErrorCooldown.set(bot.id, Date.now() + 15_000);
      store.addBotLog({
        message: `🔴 [${bot.name}] Erro ao enviar venda ${exchangeLabel}: ${e.message} (novo teste em 15s)`,
        type: "error",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }
  } else {
    // Paper mode: sincroniza atômico com SQLite e store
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
        .catch((e) => console.warn("[MultiBotEngine] Aviso ao persistir venda simulada:", e.message));
    } catch {}

    store.addTrade(trade);
    store.applyTradeToPortfolio(trade);
  }

  // Clear bot position and record performance (Net PnL real após taxas da exchange)
  clearRestingMakerOrder(bot.id, execSymbol);
  store.updateBotPosition(bot.id, null);
  store.recordBotTrade(bot.id, trade, netPnl);

  // Dispara evento de execução em tempo real no Diário de Trades Automatizado (BroadcastChannel + CustomEvent)
  const resolvedTriggerType: ExecutionTriggerType = reason.toUpperCase().includes("TRAILING")
    ? "TRAILING_STOP"
    : reason.toUpperCase().includes("PARCIAL")
      ? "PARTIAL_TAKE_PROFIT"
      : logType === "profit" || reason.toUpperCase().includes("TAKE PROFIT") || reason.toUpperCase().includes("LUCRO")
        ? "TAKE_PROFIT"
        : reason.toUpperCase().includes("MANUAL") || reason.toUpperCase().includes("KILL")
          ? "MANUAL_CLOSE"
          : "STOP_LOSS";

  const journalRecord = tradeJournalEngine.dispatchExecutionEvent({
    eventId: trade.id,
    source: "LIVE_FLEET",
    triggerType: resolvedTriggerType,
    botId: bot.id,
    botName: bot.name,
    symbol: execSymbol,
    side: "BUY",
    mode: tradingMode === "live" ? "live" : "paper",
    strategy: bot.strategy,
    entryPrice: position.entryPrice,
    exitPrice: sellPrice,
    quantity: position.quantity,
    highestPrice: position.highestPrice || Math.max(position.entryPrice, sellPrice),
    lowestPrice: position.lowestPrice || Math.min(position.entryPrice, sellPrice),
    entryTime: position.entryTime,
    exitTime: trade.timestamp,
    entryTimestampMs: position.entryTimestampMs,
    exitTimestampMs: Date.now(),
    exitReason: reason,
    commissionRate: 0.001,
    notes: `Encerramento via ${reason}`,
  });

  // Notificação Assíncrona no Telegram (TP/SL, PnL USD/%, Duração, MAE/MFE)
  telegramNotificationService.notifyTradeExit({
    symbol: execSymbol,
    side: "BUY",
    entryPrice: position.entryPrice,
    exitPrice: sellPrice,
    grossPnl,
    netPnl,
    gainPercent: netGainPercent,
    exitReason: reason,
    durationFormatted: journalRecord.durationFormatted,
    maePercent: journalRecord.maePercent,
    mfePercent: journalRecord.mfePercent,
  });

  // Governança de Risco: Registra resultado no RiskManager e avalia Circuit Breakers
  const totalNav = store.portfolio?.totalValue || store.portfolio?.cashBalance || 90.0;
  riskManager.recordTradeResult(netPnl, totalNav);
  checkCircuitBreaker();

  // Feedback Sonoro e Flight Recorder Pós-Mortem
  if (netPnl > 0) {
    playTakeProfitHitSound();
  } else {
    playStopLossOrKillSwitchSound();
    flightRecorder.captureSnapshot(
      "STOP_LOSS_TRIGGERED",
      execSymbol,
      `Venda encerrada com prejuízo líquido de -$${Math.abs(netPnl).toFixed(2)} (${netGainPercent.toFixed(2)}%). Motivo: ${reason}`,
      {
        botId: bot.id,
        botName: bot.name,
        strategy: bot.strategy,
        symbol: execSymbol,
        entryPrice: position.entryPrice,
        currentPrice: sellPrice,
        unrealizedPnl: netPnl,
        unrealizedPnlPercent: netGainPercent,
        stopLossPrice: position.dynamicStopLoss || position.entryPrice * (1 - (bot.stopLoss || 2) / 100),
        takeProfitPrice: position.dynamicTakeProfit || position.entryPrice * (1 + (bot.takeProfit || 3) / 100),
        availableBalanceUsdt: totalNav,
      }
    );
  }

  dispatchNotification({
    type: "TRADE_EXIT",
    title: netPnl >= 0 ? `💰 Lucro Realizado: +$${netPnl.toFixed(2)} (${execSymbol.replace("USDT", "")})` : `🛡️ Stop Acionado: -$${Math.abs(netPnl).toFixed(2)} (${execSymbol.replace("USDT", "")})`,
    message: `Robô ${bot.name} encerrou posição em ${execSymbol}. PnL Líquido: ${netPnl >= 0 ? "+" : ""}$${netPnl.toFixed(2)} USDT (${netGainPercent >= 0 ? "+" : ""}${netGainPercent.toFixed(2)}%). Motivo: ${reason}.`,
    symbol: execSymbol,
    side: "SELL",
    price: sellPrice,
    quantity: position.quantity,
    pnlUsdt: netPnl,
    pnlPercent: netGainPercent,
    strategy: bot.strategy,
    botName: bot.name,
    reason: reason,
    mode: tradingMode,
    timestamp: Date.now(),
  });

  // Duração da operação
  const entryDate = position.entryTime ? new Date(position.entryTime).getTime() : Date.now();
  const exitDate = Date.now();
  const diffSec = Math.max(0, Math.floor((exitDate - entryDate) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  let durationFormatted = "";
  if (hours > 0) {
    durationFormatted = `${hours}h ${minutes}m ${seconds}s`;
  } else if (minutes > 0) {
    durationFormatted = `${minutes}m ${seconds}s`;
  } else {
    durationFormatted = `${seconds}s`;
  }

  const updatedBotState = useCryptoStore.getState().bots.find((b) => b.id === bot.id);
  const botStats = updatedBotState?.stats || bot.stats;

  const executionReport: BotExecutionReport = {
    id: `rep-${bot.id}-${Date.now()}`,
    executionId,
    algorithmVersion: bot.algorithmVersion || "v2.5.0-institutional",
    botId: bot.id,
    botName: bot.name,
    symbol: execSymbol,
    strategy: bot.strategy,
    mode: tradingMode,
    entryPrice: position.entryPrice,
    exitPrice: sellPrice,
    quantity: position.quantity,
    totalInvested,
    totalReturned,
    grossPnl,
    gainPercent: parseFloat(gainPercent.toFixed(2)),
    buyFee,
    sellFee,
    totalFees,
    netPnl,
    netGainPercent,
    entryTime: position.entryTime || new Date(Date.now() - diffSec * 1000).toISOString(),
    exitTime: new Date().toISOString(),
    durationFormatted,
    exitReason: reason,
    botTotalTrades: botStats.totalTrades,
    botWinTrades: botStats.winTrades,
    botLossTrades: botStats.lossTrades,
    botWinRate: botStats.winRate,
    botAccumulatedPnl: botStats.realizedPnl,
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
    slippagePercent: 0.05,
  };

  // Se o robô tiver 'stopAfterProfit' ativo e obteve lucro (ou encerramento com lucro solicitado):
  const isProfitableSell =
    netPnl > 0 ||
    netGainPercent > 0 ||
    logType === "profit" ||
    reason.includes("Lucro") ||
    reason.includes("Take-Profit") ||
    reason.includes("Break-Even");
  // Apenas encerra o robô se solicitado explicitamente via UI (callbacks?.stopBotAfterClose) ou configuração pontual
  const shouldStopFleetBot = Boolean(callbacks?.stopBotAfterClose) || Boolean(bot.stopAfterProfit && isProfitableSell);

  // 🛡️ AUTO-QUARENTENA DE PREJUÍZO (Hard Deficit Halt):
  // Se o trade fechou no prejuízo e o robô acumulou prejuízo (< -$0.40) ou sofreu perdas consecutivas (>= 2):
  // Pausa o robô automaticamente para estancar perdas e proteger o capital da banca.
  const postSellProtections = riskManager.getProtectionSettings();
  const isPostSellQuarantineEnabled =
    postSellProtections.consecutiveLossProtection ||
    postSellProtections.dailyDrawdownProtection;
  const accumulatedPnl = botStats?.realizedPnl ?? 0;
  const botLosses = botStats?.lossTrades ?? 0;
  const botWins = botStats?.winTrades ?? 0;
  const isNowDeficit =
    isPostSellQuarantineEnabled &&
    ((accumulatedPnl < -0.10 && botLosses > botWins) ||
      accumulatedPnl < -0.25 ||
      (botLosses >= 2 && botWins === 0) ||
      (new Set(["DOGEUSDT", "APTUSDT", "NEARUSDT", "FETUSDT"]).has(bot.symbol) && accumulatedPnl < 0));

  if (shouldStopFleetBot || isNowDeficit) {
    const isQuarantineHalt = isNowDeficit && !shouldStopFleetBot;
    const finalAction = isQuarantineHalt
      ? `🛑 Quarentena Automática: Robô pausado após trade negativo para estancar perdas (PnL: $${accumulatedPnl.toFixed(2)}).`
      : `🎯 Operação finalizada com lucro (+${gainPercent.toFixed(2)}%)! Robô desativado automaticamente (Operação Única solicitada).`;

    store.updateBot(bot.id, {
      active: false,
      status: "stopped",
      lastReport: executionReport,
      stats: {
        ...bot.stats,
        lastAction: finalAction,
        lastActionTime: new Date().toISOString(),
      },
    });

    if (isQuarantineHalt) {
      store.addBotLog({
        message: `🛑 [${bot.name}] Quarentena Automática Ativada: Robô pausado com PnL acumulado de $${accumulatedPnl.toFixed(2)} USDT (${botLosses} derrotas). Novas operações bloqueadas para proteção de capital.`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });

      callbacks?.onToast?.({
        title: `🛑 Quarentena de Prejuízo (${bot.name})`,
        description: `Robô pausado automaticamente após perda (PnL: $${accumulatedPnl.toFixed(2)}). Operações suspensas para proteger a banca.`,
        variant: "destructive",
      });
    }

    // Sincroniza estado de botActive global
    const hasOtherActive = useCryptoStore.getState().bots.some((b) => b.id !== bot.id && b.active);
    store.setBotActive(hasOtherActive);
  } else {
    // 🚀 MODO CONTÍNUO: Robô permanece ATIVO e em SCANNING apenas se for saudável
    const scanMsg = netPnl >= 0
      ? `🎯 Lucro consolidado (+${gainPercent.toFixed(2)}%)! Buscando próxima oportunidade lucrativa...`
      : `⚠️ Trade encerrado (-${Math.abs(gainPercent).toFixed(2)}%). Analisando mercado com rigor para próximo ciclo...`;

    store.updateBot(bot.id, {
      active: true,
      status: "scanning",
      lastReport: executionReport,
      stats: {
        ...bot.stats,
        lastAction: scanMsg,
        lastActionTime: new Date().toISOString(),
      },
    });
  }

  // 🎯 Auto-Reset do Override Manual após encerramento de Single Trade (Apenas se configurado como single_trade):
  if (bot.overrideSymbol && bot.overrideMode === "single_trade") {
    const closedSym = bot.overrideSymbol;
    store.updateBot(bot.id, {
      overrideSymbol: undefined,
      overrideMode: undefined,
      overrideExpiresAt: undefined,
      stats: {
        ...bot.stats,
        lastAction: `🎯 Trade único concluído em ${closedSym.replace("USDT", "")}. Retornando ao Auto-Screener dinâmico`,
        lastActionTime: new Date().toISOString(),
      },
    });
    store.addBotLog({
      message: `🎯 [${bot.name}] Posição de trade único em ${closedSym.replace("USDT", "")} encerrada. Auto-Screener restaurado para modo dinâmico automaticamente.`,
      type: "info",
      botId: bot.id,
      botName: bot.name,
    });
  }

  // Abre o relatório detalhado automaticamente apenas se a parada foi explicitamente solicitada pelo usuário
  if (callbacks?.stopBotAfterClose) {
    store.setActiveExecutionReport(executionReport);
  }

  // 🛡️ COOLDOWN UNIVERSAL PÓS-TRADE INSTITUCIONAL (Otimizado para performance contínua & Anti-Overtrading):
  const isLoss = logType === "loss" || pnl < 0 || gainPercent < 0;

  // 1. Quarentena e Anti-Overtrading por Par (Mitigação do Diário de Trades)
  const now = Date.now();
  const threeHoursAgo = now - 3 * 3600 * 1000;
  const sixHoursAgo = now - 6 * 3600 * 1000;

  // Registra e rastreia histórico de todas as operações fechadas neste ativo
  let recentSymbolTrades = (symbolTradeTimestamps.get(execSymbol) || []).filter((t) => t >= threeHoursAgo);
  recentSymbolTrades.push(now);
  symbolTradeTimestamps.set(execSymbol, recentSymbolTrades);

  let recentSymbolLosses = (symbolLossTimestamps.get(execSymbol) || []).filter((t) => t >= sixHoursAgo);
  
  // Após lucro: resfriamento técnico de 10 minutos (em vez de 20s) para permitir nova formação gráfica
  let cooldownDuration = 10 * 60 * 1000;
  let isQuarantine = false;

  // Se já operou o mesmo ativo 2 ou mais vezes nas últimas 3 horas: ativa proteção contra sobreexposição (Anti-Overtrading)
  if (recentSymbolTrades.length >= 2) {
    cooldownDuration = Math.max(cooldownDuration, 45 * 60 * 1000);
    store.addBotLog({
      message: `🛡️ [ANTI-OVERTRADING] Par ${execSymbol.replace("USDT", "")} atingiu ${recentSymbolTrades.length} operações em 3h. Resfriamento de 45m ativado para evitar sobreexposição e churn repetitivo.`,
      type: "info",
      botId: bot.id,
      botName: bot.name,
    });
  }

  if (isLoss) {
    recentSymbolLosses.push(now);
    symbolLossTimestamps.set(execSymbol, recentSymbolLosses);

    if (recentSymbolLosses.length >= 2) {
      // 🚨 QUARENTENA PREVENTIVA INSTITUCIONAL: 2 ou mais perdas recentes -> 90 minutos de resfriamento total
      cooldownDuration = 90 * 60 * 1000;
      isQuarantine = true;
      store.addBotLog({
        message: `🚨 [QUARENTENA PREVENTIVA] Par ${execSymbol.replace("USDT", "")} registrou ${recentSymbolLosses.length} perdas em 6h. Bloqueado por 90m para proteção rigorosa de capital (Anti-Churn).`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
    } else {
      // Cooldown de 45 minutos após perda isolada para evitar "faca caindo" e churn imediato no par
      cooldownDuration = 45 * 60 * 1000;
      store.addBotLog({
        message: `⏳ [RESFRIAMENTO PÓS-STOP] Par ${execSymbol.replace("USDT", "")} em resfriamento técnico de 45m após stop para consolidação de suporte.`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
    }
  }
  botSymbolLossCooldown.set(execSymbol, now + cooldownDuration);

  // 2. Trava de Perdas Consecutivas por Robô (Circuit Breaker)
  // O operador pode desativar globalmente em protectionSettings.consecutiveLossProtection ou no próprio robô
  const isConsecutiveProtectionActive = store.protectionSettings?.consecutiveLossProtection ?? true;
  const isBotConsecutiveProtectionDisabled = bot.disableConsecutiveLossBrake === true;

  if (isLoss) {
    if (isConsecutiveProtectionActive && !isBotConsecutiveProtectionDisabled) {
      const currentStreak = (botConsecutiveLosses.get(bot.id) || 0) + 1;
      botConsecutiveLosses.set(bot.id, currentStreak);
      const maxStreak = store.protectionSettings?.maxConsecutiveLosses || 3;

      if (currentStreak >= maxStreak) {
        // Pausa o robô apenas se a trava estiver habilitada pelo usuário
        store.updateBot(bot.id, {
          active: false,
          status: "stopped",
          stats: {
            ...bot.stats,
            lastAction: `🛑 CIRCUIT BREAKER ACIONADO: Pausado após ${maxStreak} perdas consecutivas (${currentStreak})`,
            lastActionTime: new Date().toISOString(),
          },
        });

        store.addBotLog({
          message: `🛑 [CIRCUIT BREAKER] ${bot.name} pausado após ${currentStreak} perdas consecutivas. A trava pode ser desativada ou resetada a qualquer momento nas opções de proteção.`,
          type: "loss",
          botId: bot.id,
          botName: bot.name,
        });

        callbacks?.onToast?.({
          title: `🛑 Circuit Breaker: ${bot.name} Pausado`,
          description: `Pausado após ${maxStreak} derrotas consecutivas. Você pode retirar ou resetar a trava nas configurações de proteção.`,
          variant: "destructive",
        });
      }
    } else {
      // Trava desativada pelo operador: zera streak e não interrompe a operação
      botConsecutiveLosses.set(bot.id, 0);
    }
  } else {
    // Vitória zera a sequência de derrotas
    botConsecutiveLosses.set(bot.id, 0);
  }

  const sign = pnl >= 0 ? "+" : "";
  const pnlFormatted = `${sign}$${pnl.toFixed(2)} USDT (${sign}${gainPercent.toFixed(2)}%)`;
  const modeTag = tradingMode === "live" ? "🟢 [REAL]" : "🔷 [SIMULADO]";

  store.addBotLog({
    message: `${pnl >= 0 ? "🎉" : "🛑"} ${modeTag} [${bot.name}] ${reason} em ${execSymbol.replace("USDT", "")}! Resultado: ${pnlFormatted}`,
    type: logType,
    botId: bot.id,
    botName: bot.name,
  });

  callbacks?.onToast?.({
    title: pnl >= 0 ? `🎉 Lucro Realizado! ${bot.name} ${modeTag}` : `🛑 Ordem Finalizada (${bot.name}) ${modeTag}`,
    description: shouldStopFleetBot
      ? `Vendeu ${position.quantity.toFixed(4)} ${execSymbol.replace("USDT", "")} @ $${sellPrice.toLocaleString()} | Resultado: ${pnlFormatted}. Robô finalizado (Relatório aberto na tela).`
      : `Vendeu ${position.quantity.toFixed(4)} ${execSymbol.replace("USDT", "")} @ $${sellPrice.toLocaleString()} | Resultado: ${pnlFormatted}. Relatório gerado com sucesso.`,
    variant: pnl >= 0 ? "default" : "destructive",
  });
  } finally {
    inFlightSells.delete(sellLockKey);
  }
}

/**
 * Manually takes profit or closes an active bot's position immediately at market price.
 */
