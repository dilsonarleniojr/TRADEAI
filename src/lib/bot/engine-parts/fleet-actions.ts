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


import {
  type MultiBotEngineCallbacks, getCircuitBreakerStatus, checkCircuitBreaker, recordRejection,
  getActiveExchange, getExchangeLabel, refreshLiveAccountInBackground,
  registerRestingMakerOrder, clearRestingMakerOrder, getMaxSimultaneousPositions,
  inFlightBuys, inFlightSells, botErrorCooldown, botConsecutiveFailures, botConsecutiveLosses,
  botSymbolLossCooldown, symbolLossTimestamps, symbolTradeTimestamps,
  partialRetryCooldown, partialRetryCount, inFlightAiSignalRequests, aiSignalRefreshCooldown,
  AI_SIGNAL_MAX_AGE_MS, AI_SIGNAL_FETCH_COOLDOWN_MS, circuitBreakerState, lastLiveAccountError,
} from "./engine-state";
import { executeBotBuy } from "./bot-buy-execution";
import { executeBotSell } from "./bot-sell-execution";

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

