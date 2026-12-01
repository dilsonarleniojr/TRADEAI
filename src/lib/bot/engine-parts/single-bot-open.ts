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

import { executeBotBuy, executeBotDcaReentry } from "./bot-buy-execution";
import { executeBotPartialSell } from "./bot-partial-sell";
import { executeBotSell } from "./bot-sell-execution";
import { shouldThrottleBotStats, checkCircuitBreaker, getCircuitBreakerStatus, partialRetryCooldown, getActiveExchange, getExchangeLabel } from "./engine-state";

export async function processOpenBotPosition(ctx: any): Promise<boolean | void> {
  const {
    bot, callbacks, state, tradingMode, exchange, cash, equity,
    currentPrice, candles, indicators, priceChange24h, volume24h,
    orderBookRatio, cvdDelta, atrPct, rsi, adx, emaFast, emaSlow,
    isBtcHealthy, btcHealthDetail, currentPositionsCount, maxPositions,
    minRequiredCash, isDeficitBot, aiSignals, isAutoScreener, store, symbol, ticker, tickers,
  } = ctx;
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

  return false;
}
