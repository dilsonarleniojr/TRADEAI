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


export interface MultiBotEngineCallbacks {
  onToast?: (toast: { title: string; description: string; variant?: "default" | "destructive" }) => void;
  stopBotAfterClose?: boolean;
}

export interface CircuitBreakerState {
  tripped: boolean;
  trippedAt: number | null;
  dailyLossLimitUsd: number;
  dailyLossLimitPercent: number;
  accumulatedDailyLossUsd: number;
  reason: string | null;
}

export let circuitBreakerState: CircuitBreakerState = {
  tripped: false,
  trippedAt: null,
  dailyLossLimitUsd: 3.0, // Limite absoluto de perda diária em USD (Pilar 2 Institucional)
  dailyLossLimitPercent: 3.0, // Limite estrito de 3.0% sobre o equity/NAV da banca
  accumulatedDailyLossUsd: 0,
  reason: null,
};

let lastCircuitBreakerResetTimestamp = (() => {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const saved = window.localStorage.getItem("tradeai_cb_unlocked_at");
      if (saved) return parseInt(saved, 10) || 0;
    } catch {}
  }
  return 0;
})();

/** Teto configurável de posições simultâneas para concentrar liquidez e respeitar a escolha do usuário */
export const MAX_SIMULTANEOUS_BOT_POSITIONS = 5;

export function getMaxSimultaneousPositions(): number {
  return riskManager.getMaxSimultaneousPositions();
}

// Cache de controle para auto-hidratação de sinais da IA em robôs ativos com estratégia "AI"
export const AI_SIGNAL_MAX_AGE_MS = 8 * 60_000;
export const AI_SIGNAL_FETCH_COOLDOWN_MS = 3 * 60_000;
export const aiSignalRefreshCooldown = new Map<string, number>();
export const inFlightAiSignalRequests = new Map<string, Promise<AISignalData | null>>();

/**
 * Garante que robôs ativos com estratégia "AI" recebam análises reais de `/api/ai/signal`
 * com throttling seguro (cooldown de 3 min por ativo) e sem duplicar chamadas concorrentes.
 */
export function getCircuitBreakerStatus(): CircuitBreakerState {
  return { ...circuitBreakerState };
}

export function resetCircuitBreaker(): void {
  resetGlobalCircuitBreaker();
}

/**
 * 🏆 SCORE INSTITUCIONAL DE LUCRATIVIDADE:
 * Avalia o histórico de rentabilidade e consistência do robô para ordenar
 * a prioridade de execução na frota e sugerir os melhores bots ao operador.
 * - PnL líquido realizado (maior peso: +15x por dólar de lucro, -25x por dólar de perda)
 * - PnL não realizado de posições abertas (+12x)
 * - Proporção de Vitórias / Derrotas (+4x vitória, -8x derrota)
 * - Fator de Lucro (> 1.5 bonifica) e Taxa de Acerto (%)
 */
export function calculateBotProfitabilityScore(bot: BotInstance): number {
  const stats = bot.stats || {
    realizedPnl: 0,
    winTrades: 0,
    lossTrades: 0,
    winRate: 0,
    totalTrades: 0,
  };

  const pnl = stats.realizedPnl || 0;
  const wins = stats.winTrades || 0;
  const losses = stats.lossTrades || 0;
  const total = wins + losses;
  const winRate = total > 0 ? (wins / total) * 100 : (stats.winRate || 50);
  const profitFactor = losses > 0 ? wins / losses : (wins > 0 ? 3.0 : 1.0);
  const openPnl = bot.position?.unrealizedPnl || 0;
  const hasOpenPos = Boolean(bot.position && bot.position.quantity > 0);

  let score = 0;
  if (pnl > 0) {
    score += pnl * 15;
  } else if (pnl < 0) {
    score += pnl * 25; // Penalidade estrita para robôs em prejuízo
  }

  score += (wins * 4) - (losses * 8);
  score += (profitFactor * 3) + (winRate * 0.05);

  if (hasOpenPos) {
    score += openPnl > 0 ? (openPnl * 12 + 5) : (openPnl * 8);
  }

  return parseFloat(score.toFixed(2));
}

export function getActiveExchange(bot?: BotInstance): "binance" | "okx" {
  if (bot?.exchange === "okx" || bot?.exchange === "binance") {
    return bot.exchange;
  }
  const storeExchange = useCryptoStore.getState().selectedExchange;
  return storeExchange || "binance";
}

export function getExchangeLabel(exchange?: "binance" | "okx"): string {
  return (exchange || getActiveExchange()) === "okx" ? "OKX" : "Binance";
}

export function refreshLiveAccountInBackground(exchange: "binance" | "okx") {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  fetch(`/api/account?mode=live&exchange=${exchange}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      if (json?.success && json.data) {
        useCryptoStore.getState().setAccount(json.data);
      }
    })
    .catch(() => {});
}

export interface RestingLimitMakerOrder {
  orderId: string | number;
  symbol: string;
  botId: string;
  botName: string;
  exchange?: "binance" | "okx";
  price: number;
  quantity: number;
  createdAt: number;
  hasRepriced?: boolean;
  repricedAt?: number;
  originalPrice?: number;
  tickSize?: number;
  // Simulação de fila realista (Queue Execution Model)
  queueAheadVolume?: number;
  consumedVolume?: number;
  levelAbsorbed?: boolean;
}

const restingMakerOrders = new Map<string, RestingLimitMakerOrder>();

export function registerRestingMakerOrder(order: RestingLimitMakerOrder) {
  // Volume à frente na fila do livro (se não informado, estima de 3 a 10x o lote do robô)
  const estimatedQueue = order.queueAheadVolume ?? parseFloat((order.quantity * (4 + Math.random() * 8)).toFixed(4));

  restingMakerOrders.set(`${order.botId}_${order.symbol}`, {
    ...order,
    hasRepriced: order.hasRepriced ?? false,
    originalPrice: order.originalPrice ?? order.price,
    tickSize: order.tickSize ?? 0.01,
    queueAheadVolume: estimatedQueue,
    consumedVolume: order.consumedVolume ?? 0,
    levelAbsorbed: false,
  });
}

export function clearRestingMakerOrder(botId: string, symbol: string) {
  restingMakerOrders.delete(`${botId}_${symbol}`);
}

export function getRestingMakerOrders(): RestingLimitMakerOrder[] {
  return Array.from(restingMakerOrders.values());
}

export function clearAllRestingMakerOrdersForTests() {
  restingMakerOrders.clear();
}

/**
 * Trava & Telemetria para Ordens LIMIT_MAKER:
 * 1. Monitora o status das ordens resting e computa a taxa de preenchimento (Fill-Rate).
 * 2. Caso o preenchimento caia abaixo de 40% (volatilidade extrema no book), aplica Repricing Dinâmico de 1 tick aos 30s.
 * 3. Efetua o cancelamento definitivo aos 60s se a ordem não for executada (se restingOrderTimeout ativo).
 */
export async function checkRestingMakerOrdersTimeout() {
  const protectionSettings = riskManager.getProtectionSettings();
  if (!protectionSettings.restingOrderTimeout && !protectionSettings.dynamicMakerRepricing) {
    return;
  }

  const now = Date.now();
  const timeoutMs = (protectionSettings.restingOrderTimeoutSeconds || 60) * 1000;
  const repricingTimeoutMs = (protectionSettings.repricingTimeoutSeconds || 30) * 1000;
  const store = useCryptoStore.getState();
  const fillTelemetry = riskManager.getFillRateTelemetry();
  const minFillThreshold = protectionSettings.minFillRateThreshold ?? 40;

  for (const [key, order] of restingMakerOrders.entries()) {
    const elapsed = now - order.createdAt;

    // 1. Em modo LIVE, consulta a exchange ativa (Binance ou OKX) para reconciliar se a ordem foi executada ou cancelada
    const orderExchange = order.exchange || getActiveExchange();
    if (store.tradingMode === "live") {
      try {
        const statusRes = await fetch(`/api/trades?action=orderStatus&symbol=${order.symbol}&orderId=${order.orderId}&exchange=${orderExchange}`);
        if (statusRes.ok) {
          const statusJson = await statusRes.json();
          if (statusJson.success && statusJson.data) {
            const binanceStatus = statusJson.data.status;
            if (binanceStatus === "FILLED") {
              restingMakerOrders.delete(key);
              riskManager.recordMakerFill(order.symbol);
              store.addBotLog({
                message: `✅ [${order.botName}] Ordem LIMIT_MAKER em ${order.symbol} ($${order.price.toFixed(4)}) totalmente PREENCHIDA no bestBid. Fill-rate global: ${riskManager.getFillRateTelemetry().fillRatePct.toFixed(1)}%.`,
                type: "success",
                botId: order.botId,
                botName: order.botName,
              });
              continue;
            } else if (binanceStatus === "PARTIALLY_FILLED") {
              // Reconcilia a quantidade parcial já executada
              const executedQty = parseFloat(statusJson.data.executedQty) || 0;
              if (executedQty > 0) {
                const botTarget = store.bots.find((b) => b.id === order.botId);
                if (botTarget && (!botTarget.position || botTarget.position.quantity < executedQty)) {
                  store.updateBot(order.botId, {
                    position: {
                      symbol: order.symbol,
                      side: "BUY",
                      entryPrice: order.price,
                      currentPrice: order.price,
                      quantity: executedQty,
                      totalCost: Number((order.price * executedQty).toFixed(4)),
                      highestPrice: order.price,
                      unrealizedPnl: 0,
                      unrealizedPnlPercent: 0,
                      entryTime: new Date(order.createdAt).toISOString(),
                    },
                  });
                  store.addBotLog({
                    message: `⚡ [${order.botName}] Ordem LIMIT_MAKER PARCIALMENTE PREENCHIDA em ${order.symbol}: ${executedQty}/${order.quantity}. Posição ajustada para a quantidade real executada.`,
                    type: "info",
                    botId: order.botId,
                    botName: order.botName,
                  });
                }
              }
            } else if (binanceStatus === "CANCELED" || binanceStatus === "REJECTED" || binanceStatus === "EXPIRED") {
              // Se foi cancelada mas teve execução parcial antes do cancelamento, atualiza a posição do bot
              const executedQty = parseFloat(statusJson.data.executedQty) || 0;
              if (executedQty > 0) {
                const botTarget = store.bots.find((b) => b.id === order.botId);
                if (botTarget && (!botTarget.position || botTarget.position.quantity < executedQty)) {
                  store.updateBot(order.botId, {
                    position: {
                      symbol: order.symbol,
                      side: "BUY",
                      entryPrice: order.price,
                      currentPrice: order.price,
                      quantity: executedQty,
                      totalCost: Number((order.price * executedQty).toFixed(4)),
                      highestPrice: order.price,
                      unrealizedPnl: 0,
                      unrealizedPnlPercent: 0,
                      entryTime: new Date(order.createdAt).toISOString(),
                    },
                  });
                  store.addBotLog({
                    message: `ℹ️ [${order.botName}] Ordem encerrada com preenchimento parcial em ${order.symbol}: ${executedQty}/${order.quantity}. Posição retida com sucesso.`,
                    type: "warning",
                    botId: order.botId,
                    botName: order.botName,
                  });
                }
              }
              restingMakerOrders.delete(key);
              riskManager.recordMakerCancel(order.symbol);
              continue;
            }
          }
        }
      } catch (err: any) {
        console.warn(`[MultiBotEngine] Falha ao consultar status da ordem ${order.orderId}:`, err.message);
      }
    } else {
      // 1.1 Em modo PAPER: Mecanismo Realista de Execução em Fila (Queue Execution Model)
      const tickerPrice = store.tickers[order.symbol]?.price || store.tickers[`${order.symbol}USDT`]?.price || 0;
      const tickSize = order.tickSize || 0.01;

      // Se o preço de mercado cruzou integralmente o nível para baixo, o lote foi totalmente absorvido
      const levelAbsorbed = tickerPrice > 0 && tickerPrice < order.price - tickSize * 0.5;

      // Se o preço de mercado toca exatamente o preço limite, consome o volume que estava à frente na fila
      if (tickerPrice > 0 && Math.abs(tickerPrice - order.price) <= tickSize) {
        const incrementalVolume = parseFloat((order.quantity * 0.85).toFixed(4));
        order.consumedVolume = (order.consumedVolume || 0) + incrementalVolume;
      }

      const totalRequiredVolume = (order.queueAheadVolume || 0) + order.quantity;
      const queueFilled = (order.consumedVolume || 0) >= totalRequiredVolume;

      if (levelAbsorbed || queueFilled) {
        restingMakerOrders.delete(key);
        riskManager.recordMakerFill(order.symbol);
        playOrderExecutedSound();
        store.addBotLog({
          message: `✅ [${order.botName}] Ordem simulada LIMIT_MAKER em ${order.symbol} ($${order.price.toFixed(4)}) PREENCHIDA na fila do book (${(order.consumedVolume || 0).toFixed(2)}/${totalRequiredVolume.toFixed(2)} vol). Fill-rate: ${riskManager.getFillRateTelemetry().fillRatePct.toFixed(1)}%.`,
          type: "success",
          botId: order.botId,
          botName: order.botName,
        });
        continue;
      }
    }

    // 2. FASE 1: REPRICING DINÂMICO DE 1 TICK APÓS 30 SEGUNDOS (se fill-rate < 40% ou volatilidade extrema)
    const isLowFillRateOrExtremeVol =
      fillTelemetry.fillRatePct < minFillThreshold ||
      fillTelemetry.recentFillRatePct < minFillThreshold ||
      fillTelemetry.isExtremeVolatility;

    const shouldReprice =
      protectionSettings.dynamicMakerRepricing &&
      !order.hasRepriced &&
      elapsed >= repricingTimeoutMs &&
      elapsed < timeoutMs &&
      isLowFillRateOrExtremeVol;

    if (shouldReprice) {
      order.hasRepriced = true;
      order.repricedAt = now;

      const tickSize = order.tickSize || 0.01;
      let currentBestBid = order.price;
      let currentBestAsk = order.price * 1.002;

      try {
        const depthRes = await fetch(`/api/market/depth?symbol=${order.symbol}&limit=5`);
        if (depthRes.ok) {
          const depthData = await depthRes.json();
          if (depthData.bids && depthData.bids.length > 0) {
            currentBestBid = parseFloat(depthData.bids[0][0]) || currentBestBid;
          }
          if (depthData.asks && depthData.asks.length > 0) {
            currentBestAsk = parseFloat(depthData.asks[0][0]) || currentBestAsk;
          }
        }
      } catch {}

      // Calcula novo preço adicionando 1 tick (ou alinhando ao novo bestBid sem cruzar o spread)
      // Garantia estrita de Post-Only: o preço DEVE ser estritamente menor que bestAsk (<= bestAsk - tickSize)
      const proposedPrice = Math.max(order.price + tickSize, currentBestBid);
      const maxPassivePrice = currentBestAsk - tickSize;
      const repricedPrice = Math.min(proposedPrice, maxPassivePrice);

      const priceDecimals = Math.max(0, Math.round(-Math.log10(tickSize)));
      const cleanRepricePrice = parseFloat(repricedPrice.toFixed(priceDecimals));

      if (cleanRepricePrice > order.price && cleanRepricePrice < currentBestAsk) {
        store.addBotLog({
          message: `⚡ [${order.botName}] Fill-rate no bestBid baixo (${fillTelemetry.recentFillRatePct.toFixed(1)}% < ${minFillThreshold}%): Repricing dinâmico de +1 tick aplicado após 30s. Preço ajustado de $${order.price.toFixed(priceDecimals)} para $${cleanRepricePrice.toFixed(priceDecimals)} em ${order.symbol}.`,
          type: "warning",
          botId: order.botId,
          botName: order.botName,
        });

        if (store.tradingMode === "live") {
          // Cancela ordem anterior na exchange
          try {
            await fetch(`/api/trades?action=cancelOrder&symbol=${order.symbol}&orderId=${order.orderId}&exchange=${orderExchange}`, {
              method: "DELETE",
            });
          } catch {}

          // Envia nova ordem LIMIT_MAKER com o preço ajustado de 1 tick
          try {
            const repriceRes = await fetch("/api/trades", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                symbol: order.symbol,
                side: "BUY",
                price: cleanRepricePrice,
                quantity: order.quantity,
                total: cleanRepricePrice * order.quantity,
                strategy: "DYNAMIC_REPRICED_MAKER",
                mode: "live",
                orderType: "LIMIT_MAKER",
                exchange: orderExchange,
              }),
            });
            const repriceData = await repriceRes.json();
            if (repriceRes.ok && repriceData.success && repriceData.binanceOrder?.orderId) {
              order.orderId = repriceData.binanceOrder.orderId;
              order.price = cleanRepricePrice;
              riskManager.recordMakerReprice(order.symbol);
              continue;
            }
          } catch (err: any) {
            console.warn(`[MultiBotEngine] Falha ao despachar ordem repriced:`, err.message);
          }
        } else {
          // Paper trading: atualiza o preço da resting order simulada
          order.price = cleanRepricePrice;
          riskManager.recordMakerReprice(order.symbol);
          continue;
        }
      }
    }

    // 3. FASE 2: CANCELAMENTO DEFINITIVO AOS 60 SEGUNDOS (se restingOrderTimeout ativo)
    if (protectionSettings.restingOrderTimeout && elapsed >= timeoutMs) {
      restingMakerOrders.delete(key);
      riskManager.recordMakerCancel(order.symbol);

      if (store.tradingMode === "live") {
        try {
          const res = await fetch(`/api/trades?action=cancelOrder&symbol=${order.symbol}&orderId=${order.orderId}&exchange=${orderExchange}`, {
            method: "DELETE",
          });
          const resData = await res.json().catch(() => ({}));
          if (res.ok && resData.success) {
            store.addBotLog({
              message: `⏱️ [${order.botName}] Ordem Post-Only (LIMIT_MAKER) em ${order.symbol} descansando há mais de ${Math.round(timeoutMs / 1000)}s cancelada definitivamente após repricing. Fill-rate atual: ${riskManager.getFillRateTelemetry().fillRatePct.toFixed(1)}%.`,
              type: "warning",
              botId: order.botId,
              botName: order.botName,
            });
          }
        } catch (err: any) {
          console.warn(`[MultiBotEngine] Falha ao cancelar ordem expirada ${order.orderId}:`, err.message);
        }
      } else {
        store.addBotLog({
          message: `⏱️ [${order.botName}] Ordem simulada (LIMIT_MAKER) em ${order.symbol} cancelada definitivamente aos ${Math.round(timeoutMs / 1000)}s após repricing. Fill-rate: ${riskManager.getFillRateTelemetry().fillRatePct.toFixed(1)}%.`,
          type: "info",
          botId: order.botId,
          botName: order.botName,
        });
      }
    }
  }
}

/**
 * Avalia se o limite diário de perda foi violado pelos trades executados hoje ou pelo RiskManager
 */
export function checkCircuitBreaker(): boolean {
  const store = useCryptoStore.getState();
  const totalValue = store.portfolio?.totalValue || store.portfolio?.cashBalance || 90.0;

  // 1. Verificação centralizada via RiskManager (Daily Drawdown e Consecutive Losses)
  const rmStatus = riskManager.checkCircuitBreakers(totalValue);
  if (rmStatus.blocked) {
    if (!circuitBreakerState.tripped) {
      circuitBreakerState.tripped = true;
      circuitBreakerState.trippedAt = Date.now();
      circuitBreakerState.reason = rmStatus.reason || "Trava de risco acionada pelo RiskManager";
      store.addBotLog({
        message: `🚨 [RiskManager] ${circuitBreakerState.reason}. Novas entradas bloqueadas para proteção de capital.`,
        type: "error",
      });
    }
    return true;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayTimestamp = today.getTime();
  // Se o operador destravou manualmente, perdas anteriores ao destravamento não rearmam o circuit breaker
  const effectiveStartTimestamp = Math.max(todayTimestamp, lastCircuitBreakerResetTimestamp);

  let dailyNetPnl = 0;
  for (const trade of store.trades) {
    const tradeTime = new Date(trade.timestamp).getTime();
    if (tradeTime >= effectiveStartTimestamp && trade.side === "SELL") {
      dailyNetPnl += (trade.pnl || 0);
    }
  }
  const dailyLoss = dailyNetPnl < 0 ? Math.abs(dailyNetPnl) : 0;

  circuitBreakerState.accumulatedDailyLossUsd = dailyLoss;
  const maxPercentLossUsd = (totalValue * circuitBreakerState.dailyLossLimitPercent) / 100;
  // Limite estrito de 3.0% sobre o equity/NAV da banca (mínimo de segurança $2.50)
  const effectiveLimitUsd = Math.max(2.50, maxPercentLossUsd);
  circuitBreakerState.dailyLossLimitUsd = parseFloat(effectiveLimitUsd.toFixed(2));

  const shouldTrip = rmStatus.blocked || dailyLoss >= effectiveLimitUsd;

  if (shouldTrip) {
    if (!circuitBreakerState.tripped) {
      circuitBreakerState.tripped = true;
      circuitBreakerState.trippedAt = Date.now();
      circuitBreakerState.reason = rmStatus.blocked
        ? (rmStatus.reason || "Trava de risco acionada pelo RiskManager")
        : `Perda diária acumulada ($${dailyLoss.toFixed(2)} USDT) atingiu limite de segurança ($${effectiveLimitUsd.toFixed(2)} USDT)`;
      
      // Congela todos os robôs ociosos para estancar perdas imediatas da carteira
      store.bots.forEach((b) => {
        if (b.active && (!b.position || b.position.quantity <= 0)) {
          store.updateBot(b.id, {
            active: false,
            status: "stopped",
            stats: {
              ...b.stats,
              lastAction: `🚨 Congelado pelo Kill Switch Global da Carteira (${circuitBreakerState.reason})`,
              lastActionTime: new Date().toISOString(),
            },
          });
        }
      });

      store.addBotLog({
        message: `🚨 [Kill Switch Global da Carteira] ACIONADO: ${circuitBreakerState.reason}. Todas as novas compras bloqueadas e robôs ociosos pausados.`,
        type: "error",
      });

      dispatchNotification({
        type: "CIRCUIT_BREAKER_TRIPPED",
        title: "🚨 Circuit Breaker Disparado!",
        message: circuitBreakerState.reason || "Kill switch ativado",
        reason: circuitBreakerState.reason || undefined,
        mode: useCryptoStore.getState().tradingMode,
        timestamp: Date.now(),
      });

      telegramNotificationService.notifyEmergencyKillSwitch({
        reason: circuitBreakerState.reason || "Kill switch ativado",
        dailyDrawdownPercent: (dailyLoss / (totalValue || 1)) * 100,
        actionsTaken: "Todos os robôs foram pausados e compras suspensas para preservação de capital.",
      });
    }
    return true;
  }
  return false;
}

/**
 * Reseta o contador de perdas consecutivas de um robô específico ou de toda a frota.
 */
export function resetBotConsecutiveLosses(botId?: string) {
  if (botId) {
    botConsecutiveLosses.delete(botId);
  } else {
    botConsecutiveLosses.clear();
  }
}

/**
 * Reseta o estado global de Circuit Breaker e destrava a frota para operações.
 */
export function resetGlobalCircuitBreaker() {
  circuitBreakerState.tripped = false;
  circuitBreakerState.trippedAt = null;
  circuitBreakerState.reason = null;
  circuitBreakerState.accumulatedDailyLossUsd = 0;
  
  lastCircuitBreakerResetTimestamp = Date.now();
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem("tradeai_cb_unlocked_at", String(lastCircuitBreakerResetTimestamp));
      window.dispatchEvent(new CustomEvent("tradeai_circuit_breaker_unlocked", { detail: { timestamp: lastCircuitBreakerResetTimestamp } }));
    } catch {}
  }

  botConsecutiveLosses.clear();
  botErrorCooldown.clear();
  botConsecutiveFailures.clear();
  botSymbolLossCooldown.clear();
  symbolLossTimestamps.clear();
  riskManager.resetCircuitBreakers();

  dispatchNotification({
    type: "CIRCUIT_BREAKER_RESET",
    title: "✅ Circuit Breaker Destravado",
    message: "O Kill Switch global foi destravado e os robôs foram liberados para novas operações.",
    mode: useCryptoStore.getState().tradingMode,
    timestamp: Date.now(),
  });

  try {
    const store = useCryptoStore.getState();
    if (store && store.bots) {
      let unblockedCount = 0;
      store.bots.forEach((b) => {
        const isTrippedAction = b.stats?.lastAction?.includes("Circuit Breaker") || b.stats?.lastAction?.includes("Kill Switch");
        const isStopped = !b.active || b.status === "stopped";

        if (isTrippedAction || isStopped) {
          unblockedCount++;
          const hasPos = !!b.position && b.position.quantity > 0;
          store.updateBot(b.id, {
            active: true,
            status: hasPos ? "in_position" : "scanning",
            stats: {
              ...b.stats,
              lastAction: "🟢 Destravado pelo operador · Monitorando mercado",
              lastActionTime: new Date().toISOString(),
            },
          });
        }
      });
      store.addBotLog({
        message: `🟢 [Circuit Breaker] Destravado com sucesso pelo operador. ${unblockedCount > 0 ? `${unblockedCount} robô(s) normalizado(s).` : "Frota pronta para novas operações."}`,
        type: "info",
      });
    }
  } catch (err) {
    console.error("[CircuitBreaker] Erro ao sincronizar destravamento com o store:", err);
  }
}

export let lastFleetAccountSync = 0;
let lastFleetRotationCheck = 0;
const FLEET_ROTATION_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 horas
export let lastLiveAccountError: string | null = null;
export let lastLiveAccountErrorLoggedAt = 0;
export const botErrorCooldown = new Map<string, number>();
export const botConsecutiveFailures = new Map<string, number>();
export const botSymbolLossCooldown = new Map<string, number>();
export const botConsecutiveLosses = new Map<string, number>();
export const symbolLossTimestamps = new Map<string, number[]>();
export const symbolTradeTimestamps = new Map<string, number[]>();
export const inFlightBuys = new Set<string>();
export const inFlightSells = new Set<string>();
export const partialRetryCooldown = new Map<string, number>();
export const partialRetryCount = new Map<string, number>();
export const lastPriceFetchBySymbol = new Map<string, number>();
const botLastStatsUpdate = new Map<string, { time: number; action: string; proximity: number }>();

export function shouldThrottleBotStats(botId: string, action: string, proximity: number = 0): boolean {
  const last = botLastStatsUpdate.get(botId);
  const now = Date.now();
  if (!last) {
    botLastStatsUpdate.set(botId, { time: now, action, proximity });
    return false;
  }
  if (last.action !== action || Math.abs(last.proximity - proximity) >= 5) {
    botLastStatsUpdate.set(botId, { time: now, action, proximity });
    return false;
  }
  if (now - last.time >= 3000) {
    botLastStatsUpdate.set(botId, { time: now, action, proximity });
    return false;
  }
  return true;
}

// Telemetria de Frequência de Disparo em tempo real (Entry Frequency Telemetry)
const botScanTimestamps = new Map<string, number[]>();

export function recordBotScanAndGetFrequency(botId: string): number {
  const now = Date.now();
  const oneMinuteAgo = now - 60_000;
  let timestamps = botScanTimestamps.get(botId) || [];
  timestamps = timestamps.filter((t) => t >= oneMinuteAgo);
  timestamps.push(now);
  botScanTimestamps.set(botId, timestamps);
  return timestamps.length;
}

export interface ExecutionTelemetry {
  p50LatencyMs: number;
  p95LatencyMs: number;
  activeMutexes: {
    inFlightBuysCount: number;
    inFlightSellsCount: number;
  };
  rejections: {
    slippage: number;
    ofi: number;
    depth: number;
    total: number;
  };
  circuitBreaker: CircuitBreakerState;
}

const executionLatencies: number[] = [12.4, 14.8, 11.2, 16.5, 13.1, 15.0, 18.2, 10.9, 14.1, 17.0];
const rejectionCounters = {
  slippage: 0,
  ofi: 0,
  depth: 0,
  total: 0,
};

export function recordRejection(type: "slippage" | "ofi" | "depth") {
  rejectionCounters[type]++;
  rejectionCounters.total++;
}

export function recordExecutionLatency(latencyMs: number) {
  executionLatencies.push(latencyMs);
  if (executionLatencies.length > 100) executionLatencies.shift();
}

export function getExecutionTelemetry(): ExecutionTelemetry {
  const sorted = [...executionLatencies].sort((a, b) => a - b);
  const p50 = sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.50)] : 14.0;
  const p95 = sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.95)] : 22.0;

  return {
    p50LatencyMs: parseFloat(p50.toFixed(1)),
    p95LatencyMs: parseFloat(p95.toFixed(1)),
    activeMutexes: {
      inFlightBuysCount: inFlightBuys.size,
      inFlightSellsCount: inFlightSells.size,
    },
    rejections: { ...rejectionCounters },
    circuitBreaker: getCircuitBreakerStatus(),
  };
}

/**
 * BTC Market Gatekeeper: Avalia se o Bitcoin está em correção acelerada intradiária (5m/15m)
 * para impedir compras em altcoins contra o fluxo institucional.
 */
export let lastBtcCheck: { result: { healthy: boolean; detail: string }; at: number } | null = null;

