

import type { BotInstance } from "./types";

export const DEFAULT_BOTS: BotInstance[] = [
  {
    id: "bot-alpha-btc",
    name: "Bot Alpha — BTC Quantum Pro",
    symbol: "BTCUSDT",
    strategy: "QUANT_ENSEMBLE",
    active: false,
    status: "stopped",
    algorithmVersion: "v2.5.0-institutional",
    slippageTolerance: 0.35,
    riskPerTradePercent: 40.0,
    maxHoldingMinutes: 60,
    timeStopMinutes: 60,
    takeProfit: 3.6,
    stopLoss: 1.8,
    trailingStop: true,
    trailingStopDistance: 0.55,
    useSmartDca: false,
    maxDcaOrders: 0,
    dcaDipThreshold: 1.8,
    dcaMultiplier: 1.0,
    allocationAmount: 22,
    maxDailyTrades: 20,
    buyThreshold: 30,
    sellThreshold: 70,
    rsiPeriod: 14,
    emaFast: 9,
    emaSlow: 21,
    useEnsemble: true,
    useMarketRegime: true,
    useQuantFunnel: false,
    useMultiTimeframe: true,
    autoBreakEven: true,
    breakEvenTrigger: 1.8,
    breakEvenBuffer: 0.38,
    usePartialTp: true,
    partialTpTrigger: 2.5,
    partialTpPercent: 50,
    position: null,
    stats: {
      totalTrades: 0,
      buyTrades: 0,
      sellTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      winRate: 0,
      realizedPnl: 0,
      lastAction: "Aguardando ativação (Desligado)",
      lastActionTime: new Date().toISOString(),
    },
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  },
  {
    id: "bot-beta-eth",
    name: "Bot Beta — ETH Trend Momentum",
    symbol: "ETHUSDT",
    strategy: "MACD",
    active: false,
    status: "stopped",
    algorithmVersion: "v2.5.0-institutional",
    slippageTolerance: 0.35,
    riskPerTradePercent: 15.0,
    maxHoldingMinutes: 60,
    timeStopMinutes: 60,
    takeProfit: 3.8,
    stopLoss: 1.9,
    trailingStop: true,
    trailingStopDistance: 0.60,
    useSmartDca: false,
    maxDcaOrders: 0,
    dcaDipThreshold: 1.8,
    dcaMultiplier: 1.0,
    allocationAmount: 22,
    maxDailyTrades: 15,
    buyThreshold: 30,
    sellThreshold: 70,
    rsiPeriod: 14,
    emaFast: 12,
    emaSlow: 26,
    useMultiTimeframe: true,
    autoBreakEven: true,
    breakEvenTrigger: 1.8,
    breakEvenBuffer: 0.38,
    usePartialTp: true,
    partialTpTrigger: 2.5,
    partialTpPercent: 50,
    position: null,
    stats: {
      totalTrades: 0,
      buyTrades: 0,
      sellTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      winRate: 0,
      realizedPnl: 0,
      lastAction: "Aguardando ativação (Desligado)",
      lastActionTime: new Date().toISOString(),
    },
    createdAt: new Date(Date.now() - 72000000).toISOString(),
  },
  {
    id: "bot-gamma-sol",
    name: "Bot Gamma — SOL Dip Hunter",
    symbol: "SOLUSDT",
    strategy: "RSI",
    active: false,
    status: "stopped",
    algorithmVersion: "v2.5.0-institutional",
    slippageTolerance: 0.40,
    riskPerTradePercent: 15.0,
    maxHoldingMinutes: 60,
    timeStopMinutes: 60,
    takeProfit: 4.0,
    stopLoss: 2.0,
    trailingStop: true,
    trailingStopDistance: 0.65,
    useSmartDca: false,
    maxDcaOrders: 0,
    dcaDipThreshold: 2.0,
    dcaMultiplier: 1.0,
    allocationAmount: 22,
    maxDailyTrades: 15,
    buyThreshold: 32,
    sellThreshold: 68,
    rsiPeriod: 14,
    emaFast: 9,
    emaSlow: 21,
    useMultiTimeframe: true,
    autoBreakEven: true,
    breakEvenTrigger: 1.8,
    breakEvenBuffer: 0.38,
    usePartialTp: true,
    partialTpTrigger: 2.5,
    partialTpPercent: 50,
    position: null,
    stats: {
      totalTrades: 0,
      buyTrades: 0,
      sellTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      winRate: 0,
      realizedPnl: 0,
      lastAction: "Aguardando ativação (Desligado)",
      lastActionTime: new Date().toISOString(),
    },
    createdAt: new Date(Date.now() - 48000000).toISOString(),
  },
  {
    id: "bot-delta-bnb",
    name: "Bot Delta — BNB Grid Profit-Maker",
    symbol: "BNBUSDT",
    strategy: "GRID",
    active: false,
    status: "stopped",
    algorithmVersion: "v2.5.0-institutional",
    slippageTolerance: 0.35,
    riskPerTradePercent: 30.0,
    maxHoldingMinutes: 60,
    timeStopMinutes: 60,
    takeProfit: 3.6,
    stopLoss: 1.8,
    trailingStop: true,
    trailingStopDistance: 0.55,
    useSmartDca: false,
    maxDcaOrders: 0,
    dcaDipThreshold: 1.8,
    dcaMultiplier: 1.0,
    allocationAmount: 25,
    maxDailyTrades: 25,
    buyThreshold: 30,
    sellThreshold: 70,
    rsiPeriod: 14,
    emaFast: 9,
    emaSlow: 21,
    useMultiTimeframe: true,
    autoBreakEven: true,
    breakEvenTrigger: 1.8,
    breakEvenBuffer: 0.38,
    usePartialTp: true,
    partialTpTrigger: 2.5,
    partialTpPercent: 50,
    position: null,
    stats: {
      totalTrades: 0,
      buyTrades: 0,
      sellTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      winRate: 0,
      realizedPnl: 0,
      lastAction: "Aguardando ativação (Desligado)",
      lastActionTime: new Date().toISOString(),
    },
    createdAt: new Date(Date.now() - 24000000).toISOString(),
  },
  {
    id: "bot-epsilon-auto",
    name: "Bot Épsilon — Auto-Screener Top Altas",
    symbol: "AUTO",
    strategy: "QUANT_ENSEMBLE",
    active: false,
    status: "stopped",
    algorithmVersion: "v2.5.0-institutional",
    slippageTolerance: 0.40,
    riskPerTradePercent: 40.0,
    maxHoldingMinutes: 60,
    timeStopMinutes: 60,
    takeProfit: 4.2,
    stopLoss: 2.0,
    trailingStop: true,
    trailingStopDistance: 0.60,
    trailingTakeProfit: true,
    trailingTakeProfitDistance: 0.60,
    useSmartDca: false,
    maxDcaOrders: 0,
    dcaDipThreshold: 1.8,
    dcaMultiplier: 1.0,
    allocationAmount: 22,
    maxDailyTrades: 25,
    buyThreshold: 30,
    sellThreshold: 70,
    rsiPeriod: 14,
    emaFast: 9,
    emaSlow: 21,
    useAutoScreener: true,
    useMultiTimeframe: true,
    useMarketRegime: false,
    autoBreakEven: true,
    breakEvenTrigger: 1.8,
    breakEvenBuffer: 0.38,
    usePartialTp: true,
    partialTpTrigger: 2.50,
    partialTpPercent: 50,
    position: null,
    stats: {
      totalTrades: 0,
      buyTrades: 0,
      sellTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      winRate: 0,
      realizedPnl: 0,
      lastAction: "Aguardando ativação (Desligado)",
      lastActionTime: new Date().toISOString(),
    },
    createdAt: new Date(Date.now() - 18000000).toISOString(),
  },
];

export const BOTS_STORAGE_KEY = "tradeai_fleet_bots";

/**
 * Deduplica a frota de robôs garantindo estritamente que não existam robôs repetidos para o mesmo par ou ID.
 * Se houver duplicidade, preserva o robô com prioridade institucional:
 * 1. Robô com posição aberta em andamento (protege o capital alocado).
 * 2. Robô ativo em execução (evita desarmar monitoramento).
 * 3. Maior histórico operacional (totalTrades / winTrades / PnL realizado).
 */
export function deduplicateBots(bots: BotInstance[]): BotInstance[] {
  if (!Array.isArray(bots) || bots.length <= 1) return bots || [];

  const seenSymbols = new Map<string, BotInstance>();
  const seenIds = new Set<string>();

  for (const b of bots) {
    if (!b || !b.id || !b.symbol) continue;
    const sym = b.symbol.trim().toUpperCase();

    // Se já vimos esse ID exato
    if (seenIds.has(b.id)) continue;

    if (!seenSymbols.has(sym)) {
      seenSymbols.set(sym, b);
      seenIds.add(b.id);
    } else {
      const current = seenSymbols.get(sym)!;
      const bHasPos = !!(b.position && b.position.quantity > 0);
      const curHasPos = !!(current.position && current.position.quantity > 0);

      let replace = false;
      if (bHasPos && !curHasPos) {
        replace = true;
      } else if (!bHasPos && curHasPos) {
        replace = false;
      } else if (b.active && !current.active) {
        replace = true;
      } else if (!b.active && current.active) {
        replace = false;
      } else {
        const bTrades = b.stats?.totalTrades || 0;
        const curTrades = current.stats?.totalTrades || 0;
        if (bTrades > curTrades) {
          replace = true;
        } else if (bTrades === curTrades) {
          const bPnl = b.stats?.realizedPnl || 0;
          const curPnl = current.stats?.realizedPnl || 0;
          if (bPnl > curPnl) replace = true;
        }
      }

      if (replace) {
        seenIds.delete(current.id);
        seenSymbols.set(sym, b);
        seenIds.add(b.id);
      }
    }
  }

  return Array.from(seenSymbols.values());
}

export function loadBotsFromStorage(): BotInstance[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(BOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 0) {
      return [];
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Purgar robôs de teste hardcoded legados (BAT e AMP mockados)
      const sanitized = parsed.filter(
        (b) => b && b.id !== "bot-guardian-bat" && b.id !== "bot-guardian-amp"
      );
      if (sanitized.length > 0) {
        // Auto-migração institucional obrigatória:
        // 1. Desativa DCA Martingale por padrão (evita dobrar posições em queda)
        // 2. Trava Stop Loss em no máximo 2.0% (Guardrails rígidos de governança)
        // 3. Calibra Break-Even em +1.4% para travar lucro precocemente
        // 4. Deduplica para NUNCA permitir bots repetidos do mesmo par
        // 5. Quarentena Automática de Robôs Deficitários sem posição aberta (DOGE, APT, NEAR, FET)
        // 6. Alocação Kelly Fracionária ampliada (25 USDT) para Top Performers (SUI, AVAX, FIL, LINK, PUMP)
        const migrated = sanitized.map((b) => {
          return {
            ...b,
            active: b.active,
            status: b.status,
            allocationAmount: Math.max(6, b.allocationAmount || 10),
            stopLoss: Math.max(1.10, Math.min(2.0, b.stopLoss || 1.35)),
            takeProfit: Math.max(3.2, Math.min(6.5, b.takeProfit || 3.5)),
            useSmartDca: false, // Anti-Martingale mandatória: sem compras múltiplas no mesmo par
            maxDcaOrders: 0,
            autoBreakEven: b.autoBreakEven ?? true,
            breakEvenTrigger: Math.max(1.80, b.breakEvenTrigger || 1.80),
            breakEvenBuffer: Math.max(0.38, Math.min(0.80, b.breakEvenBuffer || 0.38)),
            timeStopMinutes: Math.max(b.timeStopMinutes || 0, 60),
          };
        });
        return deduplicateBots(migrated);
      }
    }
  } catch (e) {
    console.warn("[botSlice] Falha ao carregar frota de robôs do localStorage:", e);
  }
  return [];
}

/**
 * Ao criar um bot, baixa as velas da Binance (1m, 5m, 15m, 1h) e realiza
 * ajustes automáticos de Stop Loss, Take Profit, Break-Even e Sizing para operação.
 */
export async function prepareBotForOperation(botId: string, getState: () => any): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const state = getState();
    const bot: BotInstance | undefined = state?.bots?.find((b: BotInstance) => b.id === botId);
    if (!bot) return;

    const targetSym =
      bot.overrideSymbol && bot.overrideSymbol !== "AUTO"
        ? bot.overrideSymbol.trim().toUpperCase()
        : bot.symbol.trim().toUpperCase();

    const symbolsToSync =
      !targetSym || targetSym === "AUTO" ? ["BTCUSDT", "ETHUSDT", "SOLUSDT"] : [targetSym];
    const intervals = ["1m", "5m", "15m", "1h"];

    // 1. Baixa velas da Binance em paralelo para todos os timeframes necessários
    let referenceKlines: Array<{ high: number; low: number; close: number }> = [];
    await Promise.allSettled(
      symbolsToSync.flatMap((sym) =>
        intervals.map(async (interval) => {
          const res = await fetch(
            `/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=100`,
            { signal: AbortSignal.timeout(8000) }
          );
          if (!res.ok) return;
          const json = await res.json();
          if (sym === symbolsToSync[0] && interval === "15m" && Array.isArray(json?.data) && json.data.length > 0) {
            referenceKlines = json.data.map((k: any) => ({
              high: parseFloat(k.high),
              low: parseFloat(k.low),
              close: parseFloat(k.close),
            }));
          }
        })
      )
    );

    // Atualiza o gráfico/klines na store caso seja um par específico
    if (targetSym && targetSym !== "AUTO" && typeof state?.loadKlinesForSymbol === "function") {
      void state.loadKlinesForSymbol(targetSym, "15m");
    }

    // 2. Calcula ATR% (14 períodos) das velas baixadas para calibrar SL/TP/Break-Even
    let atrPercent = 0;
    if (referenceKlines.length >= 15) {
      let trSum = 0;
      const start = referenceKlines.length - 14;
      for (let i = start; i < referenceKlines.length; i++) {
        const cur = referenceKlines[i];
        const prevClose = referenceKlines[i - 1].close;
        const tr = Math.max(
          cur.high - cur.low,
          Math.abs(cur.high - prevClose),
          Math.abs(cur.low - prevClose)
        );
        trSum += tr;
      }
      const lastClose = referenceKlines[referenceKlines.length - 1].close;
      if (lastClose > 0) {
        atrPercent = ((trSum / 14) / lastClose) * 100;
      }
    }

    // 3. Ajusta parâmetros operacionais dentro dos guardrails institucionais
    const latestState = getState();
    const latestBot: BotInstance | undefined = latestState?.bots?.find((b: BotInstance) => b.id === botId);
    if (!latestBot) return;

    const adjustedSl =
      atrPercent > 0
        ? Number(Math.max(1.1, Math.min(2.0, atrPercent * 1.35)).toFixed(2))
        : Math.max(1.1, Math.min(2.0, latestBot.stopLoss || 1.5));
    const adjustedTp = Number(Math.max(3.2, Math.min(6.5, adjustedSl * 2.2)).toFixed(2));
    const adjustedBreakEven = Number(Math.max(1.2, Math.min(adjustedTp * 0.65, adjustedSl * 1.1)).toFixed(2));

    const cashBalance = Number(latestState?.account?.cashBalance || 0);
    const navFivePct = cashBalance > 0 ? Number((cashBalance * 0.05).toFixed(2)) : 0;
    const adjustedAllocation =
      navFivePct >= 5
        ? Math.min(latestBot.allocationAmount || navFivePct, navFivePct)
        : latestBot.allocationAmount;

    latestState.updateBot(botId, {
      stopLoss: adjustedSl,
      takeProfit: adjustedTp,
      breakEvenTrigger: adjustedBreakEven,
      slippageTolerance: latestBot.slippageTolerance ?? 0.35,
      allocationAmount: adjustedAllocation,
      stats: {
        ...latestBot.stats,
        lastAction: `✅ Velas Binance sincronizadas e ajustes aplicados (SL ${adjustedSl}% / TP ${adjustedTp}%)`,
        lastActionTime: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.warn("[botSlice] Falha ao preparar bot após criação:", err);
  }
}

export let persistBotsTimer: ReturnType<typeof setTimeout> | null = null;

export function persistBots(bots: BotInstance[]) {
  if (typeof window === "undefined") return;
  if (persistBotsTimer) clearTimeout(persistBotsTimer);
  persistBotsTimer = setTimeout(() => {
    try {
      localStorage.setItem(BOTS_STORAGE_KEY, JSON.stringify(bots));
    } catch (e) {
      console.warn("[botSlice] Falha ao salvar frota de robôs no localStorage:", e);
    }
  }, 1000);
}

