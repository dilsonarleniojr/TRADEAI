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

import { processOpenBotPosition } from "./engine-parts/single-bot-open";
import { processScanningBot } from "./engine-parts/single-bot-scan";
export { ensureFreshAiSignalForSymbol } from "./engine-parts/bot-buy-execution";
import { executeBotBuy, executeBotDcaReentry } from "./engine-parts/bot-buy-execution";
import { executeBotPartialSell } from "./engine-parts/bot-partial-sell";
import { executeBotSell } from "./engine-parts/bot-sell-execution";
export * from "./engine-parts/fleet-actions";
export * from "./engine-parts/engine-state";
export * from "./engine-parts/fleet-actions";
import { type MultiBotEngineCallbacks, type CircuitBreakerState, MAX_SIMULTANEOUS_BOT_POSITIONS, getMaxSimultaneousPositions, getCircuitBreakerStatus, resetCircuitBreaker, calculateBotProfitabilityScore, getActiveExchange, getExchangeLabel, refreshLiveAccountInBackground, type RestingLimitMakerOrder, registerRestingMakerOrder, clearRestingMakerOrder, getRestingMakerOrders, clearAllRestingMakerOrdersForTests, checkRestingMakerOrdersTimeout, checkCircuitBreaker, resetBotConsecutiveLosses, resetGlobalCircuitBreaker, shouldThrottleBotStats, recordBotScanAndGetFrequency, type ExecutionTelemetry, recordRejection, recordExecutionLatency, getExecutionTelemetry, botConsecutiveFailures, botErrorCooldown, circuitBreakerState, lastPriceFetchBySymbol } from "./engine-parts/engine-state";
let lastBtcCheck: { result: { healthy: boolean; detail: string }; at: number } | null = null;
let lastFleetAccountSync = 0;
let lastLiveAccountError: string | null = null;
let lastLiveAccountErrorLoggedAt = 0;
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
  const ctx = {
    bot, callbacks, tradingMode, currentPrice,
    isBtcMarketHealthy, scansPerMinute,
    aiSignals, isAutoScreener, store, symbol, ticker, tickers,
  };
  if ((await processOpenBotPosition(ctx)) !== false) return;
  await processScanningBot(ctx);
}
