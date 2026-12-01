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

import { executeBotBuy, ensureFreshAiSignalForSymbol } from "./bot-buy-execution";
import { shouldThrottleBotStats, checkCircuitBreaker, getActiveExchange, getExchangeLabel, calculateBotProfitabilityScore, recordBotScanAndGetFrequency, getCircuitBreakerStatus, circuitBreakerState, lastLiveAccountError, getMaxSimultaneousPositions, botSymbolLossCooldown, inFlightBuys } from "./engine-state";

export async function processScanningBot(ctx: any): Promise<void> {
  const {
    bot, callbacks, state, tradingMode, exchange, equity,
    currentPrice, candles, indicators, priceChange24h, volume24h,
    orderBookRatio, cvdDelta, atrPct, rsi, adx, emaFast, emaSlow,
    isBtcHealthy, btcHealthDetail, isBtcMarketHealthy, scansPerMinute,
    aiSignals, isAutoScreener, store, symbol, ticker, tickers,
  } = ctx;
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
