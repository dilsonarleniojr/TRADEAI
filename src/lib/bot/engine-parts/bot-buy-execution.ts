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


export async function executeBotBuy({
  bot,
  targetSymbol,
  buyPrice,
  quantity,
  total,
  customReason,
  dynamicTakeProfit,
  dynamicStopLoss,
  relativeAtrAtEntry,
  orderBook,
  callbacks,
}: {
  bot: BotInstance;
  targetSymbol?: string;
  buyPrice: number;
  quantity: number;
  total: number;
  customReason?: string;
  dynamicTakeProfit?: number;
  dynamicStopLoss?: number;
  relativeAtrAtEntry?: number;
  orderBook?: any;
  callbacks?: MultiBotEngineCallbacks;
}) {
  const store = useCryptoStore.getState();
  const { tradingMode } = store;
  const execSymbol = targetSymbol || bot.symbol;

  if (inFlightBuys.has(execSymbol)) {
    return;
  }
  inFlightBuys.add(execSymbol);

  try {
    // Pre-check de profundidade e liquidez institucional L2 antes de despachar a ordem
    // 1. Recusar ordens que excedam 70% da liquidez dos top-10 níveis de ask
    if (orderBook && orderBook.askVolume > 0 && total > orderBook.askVolume * 0.70) {
      recordRejection("depth");
      store.addBotLog({
        message: `⚠️ [${bot.name}] Pre-check L2: Ordem ($${total.toFixed(2)}) excede 70% da profundidade do book ($${orderBook.askVolume.toFixed(2)}). Entrada abortada para prevenir slippage.`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }

    // 2. Bloquear entradas quando o Order Flow Imbalance (OFI) indicar pressão vendedora no book
    const ofi = orderBook?.orderFlowImbalance ?? orderBook?.ofi;
    if (typeof ofi === "number" && ofi < -0.30) {
      recordRejection("ofi");
      store.addBotLog({
        message: `⚠️ [${bot.name}] Pre-check L2: Desequilíbrio do fluxo de ordens negativo (OFI = ${ofi.toFixed(2)} < -0.30). Pressão vendedora no book. Entrada abortada.`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }

    // 3. Estimativa dinâmica de slippage real percorrendo o book L2
    const estimatedSlippage = estimateDepthSlippage(execSymbol, total, "BUY");
    const maxSlippageTolerance = bot.slippageTolerance || 0.35;
    if (estimatedSlippage > maxSlippageTolerance) {
      recordRejection("slippage");
      store.addBotLog({
        message: `⚠️ [${bot.name}] Pre-check L2: Slippage dinâmico estimado (${estimatedSlippage.toFixed(2)}%) excede a tolerância de risco (${maxSlippageTolerance.toFixed(2)}%). Entrada abortada.`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }

    const executionId = `exec_buy_${bot.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const riskParams: RiskParams = {
      riskPerTradePercent: bot.riskPerTradePercent || 35.0,
      maxOrderUsd: 150.0,
      slippageTolerancePercent: bot.slippageTolerance || 0.35,
      stopLossPercent: dynamicStopLoss || bot.stopLoss,
      takeProfitPercent: dynamicTakeProfit || bot.takeProfit,
      holdingTimeLimitMinutes: bot.timeStopMinutes || bot.maxHoldingMinutes || 60,
    };
    const marketSnapshot: MarketSnapshot = {
      refPrice: buyPrice,
      bidPrice: orderBook?.bestBid,
      askPrice: orderBook?.bestAsk,
      spreadPercent: orderBook?.spreadPercent,
      orderBookRatio: orderBook?.bidAskRatio,
      timestamp: Date.now(),
    };

    // Preço limite e tipo de ordem:
    // Se postOnlyMakerOrders estiver ativo, usa LIMIT_MAKER apregoado no bestBid (taxa zero maker e zero slippage).
    // Caso contrário, opera com ordem a mercado MARKET (taker imediato).
    const protectionSettings = riskManager.getProtectionSettings();
    const isPostOnly = protectionSettings.postOnlyMakerOrders;
    const makerLimitPrice = isPostOnly
      ? ((orderBook?.bestBid && orderBook.bestBid > 0 && orderBook.bestBid <= buyPrice)
          ? orderBook.bestBid
          : parseFloat((buyPrice * 0.9998).toFixed(6)))
      : buyPrice;

    const activeExchange = getActiveExchange(bot);
    const exchangeLabel = getExchangeLabel(activeExchange);

    const trade: TradeData = {
      id: `trade-${bot.id}-${Date.now()}`,
      executionId,
      algorithmVersion: bot.algorithmVersion || "v2.5.0-institutional",
      symbol: execSymbol,
      side: "BUY",
      price: makerLimitPrice,
      quantity,
      total,
      strategy: customReason || bot.strategy,
      mode: tradingMode,
      pnl: 0,
      timestamp: new Date().toISOString(),
      botId: bot.id,
      botName: bot.name,
      exchange: activeExchange,
      riskParams,
      marketSnapshot,
      slippagePercent: estimatedSlippage,
      orderType: isPostOnly ? "LIMIT_MAKER" : "MARKET",
      limitPrice: isPostOnly ? makerLimitPrice : undefined,
    };

    let executedTrade: TradeData = trade;

  if (tradingMode === "live") {
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(trade),
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        store.addBotLog({
          message: `🔴 [${bot.name}] Falha na ${exchangeLabel}: ${result.error || "Erro de execução"}`,
          type: "error",
          botId: bot.id,
          botName: bot.name,
        });
        store.updateBot(bot.id, {
          stats: {
            ...bot.stats,
            lastAction: `Erro na ${exchangeLabel}: ${result.error || "Ordem rejeitada"}`,
            lastActionTime: new Date().toISOString(),
          },
        });
        // Cooldown de 20s para evitar floodar logs a cada ciclo quando a exchange rejeita
        botErrorCooldown.set(bot.id, Date.now() + 20_000);
        return;
      }

      executedTrade = {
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

      // Se a ordem for LIMIT_MAKER, registra telemetria de preenchimento e ordem descansando no livro
      if (isPostOnly) {
        riskManager.recordMakerOrder(execSymbol);
        if (result.binanceOrder?.status === "FILLED") {
          riskManager.recordMakerFill(execSymbol);
        } else if ((protectionSettings.restingOrderTimeout || protectionSettings.dynamicMakerRepricing) && result.binanceOrder?.orderId && result.binanceOrder?.status === "NEW") {
          const approxTickSize = buyPrice >= 1000 ? 0.01 : buyPrice >= 1 ? 0.001 : buyPrice >= 0.01 ? 0.0001 : 0.000001;
          registerRestingMakerOrder({
            orderId: result.binanceOrder.orderId,
            symbol: execSymbol,
            botId: bot.id,
            botName: bot.name,
            exchange: activeExchange,
            price: makerLimitPrice,
            quantity: trade.quantity,
            createdAt: Date.now(),
            tickSize: approxTickSize,
          });
        }
      }
    } catch (e: any) {
      store.addBotLog({
        message: `🔴 [${bot.name}] Erro de conexão com a ${exchangeLabel}: ${e.message}`,
        type: "error",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }
  } else {
    // Paper mode: sincroniza atômico com SQLite e store
    if (isPostOnly) {
      riskManager.recordMakerOrder(execSymbol);
      if (protectionSettings.restingOrderTimeout || protectionSettings.dynamicMakerRepricing) {
        const approxTickSize = buyPrice >= 1000 ? 0.01 : buyPrice >= 1 ? 0.001 : buyPrice >= 0.01 ? 0.0001 : 0.000001;
        registerRestingMakerOrder({
          orderId: `paper-${Date.now()}-${bot.id}`,
          symbol: execSymbol,
          botId: bot.id,
          botName: bot.name,
          price: makerLimitPrice,
          quantity: trade.quantity,
          createdAt: Date.now(),
          tickSize: approxTickSize,
        });
      } else {
        riskManager.recordMakerFill(execSymbol);
      }
    }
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
        .catch((e) => console.warn("[MultiBotEngine] Aviso ao persistir trade simulado:", e.message));
    } catch {}

    store.addTrade(trade);
    store.applyTradeToPortfolio(trade);
  }

  // Feedback Sonoro de Confirmação de Ordem
  playOrderExecutedSound();

  // Create BotPosition com valores reais executados
  const finalQty = (executedTrade.quantity && executedTrade.quantity > 0) ? executedTrade.quantity : quantity;
  const finalPrice = (executedTrade.price && executedTrade.price > 0) ? executedTrade.price : buyPrice;
  const finalTotal = (executedTrade.total && executedTrade.total > 0) ? executedTrade.total : total;

  const newPosition: BotPosition = {
    symbol: execSymbol,
    side: "BUY",
    entryPrice: finalPrice,
    currentPrice: finalPrice,
    quantity: finalQty,
    totalCost: finalTotal,
    highestPrice: finalPrice,
    lowestPrice: finalPrice,
    maePrice: finalPrice,
    maePercent: 0,
    mfePrice: finalPrice,
    mfePercent: 0,
    unrealizedPnl: 0,
    unrealizedPnlPercent: 0,
    entryTime: new Date().toISOString(),
    entryTimestampMs: Date.now(),
    mode: tradingMode,
    dynamicTakeProfit,
    dynamicStopLoss,
    relativeAtrAtEntry,
  };

  store.updateBotPosition(bot.id, newPosition);
  store.recordBotTrade(bot.id, trade, 0);

  // Notificação Assíncrona via Telegram
  telegramNotificationService.notifyOrderExecution({
    symbol: execSymbol,
    side: "BUY",
    price: finalPrice,
    quantity: finalQty,
    totalUsd: finalTotal,
    mode: tradingMode,
    strategy: bot.strategy,
    riskPerTradePercent: bot.riskPerTradePercent,
    stopLossPrice: dynamicStopLoss ? finalPrice * (1 - dynamicStopLoss / 100) : (bot.stopLoss ? finalPrice * (1 - bot.stopLoss / 100) : undefined),
    takeProfitPrice: dynamicTakeProfit ? finalPrice * (1 + dynamicTakeProfit / 100) : (bot.takeProfit ? finalPrice * (1 + bot.takeProfit / 100) : undefined),
  });

  const effectiveTarget = dynamicTakeProfit || bot.takeProfit;
  const targetProfitPrice = (buyPrice * (1 + effectiveTarget / 100)).toFixed(4);
  const modeTag = tradingMode === "live" ? "🟢 [REAL]" : "🔷 [SIMULADO]";
  const atrTag = dynamicTakeProfit ? ` (Alvo ATR: +${dynamicTakeProfit}% | Stop: -${dynamicStopLoss || bot.stopLoss}%)` : "";

  store.addBotLog({
    message: `🚀 ${modeTag} [${bot.name}] COMPRA executada em ${execSymbol.replace("USDT", "")}! Preço: $${buyPrice.toLocaleString()} | Alvo de Lucro: +${effectiveTarget}% ($${targetProfitPrice})${atrTag}`,
    type: "buy",
    botId: bot.id,
    botName: bot.name,
  });

  dispatchNotification({
    type: "TRADE_ENTRY",
    title: `🚀 Entrada de Trade: ${execSymbol.replace("USDT", "")}`,
    message: `Robô ${bot.name} comprou ${finalQty.toFixed(4)} ${execSymbol.replace("USDT", "")} a $${buyPrice.toLocaleString()} (${bot.strategy}).`,
    symbol: execSymbol,
    side: "BUY",
    price: buyPrice,
    quantity: finalQty,
    strategy: bot.strategy,
    botName: bot.name,
    mode: tradingMode,
    timestamp: Date.now(),
  });

  callbacks?.onToast?.({
    title: `🤖 ${bot.name} ${modeTag}`,
    description: `Comprou ${finalQty.toFixed(4)} ${execSymbol.replace("USDT", "")} @ $${buyPrice.toLocaleString()} (Alvo: +${effectiveTarget}%)${atrTag}`,
    variant: "default",
  });
  } finally {
    inFlightBuys.delete(execSymbol);
  }
}

/**
 * Executes a Smart DCA Re-entry order in support to lower average entry price.
 */
export async function executeBotDcaReentry({
  bot,
  position,
  currentPrice,
  gainPercent,
  currentRsi,
  callbacks,
}: {
  bot: BotInstance;
  position: BotPosition;
  currentPrice: number;
  gainPercent: number;
  currentRsi: number;
  callbacks?: MultiBotEngineCallbacks;
}) {
  const store = useCryptoStore.getState();
  const { tradingMode } = store;
  const cash = store.portfolio.cashBalance;
  const execSymbol = position.symbol || bot.symbol;

  const multiplier = bot.dcaMultiplier ?? 1.0;
  const baseAllocation = bot.allocationAmount || 10;
  const maxSafeCash = Math.max(0, cash * 0.95);
  const targetSpend = Math.max(5.20, Math.min(maxSafeCash, baseAllocation * multiplier));

  if (targetSpend < 5.20 || targetSpend > cash) {
    return;
  }

  const dcaQuantity = parseFloat((targetSpend / currentPrice).toFixed(6));
  const dcaTotal = parseFloat((dcaQuantity * currentPrice).toFixed(2));

  const activeExchange = getActiveExchange(bot);
  const exchangeLabel = getExchangeLabel(activeExchange);

  const dcaTrade: TradeData = {
    id: `dca-${bot.id}-${Date.now()}`,
    symbol: execSymbol,
    side: "BUY",
    price: currentPrice,
    quantity: dcaQuantity,
    total: dcaTotal,
    strategy: `${bot.strategy} (DCA Suporte RSI ${currentRsi.toFixed(0)})`,
    mode: tradingMode,
    pnl: 0,
    timestamp: new Date().toISOString(),
    botId: bot.id,
    botName: bot.name,
    exchange: activeExchange,
  };

  let executedTrade: TradeData = dcaTrade;

  if (tradingMode === "live") {
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dcaTrade),
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        store.addBotLog({
          message: `🔴 [${bot.name}] Falha na ${exchangeLabel} ao executar DCA: ${result.error || "Ordem rejeitada"}`,
          type: "warning",
          botId: bot.id,
          botName: bot.name,
        });
        return;
      }
      executedTrade = {
        ...dcaTrade,
        price: result.data?.price ?? result.trade?.price ?? dcaTrade.price,
        quantity: result.data?.quantity ?? result.trade?.quantity ?? dcaTrade.quantity,
        total: result.data?.total ?? result.trade?.total ?? dcaTrade.total,
        id: result.data?.id ?? result.trade?.id ?? dcaTrade.id,
      };
      store.addTrade(executedTrade);
      store.applyTradeToPortfolio(executedTrade);
      if (result.account) store.setAccount(result.account);
      else refreshLiveAccountInBackground(activeExchange);
    } catch (e: any) {
      store.addBotLog({
        message: `🔴 [${bot.name}] Erro de rede ao executar DCA: ${e.message}`,
        type: "warning",
        botId: bot.id,
        botName: bot.name,
      });
      return;
    }
  } else {
    // Paper mode
    try {
      fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dcaTrade),
      })
        .then((res) => res.json())
        .then((result) => {
          if (result.success && result.account) {
            useCryptoStore.getState().setAccount(result.account);
          }
        })
        .catch(() => {});
    } catch {}

    store.addTrade(dcaTrade);
    store.applyTradeToPortfolio(dcaTrade);
  }

  const finalQty = executedTrade.quantity || dcaQuantity;
  const finalTotal = executedTrade.total || dcaTotal;

  // Calcula novo preço médio ponderado
  const prevTotalCost = position.totalCost || position.entryPrice * position.quantity;
  const newTotalQty = position.quantity + finalQty;
  const newTotalCost = prevTotalCost + finalTotal;
  const newAvgPrice = parseFloat((newTotalCost / newTotalQty).toFixed(6));
  const newDcaCount = (position.dcaCount || 0) + 1;

  const updatedPosition: BotPosition = {
    ...position,
    entryPrice: newAvgPrice,
    quantity: newTotalQty,
    totalCost: newTotalCost,
    currentPrice,
    dcaCount: newDcaCount,
    isBreakEvenArmed: false, // Rearma o break-even a partir do novo preço médio reduzido
    isTakeProfitArmed: false,
    tpPeakPrice: undefined,
  };

  store.updateBotPosition(bot.id, updatedPosition);
  store.recordBotTrade(bot.id, executedTrade, 0);

  const modeTag = tradingMode === "live" ? "🟢 [REAL]" : "🔷 [SIMULADO]";
  store.addBotLog({
    message: `🔄 ${modeTag} [${bot.name}] DCA INTELIGENTE EXECUTADO em suporte (RSI ${currentRsi.toFixed(0)})! Preço Médio reduzido de $${position.entryPrice.toFixed(4)} para $${newAvgPrice.toFixed(4)} (Recuo: ${gainPercent.toFixed(2)}%)`,
    type: "buy",
    botId: bot.id,
    botName: bot.name,
  });

  callbacks?.onToast?.({
    title: `🔄 DCA Inteligente [${bot.name}]`,
    description: `Preço médio de ${execSymbol.replace("USDT", "")} otimizado para $${newAvgPrice.toFixed(4)} (RSI ${currentRsi.toFixed(0)})`,
    variant: "default",
  });
}

/**
 * Executes a PARTIAL SELL (Scale-Out 50%) to bank quick profit and lock the rest at Break-Even.
 */

export async function ensureFreshAiSignalForSymbol(
  symbol: string,
  ticker?: Partial<TickerData>,
  force = false
): Promise<AISignalData | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  const cleanSymbol = normalizeTradingSymbol(symbol);
  if (!cleanSymbol || cleanSymbol === "AUTO" || cleanSymbol === "AUTOUSDT") return null;

  const store = useCryptoStore.getState();
  const existing = store.aiSignals.find((s) => s.symbol === cleanSymbol);
  if (!force && existing?.createdAt) {
    const ageMs = Date.now() - new Date(existing.createdAt).getTime();
    if (!Number.isNaN(ageMs) && ageMs <= AI_SIGNAL_MAX_AGE_MS) {
      return existing;
    }
  }

  const inFlight = inFlightAiSignalRequests.get(cleanSymbol);
  if (inFlight) return inFlight;

  const lastAttempt = aiSignalRefreshCooldown.get(cleanSymbol) || 0;
  if (!force && Date.now() - lastAttempt < AI_SIGNAL_FETCH_COOLDOWN_MS) {
    return existing || null;
  }

  aiSignalRefreshCooldown.set(cleanSymbol, Date.now());
  const liveTicker = ticker || store.tickers?.[cleanSymbol];

  const promise = (async (): Promise<AISignalData | null> => {
    try {
      const res = await fetch("/api/ai/signal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(18_000),
        body: JSON.stringify({
          symbol: cleanSymbol,
          price: liveTicker?.price ?? 0,
          priceChange24h: liveTicker?.priceChangePercent ?? 0,
          volume: liveTicker?.volume ?? 0,
          quoteVolume: liveTicker?.quoteVolume ?? 0,
          high24h: liveTicker?.high ?? 0,
          low24h: liveTicker?.low ?? 0,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json?.signal) return null;

      const raw = json.signal;
      if (raw.agent_error) {
        return null;
      }

      const rawConf = typeof raw.confidence === "number" ? raw.confidence : (raw.confidence_score ?? 0) / 100;
      const normalizedConf = rawConf > 1 ? rawConf / 100 : rawConf;
      const mappedSignal: AISignalData = {
        id: `ai-bot-${cleanSymbol}-${Date.now()}`,
        symbol: cleanSymbol,
        action: raw.action || raw.signal || "HOLD",
        confidence: normalizedConf,
        reasoning: raw.reasoning || raw.key_driver || "Análise quantitativa de IA",
        priceAtSignal: Number(liveTicker?.price ?? 0),
        stopLoss: Number(raw.stopLoss ?? raw.stop_loss ?? 0),
        takeProfit: Number(raw.takeProfit ?? raw.take_profit ?? 0),
        createdAt: new Date().toISOString(),
        signal: raw.signal,
        confidence_score: raw.confidence_score,
        risk_reward_ratio: raw.risk_reward_ratio,
        key_driver: raw.key_driver,
        risk_warning: raw.risk_warning,
        vetoed: raw.vetoed,
        veto_reason: raw.veto_reason,
        flow_context: raw.flow_context,
      };

      const currentSignals = useCryptoStore.getState().aiSignals || [];
      useCryptoStore.getState().setAiSignals([
        mappedSignal,
        ...currentSignals.filter((s) => s.symbol !== cleanSymbol),
      ]);
      return mappedSignal;
    } catch {
      return null;
    } finally {
      inFlightAiSignalRequests.delete(cleanSymbol);
    }
  })();

  inFlightAiSignalRequests.set(cleanSymbol, promise);
  return promise;
}

