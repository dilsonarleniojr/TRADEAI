
// Motor de decisão de entrada. É o ÚNICO lugar que decide se um robô compra.
// A frota (multi-bot-engine) e o painel "Motores" usam as mesmas funções,
// então o que o painel mostra é exatamente o que o robô enxerga.

import type { AISignalData, BotInstance, KlineData } from "@/lib/store";
import { averageVolume, calculateBollinger, calculateMACD, calculateRSI, emaSeries } from "./indicators";

import type { MarketAnalysis } from "./entry-engine";

export const DEFAULT_FAST = 9;
export const DEFAULT_SLOW = 21;

interface SignalResult {
  ok: boolean;
  detail: string;
}

/** Regra de compra da estratégia escolhida no robô (ver strategy-catalog.ts). */
export function evaluateStrategySignal(
  bot: Pick<
    BotInstance,
    "strategy" | "symbol" | "buyThreshold" | "rsiPeriod" | "emaFast" | "emaSlow" | "signalConfidenceThreshold"
  >,
  klines: KlineData[],
  analysis: MarketAnalysis,
  aiSignals: AISignalData[],
  klines15m?: KlineData[]
): SignalResult {
  const closes = klines.map((k) => k.close);
  const last = klines[klines.length - 1];
  const prevCandle = klines.length >= 2 ? klines[klines.length - 2] : last;

  switch (bot.strategy) {
    case "QUANT_ENSEMBLE": {
      const { votes } = analysis;
      if (analysis.rsi > 74) {
        return { ok: false, detail: `RSI (${analysis.rsi.toFixed(0)}) sobrecomprado no topo (máx ≤ 74)` };
      }
      if (votes.flow === "SELL") {
        return { ok: false, detail: "bloqueado por pressão vendedora acentuada no fluxo de volume" };
      }

      const fastP = bot.emaFast ?? DEFAULT_FAST;
      const slowP = bot.emaSlow ?? DEFAULT_SLOW;
      const fast = emaSeries(closes, fastP);
      const slow = emaSeries(closes, slowP);
      const slowNow = slow[slow.length - 1];

      const buys = [votes.trend, votes.momentum, votes.flow].filter((v) => v === "BUY").length;
      // Pullback com momentum positivo apoiado sobre a média
      const isHoldingSupport = last.close >= slowNow * 0.995 && analysis.rsi >= 38 && analysis.rsi <= 68;
      const isPullbackBuy = votes.momentum === "BUY" && isHoldingSupport && buys >= 1;
      const isTrendBuy = buys >= 2 && votes.trend !== "SELL";

      const ok = isTrendBuy || isPullbackBuy;
      return {
        ok,
        detail: ok
          ? `${buys}/3 análises favoráveis (${isPullbackBuy ? "pullback com momentum" : "tendência ativa"} · RSI ${analysis.rsi.toFixed(0)})`
          : votes.trend === "SELL" && !isPullbackBuy
            ? "aguarda alinhamento altista ou repique com momentum em suporte"
            : `${buys}/3 análises favoráveis — aguardando confirmação adicional`,
      };
    }

    case "RSI": {
      const period = bot.rsiPeriod || 14;
      const rsi = calculateRSI(closes, period);
      const limit = bot.buyThreshold || 35;
      const isOversold = rsi <= limit;
      // Repique de sobrevenda: exige candle verde OU rompimento de máxima anterior (confirmação obrigatória de reversão Anti-Faca Caindo)
      const isReversalCandle = last.close > last.open && (prevCandle ? last.close > prevCandle.high : true);
      const isOversoldBounce = isOversold && (last.close >= last.open || isReversalCandle);
      const isRebound = rsi <= limit + 8 && isReversalCandle;
      // Suporte em tendência: exige tendência altista (fast > slow) e candle de alta sustentando acima da média rápida
      const fastP = bot.emaFast ?? DEFAULT_FAST;
      const slowP = bot.emaSlow ?? DEFAULT_SLOW;
      const fast = emaSeries(closes, fastP);
      const slow = emaSeries(closes, slowP);
      const fastNow = fast[fast.length - 1];
      const slowNow = slow[slow.length - 1];
      const isTrendBullish = fastNow > slowNow;
      const isPullbackSupport = isTrendBullish && rsi >= 38 && rsi <= 62 && last.close > fastNow && last.close >= last.open;
      const ok = isOversoldBounce || isRebound || isPullbackSupport;
      return {
        ok,
        detail: isOversoldBounce
          ? `RSI(${period}) ${rsi.toFixed(1)} com repique de sobrevenda confirmado (candle verde)`
          : isOversold
            ? `RSI(${period}) ${rsi.toFixed(1)} em sobrevenda (≤ ${limit}), aguardando candle comprador de confirmação (Anti-Faca Caindo)`
            : isRebound
              ? `RSI(${period}) ${rsi.toFixed(1)} com repique altista confirmado`
              : isPullbackSupport
                ? `RSI(${period}) ${rsi.toFixed(1)} em suporte com EMA${fastP} > EMA${slowP}`
                : `RSI(${period}) ${rsi.toFixed(1)} — aguarda sobrevenda com confirmação ou repique em suporte`,
      };
    }

    case "MACD": {
      const macd = calculateMACD(closes, bot.emaFast || 12, bot.emaSlow || 26, 9);
      if (!macd) return { ok: false, detail: "poucos candles para o MACD" };
      
      const freshCross = macd.prevHistogram <= 0 && macd.histogram > 0;
      const accelerating = macd.histogram > macd.prevHistogram && macd.histogram > 0;
      // Sustentação positiva acima da linha zero em momentum altista
      const positiveMomentum = macd.histogram > 0 && (last.close >= last.open || prevCandle.close >= prevCandle.open);
      // Reversão precoce: histograma virando para cima
      const turningUp = macd.histogram > macd.prevHistogram && (last.close >= last.open || last.close >= prevCandle.close * 0.999);
      const momentumOk = freshCross || accelerating || positiveMomentum || turningUp;

      const rsiOk = analysis.rsi <= 74;
      const candleRange = last.high - last.low;
      const upperWick = last.high - Math.max(last.open, last.close);
      const hasRealRange = last.close > 0 && candleRange >= (last.close * 0.0015);
      const fast = emaSeries(closes, 9);
      const fastNow = fast[fast.length - 1];
      const isWickTrap = hasRealRange && last.close >= fastNow * 1.002 && (upperWick / candleRange) >= 0.50;

      const ok = momentumOk && rsiOk && !isWickTrap;
      return {
        ok,
        detail: !momentumOk
          ? "histograma MACD desacelerando — aguardando reversão altista"
          : !rsiOk
            ? `RSI sobrecomprado (${analysis.rsi.toFixed(0)} > 74) no topo do movimento`
            : isWickTrap
              ? "rejeição de topo com pavio superior em candle esticado (risco de bull trap)"
              : freshCross
                ? "cruzamento altista fresco do MACD acima do sinal"
                : turningUp
                  ? `curvatura altista do MACD (+${macd.histogram.toFixed(4)}) com momentum ativo`
                  : `impulso altista do MACD (+${macd.histogram.toFixed(4)}) com RSI saudável`,
      };
    }

    case "EMA_CROSS": {
      const fastP = bot.emaFast || 9;
      const slowP = bot.emaSlow || 21;
      const fast = emaSeries(closes, fastP);
      const slow = emaSeries(closes, slowP);
      const fastNow = fast[fast.length - 1];
      const slowNow = slow[slow.length - 1];
      const fastPrev = fast[fast.length - 2] ?? fastNow;
      const slowPrev = slow[slow.length - 2] ?? slowNow;

      const crossedUp = fastPrev <= slowPrev && fastNow > slowNow;
      const bullishTrend = fastNow > slowNow && last.close >= fastNow * 0.997; // sustentando sobre a média rápida
      const rsiOk = analysis.rsi <= 68;

      const ok = (crossedUp || bullishTrend) && rsiOk;
      return {
        ok,
        detail: crossedUp
          ? `EMA${fastP} cruzou para cima da EMA${slowP}`
          : bullishTrend
            ? `EMA${fastP} > EMA${slowP} com preço sustentando sobre a média`
            : `EMA${fastP} < EMA${slowP} — aguardando cruzamento altista`,
      };
    }

    case "BREAKOUT": {
      // Rompimento Institucional Rigoroso:
      // 1. Rompimento de pivô/resistência recente (últimos 15 candles), OU
      // 2. Rompimento de continuação de alta com volume institucional comprovado (≥ 1.6x)
      const prevPivot = klines.slice(-16, -1);
      const resistance = prevPivot.length > 0 ? Math.max(...prevPivot.map((k) => k.high)) : last.close;
      const avgVol = averageVolume(klines, 20, 1);
      const volMult = avgVol > 0 ? last.volume / avgVol : 0;
      const prevVolMult = avgVol > 0 && klines.length >= 2 ? klines[klines.length - 2].volume / avgVol : 0;
      const effectiveVol = Math.max(volMult, prevVolMult);

      const fastEma = emaSeries(closes, 9);
      const slowEma = emaSeries(closes, 21);
      const fastNow = fastEma[fastEma.length - 1];
      const slowNow = slowEma[slowEma.length - 1];
      const prevCandle = klines.length >= 2 ? klines[klines.length - 2] : last;

      // Exige rompimento limpo acima da resistência com volume institucional (≥ 1.6x)
      const isPivotBreak = last.close > resistance && effectiveVol >= 1.6;
      const isTrendContinuation = fastNow > slowNow && last.close > prevCandle.high && last.close >= last.open && effectiveVol >= 1.6;

      const broke = isPivotBreak || isTrendContinuation;
      const strong = effectiveVol >= 1.5;

      const candleRange = last.high - last.low;
      const upperWick = last.high - Math.max(last.open, last.close);
      const isWickTrap = candleRange > 0 && (upperWick / candleRange) >= 0.35;
      const rsiOk = analysis.rsi >= 45 && analysis.rsi <= 68;

      const ok = broke && strong && !isWickTrap && rsiOk;
      return {
        ok,
        detail: !broke
          ? `aguardando rompimento real ($${last.close.toFixed(4)} ≤ $${resistance.toFixed(4)}) com volume institucional`
          : !strong
            ? `volume insuficiente (${effectiveVol.toFixed(1)}× — precisa ≥ 1.5× para evitar bull trap)`
            : isWickTrap
              ? `rejeição de topo com pavio superior longo (${((upperWick / candleRange) * 100).toFixed(0)}%) — perigo de falso rompimento`
              : !rsiOk
                ? `RSI fora da zona ideal (${analysis.rsi.toFixed(0)} — precisa entre 45 e 68)`
                : `rompimento institucional confirmado (${isPivotBreak ? "pivô 15p" : "continuação"}) com volume ${effectiveVol.toFixed(1)}×`,
      };
    }

    case "MEAN_REVERSION": {
      const boll = calculateBollinger(closes, 20, 2);
      if (!boll) return { ok: false, detail: "poucos candles para Bollinger" };
      // 🛡️ Filtro Rigoroso de Reversão à Média Institucional:
      // Exige estritamente percentB <= 0.20 (preço no fundo da banda de Bollinger)
      // E rejeição compradora (candle verde ou martelo de absorção)
      // E RSI em sobrevenda ou repique inicial (RSI <= 42)
      const candleRange = last.high - last.low;
      const lowerWick = Math.min(last.open, last.close) - last.low;
      const isHammer = candleRange > 0 && (lowerWick / candleRange) >= 0.30;
      const isGreenCandle = last.close >= last.open;
      const hasSupportRejection = isGreenCandle || isHammer;
      const isRsiFavorable = analysis.rsi <= 42;
      const inBuyZone = boll.percentB <= 0.20 && hasSupportRejection && isRsiFavorable;

      return {
        ok: inBuyZone,
        detail: !inBuyZone
          ? boll.percentB > 0.20
            ? `preço fora do fundo da banda (${(boll.percentB * 100).toFixed(0)}% > 20% — bloqueado para não comprar no topo/meio)`
            : !isRsiFavorable
            ? `RSI ${analysis.rsi.toFixed(0)} muito alto para reversão à média (precisa ≤ 42)`
            : `fundo atingido (${(boll.percentB * 100).toFixed(0)}%), aguardando candle comprador de absorção`
          : `reversão confirmada no fundo da banda (${(boll.percentB * 100).toFixed(0)}% ≤ 20%) com rejeição compradora e RSI ${analysis.rsi.toFixed(0)}`,
      };
    }

    case "GRID": {
      const window = klines.slice(-60);
      const lo = Math.min(...window.map((k) => k.low));
      const hi = Math.max(...window.map((k) => k.high));
      const rangePct = lo > 0 ? ((hi - lo) / lo) * 100 : 0;
      const pos = hi > lo ? (last.close - lo) / (hi - lo) : 0.5;
      const sideways = rangePct <= 10;
      const inBuyZone = pos <= 0.60;
      return {
        ok: sideways && inBuyZone,
        detail: `faixa de 60 candles de 1m: ${rangePct.toFixed(1)}% ${sideways ? "(canal 1m válido)" : "(muito ampla > 10%)"} · preço em ${(pos * 100).toFixed(0)}% (compra ≤ 60%)`,
      };
    }

    case "AI": {
      const minConf = bot.signalConfidenceThreshold ?? 70; // em %
      const signal = aiSignals.find((s) => s.symbol === bot.symbol);
      if (!signal) return { ok: false, detail: "nenhum sinal da IA para este ativo" };

      // 🛡️ Data Freshness Guardrail: Sinais de IA devem ter no máximo 10 minutos
      if (signal.createdAt) {
        const signalAgeMs = Date.now() - new Date(signal.createdAt).getTime();
        if (signalAgeMs > 10 * 60 * 1000) {
          const ageMin = Math.round(signalAgeMs / 60000);
          return { ok: false, detail: `sinal de IA obsoleto (${ageMin}m atrás > teto de 10m) — aguardando nova análise fresca` };
        }
      }

      // O store guarda a confiança dos sinais em 0–1; aceita também 0–100 por segurança.
      const confPct = signal.confidence <= 1 ? signal.confidence * 100 : signal.confidence;
      const isConfOk = signal.action === "BUY" && confPct >= minConf;
      if (!isConfOk) {
        return { ok: false, detail: `IA: ${signal.action} com ${confPct.toFixed(0)}% de confiança (precisa de COMPRA ≥ ${minConf}%)` };
      }

      // 🛡️ Mitigação de Confiança Cega em IA: O comitê quantitativo institucional NÃO pode vetar com SELL
      if (analysis.committee === "SELL") {
        return { ok: false, detail: `IA indica COMPRA (${confPct.toFixed(0)}%), mas Comitê Quantitativo indica VENDA — confluência ausente` };
      }

      // Validação de confluência macro 15m se klines estiver disponível
      if (klines15m && klines15m.length >= 10) {
        const closes15 = klines15m.map((k) => k.close);
        const ema21_15 = emaSeries(closes15, 21);
        const lastClose15 = closes15[closes15.length - 1];
        const lastEma21_15 = ema21_15[ema21_15.length - 1];
        if (lastClose15 < lastEma21_15 * 0.995) {
          return { ok: false, detail: `IA indica COMPRA, mas ativo abaixo da EMA21 de 15m ($${lastClose15.toFixed(4)} < $${lastEma21_15.toFixed(4)}) — tendência macro fraca` };
        }
      }

      // Validação técnica complementar: exige confirmação de candle comprador ou sustentação na EMA9
      const closes = klines.map((k) => k.close);
      const ema9 = emaSeries(closes, 9);
      const lastEma = ema9[ema9.length - 1];
      const lastCandle = klines[klines.length - 1];
      const isGreenOrRebound = lastCandle.close >= lastCandle.open || (prevCandle && lastCandle.close > prevCandle.close);
      if (!isGreenOrRebound) {
        return { ok: false, detail: `IA indica COMPRA (${confPct.toFixed(0)}%), mas candle 1m em queda — aguardando candle comprador de confirmação (Anti-Faca Caindo)` };
      }

      return { ok: true, detail: `IA: COMPRA confirmada com ${confPct.toFixed(0)}% de confiança e confluência quantitativa` };
    }

    default:
      return { ok: false, detail: `estratégia "${bot.strategy}" sem regra no motor` };
  }
}
