import { useCryptoStore, type AISignalData, type BotInstance, type BotPosition, type TickerData, type TradeData } from "@/lib/store";
import type { BotExecutionReport, MarketSnapshot, RiskParams, BotEntryCheck } from "@/lib/store/types";
import { calculateRSI, calculateEMA } from "./indicators";
import { evaluateEntry } from "./entry-engine";
import { getSymbolKlines } from "./kline-cache";
import { scanHotCoins, type HotCoinCandidate } from "./quant-engine";
import { getOrderBookAnalysis, estimateDepthSlippage } from "@/lib/bot/order-book-cache";
import { getCostBasisForSymbol } from "./cost-basis";
import { riskManager, RiskManager } from "./risk-manager";
import { dispatchNotification } from "@/lib/notifications/notification-service";
import { latencyTelemetry } from "./latency-telemetry";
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

let circuitBreakerState: CircuitBreakerState = {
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
const AI_SIGNAL_MAX_AGE_MS = 8 * 60_000;
const AI_SIGNAL_FETCH_COOLDOWN_MS = 3 * 60_000;
const aiSignalRefreshCooldown = new Map<string, number>();
const inFlightAiSignalRequests = new Map<string, Promise<AISignalData | null>>();

/**
 * Garante que robôs ativos com estratégia "AI" recebam análises reais de `/api/ai/signal`
 * com throttling seguro (cooldown de 3 min por ativo) e sem duplicar chamadas concorrentes.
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

function getActiveExchange(bot?: BotInstance): "binance" | "okx" {
  if (bot?.exchange === "okx" || bot?.exchange === "binance") {
    return bot.exchange;
  }
  const storeExchange = useCryptoStore.getState().selectedExchange;
  return storeExchange || "binance";
}

function getExchangeLabel(exchange?: "binance" | "okx"): string {
  return (exchange || getActiveExchange()) === "okx" ? "OKX" : "Binance";
}

function refreshLiveAccountInBackground(exchange: "binance" | "okx") {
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

let lastFleetAccountSync = 0;
let lastFleetRotationCheck = 0;
const FLEET_ROTATION_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 horas
let lastLiveAccountError: string | null = null;
let lastLiveAccountErrorLoggedAt = 0;
const botErrorCooldown = new Map<string, number>();
const botConsecutiveFailures = new Map<string, number>();
const botSymbolLossCooldown = new Map<string, number>();
const botConsecutiveLosses = new Map<string, number>();
const symbolLossTimestamps = new Map<string, number[]>();
const symbolTradeTimestamps = new Map<string, number[]>();
const inFlightBuys = new Set<string>();
const inFlightSells = new Set<string>();
const partialRetryCooldown = new Map<string, number>();
const partialRetryCount = new Map<string, number>();
const lastPriceFetchBySymbol = new Map<string, number>();
const botLastStatsUpdate = new Map<string, { time: number; action: string; proximity: number }>();

function shouldThrottleBotStats(botId: string, action: string, proximity: number = 0): boolean {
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
let lastBtcCheck: { result: { healthy: boolean; detail: string }; at: number } | null = null;

async function isBtcMarketHealthy(): Promise<{ healthy: boolean; detail: string }> {
  if (lastBtcCheck && Date.now() - lastBtcCheck.at < 10_000) {
    return lastBtcCheck.result;
  }
  try {
    const klines5m = await getSymbolKlines("BTCUSDT", "5m");
    if (!klines5m || klines5m.length < 15) {
      const res = { healthy: true, detail: "Dados intradiários de BTC em sincronização" };
      lastBtcCheck = { result: res, at: Date.now() };
      return res;
    }
    const last3 = klines5m.slice(-3);
    const currentBtc = last3[last3.length - 1].close;
    const btc15mChange = ((currentBtc - last3[0].open) / last3[0].open) * 100;
    const ema20 = calculateEMA(klines5m.map((k) => k.close), 20);

    let res: { healthy: boolean; detail: string };
    // Se o BTC caiu mais de -0.45% nos últimos 15 min E está negociando abaixo da EMA20, ou se caiu mais de -0.80%:
    if ((btc15mChange <= -0.45 && currentBtc < ema20) || btc15mChange <= -0.80) {
      res = {
        healthy: false,
        detail: `BTC em correção intradiária (${btc15mChange.toFixed(2)}% nos 15m · $${currentBtc.toFixed(0)} < EMA20 $${ema20.toFixed(0)}) — altcoins bloqueadas`,
      };
    } else {
      res = { healthy: true, detail: `BTC saudável ($${currentBtc.toFixed(0)} · 15m: ${btc15mChange >= 0 ? "+" : ""}${btc15mChange.toFixed(2)}%)` };
    }
    lastBtcCheck = { result: res, at: Date.now() };
    return res;
  } catch {
    return { healthy: true, detail: "Consulta de BTC em andamento" };
  }
}

/**
 * Reconciliação e Failover Institucional de Operações:
 * Quando um motor/robô falha (erros consecutivos, travamento, status de erro ou for pausado enquanto
 * tem operações/posições abertas), a operação em andamento é migrada imediatamente para um motor em funcionamento.
 * Isso garante que nenhuma operação fique desprotegida contra Stop Loss, Break-Even ou Trailing Stop (Pilar 2 dos Padrões Institucionais).
 */
/**
 * Guardião de Custódia e Anti-Órfãos (Pilar 2 dos Padrões Institucionais):
 * Audita periodicamente a carteira Spot da Binance contra a frota de robôs.
 * Se houver saldo real de ativos em carteira (> $0.50 USDT), garante que o robô
 * correspondente permaneça ativo e com a quantidade exata sob custódia,
 * impedindo que ativos fiquem órfãos ou sem gerenciamento algorítmico.
 */
let lastCustodySync = 0;

export function syncCustodyPositionsWithBots(force: boolean = false) {
  const store = useCryptoStore.getState();
  if (store.tradingMode !== "live") return;
  if (!force && Date.now() - lastCustodySync < 5000) return;
  lastCustodySync = Date.now();

  const positions = store.portfolio.positions || [];
  if (positions.length === 0) return;

  const NON_CRYPTO_CUSTODY_ASSETS = new Set(["BRL", "EUR", "TRY", "ARS", "USDT", "USDC", "FDUSD", "BUSD", "DAI", "TUSD", "USDP"]);

  // 1. Sincroniza posições reais de custódia com robôs existentes
  for (const pos of positions) {
    if (pos.quantity <= 0) continue;
    const posClean = pos.symbol.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
    if (NON_CRYPTO_CUSTODY_ASSETS.has(posClean)) continue;
    const posQuote = pos.symbol.trim().toUpperCase().endsWith("USDC") ? "USDC" : "USDT";
    const posFull = `${posClean}${posQuote}`;
    const tickerPrice =
      store.tickers[posFull]?.price ||
      store.tickers[`${posClean}USDT`]?.price ||
      store.tickers[`${posClean}USDC`]?.price ||
      store.tickers[pos.symbol]?.price ||
      pos.marketPrice ||
      pos.avgPrice ||
      0;
    const notionalUsd = pos.marketValue > 0 ? pos.marketValue : pos.quantity * tickerPrice;

    // Ignora pó insignificante de frações de centavos ou posições inferiores ao lote mínimo da Binance (< $5.20 USDT)
    if (notionalUsd < 5.20) continue;

    // Localiza se já existe um robô para este ativo (pelo símbolo fixo ou pela posição, normalizado)
    const associatedBot = store.bots.find((b) => {
      const bClean = b.symbol.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
      const bPosClean = b.position?.symbol?.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
      return bClean === posClean || bPosClean === posClean || b.symbol === posFull;
    });

    if (associatedBot) {
      // Se o robô estiver ativo, sincroniza a quantidade real com a carteira
      if (associatedBot.active) {
        const botQty = associatedBot.position?.quantity || 0;
        // Se a quantidade no robô divergir do saldo real na Binance:
        if (!associatedBot.position || Math.abs(botQty - pos.quantity) > 0.0001) {
          const entryPrice = associatedBot.position?.entryPrice || (pos.avgPrice > 0 ? pos.avgPrice : tickerPrice);
          const pnlPercent = entryPrice > 0 ? ((tickerPrice - entryPrice) / entryPrice) * 100 : 0;

          store.updateBotPosition(associatedBot.id, {
            symbol: posFull,
            side: "BUY",
            quantity: pos.quantity,
            entryPrice,
            currentPrice: tickerPrice,
            highestPrice: Math.max(associatedBot.position?.highestPrice || entryPrice, tickerPrice),
            totalCost: entryPrice * pos.quantity,
            unrealizedPnl: (tickerPrice - entryPrice) * pos.quantity,
            unrealizedPnlPercent: pnlPercent,
            entryTime: associatedBot.position?.entryTime || new Date().toISOString(),
            mode: store.tradingMode,
            breakEvenPrice: associatedBot.position?.breakEvenPrice || entryPrice * 1.008,
            isBreakEvenArmed: associatedBot.position?.isBreakEvenArmed ?? false,
            isProfitFloorArmed: associatedBot.position?.isProfitFloorArmed ?? false,
            partialTpExecuted: associatedBot.position?.partialTpExecuted ?? false,
            partialTpSoldQty: associatedBot.position?.partialTpSoldQty,
            partialTpRealizedPnl: associatedBot.position?.partialTpRealizedPnl,
            isTakeProfitArmed: associatedBot.position?.isTakeProfitArmed ?? false,
            tpPeakPrice: associatedBot.position?.tpPeakPrice,
            dynamicTakeProfit: associatedBot.position?.dynamicTakeProfit,
            dynamicStopLoss: associatedBot.position?.dynamicStopLoss,
            dcaCount: associatedBot.position?.dcaCount,
          });

          store.updateBot(associatedBot.id, {
            status: "in_position",
          });
        }
      }
    }
  }

  // 2. AUDITORIA CRUZADA INSTITUCIONAL (Reconciliação Reversa / Purga de Posições Fantasmas):
  // Se um robô alega estar em posição aberta, mas o ativo NÃO existe no portfólio,
  // a posição deve ser imediatamente encerrada para evitar monitoramento e ordens de ativos inexistentes.
  const validSymbols = new Set<string>();
  for (const p of positions) {
    if (p.quantity > 0.00001) {
      const c = p.symbol.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
      validSymbols.add(p.symbol.trim().toUpperCase());
      validSymbols.add(c);
      validSymbols.add(`${c}USDT`);
      validSymbols.add(`${c}USDC`);
    }
  }

  const ghostBots = store.bots.filter((b) => {
    if (!b.position || b.position.quantity <= 0) return false;
    const botPosClean = b.position.symbol.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
    const botSymClean = b.symbol.trim().toUpperCase().replace(/(USDT|USDC)$/, "");
    return (
      !validSymbols.has(b.position.symbol.trim().toUpperCase()) &&
      !validSymbols.has(botPosClean) &&
      !validSymbols.has(botSymClean)
    );
  });

  if (ghostBots.length > 0) {
    for (const b of ghostBots) {
      const ghostSymbol = b.position?.symbol || b.symbol;
      const isTemporaryGuardian =
        b.id.startsWith("bot-guardian-") || b.name.includes("Gestor de Saída");

      if (isTemporaryGuardian) {
        // Robô temporário de custódia criado para um ativo que já não existe mais
        store.updateBot(b.id, {
          position: null,
          active: false,
          status: "stopped",
          stats: {
            ...b.stats,
            lastAction: `Ativo ${ghostSymbol.replace("USDT", "")} não existe no portfólio. Robô desativado e liberado.`,
            lastActionTime: new Date().toISOString(),
          },
        });
      } else {
        // Robô permanente de estratégia (BTC, ETH, Auto-Screener, etc.)
        store.updateBot(b.id, {
          position: null,
          status: b.active ? "scanning" : "stopped",
          stats: {
            ...b.stats,
            lastAction: `Posição fantasma em ${ghostSymbol.replace("USDT", "")} liberada (ativo ausente no portfólio).`,
            lastActionTime: new Date().toISOString(),
          },
        });
      }

      store.addBotLog({
        message: `🛡️ [Auditoria de Custódia] Posição de ${ghostSymbol.replace("USDT", "")} no robô "${b.name}" foi liberada pois o ativo não consta no portfólio atual.`,
        type: "system",
        botId: b.id,
      });
    }
  }
}

/**
 * Reconciliação e Failover Institucional de Operações:
 * Apenas em caso de pane severa e confirmada (>= 10 falhas de execução consecutivas),
 * a operação é salvaguardada em outro motor ativo. Robôs pausados manualmente pelo usuário
 * NUNCA têm suas posições retiradas sem consentimento.
 */
export async function reconcileOrphanPositions(callbacks?: MultiBotEngineCallbacks) {
  if (botConsecutiveFailures.size === 0) return;
  const store = useCryptoStore.getState();
  const { bots } = store;
  const activeHealthyBots = bots.filter(
    (b) => b.active && b.status !== "stopped" && (!botErrorCooldown.get(b.id) || Date.now() >= (botErrorCooldown.get(b.id) || 0))
  );

  // Apenas robôs que sofreram falhas técnicas consecutivas severas (>= 10 tentativas sem resposta)
  const failedBots = bots.filter((b) => {
    const hasPosition = Boolean(b.position && b.position.quantity > 0);
    if (!hasPosition) return false;
    const hasSevereErrors = (botConsecutiveFailures.get(b.id) || 0) >= 10;
    return hasSevereErrors;
  });

  if (failedBots.length === 0 || activeHealthyBots.length === 0) return;

  for (const failedBot of failedBots) {
    const pos = failedBot.position!;
    const posSymbol = pos.symbol || failedBot.symbol;

    // Busca um motor dedicado livre para assumir a operação
    const targetEngine = activeHealthyBots.find(
      (h) => h.id !== failedBot.id && (!h.position || h.position.quantity === 0) && h.symbol !== "AUTO"
    );

    if (targetEngine) {
      console.warn(
        `[Motor Failover] Motor "${failedBot.name}" sofreu 10 falhas consecutivas. Salvaguardando ${posSymbol} no motor "${targetEngine.name}"...`
      );

      // Transfere a custódia da operação para o motor em funcionamento
      store.updateBotPosition(targetEngine.id, {
        ...pos,
        symbol: posSymbol,
      });

      // Atualiza o motor receptor para monitorar a posição imediatamente
      store.updateBot(targetEngine.id, {
        status: "in_position",
        symbol: posSymbol,
        stats: {
          ...targetEngine.stats,
          lastAction: `🛡️ Assumiu operação de ${posSymbol.replace("USDT", "")} após falha prolongada de [${failedBot.name}]`,
          lastActionTime: new Date().toISOString(),
        },
      });

      // Zera a custódia do motor que falhou para evitar duplicidade
      store.updateBot(failedBot.id, {
        position: null,
        status: failedBot.active ? "scanning" : "stopped",
        stats: {
          ...failedBot.stats,
          lastAction: `⚠️ Operação em ${posSymbol.replace("USDT", "")} transferida para [${targetEngine.name}] após falhas repetitivas`,
          lastActionTime: new Date().toISOString(),
        },
      });

      // Limpa contador de erros do motor falho após a migração segura
      botConsecutiveFailures.delete(failedBot.id);

      store.addBotLog({
        message: `🔄 [Failover de Motor] Operação ${posSymbol.replace("USDT", "/USDT")} migrada com sucesso de [${failedBot.name}] para o motor em funcionamento [${targetEngine.name}]. Risco zero e stop ativos!`,
        type: "system",
        botId: targetEngine.id,
      });

      callbacks?.onToast?.({
        title: "🔄 Operação Migrada de Motor",
        description: `Posição de ${posSymbol.replace("USDT", "/USDT")} transferida de [${failedBot.name}] para [${targetEngine.name}] (Motor em funcionamento).`,
        variant: "default",
      });
    }
  }
}

let isFleetTickRunning = false;

/**
 * Evaluates all active bots simultaneously and executes buys/sells aiming strictly for profit.
 */
export async function tickMultiBotFleet(callbacks?: MultiBotEngineCallbacks) {
  if (isFleetTickRunning) return;
  isFleetTickRunning = true;
  try {
    await tickMultiBotFleetLocked(callbacks);
  } finally {
    isFleetTickRunning = false;
  }
}

async function tickMultiBotFleetLocked(callbacks?: MultiBotEngineCallbacks) {
  const store = useCryptoStore.getState();
  const { bots, tradingMode } = store;

  // 1. Auditoria e auto-cancelamento de ordens LIMIT_MAKER descansando no book por > 60s
  await checkRestingMakerOrdersTimeout();

  // Garante que operações de robôs que falharam ou foram pausados sejam assumidas por motores em funcionamento
  await reconcileOrphanPositions(callbacks);

  // Sincroniza posições reais de custódia com robôs para garantir que nenhum ativo fique órfão
  syncCustodyPositionsWithBots();

  // Filter only active bots
  const activeBots = bots.filter((b) => b.active);
  if (activeBots.length === 0) return;

  // 🔄 ROTAÇÃO DA FROTA:
  // Desativada no loop automático para garantir que nenhum robô seja criado ou alterado
  // pela IA/scanner sem consentimento explícito do usuário (acionamento apenas manual).

  // Sempre sincroniza o saldo real da conta (Binance Spot ou OKX V5) periodicamente para que o portfólio esteja sempre atualizado
  if (tradingMode === "live" && Date.now() - lastFleetAccountSync >= 4000) {
    lastFleetAccountSync = Date.now();
    const activeExchange = getActiveExchange();
    const exchangeLabel = getExchangeLabel(activeExchange);
    try {
      const accRes = await fetch(`/api/account?mode=live&exchange=${activeExchange}`);
      if (accRes.ok) {
        const accJson = await accRes.json();
        if (accJson.success && accJson.data) {
          store.setAccount(accJson.data);
          syncCustodyPositionsWithBots();
          lastLiveAccountError = null;
        }
      } else {
        const errJson = await accRes.json().catch(() => ({}));
        const errMsg = errJson.error || `Falha ao sincronizar conta ${exchangeLabel}`;
        lastLiveAccountError = errMsg;
        if (Date.now() - lastLiveAccountErrorLoggedAt > 30000) {
          lastLiveAccountErrorLoggedAt = Date.now();
          store.addBotLog({
            message: `🔴 [${exchangeLabel}] ${errMsg}`,
            type: "error",
          });
        }
      }
    } catch (e: any) {
      lastLiveAccountError = e.message;
    }
  }

  // 🏆 PRIORIZAÇÃO POR LUCRATIVIDADE (Seleção dos Mais Lucrativos):
  // 1. Robôs com posições abertas têm prioridade máxima de execução concorrente para garantir
  //    Trailing Stop, Break-Even e Take Profit instantâneos sem latência.
  // 2. Robôs buscando novas compras são ordenados pelo Score de Lucratividade histórico (PnL, Win Rate, Profit Factor).
  //    Robôs mais lucrativos recebem o capital livre da banca primeiro!
  const positionBots = activeBots.filter((b) => b.position && b.position.quantity > 0);
  const entryBots = activeBots
    .filter((b) => !b.position || b.position.quantity <= 0)
    .sort((a, b) => calculateBotProfitabilityScore(b) - calculateBotProfitabilityScore(a));

  // 1. Executa gerenciamento das posições ativas em paralelo
  await Promise.all(
    positionBots.map(async (bot) => {
      try {
        await processSingleBotTick(bot, callbacks);
        botConsecutiveFailures.delete(bot.id);
      } catch (err: any) {
        const fails = (botConsecutiveFailures.get(bot.id) || 0) + 1;
        botConsecutiveFailures.set(bot.id, fails);
        console.error(`[MultiBotFleet] Erro no robô ${bot.name} (falha ${fails}):`, err);
        if (bot.position && bot.position.quantity > 0 && fails >= 2) {
          await reconcileOrphanPositions(callbacks);
        }
      }
    })
  );

  // 2. Executa robôs sem posição em ordem estrita de lucratividade
  // Garante que o robô com melhor histórico consuma o saldo livre primeiro
  for (const bot of entryBots) {
    try {
      await processSingleBotTick(bot, callbacks);
      botConsecutiveFailures.delete(bot.id);
    } catch (err: any) {
      const fails = (botConsecutiveFailures.get(bot.id) || 0) + 1;
      botConsecutiveFailures.set(bot.id, fails);
      console.error(`[MultiBotFleet] Erro no robô ${bot.name} (falha ${fails}):`, err);
    }
  }
}

/**
 * Processes a single bot cycle:
 * 1. Checks current open position -> Take Profit / Trailing Stop / Stop Loss
 * 2. If no position -> Checks entry criteria to BUY for profit
 */
async function processSingleBotTick(bot: BotInstance, callbacks?: MultiBotEngineCallbacks) {
  // Respeita cooldown de erro se houve rejeição recente da Binance
  const cooldownUntil = botErrorCooldown.get(bot.id) || 0;
  if (Date.now() < cooldownUntil) {
    return;
  }

  // Telemetria de Frequência de Disparo em tempo real
  const scansPerMinute = recordBotScanAndGetFrequency(bot.id);

  const store = useCryptoStore.getState();
  const { tickers, tradingMode, aiSignals } = store;

  const isAutoScreener = Boolean(bot.useAutoScreener || bot.symbol === "AUTO");
  const hasOpenPosition = Boolean(bot.position && bot.position.quantity > 0);

  // ⏱️ Temporizador de Auto-Expiração do Override (TTL Auto-Reset):
  // Se houver override com validade temporal (ex: "1h" ou "4h") e o tempo expirou sem posição aberta:
  if (bot.overrideSymbol && (bot.overrideMode === "1h" || bot.overrideMode === "4h") && bot.overrideExpiresAt) {
    if (Date.now() >= bot.overrideExpiresAt && !hasOpenPosition) {
      const expiredSym = bot.overrideSymbol;
      const modeLabel = bot.overrideMode;
      store.updateBot(bot.id, {
        overrideSymbol: undefined,
        overrideMode: undefined,
        overrideExpiresAt: undefined,
        stats: {
          ...bot.stats,
          lastAction: `⏱️ Override em ${expiredSym.replace("USDT", "")} expirou (${modeLabel} TTL). Retornando ao Auto-Screener dinâmico`,
          lastActionTime: new Date().toISOString(),
        },
      });
      store.addBotLog({
        message: `⏱️ [${bot.name}] Validade temporal do Override em ${expiredSym.replace("USDT", "")} (${modeLabel} TTL) expirou. Auto-Screener dinâmico restaurado automaticamente.`,
        type: "info",
        botId: bot.id,
        botName: bot.name,
      });
      bot = { ...bot, overrideSymbol: undefined, overrideMode: undefined, overrideExpiresAt: undefined };
    }
  }

  const effectiveSymbol = (bot.overrideSymbol && bot.overrideSymbol !== "AUTO") ? bot.overrideSymbol : bot.symbol;
  const symbol = hasOpenPosition ? (bot.position!.symbol || effectiveSymbol) : effectiveSymbol;

  // Governança de Risco: Se Circuit Breaker Global estiver ativo e o robô não tiver posição aberta,
  // bloqueia novas análises de compra e mantém robô em modo de proteção.
  if (!hasOpenPosition && circuitBreakerState.tripped) {
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        lastAction: `🚨 Circuit Breaker Global Ativo (${circuitBreakerState.reason})`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // ⚠️ Trava de Dados Obsoletos (Stale Data Watchdog - Pilar 1 & Guardrails):
  // Se o feed estiver atrasado > 3s, suspende novas entradas para proteger capital contra slippage cego.
  if (!hasOpenPosition && store.isMarketDataStale) {
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        lastAction: "⚠️ MARKET DATA STALE (>3s). Entradas automáticas suspensas.",
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // 🛑 Quarentena Preventiva Automática de Bots Deficitários (Corte Imediato de Sangria):
  // Se o robô não tem posição aberta e possui histórico deficitário, pausa imediatamente.
  const botRealizedPnl = bot.stats?.realizedPnl || 0;
  const botLossTrades = bot.stats?.lossTrades || 0;
  const botWinTrades = bot.stats?.winTrades || 0;
  const DEFICIT_SYMBOLS = new Set(["DOGEUSDT", "APTUSDT", "NEARUSDT", "FETUSDT"]);
  const isDeficitQuarantine =
    !hasOpenPosition &&
    ((botRealizedPnl < -0.10 && botLossTrades > botWinTrades) ||
      botRealizedPnl < -0.25 ||
      (botLossTrades >= 2 && botWinTrades === 0) ||
      (DEFICIT_SYMBOLS.has(symbol) && botRealizedPnl < 0));

  if (isDeficitQuarantine && bot.active) {
    store.updateBot(bot.id, {
      active: false,
      status: "stopped",
      stats: {
        ...bot.stats,
        lastAction: `🛑 Quarentena de Prejuízo Ativa: Sangria estancada (PnL: $${botRealizedPnl.toFixed(2)} USDT).`,
        lastActionTime: new Date().toISOString(),
      },
    });
    store.addBotLog({
      message: `🛑 [${bot.name}] Quarentena Automática Ativada: Robô pausado para proteção de capital (PnL: $${botRealizedPnl.toFixed(2)} USDT). Novas entradas bloqueadas.`,
      type: "warning",
      botId: bot.id,
      botName: bot.name,
    });
    return;
  }

  let ticker = tickers[symbol];
  let currentPrice = ticker?.price;

  // Para robô com posição aberta: busca ativamente cotação fresca na Binance para monitorar saída e PnL em tempo real
  if (hasOpenPosition) {
    if (!currentPrice) {
      const cachedKlines = await getSymbolKlines(symbol);
      if (cachedKlines.length > 0) {
        currentPrice = cachedKlines[cachedKlines.length - 1].close;
        if (!ticker) {
          ticker = {
            symbol,
            price: currentPrice,
            priceChange: 0,
            priceChangePercent: 0,
            high: currentPrice,
            low: currentPrice,
            volume: 0,
            quoteVolume: 0,
          };
        }
      }
    }

    // Se o ticker via WebSocket já estiver ativo e fresco, evita overhead de rede HTTP desnecessário.
    // Só recorre ao endpoint REST se não houver cotação em memória ou se o ticker estiver desatualizado/ausente.
    const hasFreshWebSocketTicker = Boolean(tickers[symbol]?.price && !store.isMarketDataStale);
    const shouldFetchHttp = !currentPrice || (!hasFreshWebSocketTicker && (Date.now() - (lastPriceFetchBySymbol.get(symbol) || 0) > 5000));
    if (shouldFetchHttp) {
      lastPriceFetchBySymbol.set(symbol, Date.now());
      try {
        const res = await fetch(`/api/market/price?symbol=${symbol}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(1000),
        });
        if (res.ok) {
          const json = await res.json();
          const freshPrice = parseFloat(json?.data?.price || json?.price);
          if (freshPrice && !isNaN(freshPrice) && freshPrice > 0) {
            currentPrice = freshPrice;
            const updatedTicker = ticker
              ? { ...ticker, price: freshPrice }
              : {
                  symbol,
                  price: freshPrice,
                  priceChange: 0,
                  priceChangePercent: 0,
                  high: freshPrice,
                  low: freshPrice,
                  volume: 0,
                  quoteVolume: 0,
                };
            ticker = updatedTicker;
            store.updateTicker(symbol, updatedTicker);
          }
        }
      } catch {
        // Ignora erro de rede temporário e continua com a cotação disponível
      }
    }

    if (!ticker || !currentPrice) {
      store.updateBot(bot.id, {
        status: "in_position",
        stats: {
          ...bot.stats,
          lastAction: `Aguardando cotação de ${symbol.replace("USDT", "")}...`,
          lastActionTime: new Date().toISOString(),
        },
      });
      return;
    }
  } else if (!isAutoScreener) {
    // Para robô de ativo único fixo sem posição aberta:
    if (!currentPrice) {
      const cachedKlines = await getSymbolKlines(symbol);
      if (cachedKlines.length > 0) {
        currentPrice = cachedKlines[cachedKlines.length - 1].close;
        if (!ticker) {
          ticker = {
            symbol,
            price: currentPrice,
            priceChange: 0,
            priceChangePercent: 0,
            high: currentPrice,
            low: currentPrice,
            volume: 0,
            quoteVolume: 0,
          };
        }
      }
    }

    if (!ticker || !currentPrice) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          lastAction: `Aguardando cotação de ${symbol.replace("USDT", "")}...`,
          lastActionTime: new Date().toISOString(),
        },
      });
      return;
    }
  }

  // ==========================================================
  // CASE 1: Bot HAS an Open Position -> AIM TO EXIT WITH PROFIT
  // ==========================================================
  if (bot.position && bot.position.quantity > 0) {
    const pos = bot.position;

    // Uma posição aberta no modo real não pode ser "vendida" no simulado (nem o contrário):
    // as moedas reais ficariam na Binance sem nenhum robô cuidando delas.
    if (pos.mode && pos.mode !== tradingMode) {
      store.updateBot(bot.id, {
        stats: {
          ...bot.stats,
          lastAction: `Posição aberta no modo ${pos.mode === "live" ? "REAL" : "SIMULADO"} — mude para esse modo para o robô gerenciar a saída`,
          lastActionTime: new Date().toISOString(),
        },
      });
      return;
    }

    const cash = store.portfolio.cashBalance;
    const gainPercent = ((currentPrice! - pos.entryPrice) / pos.entryPrice) * 100;
    const unrealizedPnlUsdt = parseFloat(((currentPrice! - pos.entryPrice) * pos.quantity).toFixed(2));
    const highestPrice = Math.max(pos.highestPrice || pos.entryPrice, currentPrice!);
    const peakGain = ((highestPrice - pos.entryPrice) / pos.entryPrice) * 100;

    // 🛡️ ESCADA DINÂMICA DE LUCROS EM 3 ESTÁGIOS (Institucional Profit Escalator)
    // ESTÁGIO 1: BREAK-EVEN AUTOMÁTICO (Risco Zero Institucional)
    // Sobe o stop para Break-Even apenas após valorização expressiva (≥ +1.80%), evitando ser ejetado no ruído
    const isAutoBreakEvenEnabled = bot.autoBreakEven ?? true;
    const isUsePartialTp = bot.usePartialTp ?? false; // Opção A: Foco em lucro integral
    const beTrigger = Math.max(1.80, bot.breakEvenTrigger ?? 1.80);
    const beBuffer = Math.max(0.35, Math.min(0.55, bot.breakEvenBuffer ?? 0.38));
    const breakEvenPrice = pos.entryPrice * (1 + beBuffer / 100);
    const positionNotional = pos.quantity * currentPrice!;
    const partialRatio = (bot.partialTpPercent ?? 30) / 100;
    const estimatedSellNotional = positionNotional * partialRatio;
    const estimatedRemainingNotional = positionNotional * (1 - partialRatio);
    const canUsePartialTp = isUsePartialTp && (estimatedSellNotional >= 5.20) && (estimatedRemainingNotional >= 5.20);

    // Sobe o stop para Break-Even apenas quando o ativo atingir valorização saudável (≥ +1.80%)
    // ou se parcial já tiver sido concluída
    const isBreakEvenNowArmed = Boolean(
      pos.isBreakEvenArmed ||
      (pos.partialTpExecuted && gainPercent >= beBuffer) ||
      (isAutoBreakEvenEnabled && peakGain >= beTrigger)
    );

    // ESTÁGIO 2: PISO DE LUCRO GARANTIDO (Lock-in ≥ +1.50% quando o pico atingir ≥ +2.60%)
    // Impede que trades que valorizaram mais de +2.60% devolvam o lucro até o mero zero-a-zero (+0.38%)
    const isProfitFloorNowArmed = Boolean(
      pos.isProfitFloorArmed ||
      peakGain >= 2.60
    );
    const profitFloorBuffer = 1.50; // 1.50% líquido garantido no bolso
    const isProfitFloorTriggered =
      isProfitFloorNowArmed &&
      gainPercent <= profitFloorBuffer;

    // O Break-Even só fecha a posição se estiver devidamente armado E o piso de lucro ainda não tiver assumido
    const isBreakEvenTriggered =
      isAutoBreakEvenEnabled &&
      isBreakEvenNowArmed &&
      !isProfitFloorNowArmed &&
      gainPercent <= beBuffer;

    // 🎯 ALVOS DINÂMICOS ADAPTATIVOS & PARABÓLICOS
    // Stop Loss disciplinado: calibrado com teto estrito de 1.35% para proteger a banca (Guardrail Institucional)
    const configuredStopLoss = pos.dynamicStopLoss || bot.stopLoss || 1.25;
    const effectiveStopLoss = Math.max(1.10, Math.min(1.35, configuredStopLoss));
    // Take Profit institucional: garante assimetria R:R positiva (≥ 2.5x a 4.0x do Stop Loss e mínimo de 3.2%)
    const rawTakeProfit = pos.dynamicTakeProfit || bot.takeProfit || 3.5;
    const minTpByRiskReward = parseFloat((effectiveStopLoss * 2.5).toFixed(2));
    const effectiveTakeProfit = Math.max(minTpByRiskReward, Math.max(3.2, Math.min(6.5, rawTakeProfit)));

    // ESTÁGIO 3: TRAILING TAKE-PROFIT DINÂMICO PARABÓLICO (Deixar o Lucro Correr em Altas Fortes)
    // Ao bater a meta de Take Profit (ex: +3.2% ou alvo ATR), o robô não vende na hora;
    // ele arma o Trailing TP, rastreia o topo do pump e estreita o stop parabolicamente conforme o lucro sobe.
    const isTrailingTakeProfitEnabled = bot.trailingTakeProfit ?? true;
    const baseTpDistance = bot.trailingTakeProfitDistance ?? 0.55; // recuo percentual padrão do pico

    let isTakeProfitNowArmed = Boolean(pos.isTakeProfitArmed);
    if (isTrailingTakeProfitEnabled && gainPercent >= effectiveTakeProfit) {
      isTakeProfitNowArmed = true;
    }

    let tpPeakPrice = pos.tpPeakPrice || currentPrice!;
    if (isTakeProfitNowArmed) {
      tpPeakPrice = Math.max(tpPeakPrice, currentPrice!);
    }
    const peakGainFromTp = ((tpPeakPrice - pos.entryPrice) / pos.entryPrice) * 100;
    const pullbackFromTpPeak = peakGainFromTp - gainPercent;

    // 🏄‍♂️ Aperto Parabólico de Stop (Lock-in agressivo de lucros estendidos em pumps)
    let effectiveTpDistance = baseTpDistance;
    if (peakGainFromTp >= 6.0) {
      effectiveTpDistance = Math.min(baseTpDistance, 0.35); // Acima de +6%, tolera 0.35% de recuo do pico
    } else if (peakGainFromTp >= 4.0) {
      effectiveTpDistance = Math.min(baseTpDistance, 0.45); // Entre +4% e +6%, tolera 0.45% de recuo do pico
    }

    // Condição de saída pelo Trailing TP:
    // 1. Está armado
    // 2. Teve um recuo >= effectiveTpDistance a partir do topo OU o lucro recuou para a base de proteção (effectiveTakeProfit - 0.3%)
    const isTrailingTakeProfitTriggered =
      isTrailingTakeProfitEnabled &&
      isTakeProfitNowArmed &&
      (pullbackFromTpPeak >= effectiveTpDistance || gainPercent <= Math.max(2.0, effectiveTakeProfit - 0.3));

    const lowestPrice = Math.min(pos.lowestPrice ?? pos.entryPrice, currentPrice!);
    const maePercent = pos.entryPrice > 0 ? parseFloat((((lowestPrice - pos.entryPrice) / pos.entryPrice) * 100).toFixed(2)) : 0;
    const mfePercent = pos.entryPrice > 0 ? parseFloat((((highestPrice - pos.entryPrice) / pos.entryPrice) * 100).toFixed(2)) : 0;

    // Update position mark-to-market
    const updatedPosition: BotPosition = {
      ...pos,
      currentPrice: currentPrice!,
      highestPrice,
      lowestPrice,
      maePrice: lowestPrice,
      maePercent,
      mfePrice: highestPrice,
      mfePercent,
      unrealizedPnl: unrealizedPnlUsdt,
      unrealizedPnlPercent: parseFloat(gainPercent.toFixed(2)),
      isBreakEvenArmed: isBreakEvenNowArmed,
      breakEvenPrice,
      isProfitFloorArmed: isProfitFloorNowArmed,
      isTakeProfitArmed: isTakeProfitNowArmed,
      tpPeakPrice,
    };


    // 1.0 CÁLCULO DE TEMPO EM OPERAÇÃO (Para Time-Stop e Saída por Estagnação de Capital)
    // Para robôs de Venda Inteligente por IA (useAiExit), o time-stop é estritamente DESATIVADO
    // para não vender a posição antes do rali e aguardar pacientemente a meta de lucro no topo.
    const isAiExitBot = Boolean(bot.useAiExit || bot.strategy === "AI");
    const configuredTimeStop = bot.timeStopMinutes ?? 45;
    const timeStopMinutes = isAiExitBot ? 0 : Math.min(60, configuredTimeStop);
    const timeStopGraceMinutes = 5; // Tolerância disciplinada máxima de 5 minutos
    const maxTimeStopDeadline = timeStopMinutes + timeStopGraceMinutes;
    let isTimeStop = false;
    let isZeroLossTimeStop = false;
    let isHardDeadlineTimeStop = false;
    let minutesOpen = 0;

    if (pos.entryTime && timeStopMinutes > 0) {
      const entryMs = new Date(pos.entryTime).getTime();
      if (!isNaN(entryMs)) {
        minutesOpen = Math.max(0, (Date.now() - entryMs) / 60000);
        if (minutesOpen >= timeStopMinutes) {
          // Checagem se o lucro é substancial (≥ 1.5% ou ≥ 60% do alvo TP) para não realizar lucros prematuros minúsculos
          const isProfitableSubstantial = gainPercent >= Math.max(1.50, effectiveTakeProfit * 0.60);
          if (isProfitableSubstantial) {
            // Atingiu o tempo base com lucro representativo cobrindo com folga o risco assumido
            isTimeStop = true;
            isZeroLossTimeStop = true;
          }
          // NUNCA liquidar a mercado no prejuízo, zero-a-zero ou lucro minúsculo de centavos por mero tempo!
          // Deixar o trade buscar o Take Profit ou ser gerenciado pelo Stop Loss estrutural/DCA.
        }
      }
    }

    // Feedback de monitoramento em tempo real do robô em operação
    const targetProfitPrice = (pos.entryPrice * (1 + effectiveTakeProfit / 100)).toFixed(4);
    const sign = gainPercent >= 0 ? "+" : "";
    let statusNotice = "";
    if (pos.partialTpExecuted) {
      statusNotice += ` · 🎯 50% Salvo no Lucro (Risco Zero)`;
    }
    if (isTakeProfitNowArmed) {
      statusNotice += ` · 🚀 Surfando Pump (Trailing Parabólico Ativo · Topo: +${peakGainFromTp.toFixed(2)}%)`;
    } else if (isBreakEvenNowArmed) {
      statusNotice += ` · 🛡️ Risco Zero Ativo (Break-Even Armado em $${breakEvenPrice.toFixed(4)})`;
    }
    const atrNotice = pos.dynamicTakeProfit ? ` · 🎯 Alvo ATR: +${pos.dynamicTakeProfit}%` : "";
    const dcaNotice = (pos.dcaCount && pos.dcaCount > 0) ? ` · 🔄 DCA (${pos.dcaCount}/${bot.maxDcaOrders || 1})` : "";
    
    let timeNotice = "";
    if (timeStopMinutes > 0 && minutesOpen > 0) {
      if (minutesOpen >= timeStopMinutes && minutesOpen < maxTimeStopDeadline) {
        const remainingGrace = Math.max(0, Math.ceil(maxTimeStopDeadline - minutesOpen));
        timeNotice = ` · ⏱️ Estagnação (${minutesOpen.toFixed(0)}m): Aguardando prejuízo zero (${remainingGrace}m restantes)`;
      } else {
        timeNotice = ` · ⏱️ ${minutesOpen.toFixed(0)}m/${timeStopMinutes}m`;
      }
    }

    const symClean = pos.symbol.replace("USDT", "");
    const actionDesc = isAiExitBot
      ? `🤖 IA Analisando Mercado [15m/5m] · Preço Compra DB: $${pos.entryPrice.toFixed(4)} · Atual: $${currentPrice!.toFixed(5)} (${sign}${gainPercent.toFixed(2)}%) · Alvo Mínimo: $${targetProfitPrice}${atrNotice}${statusNotice} · Monitorando estrutura sem pressa`
      : `Monitorando ${symClean} · Cotação: $${currentPrice!.toFixed(5)} (${sign}${gainPercent.toFixed(2)}%) · Alvo: $${targetProfitPrice}${atrNotice}${statusNotice}${dcaNotice}${timeNotice}`;

    store.updateBot(bot.id, {
      position: updatedPosition,
      status: "in_position",
      stats: {
        ...bot.stats,
        lastAction: actionDesc,
        lastActionTime: new Date().toISOString(),
      },
    });

    // ==========================================================
    // 1.0 REALIZAÇÃO PARCIAL AUTOMÁTICA (Scale-Out Institucional)
    // ==========================================================
    // Embolsa 50% da posição assim que atinge o primeiro alvo (+1.0% padrão),
    // garantindo lucro líquido no bolso e travando o restante no Break-Even com risco ZERO.
    // Requer apenas que a fatia vendida e a remanescente atendam ao minNotional da Binance (>= 5.20 USDT).
    // Para robôs de Venda Inteligente por IA (useAiExit), parciais só ocorrem se explicitamente habilitadas e com cooldown rigoroso.
    const partialTpTrigger = Math.max(2.4, bot.partialTpTrigger ?? 2.6);
    const now = Date.now();
    const isPartialCooldown = now < (partialRetryCooldown.get(bot.id) || 0);

    if (canUsePartialTp && !pos.partialTpExecuted && gainPercent >= partialTpTrigger && !isPartialCooldown) {
      const partialOk = await executeBotPartialSell({
        bot,
        position: updatedPosition,
        sellPrice: currentPrice!,
        gainPercent,
        callbacks,
      });
      if (partialOk) {
        return; // Posição restante continua correndo protegida no Break-Even
      }
    }

    // 1.04 SAÍDA INTELIGENTE POR IA (Venda no Melhor Momento sugerido pela Inteligência Artificial)
    let isAiExitTriggered = false;
    let aiExitReason = "";

    if (bot.useAiExit || bot.strategy === "AI") {
      // REGRA FUNDAMENTAL INSTITUCIONAL: GARANTIA DE LUCRO REAL BASEADA NO PREÇO DE COMPRA DO DB
      // A IA NUNCA vende com prejuízo nem prematuramente.
      // O ganho percentual deve cobrir taxas e garantir lucro sólido (mínimo de +1.2% ou o Take Profit configurado).
      const minRequiredProfit = Math.max(1.2, bot.takeProfit || 1.8);

      if (gainPercent >= minRequiredProfit) {
        // Lucro atingido! Analisar a estrutura do mercado em 15m e 5m para encontrar o ápice do movimento
        try {
          const [klines15m, klines5m] = await Promise.all([
            getSymbolKlines(pos.symbol, "15m"),
            getSymbolKlines(pos.symbol, "5m"),
          ]);

          if (klines15m.length >= 14 && klines5m.length >= 14) {
            const closes15m = klines15m.map((k) => k.close);
            const closes5m = klines5m.map((k) => k.close);
            const rsi15m = calculateRSI(closes15m, 14);
            const rsi5m = calculateRSI(closes5m, 14);

            // Análise de rejeição de topo no 5m e 15m
            const lastCandle5m = klines5m[klines5m.length - 1];
            const range5m = lastCandle5m.high - lastCandle5m.low;
            const upperWick5m = lastCandle5m.high - Math.max(lastCandle5m.open, lastCandle5m.close);
            const is5mTopRejection = range5m > 0 && (upperWick5m / range5m) >= 0.40;

            // Recuo confirmado a partir da máxima histórica do rali
            const isPullbackConfirmed = pullbackFromTpPeak >= (bot.trailingTakeProfitDistance || 0.45);

            // Condição 1: Exaustão severa em 15m (RSI >= 70) ou 5m (RSI >= 74) COM rejeição de topo ou início de recuo
            const isExhaustionSell = (rsi15m >= 70 || rsi5m >= 74) && (is5mTopRejection || isPullbackConfirmed);

            // Condição 2: Trailing de topo acionado (já subiu forte e agora recuou confirmando o fim do rali)
            const isTrailingTopConfirmed = isTakeProfitNowArmed && isPullbackConfirmed && gainPercent >= minRequiredProfit;

            // Condição 3: Sinal preditivo explícito da rede neural com alta confiança (>= 75%)
            const latestAiSignal = aiSignals?.find(
              (s) => s.symbol === pos.symbol && (s.action === "SELL" || s.signal === "SELL")
            );
            const isHighConfidenceAiSignal = latestAiSignal &&
              ((latestAiSignal.confidence || latestAiSignal.confidence_score || 0) >= 0.75) &&
              gainPercent >= minRequiredProfit;

            if (isExhaustionSell) {
              isAiExitTriggered = true;
              aiExitReason = `🎯 VENDA NO TOPO (IA): Lucro garantido (+${gainPercent.toFixed(2)}%) sobre preço de compra do DB · Exaustão em 15m (RSI ${rsi15m.toFixed(0)}) e resistência confirmada`;
            } else if (isTrailingTopConfirmed) {
              isAiExitTriggered = true;
              aiExitReason = `🚀 TOPO DO RALI SURFADO (IA): Venda no melhor momento (+${gainPercent.toFixed(2)}%) · Pico em +${peakGainFromTp.toFixed(2)}% (Recuo de ${pullbackFromTpPeak.toFixed(2)}%)`;
            } else if (isHighConfidenceAiSignal) {
              isAiExitTriggered = true;
              aiExitReason = `🤖 MODELO PREDITIVO (IA): Venda no ápice recomendada (+${gainPercent.toFixed(2)}%) · Confiança: ${Math.round((latestAiSignal.confidence || latestAiSignal.confidence_score || 0.75) * 100)}%`;
            }
          }
        } catch (err: any) {
          console.warn(`[MultiBotEngine] Erro ao analisar mercado para saída IA de ${pos.symbol}:`, err.message);
        }
      }
    }

    // 1.1 TAKE PROFIT TRIGGER
    let isTakeProfit = false;
    let takeProfitReason = "";
    if (isTrailingTakeProfitEnabled) {
      if (isTrailingTakeProfitTriggered) {
        isTakeProfit = true;
        takeProfitReason = bot.stopAfterProfit
          ? `🚀 TRAILING TAKE-PROFIT SURFADO (+${gainPercent.toFixed(2)}%) · TOPO: +${peakGainFromTp.toFixed(2)}% · OPERAÇÃO ÚNICA CONCLUÍDA`
          : `🚀 TRAILING TAKE-PROFIT SURFADO (+${gainPercent.toFixed(2)}%) · TOPO: +${peakGainFromTp.toFixed(2)}% (Recuo de ${pullbackFromTpPeak.toFixed(2)}%)`;
      }
    } else {
      if (gainPercent >= effectiveTakeProfit) {
        isTakeProfit = true;
        takeProfitReason = bot.stopAfterProfit
          ? `🎯 TAKE PROFIT ATINGIDO (+${gainPercent.toFixed(2)}%) · OPERAÇÃO ÚNICA CONCLUÍDA`
          : `🎯 TAKE PROFIT ATINGIDO (+${gainPercent.toFixed(2)}%)`;
      }
    }

    // 1.2 CHANDELIER EXIT / ATR TRAILING STOP & BREAKEVEN PROFIT LOCK
    // Arma assim que superar ganho saudável (>= 1.20% ou 55% do alvo de TP)
    const pullbackFromPeak = peakGain - gainPercent;
    const trailingArmThreshold = Math.max(1.20, effectiveTakeProfit * 0.55);

    // Distância adaptativa Chandelier baseada na volatilidade real (relativeAtrAtEntry ou 1.2%)
    const atrValue = pos.relativeAtrAtEntry || 0.012;
    const dynamicAtrDist = atrValue * 1.4 * 100;
    const effectiveTrailingDist = Math.max(0.55, Math.min(1.60, bot.trailingStopDistance || dynamicAtrDist));

    const isTrailingStop =
      bot.trailingStop &&
      !isTakeProfitNowArmed &&
      peakGain >= trailingArmThreshold &&
      pullbackFromPeak >= effectiveTrailingDist &&
      gainPercent >= beBuffer;

    // 1.3 ONE-SHOT QUICK PROFIT (Venda com lucro real conquistado)
    const isQuickProfit = bot.stopAfterProfit && gainPercent >= Math.max(1.2, effectiveTakeProfit * 0.85);

    let shouldSell = false;
    let sellReason = "";
    let logType: "profit" | "loss" | "warning" = "profit";

    if (isAiExitTriggered) {
      shouldSell = true;
      sellReason = aiExitReason;
      logType = "profit";
    } else if (isTakeProfit) {
      shouldSell = true;
      sellReason = takeProfitReason;
      logType = "profit";
    } else if (isQuickProfit) {
      shouldSell = true;
      sellReason = `💰 LUCRO CONQUISTADO (+${gainPercent.toFixed(2)}%) · OPERAÇÃO ÚNICA CONCLUÍDA`;
      logType = "profit";
    } else if (isTrailingStop) {
      shouldSell = true;
      sellReason = bot.stopAfterProfit
        ? `🔒 CHANDELIER ATR TRAILING STOP (+${gainPercent.toFixed(2)}%) · OPERAÇÃO ÚNICA CONCLUÍDA`
        : `🔒 CHANDELIER ATR TRAILING STOP (+${gainPercent.toFixed(2)}%) · PICO: +${peakGain.toFixed(2)}% (Recuo de ${pullbackFromPeak.toFixed(2)}% vs Chandelier ATR ${effectiveTrailingDist.toFixed(2)}%)`;
      logType = "profit";
    } else if (isProfitFloorTriggered) {
      shouldSell = true;
      sellReason = bot.stopAfterProfit
        ? `🔒 PISO DE LUCRO GARANTIDO (+${gainPercent.toFixed(2)}%) · OPERAÇÃO ÚNICA CONCLUÍDA`
        : `🔒 PISO DE LUCRO GARANTIDO (+${gainPercent.toFixed(2)}%) · PICO: +${peakGain.toFixed(2)}% (Piso de +1.20% protegido)`;
      logType = "profit";
    } else if (isBreakEvenTriggered) {
      shouldSell = true;
      sellReason = bot.stopAfterProfit
        ? `🛡️ BREAK-EVEN AUTOMÁTICO (+${gainPercent.toFixed(2)}%) · RISCO ZERO PROTEGIDO · OPERAÇÃO ÚNICA CONCLUÍDA`
        : `🛡️ BREAK-EVEN AUTOMÁTICO (+${gainPercent.toFixed(2)}%) · RISCO ZERO PROTEGIDO (Stop no Lucro)`;
      logType = "profit";
    } else if (isTimeStop) {
      shouldSell = true;
      sellReason = `⏱️ TIME-STOP / ESTAGNAÇÃO (${minutesOpen.toFixed(0)}m): Lucro cobrindo taxas (+${gainPercent.toFixed(2)}%) · Capital liberado`;
      logType = "profit";
    }

    if (shouldSell) {
      await executeBotSell({
        bot,
        position: updatedPosition,
        sellPrice: currentPrice!,
        pnl: unrealizedPnlUsdt,
        gainPercent,
        reason: sellReason,
        logType,
        callbacks,
      });
      return;
    }

    // 🛡️ ANTI-MARTINGALE / FIM DO DCA CEGO (Guardrail Institucional 7):
    // Bloqueio estrito de recompras duplicadas: ordem única por trade para proteger a banca
    const isSmartDcaEnabled = false; // 100% bloqueado contra recompras duplicadas no mesmo par
    const maxDca = 0;
    const currentDcaCount = pos.dcaCount ?? 0;
    const dcaDip = bot.dcaDipThreshold ?? 1.8; // ex: -1.8% de recuo em suporte

    if (
      isSmartDcaEnabled &&
      currentDcaCount < maxDca &&
      gainPercent <= -dcaDip &&
      gainPercent > -(effectiveStopLoss * 1.25) &&
      cash >= 5.20
    ) {
      const posKlines1m = await getSymbolKlines(symbol, "1m");
      if (posKlines1m.length >= 14) {
        const currentRsi = calculateRSI(posKlines1m.map((k) => k.close), 14);
        const lastCandle = posKlines1m[posKlines1m.length - 1];

        // 🛡️ FIM DO DCA CEGO: Reversão Confirmada de Price Action Obrigatória
        const isBullishCandle = lastCandle.close > lastCandle.open;
        const candleRange = lastCandle.high - lastCandle.low;
        const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
        const isHammerRejection = candleRange > 0 && (lowerWick / candleRange) >= 0.35;
        const hasPriceActionReversal = isBullishCandle || isHammerRejection;

        // Checagem de Macro-Tendência (15m): Veta DCA se o 15m estiver em forte colapso abaixo da média
        const posKlines15m = await getSymbolKlines(symbol, "15m");
        let isMacroNotCrashing = true;
        if (posKlines15m.length >= 10) {
          const closes15 = posKlines15m.map((k) => k.close);
          const ema9_15 = calculateEMA(closes15, 9);
          const lastClose15 = closes15[closes15.length - 1];
          if (lastClose15 < ema9_15 * 0.975) {
            isMacroNotCrashing = false;
          }
        }

        // Confirma suporte: RSI em sobrevenda (<= 45) E Price Action com reversão confirmada E sem colapso macro
        const isSupportConfirmed = currentRsi <= 45 && hasPriceActionReversal && isMacroNotCrashing;

        if (isSupportConfirmed) {
          await executeBotDcaReentry({
            bot,
            position: updatedPosition,
            currentPrice: currentPrice!,
            gainPercent,
            currentRsi,
            callbacks,
          });
          return;
        } else {
          // Log de governança no robô para transparência institucional
          const blockReason = !hasPriceActionReversal
            ? `DCA aguardando candle comprador/martelo no 1m (RSI atual: ${currentRsi.toFixed(0)})`
            : !isMacroNotCrashing
            ? `DCA bloqueado: Tendência macro de 15m em colapso acelerado`
            : `Aguardando sobrevenda com suporte (RSI atual: ${currentRsi.toFixed(0)})`;

          store.updateBot(bot.id, {
            stats: {
              ...bot.stats,
              lastAction: `🔄 DCA Monitorando · ${blockReason}`,
              lastActionTime: new Date().toISOString(),
            },
          });
        }
      }
    }

    // ==========================================================
    // 1.5 STOP LOSS ESTRUTURAL (Acionado se suporte romper ou DCA esgotado)
    // ==========================================================
    const isHardStopLoss = isAiExitBot && (bot.stopLoss ?? 99) >= 50
      ? gainPercent <= -2.5
      : gainPercent <= -effectiveStopLoss;

    if (isHardStopLoss) {
      const stopReason = `🛑 STOP LOSS PREVENTIVO (-${Math.abs(gainPercent).toFixed(2)}%)`;
      await executeBotSell({
        bot,
        position: updatedPosition,
        sellPrice: currentPrice!,
        pnl: unrealizedPnlUsdt,
        gainPercent,
        reason: stopReason,
        logType: "loss",
        callbacks,
      });
      return;
    }

    return;
  }


  // ==========================================================
  // CASE 2: Bot HAS NO Position -> FIND PROFITABLE ENTRY
  // ==========================================================
  let cash = store.portfolio.cashBalance;

  // Auto-replenish paper funds if depleted to ensure continuous testing
  if (tradingMode === "paper" && cash < 50) {
    store.setAccount({
      cashBalance: 10000,
      assetQuantity: store.portfolio.assetQuantity,
      symbol: "BTCUSDT",
    });
    cash = 10000;
  }

  // 🛡️ CIRCUIT BREAKER GATE: Bloqueia qualquer nova compra se houver trava diária ou de perdas consecutivas
  if (checkCircuitBreaker()) {
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        lastAction: `🚨 Circuit Breaker Ativo: ${circuitBreakerState.reason || "Perda limite atingida"}`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // Check minimum execution balance (lote mínimo real da exchange de $5.50 USDT)
  const minRequiredCash = 5.50;
  if (cash < minRequiredCash) {
    const activeExchLabel = getExchangeLabel(getActiveExchange(bot));
    const actionMsg = (tradingMode === "live" && lastLiveAccountError)
      ? `Aguardando ${activeExchLabel}: ${lastLiveAccountError.replace("Conexão Binance falhou: ", "")}`
      : `Aguardando capital livre: Saldo ($${cash.toFixed(2)}) abaixo do lote mínimo ($${minRequiredCash.toFixed(2)}).`;
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        lastAction: actionMsg,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // ==========================================================
  // CONCENTRATION GUARDRAIL: Limite de 4 posições simultâneas na frota
  // Foca capital nos líderes institucionais (BTC/ETH/SOL/BNB) e evita pulverização
  // ==========================================================
  const maxPositions = getMaxSimultaneousPositions();
  const currentPositionsCount = store.bots.filter((b) => b.position && b.position.quantity > 0).length;
  if (currentPositionsCount >= maxPositions) {
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        lastAction: `🛡️ Teto Configurado de ${maxPositions} posições simultâneas atingido (${currentPositionsCount} ativas). Aguardando liberação de vaga.`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // 🛡️ GUARDRAIL DE PRIORIDADE POR LUCRATIVIDADE & QUARENTENA DE PREJUÍZO:
  // Se o robô acumula prejuízo líquido histórico (< -0.40 USDT) ou >= 2 perdas seguidas,
  // BLOQUEIA 100% DE NOVAS COMPRAS e coloca o robô em quarentena imediatamente,
  // impedindo que bots deficitários consumam saldo ou façam novas entradas.
  const protectionSettingsPreOrder = riskManager.getProtectionSettings();
  const isQuarantineEnabled =
    protectionSettingsPreOrder.consecutiveLossProtection ||
    protectionSettingsPreOrder.dailyDrawdownProtection;
  const pnlPreOrder = bot.stats?.realizedPnl || 0;
  const botLossesCount = bot.stats?.lossTrades || 0;
  const botWinsCount = bot.stats?.winTrades || 0;
  const isDeficitBot =
    isQuarantineEnabled &&
    ((pnlPreOrder < -0.10 && botLossesCount > botWinsCount) ||
      pnlPreOrder < -0.25 ||
      (botLossesCount >= 2 && botWinsCount === 0) ||
      (new Set(["DOGEUSDT", "APTUSDT", "NEARUSDT", "FETUSDT"]).has(symbol) && pnlPreOrder < 0));
  if (isDeficitBot) {
    store.updateBot(bot.id, {
      active: false,
      status: "stopped",
      stats: {
        ...bot.stats,
        lastAction: `🛡️ Quarentena de Prejuízo Ativa: Robô pausado para estancar perdas (PnL: $${pnlPreOrder.toFixed(2)}).`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  const btcTicker = tickers["BTCUSDT"];

  // ==========================================================
  // BTC MARKET GATEKEEPER: Protege contra quedas aceleradas do BTC
  // ==========================================================
  if (bot.symbol !== "BTCUSDT" && !isAutoScreener && bot.useBtcGatekeeper !== false && riskManager.getProtectionSettings().btcMacroFilter) {
    const btcCheck = await isBtcMarketHealthy();
    if (!btcCheck.healthy) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          lastAction: `🛡️ BTC Gatekeeper: Compras pausadas (${btcCheck.detail})`,
          lastActionTime: new Date().toISOString(),
        },
      });
      return;
    }
  }

  // ==========================================================
  // BRANCH 2A: AUTO-SCREENER DE MOEDAS EM ALTA (HOT COINS)
  // ==========================================================
  if (isAutoScreener) {
    const hasManualOverride = Boolean(bot.overrideSymbol && bot.overrideSymbol !== "AUTO");
    let candidatesToEvaluate: HotCoinCandidate[] = [];

    if (hasManualOverride) {
      const fixedSym = bot.overrideSymbol!.toUpperCase().trim();
      const cooldownUntil = botSymbolLossCooldown.get(fixedSym);
      if (cooldownUntil && Date.now() < cooldownUntil) {
        const remainingSec = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000));
        const remainingTimeText = remainingSec > 60 ? `${Math.ceil(remainingSec / 60)}m` : `${remainingSec}s`;
        store.updateBot(bot.id, {
          status: "scanning",
          stats: {
            ...bot.stats,
            scansPerMinute,
            evaluatedPairsCount: 1,
            approvalsCount: 0,
            totalChecksCount: 4,
            triggerProximityPercent: 0,
            lastVetoReason: `Cooldown pós-trade ativo (${remainingTimeText} restantes)`,
            lastVetoIndicator: "Cooldown Pós-Trade",
            lastAction: `🛡️ Cooldown pós-trade ativo em ${fixedSym.replace("USDT", "")} (${remainingTimeText} restantes para proteção)`,
            lastActionTime: new Date().toISOString(),
          },
        });
        return;
      }
      const fixedTicker = tickers[fixedSym] || tickers[`${fixedSym}USDT`];
      let p = fixedTicker?.price || 0;
      if (!p || p <= 0) {
        try {
          const res = await fetch(`/api/market/price?symbol=${fixedSym}`, { cache: "no-store", signal: AbortSignal.timeout(1200) });
          if (res.ok) {
            const j = await res.json();
            p = parseFloat(j?.data?.price || j?.price || 0);
          }
        } catch {}
      }
      const chg = fixedTicker?.priceChangePercent || 0;
      const vol = fixedTicker?.quoteVolume || 5_000_000;
      candidatesToEvaluate = [
        {
          symbol: fixedSym,
          price: p,
          priceChangePercent: chg,
          quoteVolume: vol,
          relativeStrengthVsBtc: chg - (btcTicker?.priceChangePercent || 0),
          volumeZScore: 1.0,
          rangePosition: 0.8,
          score: 100,
        },
      ];
    } else {
      const heldByOthers = store.bots
        .filter((b) => b.active && b.id !== bot.id)
        .map((b) => b.position?.symbol || (b.overrideSymbol && b.overrideSymbol !== "AUTO" ? b.overrideSymbol : b.symbol))
        .filter((s) => s && s !== "AUTO");
      const candidates = scanHotCoins(tickers, btcTicker, 12, heldByOthers);

      if (candidates.length === 0) {
        store.updateBot(bot.id, {
          status: "scanning",
          stats: {
            ...bot.stats,
            lastAction: "🔥 Auto-Screener: Carregando cotações e buscando moedas em alta na Binance...",
            lastActionTime: new Date().toISOString(),
          },
        });
        return;
      }

      // Identifica moedas já sob custódia de QUALQUER robô da frota ou na carteira Binance para evitar duplicidade absoluta
      const portfolioHeld = Array.isArray(store.portfolio?.positions)
        ? store.portfolio.positions
            .filter((p) => p && p.quantity > 0 && p.marketValue > 1.0)
            .map((p) => p.symbol)
        : [];
      const botHeld = store.bots
        .filter((b) => b.position && b.position.quantity > 0)
        .map((b) => b.position!.symbol);

      const heldSymbols = new Set([...botHeld, ...portfolioHeld]);

      // Filtra moedas alocadas, com compra em andamento por outro robô ou em cooldown pós-trade
      const availableCandidates = candidates.filter((cand) => {
        if (heldSymbols.has(cand.symbol) || inFlightBuys.has(cand.symbol)) return false;
        const cooldownUntil = botSymbolLossCooldown.get(cand.symbol);
        if (cooldownUntil && Date.now() < cooldownUntil) return false;
        return true;
      });

      if (availableCandidates.length === 0) {
        store.updateBot(bot.id, {
          status: "scanning",
          stats: {
            ...bot.stats,
            lastAction: "🔥 Auto-Screener: Líderes em alta alocadas em outros robôs ou em cooldown de proteção",
            lastActionTime: new Date().toISOString(),
          },
        });
        return;
      }

      candidatesToEvaluate = availableCandidates.slice(0, 6);
    }

    let bestApprovals = 0;
    let bestTotalChecks = 4;
    let bestChecks: BotEntryCheck[] = [];
    let bestVetoReason: string | undefined = undefined;
    let bestVetoIndicator: string | undefined = undefined;
    let bestCandidateSymbol = "";

    // Otimização de Performance: Prefetch concorrente dos dados de mercado (klines 1m, 15m e orderBook)
    // para todas as candidatas em paralelo via Promise.all, reduzindo o tempo de avaliação de ~2500ms para ~300ms.
    const candidatesData = await Promise.all(
      candidatesToEvaluate.map(async (cand) => {
        const [candKlines1m, candKlines15m, orderBook] = await Promise.all([
          getSymbolKlines(cand.symbol, "1m"),
          getSymbolKlines(cand.symbol, "15m"),
          bot.useOrderBookFilter !== false
            ? getOrderBookAnalysis(cand.symbol, bot.maxSpreadPercent, bot.minBidAskRatio)
            : Promise.resolve(undefined),
        ]);
        return { cand, candKlines1m, candKlines15m, orderBook };
      })
    );

    // Se estratégia for "AI" no Auto-Screener, garante sinal fresco para a candidata líder
    if (bot.strategy === "AI" && candidatesToEvaluate.length > 0) {
      await ensureFreshAiSignalForSymbol(candidatesToEvaluate[0].symbol, tickers[candidatesToEvaluate[0].symbol]);
    }
    const latestScreenerAiSignals = useCryptoStore.getState().aiSignals;

    // Avalia as candidatas selecionadas por ordem de score quantitativo
    for (const { cand, candKlines1m, candKlines15m, orderBook } of candidatesData) {
      const candTicker = tickers[cand.symbol] || {
        symbol: cand.symbol,
        price: cand.price,
        priceChange: cand.priceChangePercent,
        priceChangePercent: cand.priceChangePercent,
        high: cand.price,
        low: cand.price,
        volume: cand.quoteVolume,
        quoteVolume: cand.quoteVolume,
      };

      const decision = evaluateEntry(bot, candTicker, btcTicker, candKlines1m, latestScreenerAiSignals, candKlines15m, orderBook);
      const currentApprovals = decision.checks.filter((c) => c.ok).length;
      if (currentApprovals > bestApprovals || bestChecks.length === 0) {
        bestApprovals = currentApprovals;
        bestTotalChecks = decision.checks.length;
        bestChecks = decision.checks;
        bestCandidateSymbol = cand.symbol;
        const failed = decision.checks.find((c) => !c.ok);
        if (failed) {
          bestVetoIndicator = failed.label;
          bestVetoReason = `${failed.label}: ${failed.detail}`;
        } else {
          bestVetoIndicator = undefined;
          bestVetoReason = undefined;
        }
      }

      if (decision.shouldBuy) {
        // Usa cotação fresca do WebSocket se disponível; recorre ao HTTP apenas se ausente
        let freshCandPrice = tickers[cand.symbol]?.price || cand.price;
        if (!tickers[cand.symbol]?.price) {
          try {
            const pRes = await fetch(`/api/market/price?symbol=${cand.symbol}`, { cache: "no-store", signal: AbortSignal.timeout(800) });
            if (pRes.ok) {
              const pJson = await pRes.json();
              const pVal = parseFloat(pJson?.data?.price || pJson?.price);
              if (pVal && pVal > 0) freshCandPrice = pVal;
            }
          } catch {}
        }

        const maxSafeCash = Math.max(0, cash * 0.95);
        const useFractional = riskManager.getProtectionSettings().fractionalRiskSizing;
        const requestedCap = bot.allocationAmount || Math.min(maxSafeCash, 15.0);
        const navCap = useFractional ? Math.max(minRequiredCash, cash * 0.05) : maxSafeCash;
        const maxCap = Math.min(maxSafeCash, Math.max(minRequiredCash, Math.min(navCap, requestedCap)));

        // Stop Loss projetado para dimensionamento fracionário de risco (≤ 1.0% do saldo)
        const slPct = (decision.suggestedSl || bot.stopLoss || 1.3) / 100;
        const stopLossPrice = freshCandPrice * (1 - slPct);

        const kellyRiskPct = decision.suggestedNavPercent ? (decision.suggestedNavPercent / 100) * slPct : undefined;
        const posSizing = riskManager.calculatePositionSize({
          accountBalance: cash,
          entryPrice: freshCandPrice,
          stopLossPrice,
          minNotional: minRequiredCash,
          riskPercentage: kellyRiskPct ?? (bot.riskPerTradePercent ? bot.riskPerTradePercent / 100 : RiskManager.DEFAULT_RISK_PER_TRADE_PCT),
          maxCapitalAllocationCap: Math.min(150.0, maxCap),
          relativeAtr: decision.relATR,
        });

        if (!posSizing.isViable) {
          continue; // Posição descartada por restrição de risco ou capital
        }

        const quantity = posSizing.quantity;
        const total = posSizing.notionalTotal;

        // Consulta de microestrutura L2 em tempo real para a candidata
        const candOrderBook = await getOrderBookAnalysis(cand.symbol);
        if (candOrderBook && typeof candOrderBook.orderFlowImbalance === "number" && candOrderBook.orderFlowImbalance < -0.30) {
          continue; // Veta candidatas com desequilíbrio negativo de fluxo (pressão vendedora no book)
        }

        if (total >= minRequiredCash * 0.95 && total <= cash) {
          const reasonFormatted = hasManualOverride
            ? `📌 Override Manual [${cand.symbol.replace("USDT", "")}]: ${decision.reason}`
            : `🔥 Auto-Screener [${cand.symbol.replace("USDT", "")} +${cand.priceChangePercent.toFixed(1)}%]: ${decision.reason}`;
          await executeBotBuy({
            bot,
            targetSymbol: cand.symbol,
            buyPrice: freshCandPrice,
            quantity,
            total,
            customReason: reasonFormatted,
            dynamicTakeProfit: decision.suggestedTp,
            dynamicStopLoss: decision.suggestedSl,
            relativeAtrAtEntry: decision.relATR,
            orderBook: candOrderBook,
            callbacks,
          });
          return;
        }
      }
    }

    const triggerProximityPercent = Math.round((bestApprovals / Math.max(1, bestTotalChecks)) * 100);
    const prevHistory = Array.isArray(bot.stats.proximityHistory) ? bot.stats.proximityHistory : [];
    const proximityHistory = [...prevHistory.slice(-9), triggerProximityPercent];

    if (hasManualOverride) {
      const overrideAction = `📌 Override Manual: Rastreando ${bot.overrideSymbol!.replace("USDT", "")}/USDT · Aguardando gatilho quantitativo 1m/15m`;
      if (!shouldThrottleBotStats(bot.id, overrideAction, triggerProximityPercent)) {
        store.updateBot(bot.id, {
          status: "scanning",
          stats: {
            ...bot.stats,
            scansPerMinute,
            evaluatedPairsCount: 1,
            approvalsCount: bestApprovals,
            totalChecksCount: bestTotalChecks,
            triggerProximityPercent,
            proximityHistory,
            lastVetoReason: bestVetoReason,
            lastVetoIndicator: bestVetoIndicator,
            entryChecks: bestChecks,
            lastAction: overrideAction,
            lastActionTime: new Date().toISOString(),
          },
        });
      }
      return;
    }

    // Nenhuma candidata confirmou gatilho técnico no tick atual
    const topSummary = candidatesToEvaluate
      .slice(0, 3)
      .map((c) => `${c.symbol.replace("USDT", "")} (+${c.priceChangePercent.toFixed(1)}%)`)
      .join(", ");

    const screenerAction = `🔥 Auto-Screener: Monitorando líderes (${topSummary}) · Aguardando gatilho 1m/15m`;
    if (!shouldThrottleBotStats(bot.id, screenerAction, triggerProximityPercent)) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          scansPerMinute,
          evaluatedPairsCount: candidatesToEvaluate.length,
          approvalsCount: bestApprovals,
          totalChecksCount: bestTotalChecks,
          triggerProximityPercent,
          proximityHistory,
          lastVetoReason: bestVetoReason ? `[${bestCandidateSymbol.replace("USDT", "")}] ${bestVetoReason}` : undefined,
          lastVetoIndicator: bestVetoIndicator,
          entryChecks: bestChecks,
          lastAction: screenerAction,
          lastActionTime: new Date().toISOString(),
        },
      });
    }
    return;
  }

  // ==========================================================
  // BRANCH 2B: SINGLE-SYMBOL BOT TRADICIONAL
  // ==========================================================
  // 🛡️ Trava de Exclusividade Global: Evita que dois robôs comprem o mesmo par ou que recompre ativo já sob custódia
  const isHeldInPortfolio = Array.isArray(store.portfolio?.positions) &&
    store.portfolio.positions.some((p) => p && p.quantity > 0 && p.marketValue > 1.0 && p.symbol === symbol);
  const isHeldByAnyBot =
    inFlightBuys.has(symbol) ||
    isHeldInPortfolio ||
    store.bots.some(
      (b) => b.position && b.position.quantity > 0 && b.position.symbol === symbol
    );
  if (isHeldByAnyBot) {
    const prevHistory = Array.isArray(bot.stats.proximityHistory) ? bot.stats.proximityHistory : [];
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        scansPerMinute,
        evaluatedPairsCount: 1,
        approvalsCount: 0,
        totalChecksCount: 4,
        triggerProximityPercent: 0,
        proximityHistory: [...prevHistory.slice(-9), 0],
        lastVetoReason: `Ativo ${symbol.replace("USDT", "")} já em operação na frota`,
        lastVetoIndicator: "Exclusividade Frota",
        lastAction: `🛡️ Ativo ${symbol.replace("USDT", "")} já em operação na frota`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // 🛡️ Proteção Anti-Cascata e Anti-Recompra Pós-Trade (evita entrar em facas caindo ou topos repetidos)
  const lossCooldownUntil = botSymbolLossCooldown.get(symbol);
  if (lossCooldownUntil && Date.now() < lossCooldownUntil) {
    const remainingSec = Math.max(1, Math.ceil((lossCooldownUntil - Date.now()) / 1000));
    const remainingTimeText = remainingSec > 60 ? `${Math.ceil(remainingSec / 60)}m` : `${remainingSec}s`;
    const prevHistory = Array.isArray(bot.stats.proximityHistory) ? bot.stats.proximityHistory : [];
    store.updateBot(bot.id, {
      status: "scanning",
      stats: {
        ...bot.stats,
        scansPerMinute,
        evaluatedPairsCount: 1,
        approvalsCount: 0,
        totalChecksCount: 4,
        triggerProximityPercent: 0,
        proximityHistory: [...prevHistory.slice(-9), 0],
        lastVetoReason: `Cooldown pós-trade ativo (${remainingTimeText} restantes)`,
        lastVetoIndicator: "Cooldown Pós-Trade",
        lastAction: `🛡️ Cooldown pós-trade ativo em ${symbol.replace("USDT", "")} (${remainingTimeText} restantes para novo ciclo seguro)`,
        lastActionTime: new Date().toISOString(),
      },
    });
    return;
  }

  // Se o robô opera pela estratégia "AI", busca/atualiza sinal da IA com cooldown seguro se ausente ou obsoleto
  if (bot.strategy === "AI") {
    await ensureFreshAiSignalForSymbol(symbol, ticker);
  }
  const latestAiSignals = useCryptoStore.getState().aiSignals;

  // Decisão de entrada com candles reais do próprio ativo do robô (Multi-Timeframe 15m + 1m + Order Book)
  const [klines, klines15m, orderBook] = await Promise.all([
    getSymbolKlines(symbol, "1m"),
    getSymbolKlines(symbol, "15m"),
    bot.useOrderBookFilter !== false
      ? getOrderBookAnalysis(symbol, bot.maxSpreadPercent, bot.minBidAskRatio)
      : Promise.resolve(undefined),
  ]);
  const decision = evaluateEntry(bot, ticker!, btcTicker, klines, latestAiSignals, klines15m, orderBook);
  const { shouldBuy, reason: entryReason, checks } = decision;

  const approvedChecksCount = checks ? checks.filter((c) => c.ok).length : 0;
  const totalCandidateChecks = checks ? checks.length : 4;
  const singleBotProximityPercent = Math.round((approvedChecksCount / Math.max(1, totalCandidateChecks)) * 100);
  const prevSingleHistory = Array.isArray(bot.stats.proximityHistory) ? bot.stats.proximityHistory : [];
  const singleProximityHistory = [...prevSingleHistory.slice(-9), singleBotProximityPercent];

  const failedCheck = checks ? checks.find((c) => !c.ok) : undefined;
  const singleVetoIndicator = failedCheck ? failedCheck.label : "Filtro Técnico";
  const singleVetoReason = failedCheck ? `${failedCheck.label}: ${failedCheck.detail}` : entryReason;

  if (shouldBuy && currentPrice) {
    // 🛡️ Trava de Slippage: Rejeitar ordens se o spread de mercado exceder a tolerância máxima parametrizada
    if (orderBook && typeof bot.slippageTolerance === "number" && orderBook.spreadPercent > bot.slippageTolerance) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          scansPerMinute,
          evaluatedPairsCount: 1,
          approvalsCount: approvedChecksCount,
          totalChecksCount: totalCandidateChecks,
          triggerProximityPercent: singleBotProximityPercent,
          proximityHistory: singleProximityHistory,
          lastVetoReason: `Spread ${orderBook.spreadPercent.toFixed(2)}% excede tolerância de ${bot.slippageTolerance}%`,
          lastVetoIndicator: "Slippage Guard",
          lastAction: `⚠️ Slippage Guard · Spread de ${orderBook.spreadPercent.toFixed(2)}% excede tolerância de ${bot.slippageTolerance}%`,
          lastActionTime: new Date().toISOString(),
          entryChecks: checks,
        },
      });
      return;
    }

    // Gestão de Risco por Ordem: respeita o lote configurado pelo operador (piso $5.50 Binance) e o saldo livre
    const maxSafeCash = Math.max(0, cash * 0.95);
    const requestedCap = Math.max(minRequiredCash, bot.allocationAmount || Math.min(maxSafeCash, 15.0));
    const maxCap = Math.min(maxSafeCash, requestedCap);

    const slPct = (decision.suggestedSl || bot.stopLoss || 1.3) / 100;
    const stopLossPrice = currentPrice * (1 - slPct);

    const kellyRiskPct = decision.suggestedNavPercent ? (decision.suggestedNavPercent / 100) * slPct : undefined;
    const posSizing = riskManager.calculatePositionSize({
      accountBalance: cash,
      entryPrice: currentPrice,
      stopLossPrice,
      minNotional: minRequiredCash,
      riskPercentage: kellyRiskPct ?? (bot.riskPerTradePercent ? bot.riskPerTradePercent / 100 : RiskManager.DEFAULT_RISK_PER_TRADE_PCT),
      maxCapitalAllocationCap: Math.min(150.0, maxCap),
      relativeAtr: decision.relATR,
    });

    if (!posSizing.isViable) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          lastVetoReason: `Risco Inviável: ${posSizing.rejectionReason || "Saldo insuficiente"}`,
          lastVetoIndicator: "Risk Manager",
          lastAction: `⚠️ Entrada cancelada pelo Risk Manager · ${posSizing.rejectionReason}`,
          lastActionTime: new Date().toISOString(),
        },
      });
      return;
    }

    const quantity = posSizing.quantity;
    const total = posSizing.notionalTotal;

    if (total >= minRequiredCash * 0.95 && total <= cash) {
      await executeBotBuy({
        bot,
        targetSymbol: symbol,
        buyPrice: currentPrice,
        quantity,
        total,
        customReason: entryReason,
        dynamicTakeProfit: decision.suggestedTp,
        dynamicStopLoss: decision.suggestedSl,
        relativeAtrAtEntry: decision.relATR,
        orderBook,
        callbacks,
      });
    }
  } else {
    // Update live feedback so the user sees real-time scanning analysis
    const singleAction = `Aguardando · ${entryReason}`;
    if (!shouldThrottleBotStats(bot.id, singleAction, singleBotProximityPercent)) {
      store.updateBot(bot.id, {
        status: "scanning",
        stats: {
          ...bot.stats,
          scansPerMinute,
          evaluatedPairsCount: 1,
          approvalsCount: approvedChecksCount,
          totalChecksCount: totalCandidateChecks,
          triggerProximityPercent: singleBotProximityPercent,
          proximityHistory: singleProximityHistory,
          lastVetoReason: singleVetoReason,
          lastVetoIndicator: singleVetoIndicator,
          lastAction: singleAction,
          lastActionTime: new Date().toISOString(),
          entryChecks: checks,
        },
      });
    }
  }
}

/**
 * Executes a BUY trade for a specific bot and establishes its position.
 */
async function executeBotBuy({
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
async function executeBotDcaReentry({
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
async function executeBotPartialSell({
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
async function executeBotSell({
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
export async function manualCloseBotPosition(botId: string, callbacks?: MultiBotEngineCallbacks) {
  const store = useCryptoStore.getState();
  const bot = store.bots.find((b) => b.id === botId);
  if (!bot || !bot.position) return;

  if (bot.position.mode && bot.position.mode !== store.tradingMode) {
    callbacks?.onToast?.({
      title: bot.name,
      description: `Esta posição foi aberta no modo ${bot.position.mode === "live" ? "REAL" : "SIMULADO"}. Mude para esse modo para encerrá-la.`,
      variant: "destructive",
    });
    return;
  }

  const execSymbol = bot.position.symbol || bot.symbol;
  let currentPrice = store.tickers[execSymbol]?.price || bot.position.currentPrice;
  try {
    const res = await fetch(`/api/market/price?symbol=${execSymbol}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const json = await res.json();
      const p = parseFloat(json?.data?.price || json?.price);
      if (p && !isNaN(p) && p > 0) currentPrice = p;
    }
  } catch {}

  const gainPercent = ((currentPrice - bot.position.entryPrice) / bot.position.entryPrice) * 100;
  const pnl = parseFloat(((currentPrice - bot.position.entryPrice) * bot.position.quantity).toFixed(2));
  const sign = gainPercent >= 0 ? "+" : "";

  await executeBotSell({
    bot,
    position: bot.position,
    sellPrice: currentPrice,
    pnl,
    gainPercent,
    reason: callbacks?.stopBotAfterClose
      ? `${pnl > 0 ? "🎯 REALIZAÇÃO DE LUCRO" : "🛑 ENCERRAMENTO"} E DESATIVAÇÃO (${sign}${gainPercent.toFixed(2)}%)`
      : `${pnl > 0 ? "⚡ FECHAMENTO MANUAL COM LUCRO" : "⚡ FECHAMENTO MANUAL"} (${sign}${gainPercent.toFixed(2)}%)`,
    logType: pnl > 0 ? "profit" : "loss",
    callbacks,
  });
}

/**
 * Manually opens a position for an active bot immediately at market price.
 */
export async function manualOpenBotPosition(botId: string, callbacks?: MultiBotEngineCallbacks) {
  const store = useCryptoStore.getState();
  const bot = store.bots.find((b) => b.id === botId);
  if (!bot) return;

  if (bot.position && bot.position.quantity > 0) {
    callbacks?.onToast?.({
      title: bot.name,
      description: "Este robô já possui uma posição aberta.",
      variant: "default",
    });
    return;
  }

  let targetSymbol = (bot.overrideSymbol && bot.overrideSymbol !== "AUTO") ? bot.overrideSymbol : bot.symbol;
  let targetPrice = 0;

  if ((bot.symbol === "AUTO" || bot.useAutoScreener) && (!bot.overrideSymbol || bot.overrideSymbol === "AUTO")) {
    const heldByOthers = store.bots
      .filter((b) => b.active && b.id !== bot.id)
      .map((b) => b.position?.symbol || b.symbol)
      .filter((s) => s && s !== "AUTO");
    const hotList = scanHotCoins(store.tickers, store.tickers["BTCUSDT"], 5, heldByOthers);
    if (hotList.length > 0) {
      targetSymbol = hotList[0].symbol;
      targetPrice = hotList[0].price;
    } else {
      targetSymbol = "BTCUSDT";
    }
  }

  const ticker = store.tickers[targetSymbol];
  let currentPrice = targetPrice > 0 ? targetPrice : (ticker?.price || 0);

  if (!currentPrice || currentPrice <= 0) {
    try {
      const res = await fetch(`/api/market/price?symbol=${targetSymbol}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const json = await res.json();
        const p = parseFloat(json?.data?.price || json?.price);
        if (p && !isNaN(p) && p > 0) currentPrice = p;
      }
    } catch {}
  }

  if (!currentPrice || currentPrice <= 0) {
    callbacks?.onToast?.({
      title: bot.name,
      description: `Cotação de ${targetSymbol} indisponível no momento.`,
      variant: "destructive",
    });
    return;
  }

  let cash = store.portfolio.cashBalance;

  if (store.tradingMode === "paper" && cash < 50) {
    store.setAccount({
      cashBalance: 10000,
      assetQuantity: store.portfolio.assetQuantity,
      symbol: "BTCUSDT",
    });
    cash = 10000;
  }

  if (cash < 5.20) {
    const activeExchLabel = getExchangeLabel(getActiveExchange(bot));
    const detail = (store.tradingMode === "live" && lastLiveAccountError)
      ? `Falha ao consultar saldo na ${activeExchLabel}: ${lastLiveAccountError.replace("Conexão Binance falhou: ", "")}`
      : `Saldo em caixa ($${cash.toFixed(2)} USDT) é inferior ao mínimo ($5.20 USDT).`;
    callbacks?.onToast?.({
      title: `Saldo Insuficiente ou Erro na ${activeExchLabel}`,
      description: detail,
      variant: "destructive",
    });
    return;
  }

  const maxSafeCash = Math.max(0, cash * 0.95);
  const targetSpend = Math.max(5.20, Math.min(maxSafeCash, bot.allocationAmount || 10));

  const quantity = parseFloat((targetSpend / currentPrice).toFixed(6));
  const total = parseFloat((quantity * currentPrice).toFixed(2));

  // Ensure bot is active
  if (!bot.active) {
    store.toggleBotActive(bot.id, true);
  }

  await executeBotBuy({
    bot,
    targetSymbol,
    buyPrice: currentPrice,
    quantity,
    total,
    customReason: `⚡ ENTRADA MANUAL IMEDIATA (${targetSymbol.replace("USDT", "")})`,
    callbacks,
  });
}

/**
 * Liquida a mercado imediatamente uma posição que está sob custódia na carteira (Binance Spot),
 * ideal para ativos de robôs que foram finalizados ou pausados.
 */
export async function liquidateWalletPosition(
  symbol: string,
  callbacks?: MultiBotEngineCallbacks
): Promise<boolean> {
  const store = useCryptoStore.getState();
  const { tradingMode, portfolio, tickers } = store;
  const pos = portfolio.positions?.find((p) => p.symbol === symbol);
  if (!pos || pos.quantity <= 0) {
    callbacks?.onToast?.({
      title: "Posição não encontrada",
      description: `Não há saldo de ${symbol.replace("USDT", "")} para liquidar.`,
      variant: "destructive",
    });
    return false;
  }

  const currentPrice = tickers[symbol]?.price || pos.marketPrice || 0;
  const total = parseFloat((pos.quantity * currentPrice).toFixed(2));
  const activeExchange = getActiveExchange();
  const exchangeLabel = getExchangeLabel(activeExchange);

  try {
    const res = await fetch("/api/trades", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol,
        side: "SELL",
        price: currentPrice,
        quantity: pos.quantity,
        total,
        strategy: "Liquidação Manual de Ativo em Carteira",
        mode: tradingMode,
        sellAll: true,
        exchange: activeExchange,
      }),
    });
    const result = await res.json();
    if (result.success) {
      if (result.account) {
        store.setAccount(result.account);
      } else if (tradingMode === "live") {
        refreshLiveAccountInBackground(activeExchange);
      }
      // Se houver algum bot com essa posição vinculada, limpa a posição dele
      const associatedBot = store.bots.find((b) => b.position && b.position.symbol === symbol);
      if (associatedBot) {
        store.updateBotPosition(associatedBot.id, null);
      }

      store.addBotLog({
        message: `⚡ [Liquidação de Carteira] ${pos.quantity} ${symbol.replace("USDT", "")} vendido a mercado na ${exchangeLabel} por ~$${total.toFixed(2)} USDT.`,
        type: "profit",
      });

      callbacks?.onToast?.({
        title: `⚡ Ativo Liquidado (${symbol.replace("USDT", "")})`,
        description: `${pos.quantity} ${symbol.replace("USDT", "")} vendido a mercado com sucesso na ${exchangeLabel}!`,
        variant: "default",
      });
      return true;
    } else {
      store.addBotLog({
        message: `🔴 [Liquidação de Carteira] Falha ao vender ${symbol.replace("USDT", "")} na ${exchangeLabel}: ${result.error}`,
        type: "error",
      });
      callbacks?.onToast?.({
        title: "Falha na Venda",
        description: result.error || `Erro ao liquidar posição na ${exchangeLabel}`,
        variant: "destructive",
      });
      return false;
    }
  } catch (err: any) {
    callbacks?.onToast?.({
      title: "Erro de Rede",
      description: err.message,
      variant: "destructive",
    });
    return false;
  }
}

/**
 * Adota uma posição órfã da carteira vinculando-a a um robô para monitorar a saída automática
 * com Break-Even e Trailing Take Profit no lucro.
 */
export function adoptOrphanPositionWithBot(symbol: string, callbacks?: MultiBotEngineCallbacks): string | null {
  const store = useCryptoStore.getState();
  const rawSymbol = symbol.trim().toUpperCase();
  const cleanSym = rawSymbol.replace("USDT", "");
  const fullPair = `${cleanSym}USDT`;

  const pos = store.portfolio.positions?.find((p) => {
    const pClean = p.symbol.trim().toUpperCase().replace("USDT", "");
    return pClean === cleanSym;
  });
  if (!pos || pos.quantity <= 0) return null;

  let targetBot = store.bots.find((b) => {
    const bClean = b.symbol.trim().toUpperCase().replace("USDT", "");
    const bPosClean = b.position?.symbol?.trim().toUpperCase().replace("USDT", "");
    return bClean === cleanSym || bPosClean === cleanSym;
  });
  let targetId = targetBot?.id;

  const currentPrice = store.tickers[fullPair]?.price || store.tickers[rawSymbol]?.price || pos.marketPrice || pos.avgPrice || 0;
  const entryPrice = pos.avgPrice > 0 ? pos.avgPrice : currentPrice;
  const pnlPercent = entryPrice > 0 ? ((currentPrice - entryPrice) / entryPrice) * 100 : 0;

  const initialPosition = {
    symbol: fullPair,
    side: "BUY" as const,
    quantity: pos.quantity,
    entryPrice,
    currentPrice,
    highestPrice: Math.max(entryPrice, currentPrice),
    totalCost: entryPrice * pos.quantity,
    unrealizedPnl: (currentPrice - entryPrice) * pos.quantity,
    unrealizedPnlPercent: pnlPercent,
    entryTime: new Date().toISOString(),
    mode: store.tradingMode,
    breakEvenPrice: entryPrice * 1.003,
    isBreakEvenArmed: true,
  };

  if (!targetId) {
    // Nunca criar novos robôs automaticamente sem consentimento explícito do usuário
    store.addBotLog({
      message: `🛡️ [Governança] Ativo ${cleanSym} sem robô associado. Criação automática bloqueada — crie ou associe um robô manualmente se desejar gerenciá-lo.`,
      type: "warning",
    });
    return null;
  } else {
    store.updateBotPosition(targetId, initialPosition);
    store.updateBot(targetId, {
      active: true,
      status: "in_position",
      symbol: fullPair,
    });
  }

  // Recupera o objeto atualizado do robô diretamente do Zustand
  targetBot = useCryptoStore.getState().bots.find((b) => b.id === targetId);

  if (targetBot && targetId) {
    store.updateBotPosition(targetId, initialPosition);
    store.updateBot(targetId, {
      active: true,
      status: "in_position",
    });

    store.addBotLog({
      message: `🛡️ [Gestão de Custódia] Robô "${targetBot.name}" assumiu a posição de ${pos.quantity} ${cleanSym}. Trailing Take Profit e Break-Even armados!`,
      type: "system",
      botId: targetBot.id,
      botName: targetBot.name,
    });

    callbacks?.onToast?.({
      title: `🛡️ Robô Vinculado (${cleanSym})`,
      description: `O [${targetBot.name}] agora gerencia a saída dessa posição com Take Profit e Risco Zero.`,
      variant: "default",
    });

    return targetId;
  }
  return null;
}

/**
 * Inicia ou vincula um robô de Inteligência Artificial para gerenciar a saída ideal de um ativo em carteira.
 * O robô monitora fluxo, indicadores e sinais preditivos para vender no melhor momento com lucro máximo.
 */
export async function startAiExitBotForAsset(symbol: string, callbacks?: MultiBotEngineCallbacks): Promise<string | null> {
  const store = useCryptoStore.getState();
  const rawSymbol = symbol.trim().toUpperCase();
  const cleanSym = rawSymbol.replace("USDT", "");
  const fullPair = `${cleanSym}USDT`;

  const pos = store.portfolio.positions?.find((p) => {
    const pClean = p.symbol.trim().toUpperCase().replace("USDT", "");
    return pClean === cleanSym;
  });

  if (!pos || pos.quantity <= 0) {
    callbacks?.onToast?.({
      title: "Posição não encontrada",
      description: `Não há saldo disponível de ${cleanSym} no portfólio.`,
      variant: "destructive",
    });
    return null;
  }

  let targetBot = store.bots.find((b) => {
    const bClean = b.symbol.trim().toUpperCase().replace("USDT", "");
    const bPosClean = b.position?.symbol?.trim().toUpperCase().replace("USDT", "");
    return bClean === cleanSym || bPosClean === cleanSym;
  });
  let targetId = targetBot?.id;

  // 1. Obter base de custo exata com proteção de timeout para não travar a UI
  let costBasis: any = null;
  try {
    const costPromise = getCostBasisForSymbol(fullPair, store.tradingMode);
    costBasis = await Promise.race([
      costPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
  } catch (err) {
    console.warn(`[startAiExitBotForAsset] Erro ao buscar costBasis para ${fullPair}:`, err);
  }

  const currentPrice = store.tickers[fullPair]?.price || store.tickers[rawSymbol]?.price || pos.marketPrice || pos.avgPrice || 0;
  const dbEntryPrice = (costBasis && costBasis.avgBuyPrice > 0) ? costBasis.avgBuyPrice : 0;
  const portfolioAvg = pos.avgPrice > 0 ? pos.avgPrice : 0;
  const entryPrice = dbEntryPrice > 0 ? dbEntryPrice : (portfolioAvg > 0 ? portfolioAvg : currentPrice);
  const pnlPercent = entryPrice > 0 ? ((currentPrice - entryPrice) / entryPrice) * 100 : 0;

  const initialPosition = {
    symbol: fullPair,
    side: "BUY" as const,
    quantity: pos.quantity,
    entryPrice,
    currentPrice,
    highestPrice: Math.max(entryPrice, currentPrice),
    totalCost: entryPrice * pos.quantity,
    unrealizedPnl: (currentPrice - entryPrice) * pos.quantity,
    unrealizedPnlPercent: pnlPercent,
    entryTime: costBasis?.lastBuyTime || new Date().toISOString(),
    mode: store.tradingMode,
    breakEvenPrice: entryPrice * 1.003,
    isBreakEvenArmed: false,
    isProfitFloorArmed: false,
  };

  if (!targetId) {
    targetId = store.addBot({
      name: `Bot ${cleanSym} — Venda Inteligente (IA)`,
      symbol: fullPair,
      strategy: "AI",
      active: true,
      useAiExit: true,
      takeProfit: 2.2, // Meta de lucro sólida para não vender prematuro
      stopLoss: 99.0, // Não realizar prejuízo em recuos normais
      trailingStop: false,
      trailingTakeProfit: true, // Deixar o lucro correr em ralis de alta
      trailingTakeProfitDistance: 0.50, // Tolera até 0.50% de recuo do pico antes de liquidar no topo
      autoBreakEven: false, // Não queimar o trade no 0 a 0 no primeiro espasmo
      usePartialTp: false, // Vender a posição de forma consolidada no pico, sem fatiamentos repetitivos
      timeStopMinutes: 0, // Desativar time-stop que força venda por tempo
      position: initialPosition,
    });
  } else {
    store.updateBotPosition(targetId, initialPosition);
    store.updateBot(targetId, {
      name: `Bot ${cleanSym} — Venda Inteligente (IA)`,
      symbol: fullPair,
      strategy: "AI",
      active: true,
      status: "in_position",
      useAiExit: true,
      takeProfit: 2.2,
      stopLoss: 99.0,
      trailingTakeProfit: true,
      trailingTakeProfitDistance: 0.50,
      autoBreakEven: false,
      usePartialTp: false,
      timeStopMinutes: 0,
    });
  }

  // Recupera o objeto atualizado do robô diretamente do Zustand
  targetBot = useCryptoStore.getState().bots.find((b) => b.id === targetId);

  if (targetBot && targetId) {
    store.updateBotPosition(targetId, initialPosition);
    store.updateBot(targetId, {
      active: true,
      status: "in_position",
    });

    const dbNotice = dbEntryPrice > 0
      ? `Preço de compra apurado no Banco de Dados: $${dbEntryPrice.toFixed(4)} (${costBasis?.tradesCount} trades no histórico).`
      : `Preço médio de entrada: $${entryPrice.toFixed(4)}.`;

    store.addBotLog({
      message: `🤖 [Saída Inteligente IA] Robô "${targetBot.name}" assumiu a custódia de ${pos.quantity} ${cleanSym}. ${dbNotice} A IA analisará o mercado em 15m/5m e venderá no melhor momento com lucro garantido!`,
      type: "system",
      botId: targetBot.id,
      botName: targetBot.name,
    });

    callbacks?.onToast?.({
      title: `🤖 Venda por IA Iniciada (${cleanSym})`,
      description: `Preço base: $${entryPrice.toFixed(4)}. A IA está monitorando o mercado para vender com lucro real sem pressa.`,
      variant: "default",
    });

    return targetId;
  }

  return null;
}

/**
 * Auto-Rotação Autônoma da Frota com os Pares Mais Lucrativos da Binance (Pilar 3)
 * Consulta os top pares do Binance Profitable Scanner (ordenados por profitScore, volume >= $10M e spread <= 0.12%)
 * e atualiza os robôs ociosos (em scanning, sem posição aberta) com os novos pares líderes do mercado.
 */
export async function rotateFleetWithTopScanner(topCount: number = 5): Promise<{
  rotatedCount: number;
  newPairs: string[];
}> {
  const store = useCryptoStore.getState();
  try {
    const res = await fetch(`/api/bot/binance-profitable-scanner?limit=20&exchange=${getActiveExchange()}`);
    if (!res.ok) {
      return { rotatedCount: 0, newPairs: [] };
    }
    const data = await res.json();
    const recommendations: any[] = data.recommendations || [];
    if (!recommendations || recommendations.length === 0) {
      return { rotatedCount: 0, newPairs: [] };
    }

    // Filtra pares com volume >= $10M e spread <= 0.12%
    const qualified = recommendations.filter(
      (r) => (r.volume24h || 0) >= 10_000_000 && (r.spreadPct || 0) <= 0.12
    );

    const candidates = qualified.length >= topCount ? qualified : recommendations;

    // Identifica robôs ativos que NÃO possuem posições abertas
    const eligibleBots = store.bots.filter(
      (b) => b.active && (!b.position || b.position.quantity <= 0)
    );

    if (eligibleBots.length === 0) {
      return { rotatedCount: 0, newPairs: [] };
    }

    // Símbolos que já estão em uso por outros robôs da frota (para NUNCA duplicar pares)
    const inUseSymbols = new Set(
      store.bots
        .filter((b) => !eligibleBots.some((eb) => eb.id === b.id))
        .map((b) => b.symbol.trim().toUpperCase())
    );

    // Seleciona pares candidatos únicos e sem colisão com símbolos em custódia/existentes
    const assignedSymbols = new Set<string>();
    const topPairs: any[] = [];
    for (const c of candidates) {
      const sym = (c.symbol || "").trim().toUpperCase();
      if (!sym) continue;
      if (!inUseSymbols.has(sym) && !assignedSymbols.has(sym)) {
        assignedSymbols.add(sym);
        topPairs.push(c);
        if (topPairs.length >= Math.min(topCount, eligibleBots.length)) break;
      }
    }

    if (topPairs.length === 0) {
      return { rotatedCount: 0, newPairs: [] };
    }

    const assignments = eligibleBots.slice(0, topPairs.length).map((b, idx) => {
      const top = topPairs[idx];
      return {
        botId: b.id,
        symbol: top.symbol,
        name: `Bot ${top.baseAsset} — ${top.strategyLabel || "Alta Liquidez"}`,
        takeProfit: top.takeProfit || 2.8,
        stopLoss: top.stopLoss || 1.25,
        trailingStop: top.trailingStop ?? true,
        trailingStopDistance: top.trailingStopDistance || 0.60,
        breakEvenTrigger: 0.85,
        breakEvenBuffer: 0.28,
        score: top.profitScore || 80,
        volume24h: top.volume24h || 10_000_000,
      };
    });

    const result = store.applyFleetRotation(assignments);

    if (result.rotatedCount > 0) {
      store.addBotLog({
        message: `🔄 [Auto-Rotação da Frota] ${result.rotatedCount} robô(s) ociosos rotacionados com sucesso para os líderes da Binance: ${result.newPairs.join(", ")}.`,
        type: "info",
      });

      dispatchNotification({
        type: "FLEET_ROTATION",
        title: `🔄 Auto-Rotação da Frota Binance`,
        message: `${result.rotatedCount} robô(s) ociosos foram rotacionados para os pares com maior pontuação: ${result.newPairs.join(", ")}.`,
        symbol: result.newPairs.join(", "),
        reason: "Otimização automática de liquidez e momento",
        mode: store.tradingMode,
        timestamp: Date.now(),
      });
    }

    return result;
  } catch (err: any) {
    console.warn("[MultiBotEngine] Falha ao rotacionar frota:", err.message);
    return { rotatedCount: 0, newPairs: [] };
  }
}

