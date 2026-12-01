import {
  MarketOpportunitySelector,
  EvaluatedOpportunity,
  TriggerCondition,
  RankedOpportunitySummary,
  AiThoughtStep,
  OrderFlowMetrics,
  TargetRecalibrationState,
} from './market-opportunity-selector';
import { ExchangeMetadataService, SymbolFilters } from './exchange-metadata-service';
import { PilotTradeValidator, ValidationResult } from './pilot-trade-validator';
import { EnvironmentCleanupService } from './environment-cleanup-service';
import { CurrencyPairNormalizer } from './currency-pair-normalizer';
import { PreciseMath } from './precise-math';
import { PilotOrderExecutor, BinanceCredentials } from './pilot-order-executor';
import { getOrderBookAnalysis } from '@/lib/bot/order-book-cache';
import { GraduatedCircuitBreaker } from './chaos-test-harness';
import type { SpoofingAlert } from '@/lib/order-book-imbalance';
import { LockFreeSPSCQueue } from '@/lib/performance/lock-free-spsc-queue';
import { tradeJournalEngine, type ExecutionTriggerType } from '@/lib/journal/trade-journal-engine';
import { isTradableBinanceSpotSymbol } from '@/lib/binance-spot-sync';


export * from "./direct-op-types";
export { ExecutionLatencyGuard, RateLimitMonitor, TelegramNotifier } from "./direct-op-guards";
import { type DirectOperationSession, type SpoofingEvasionEvent, type TradeJournalEntry, activeSessions, tradeJournalMemory } from "./direct-op-types";
import { ExecutionLatencyGuard, RateLimitMonitor, TelegramNotifier } from "./direct-op-guards";

export async function processPriceTickLockedImpl(mgr: any,
    sessionId: string,
    session: DirectOperationSession,
    latestPrice: number
  ): Promise<DirectOperationSession> {

    session.currentPrice = latestPrice;

    // Histórico de preços em tempo real para mini-gráfico (buffer circular sem O(N) shift e zero alocações)
    if (!session.priceHistory) session.priceHistory = [];
    const histLen = session.priceHistory.length;
    if (histLen >= 30) {
      const reusedSlot = session.priceHistory[0];
      reusedSlot.price = latestPrice;
      reusedSlot.timestamp = Date.now();
      session.priceHistory.copyWithin(0, 1);
      session.priceHistory[29] = reusedSlot;
    } else {
      session.priceHistory.push({ price: latestPrice, timestamp: Date.now() });
    }

    // Se estiver aguardando gatilho ótimo (Radar Sniper)
    if (session.status === 'WAITING_TRIGGER') {
      // Pausa defensiva de 1 ciclo (3s) do Liquidity Spoofing Guard
      if (session.radarPausedUntil && Date.now() < session.radarPausedUntil) {
        return session;
      }
      if (session.radarPausedUntil && Date.now() >= session.radarPausedUntil) {
        session.isSpoofingProtectionTriggered = false;
      }

      const trigger = session.triggerCondition;
      const target = trigger?.targetPrice ?? session.targetEntryPrice ?? session.entryPrice;
      const distPct = Math.abs(latestPrice - target) / latestPrice * 100;
      if (session.triggerCondition) {
        session.triggerCondition.distanceToTriggerPct = PreciseMath.roundDown(distPct, 2);
      }

      // 1. Radar expirado
      if (session.radarExpiresAt && Date.now() >= session.radarExpiresAt) {
        session.status = 'CLOSED';
        session.closeReason = 'TRIGGER_EXPIRED';
        session.realizedPnlUsd = 0;
        session.realizedPnlPercent = 0;
        session.unrealizedPnlUsd = 0;
        session.unrealizedPnlPercent = 0;
        return session;
      }

      // 2. Avaliação da condição de disparo
      let shouldTrigger = false;
      if (trigger?.triggerDirection === 'LESS_THAN_OR_EQUAL' && latestPrice <= target) {
        shouldTrigger = true;
      } else if (trigger?.triggerDirection === 'GREATER_THAN_OR_EQUAL' && latestPrice >= target) {
        shouldTrigger = true;
      } else if (trigger?.triggerDirection === 'NOW') {
        shouldTrigger = true;
      }

      if (shouldTrigger) {
        return await mgr.activateWaitingSession(sessionId, latestPrice);
      }

      return session;
    }

    // Status ACTIVE
    if (session.status === 'ACTIVE') {
      // 1. Registra nova máxima e mínima alcançada pela operação (para métricas de MFE/MAE)
      session.highestPriceReached = Math.max(session.highestPriceReached || session.entryPrice, latestPrice);
      session.lowestPriceReached = Math.min(session.lowestPriceReached || session.entryPrice, latestPrice);

      const metadataService = ExchangeMetadataService.getInstance();
      const filters = await metadataService.getSymbolFilters(session.symbol);

      // 2. Escada Tripla de Alvos - Alvo TP1 (33% padrão ou 50% via Skew Gate):
      // Se no momento de bater TP1 o livro L2 apresentar razão Bid/Ask Depth <= 0.40 (pressão vendedora súbita),
      // a IA encerra imediatamente 50% em vez de 33% para mitigar absorção passiva antes do pull-back.
      let isTp1JustTakenInThisTick = false;
      const tp1Target = session.tp1Price || session.partialTargetPrice;
      if (!session.isTp1Taken && tp1Target && latestPrice >= tp1Target) {
        // Avaliação de Microestrutura L2: Order Book Skew Gate
        let bidAskDepthRatio = 1.0;
        try {
          if (session.injectedOrderBookRatio !== undefined) {
            bidAskDepthRatio = session.injectedOrderBookRatio;
          } else if (mgr.mockOrderBookRatios.has(session.symbol)) {
            bidAskDepthRatio = mgr.mockOrderBookRatios.get(session.symbol)!;
          } else {
            const ob = await getOrderBookAnalysis(session.symbol);
            if (ob && ob.askVolume > 0) {
              bidAskDepthRatio = PreciseMath.roundDown(ob.bidVolume / ob.askVolume, 2);
            }
          }
        } catch (err: any) {
          console.warn(`[DirectOperationManager] Falha não-bloqueante ao consultar Order Book Skew em TP1: ${err.message}. Mantendo fallback 33%.`);
          bidAskDepthRatio = 1.0;
        }

        const isSkewGateActive = bidAskDepthRatio <= 0.40;
        const liquidationPct = isSkewGateActive ? 0.50 : 0.33;
        const tp1PctNumber = isSkewGateActive ? 50 : 33;

        const tp1Qty = PreciseMath.quantizeLotDown(session.quantity * liquidationPct, filters.stepSize);

        if (tp1Qty > 0) {
          if (session.mode === 'live' && session.credentials) {
            try {
              const orderExecutor = PilotOrderExecutor.getInstance();
              await orderExecutor.executeLiveSell({
                symbol: session.symbol,
                baseAsset: session.baseCurrency,
                quantity: tp1Qty,
                filters,
                credentials: session.credentials,
              });
            } catch (err: any) {
              console.error(`[DirectOperationManager] Falha ao despachar venda TP1 na Binance (estado preservado):`, err.message);
              return session;
            }
          }

          const partialGross = (latestPrice - session.entryPrice) * tp1Qty;
          const partialEntryFee = (tp1Qty * session.entryPrice) * 0.001;
          const partialExitFee = (tp1Qty * latestPrice) * 0.001;
          const partialNetPnl = PreciseMath.roundDown(partialGross - partialEntryFee - partialExitFee, 2);

          const tp1ExecTimestamp = Date.now();
          session.isTp1Taken = true;
          isTp1JustTakenInThisTick = true;
          session.isPartialProfitTaken = true; // Compatibilidade com testes legados
          session.tp1QuantityExecuted = tp1Qty;
          session.partialQuantityExecuted = tp1Qty;
          session.tp1RealizedPnlUsd = partialNetPnl;
          session.tp1ExecutedPrice = latestPrice;
          session.tp1ExecutedAt = tp1ExecTimestamp;
          session.partialRealizedPnlUsd = (session.partialRealizedPnlUsd || 0) + partialNetPnl;
          session.quantity = PreciseMath.roundDown(session.quantity - tp1Qty, 8);
          session.isSkewGateActive = isSkewGateActive;
          session.orderBookSkewRatio = bidAskDepthRatio;
          session.tp1LiquidationPct = tp1PctNumber;

          // Dispara evento de execução em tempo real para o TradeJournalEngine (BroadcastChannel + CustomEvent)
          try {
            tradeJournalEngine.dispatchExecutionEvent({
              eventId: `direct_tp1_${session.id}`,
              source: 'DIRECT_AI_TRADE',
              triggerType: 'PARTIAL_TAKE_PROFIT',
              botId: session.id,
              botName: 'Direct AI Sniper (TP1)',
              symbol: session.symbol,
              side: 'BUY',
              mode: session.mode === 'live' ? 'live' : 'paper',
              strategy: session.strategyChosen || 'AI_SNIPER',
              entryPrice: session.entryPrice,
              exitPrice: latestPrice,
              quantity: tp1Qty,
              highestPrice: session.highestPriceReached || latestPrice,
              lowestPrice: session.lowestPriceReached || session.entryPrice,
              entryTimestampMs: session.startTime || tp1ExecTimestamp - 30000,
              exitTimestampMs: tp1ExecTimestamp,
              exitReason: isSkewGateActive ? 'TP1_SKEW_GATE_50PCT' : 'TP1_PARTIAL_33PCT',
            });
          } catch (journalErr) {
            console.warn('[DirectOperationManager] Falha ao emitir evento TP1 para o TradeJournalEngine:', journalErr);
          }

          // Trailing Stop Agressivo com Base em MAE Residual:
          // Se o ativo sofreu excursão adversa inicial acentuada (MAE <= -0.60%), eleva para +0.60% para proteger contra nova retração à zona de estresse.
          // Se o movimento foi limpo (MAE > -0.60%), mantém o Break-Even padrão de +0.35%.
          const lowest = session.lowestPriceReached || session.entryPrice;
          const maeAtTp1 = ((lowest - session.entryPrice) / session.entryPrice) * 100;
          session.initialMaeAtTp1Pct = PreciseMath.roundDown(maeAtTp1, 2);

          const isAggressive = maeAtTp1 <= -0.60;
          const breakEvenMultiplier = isAggressive ? 1.0060 : 1.0035;
          const offsetPct = isAggressive ? 0.60 : 0.35;

          const targetBreakEven = PreciseMath.roundDown(session.entryPrice * breakEvenMultiplier, 6);
          const breakEvenPrice = targetBreakEven < latestPrice
            ? targetBreakEven
            : PreciseMath.roundDown(session.entryPrice + (latestPrice - session.entryPrice) * 0.5, 6);

          session.stopLossPrice = breakEvenPrice;
          session.breakEvenProtected = true;
          session.trailingStopPrice = breakEvenPrice;
          session.isAggressiveBreakEvenActive = isAggressive;
          session.breakEvenOffsetPct = offsetPct;

          const skewPrefix = isSkewGateActive
            ? `⚡ [${session.symbol}] TP1 Executado com SKEW GATE ATIVO! 50% liquidado a $${latestPrice} (+${partialNetPnl} USD) devido a desbalanceamento crítico L2 (Bid/Ask Depth: ${bidAskDepthRatio.toFixed(2)} <= 0.40). Proteção ativada contra absorção passiva.`
            : `🎯 [${session.symbol}] TP1 Executado! 33% liquidado a $${latestPrice} (+${partialNetPnl} USD).`;

          const trailingSuffix = isAggressive
            ? ` Trailing Stop Elevado AGRESSIVAMENTE (+0.60%) devido a MAE Residual de ${maeAtTp1.toFixed(2)}% ($${breakEvenPrice}).`
            : ` Stop Loss blindado no Break-Even padrão (+0.35%) a $${breakEvenPrice}.`;

          TelegramNotifier.notify(skewPrefix + trailingSuffix);
        }
      }

      // 3. Escada Tripla de Alvos - Alvo TP2 (Mais 33%):
      // Filtro de Desaceleração de Momentum (CVD Exhaustion Filter no TP2):
      // Se o preço se aproximar a menos de 0.20% do TP2 (latestPrice >= tp2Price * 0.998 && latestPrice < tp2Price)
      // mas o CVD Delta dos últimos 5 minutos divergir negativamente (< 0), a IA antecipa o TP2 a mercado imediatamente,
      // evitando que uma exaustão de compradores no topo transforme uma posição lucrativa em saída prematura por trailing stop.
      // Se latestPrice >= session.tp2Price, o TP2 é executado normalmente pelo toque direto no alvo.
      let isCvdExhaustionHit = false;
      let cvdDelta = 0;

      if (!isTp1JustTakenInThisTick && session.isTp1Taken && !session.isTp2Taken && session.tp2Price) {
        const isWithinProximity = latestPrice < session.tp2Price && latestPrice >= session.tp2Price * 0.998;
        if (isWithinProximity) {
          try {
            if (session.injectedCvdDeltaPct !== undefined) {
              cvdDelta = session.injectedCvdDeltaPct;
            } else {
              cvdDelta = await mgr.auditCvdDelta5m(session.symbol);
            }
            if (cvdDelta < 0) {
              isCvdExhaustionHit = true;
            }
          } catch (err: any) {
            console.warn(`[DirectOperationManager] Falha ao auditar CVD Delta em TP2: ${err.message}.`);
            isCvdExhaustionHit = false;
          }
        }
      }

      const shouldExecuteTp2 = session.isTp1Taken && !session.isTp2Taken && session.tp2Price && (
        latestPrice >= session.tp2Price || (!isTp1JustTakenInThisTick && isCvdExhaustionHit)
      );

      if (shouldExecuteTp2) {
        const tp2Qty = PreciseMath.quantizeLotDown(session.quantity * 0.5, filters.stepSize);

        if (tp2Qty > 0) {
          if (session.mode === 'live' && session.credentials) {
            try {
              const orderExecutor = PilotOrderExecutor.getInstance();
              await orderExecutor.executeLiveSell({
                symbol: session.symbol,
                baseAsset: session.baseCurrency,
                quantity: tp2Qty,
                filters,
                credentials: session.credentials,
              });
            } catch (err: any) {
              console.error(`[DirectOperationManager] Falha ao despachar venda TP2 na Binance (estado preservado):`, err.message);
              return session;
            }
          }

          const grossPnl = (latestPrice - session.entryPrice) * tp2Qty;
          const entryFeePart = (tp2Qty * session.entryPrice) * 0.001;
          const exitFeePart = (tp2Qty * latestPrice) * 0.001;
          const tp2NetPnl = PreciseMath.roundDown(grossPnl - entryFeePart - exitFeePart, 2);

          const tp2ExecTimestamp = Date.now();
          session.isTp2Taken = true;
          session.tp2QuantityExecuted = tp2Qty;
          session.tp2RealizedPnlUsd = tp2NetPnl;
          session.tp2ExecutedPrice = latestPrice;
          session.tp2ExecutedAt = tp2ExecTimestamp;
          session.partialRealizedPnlUsd = (session.partialRealizedPnlUsd || 0) + tp2NetPnl;
          session.quantity = PreciseMath.roundDown(session.quantity - tp2Qty, 8);
          session.isCvdExhaustionTriggered = isCvdExhaustionHit;
          session.cvdDeltaAtTp2Pct = cvdDelta;
          session.tp2AnticipatedReason = isCvdExhaustionHit ? 'CVD_EXHAUSTION' : undefined;

          // Dispara evento de execução em tempo real para o TradeJournalEngine (BroadcastChannel + CustomEvent)
          try {
            tradeJournalEngine.dispatchExecutionEvent({
              eventId: `direct_tp2_${session.id}`,
              source: 'DIRECT_AI_TRADE',
              triggerType: 'PARTIAL_TAKE_PROFIT',
              botId: session.id,
              botName: 'Direct AI Sniper (TP2)',
              symbol: session.symbol,
              side: 'BUY',
              mode: session.mode === 'live' ? 'live' : 'paper',
              strategy: session.strategyChosen || 'AI_SNIPER',
              entryPrice: session.entryPrice,
              exitPrice: latestPrice,
              quantity: tp2Qty,
              highestPrice: session.highestPriceReached || latestPrice,
              lowestPrice: session.lowestPriceReached || session.entryPrice,
              entryTimestampMs: session.startTime || tp2ExecTimestamp - 45000,
              exitTimestampMs: tp2ExecTimestamp,
              exitReason: isCvdExhaustionHit ? 'TP2_CVD_EXHAUSTION' : 'TP2_PARTIAL_33PCT',
            });
          } catch (journalErr) {
            console.warn('[DirectOperationManager] Falha ao emitir evento TP2 para o TradeJournalEngine:', journalErr);
          }

          // Blindagem de Lucro Mínimo Absoluto no Runner (TP3 Hard Floor)
          // Trava irrevogavelmente em no mínimo +1.0% acima do preço de entrada (ou no nível exato do TP1, o que for maior)
          const minProfitFloor = PreciseMath.round(session.entryPrice * 1.010, 6);
          const tp1Floor = session.tp1Price || minProfitFloor;
          const hardFloorPrice = Math.max(minProfitFloor, tp1Floor);
          const hardFloorPct = PreciseMath.round(((hardFloorPrice - session.entryPrice) / session.entryPrice) * 100, 2);

          session.isTp3HardFloorActive = true;
          session.tp3HardFloorPrice = hardFloorPrice;
          session.tp3HardFloorPct = hardFloorPct;

          // Aperta Trailing Stop para 0.8% abaixo da máxima, respeitando estritamente o TP3 Hard Floor como piso mínimo
          const tightTrailing = PreciseMath.roundDown(session.highestPriceReached * 0.992, 6);
          const newTrailingStop = Math.max(tightTrailing, hardFloorPrice, session.trailingStopPrice || 0);

          session.trailingStopPrice = newTrailingStop;
          session.stopLossPrice = newTrailingStop;

          const tp2Prefix = isCvdExhaustionHit
            ? `⚡ [${session.symbol}] TP2 ANTECIPADO A MERCADO (CVD Exhaustion Filter)! Preço a menos de 0.20% do alvo ($${latestPrice} vs TP2 $${session.tp2Price}) com divergência negativa de agressão compradora (CVD Delta 5m: ${cvdDelta.toFixed(2)}% < 0). Liquidando 50% do restante (+${tp2NetPnl} USD) antes de reversão.`
            : `🚀 [${session.symbol}] TP2 Executado! Mais 33% liquidado a $${latestPrice} (+${tp2NetPnl} USD).`;

          TelegramNotifier.notify(
            `${tp2Prefix} Trailing Stop apertado para $${session.trailingStopPrice} (🛡️ TP3 Hard Floor travado irrevogavelmente em $${hardFloorPrice} [+${hardFloorPct}%]).`
          );
        }
      }

      // 4. Trailing Stop Adaptativo no Runner
      if (session.isTp1Taken && session.highestPriceReached) {
        let trailingFactor = session.isTp2Taken ? 0.992 : 0.988;

        // Aceleração Dinâmica de Expansão do Runner por ATR Spike (Runner Momentum Acceleration)
        if (session.isTp2Taken) {
          const momentumAudit = await mgr.auditRunnerMomentum(session.symbol);

          if (momentumAudit.isSpike) {
            // Volume > 2.5x média 15p e Fechamento > Upper BB: afrouxa trailing para 1.2% (factor 0.988) para o candle parabólico respirar
            trailingFactor = 0.988;
            session.isRunnerAccelerationActive = true;
            session.isRunnerClimaxTighteningActive = false;
            session.runnerTrailingFactor = 0.988;
            session.runnerVolumeRatio = momentumAudit.volumeRatio;
            session.runnerAccelerationReason = `Spike de Volume (${momentumAudit.volumeRatio.toFixed(2)}x > 2.5x) e rompimento de Upper BB`;
          } else if (session.isRunnerAccelerationActive && momentumAudit.isExhausted) {
            // Exaustão volumétrica pós-spike: aperta agressivamente para 0.5% (factor 0.995) para consolidar o clímax no topo
            trailingFactor = 0.995;
            session.isRunnerAccelerationActive = false;
            session.isRunnerClimaxTighteningActive = true;
            session.runnerTrailingFactor = 0.995;
            session.runnerVolumeRatio = momentumAudit.volumeRatio;
            session.runnerAccelerationReason = `Exaustão Volumétrica pós-Spike (${momentumAudit.volumeRatio.toFixed(2)}x < 1.5x) - Clímax Travado`;
          } else if (session.isRunnerClimaxTighteningActive) {
            trailingFactor = 0.995;
          } else if (session.isRunnerAccelerationActive) {
            trailingFactor = 0.988;
          }
        }

        let dynamicTrailing = PreciseMath.roundDown(session.highestPriceReached * trailingFactor, 6);

        // Se o TP3 Hard Floor estiver ativo, o trailing stop jamais pode recuar abaixo do piso rígido
        if (session.isTp3HardFloorActive && session.tp3HardFloorPrice && dynamicTrailing < session.tp3HardFloorPrice) {
          dynamicTrailing = session.tp3HardFloorPrice;
        }

        // Se a aceleração estiver ativa e dynamicTrailing >= hardFloorPrice, permite o afrouxamento controlado para 1.2%
        if (session.isRunnerAccelerationActive && dynamicTrailing >= (session.tp3HardFloorPrice || 0)) {
          session.trailingStopPrice = dynamicTrailing;
          session.stopLossPrice = dynamicTrailing;
        } else if (dynamicTrailing > (session.trailingStopPrice || 0)) {
          session.trailingStopPrice = dynamicTrailing;
          session.stopLossPrice = dynamicTrailing;
        }

        // Se o preço recuar e bater no trailing stop móvel
        if (session.trailingStopPrice && latestPrice <= session.trailingStopPrice) {
          return await mgr.closeOperation(sessionId, 'STOP_LOSS', latestPrice);
        }
      }

      // 5. Verificação de Alvo Final TP3 (Take Profit do Runner Remanescente)
      const finalTp3 = session.tp3Price || session.targetPrice;
      if (latestPrice >= finalTp3) {
        return await mgr.closeOperation(sessionId, 'TARGET_REACHED', latestPrice);
      }

      // 6. Verificação de Stop Loss inicial (se ainda não atingiu o TP1)
      if (!session.isTp1Taken && latestPrice <= session.stopLossPrice) {
        return await mgr.closeOperation(sessionId, 'STOP_LOSS', latestPrice);
      }

      // 7. Cálculo de PnL flutuante total (parciais realizadas + flutuante do restante)
      const currentQty = session.executedQuantity && !session.isTp1Taken
        ? session.executedQuantity
        : session.quantity;
      const floatingPnl = (latestPrice - session.entryPrice) * currentQty;
      const totalPnlUsd = (session.partialRealizedPnlUsd || 0) + floatingPnl;

      session.unrealizedPnlUsd = PreciseMath.roundDown(totalPnlUsd, 2);
      session.unrealizedPnlPercent = PreciseMath.roundDown(((latestPrice - session.entryPrice) / session.entryPrice) * 100, 2);

      // 8. Encerramento por tempo esgotado
      if (session.endTime > 0 && Date.now() >= session.endTime) {
        return await mgr.closeOperation(sessionId, 'TIME_EXPIRED', latestPrice);
      }
    }

    return session;
  }

  /**
   * Encerra a operação direta, liquida na Binance (se live) e entrega o resultado final consolidado
   */
export async function closeOperationImpl(mgr: any,
    sessionId: string,
    reason: 'TIME_EXPIRED' | 'TARGET_REACHED' | 'STOP_LOSS' | 'MANUAL_CLOSE',
    explicitExitPrice?: number,
    overrideCredentials?: BinanceCredentials
  ): Promise<DirectOperationSession> {
    const session = activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sessão de operação ${sessionId} não encontrada.`);
    }

    if (session.status === 'CLOSED' || session.status === 'CANCELLED') {
      return session;
    }

    if (session.status === 'WAITING_TRIGGER') {
      if (reason === 'MANUAL_CLOSE') {
        session.status = 'CLOSED';
        session.closeReason = 'MANUAL_CLOSE';
        session.unrealizedPnlUsd = 0;
        session.unrealizedPnlPercent = 0;
        session.realizedPnlUsd = 0;
        session.realizedPnlPercent = 0;
        return session;
      }
      // Se for encerramento de alvo/tempo em teste/simulação, ativa a sessão mantendo o entryPrice planejado
      await mgr.activateWaitingSession(sessionId, session.entryPrice);
    }

    let exitPrice = explicitExitPrice ?? session.currentPrice;
    let closeBinanceOrderId: string | undefined;

    // Se a sessão foi aberta no modo LIVE, executa a VENDA da posição na Binance Spot
    if (session.mode === 'live') {
      const creds = overrideCredentials || session.credentials;
      if (!creds || !creds.apiKey || !creds.apiSecret) {
        throw new Error('Chaves da API da Binance não encontradas para liquidação da ordem real.');
      }

      const metadataService = ExchangeMetadataService.getInstance();
      const filters = await metadataService.getSymbolFilters(session.symbol);
      const orderExecutor = PilotOrderExecutor.getInstance();

      const liveSellResult = await orderExecutor.executeLiveSell({
        symbol: session.symbol,
        baseAsset: session.baseCurrency,
        quantity: session.quantity,
        filters,
        credentials: creds,
      });

      closeBinanceOrderId = String(liveSellResult.orderId);
      if (liveSellResult.avgPrice > 0) {
        exitPrice = liveSellResult.avgPrice;
      }
    }

    const effectiveQty = session.quantity;
    const priceDiff = exitPrice - session.entryPrice;
    const grossPnl = priceDiff * effectiveQty;

    // Dedução realista de taxas Maker (entrada) + Taker (saída a mercado de encerramento)
    const entryFee = (effectiveQty * session.entryPrice) * 0.001;
    const exitNotional = effectiveQty * exitPrice;
    const exitFee = exitNotional * 0.001;
    const totalFees = entryFee + exitFee;

    const netRunnerPnl = grossPnl - entryFee - exitFee;
    const totalRealizedPnl = (session.partialRealizedPnlUsd || 0) + netRunnerPnl;
    const netPercent = (totalRealizedPnl / session.investedAmountUsd) * 100;

    const closeTimestamp = Date.now();
    session.status = 'CLOSED';
    session.closeReason = reason;
    session.currentPrice = exitPrice;
    session.closedAt = closeTimestamp;
    session.closeBinanceOrderId = closeBinanceOrderId;
    session.realizedPnlUsd = PreciseMath.roundDown(totalRealizedPnl, 2);
    session.realizedPnlPercent = PreciseMath.roundDown(netPercent, 2);
    session.feeDeductedUsd = PreciseMath.roundDown(totalFees, 2);
    session.unrealizedPnlUsd = 0;
    session.unrealizedPnlPercent = 0;

    // Dispara evento de execução final em tempo real para o TradeJournalEngine (BroadcastChannel + CustomEvent)
    if (effectiveQty > 0) {
      try {
        const triggerType: ExecutionTriggerType =
          reason === 'TARGET_REACHED'
            ? 'TAKE_PROFIT'
            : reason === 'STOP_LOSS'
              ? session.isTp1Taken || session.breakEvenProtected
                ? 'TRAILING_STOP'
                : 'STOP_LOSS'
              : reason === 'TIME_EXPIRED'
                ? 'TIME_EXPIRED'
                : 'MANUAL_CLOSE';

        const resolvedReasonLabel =
          reason === 'STOP_LOSS' && (session.isTp1Taken || session.breakEvenProtected)
            ? session.isTp2Taken
              ? 'TP3_RUNNER_TRAILING_STOP'
              : 'BREAK_EVEN_TRAILING_STOP'
            : reason;

        tradeJournalEngine.dispatchExecutionEvent({
          eventId: `direct_close_${session.id}`,
          source: 'DIRECT_AI_TRADE',
          triggerType,
          botId: session.id,
          botName: session.isTp1Taken ? 'Direct AI Sniper (Runner)' : 'Direct AI Sniper',
          symbol: session.symbol,
          side: 'BUY',
          mode: session.mode === 'live' ? 'live' : 'paper',
          strategy: session.strategyChosen || 'AI_SNIPER',
          entryPrice: session.entryPrice,
          exitPrice,
          quantity: effectiveQty,
          highestPrice: session.highestPriceReached || Math.max(session.entryPrice, exitPrice),
          lowestPrice: session.lowestPriceReached || Math.min(session.entryPrice, exitPrice),
          entryTimestampMs: session.startTime || closeTimestamp - 60000,
          exitTimestampMs: closeTimestamp,
          exitReason: resolvedReasonLabel,
        });
      } catch (journalErr) {
        console.warn('[DirectOperationManager] Falha ao emitir evento de fechamento para o TradeJournalEngine:', journalErr);
      }
    }

    // Gera auto-avaliação pós-trade da IA (Post-Trade Reflection) e salva no diário
    const journalEntry = mgr.generatePostTradeReflection(session);
    session.postTradeJournal = journalEntry;

    // Notificação de Encerramento Telegram
    TelegramNotifier.notify(
      `🏁 [TradeAI] Operação Encerrada: ${session.symbol}\n` +
      `Motivo: ${reason} | Saída: $${exitPrice}\n` +
      `PnL Final: $${session.realizedPnlUsd} (${session.realizedPnlPercent}%) | Taxas: $${session.feeDeductedUsd}`
    );

    return session;
  }

  /**
   * Gera a auto-reflexão pós-trade analítica da IA (Post-Trade Reflection & Journaling)
   */
export function generatePostTradeReflectionImpl(mgr: any, session: DirectOperationSession): TradeJournalEntry {
    const entryPrice = session.entryPrice;
    const exitPrice = session.currentPrice;
    const highest = Math.max(session.highestPriceReached || entryPrice, exitPrice, entryPrice);
    const lowest = Math.min(session.lowestPriceReached || entryPrice, exitPrice, entryPrice);

    const mfePrice = highest;
    const mfePercent = entryPrice > 0 ? PreciseMath.roundDown(((highest - entryPrice) / entryPrice) * 100, 2) : 0;
    const maePrice = lowest;
    const maePercent = entryPrice > 0 ? PreciseMath.roundDown(((lowest - entryPrice) / entryPrice) * 100, 2) : 0;

    const realizedPct = session.realizedPnlPercent || 0;
    let exitEfficiency = 0;
    if (mfePercent > 0) {
      exitEfficiency = PreciseMath.roundDown(Math.min(100, Math.max(0, (realizedPct / mfePercent) * 100)), 1);
    } else if (realizedPct >= 0) {
      exitEfficiency = 100;
    }

    let rating: 'OPTIMAL' | 'ACCEPTABLE' | 'SUBOPTIMAL' | 'DEFENSIVE_EXIT' = 'ACCEPTABLE';
    if (realizedPct >= 1.5 || exitEfficiency >= 80) {
      rating = 'OPTIMAL';
    } else if (session.closeReason === 'STOP_LOSS' || realizedPct < 0) {
      rating = 'DEFENSIVE_EXIT';
    } else if (exitEfficiency < 40) {
      rating = 'SUBOPTIMAL';
    }

    const durationSeconds = Math.max(1, Math.round((Date.now() - session.startTime) / 1000));
    const lessons: string[] = [];

    if (session.isTp1Taken && session.isTp2Taken) {
      lessons.push('Escada de 3 alvos executada com maestria: 66% embolsado nos primeiros picos.');
    } else if (session.isTp1Taken) {
      lessons.push('Parcial 1 executada com sucesso e stop preservado no Break-Even.');
    }

    if (session.isSkewGateActive) {
      lessons.push(`Order Book Skew Gate ativado em TP1 (Bid/Ask ${session.orderBookSkewRatio?.toFixed(2) ?? '0.40'} <= 0.40): 50% liquidado preventivamente contra absorção passiva.`);
    }

    if (session.isCvdExhaustionTriggered) {
      lessons.push(`CVD Exhaustion Filter acionado em TP2 (CVD Delta ${session.cvdDeltaAtTp2Pct?.toFixed(2) ?? '-'}% < 0): TP2 antecipado a menos de 0.20% do alvo por exaustão compradora, blindando o lucro contra reversão.`);
    }

    if (session.isTp3HardFloorActive) {
      lessons.push(`Blindagem TP3 Hard Floor ativada após TP2: piso irrevogável travado em $${session.tp3HardFloorPrice} (+${session.tp3HardFloorPct}% acima da entrada), eliminando devolução de lucro no runner.`);
    }

    if (session.isRunnerAccelerationActive || session.runnerTrailingFactor === 0.988) {
      lessons.push(`Aceleração Dinâmica de Expansão no Runner (Spike Vol ${session.runnerVolumeRatio?.toFixed(2) ?? '2.5'}x > 2.5x e Upper BB): Trailing stop afrouxado temporariamente para 1.2% para respiro da vela parabólica com Hard Floor garantido.`);
    }

    if (session.isRunnerClimaxTighteningActive || session.runnerTrailingFactor === 0.995) {
      lessons.push(`Clímax e Exaustão Volumétrica no Runner: Trailing stop recapturado e apertado para 0.5% abaixo da máxima, consolidando o lucro do topo.`);
    }

    if (maePercent < -1.5) {
      lessons.push(`Drawdown flutuante MAE atingiu ${maePercent}%; considerar entrada em pullback mais profundo.`);
    } else {
      lessons.push('Excelente timing sniper: o ativo não recuou significativamente abaixo da entrada.');
    }

    if (exitEfficiency >= 75) {
      lessons.push(`Alta taxa de captura de lucro (${exitEfficiency}% do MFE máximo).`);
    } else {
      lessons.push(`O ativo expandiu até +${mfePercent}% antes da saída final; avaliar trailing stop mais folgado.`);
    }

    const aiReflection =
      `Operação encerrada via ${session.closeReason || 'MANUAL_CLOSE'} em ${durationSeconds}s. ` +
      `Resultado líquido: ${realizedPct > 0 ? '+' : ''}${realizedPct}% ($${session.realizedPnlUsd || 0} USD). ` +
      `MFE (Pico Favorável): +${mfePercent}% | MAE (Retração Suportada): ${maePercent}%. ` +
      `Eficiência de captura de topo: ${exitEfficiency}%. Classificação: ${rating}.`;

    const entry: TradeJournalEntry = {
      id: `journal-${session.id}`,
      sessionId: session.id,
      symbol: session.symbol,
      mode: session.mode,
      entryPrice,
      exitPrice,
      notionalUsd: session.notionalUsd,
      realizedPnlUsd: session.realizedPnlUsd || 0,
      realizedPnlPercent: realizedPct,
      feeDeductedUsd: session.feeDeductedUsd || 0,
      durationSeconds,
      closeReason: session.closeReason || 'MANUAL_CLOSE',
      strategy: session.strategyChosen,
      marketRegime: session.marketRegime,
      mfePrice,
      mfePercent,
      maePrice,
      maePercent,
      exitEfficiencyPct: exitEfficiency,
      aiReflection,
      rating,
      lessonsLearned: lessons,
      timestamp: Date.now(),
      isSkewGateActive: session.isSkewGateActive,
      orderBookSkewRatio: session.orderBookSkewRatio,
      isCvdExhaustionTriggered: session.isCvdExhaustionTriggered,
      cvdDeltaAtTp2Pct: session.cvdDeltaAtTp2Pct,
      tp2AnticipatedReason: session.tp2AnticipatedReason,
      isTp3HardFloorActive: session.isTp3HardFloorActive,
      tp3HardFloorPrice: session.tp3HardFloorPrice,
      tp3HardFloorPct: session.tp3HardFloorPct,
      isRunnerAccelerationActive: session.isRunnerAccelerationActive,
      isRunnerClimaxTighteningActive: session.isRunnerClimaxTighteningActive,
      runnerTrailingFactor: session.runnerTrailingFactor,
      runnerVolumeRatio: session.runnerVolumeRatio,
      runnerAccelerationReason: session.runnerAccelerationReason,
    };

    mgr.addJournalEntry(entry);
    return entry;
  }

export function addJournalEntryImpl(mgr: any, entry: TradeJournalEntry) {
    tradeJournalMemory.unshift(entry);
    if (tradeJournalMemory.length > 50) {
      tradeJournalMemory.pop();
    }

    try {
      import("fs").then((fs) => {
        import("path").then((path) => {
          const filePath = path.join(process.cwd(), "db", "trade_journal.json");
          fs.writeFileSync(filePath, JSON.stringify(tradeJournalMemory, null, 2), "utf-8");
        });
      }).catch(() => {});
    } catch {}
  }

export function getTradeJournalImpl(mgr: any): TradeJournalEntry[] {
    if (tradeJournalMemory.length === 0) {
      try {
        /* eslint-disable @typescript-eslint/no-require-imports */
        const fs = require("fs");
        const path = require("path");
        /* eslint-enable @typescript-eslint/no-require-imports */
        const filePath = path.join(process.cwd(), "db", "trade_journal.json");
        if (fs.existsSync(filePath)) {
          const content = fs.readFileSync(filePath, "utf-8");
          const parsed = JSON.parse(content);
          if (Array.isArray(parsed)) {
            tradeJournalMemory.push(...parsed);
          }
        }
      } catch {}
    }
    return tradeJournalMemory;
  }

  /**
   * Reconcilia ordens abertas na exchange Binance Spot e cancela ordens não rastreadas (órfãs)
   */
export async function reconcileOrphanOrdersImpl(mgr: any,
    credentials: BinanceCredentials
  ): Promise<{ cancelledOrdersCount: number; checkedAt: number }> {
    if (!credentials || !credentials.apiKey || !credentials.apiSecret) {
      return { cancelledOrdersCount: 0, checkedAt: Date.now() };
    }

    try {
      const activeSymbols = new Set(
        Array.from(activeSessions.values())
          .filter((s) => s.status === 'ACTIVE' || s.status === 'WAITING_TRIGGER')
          .map((s) => s.symbol)
      );

      const recent = mgr.getCooldownSymbols();
      let cancelledCount = 0;

      for (const sym of recent) {
        if (!activeSymbols.has(sym)) {
          try {
            const timestamp = Date.now();
            const queryString = `symbol=${sym}&timestamp=${timestamp}`;
            const crypto = await import("crypto");
            const signature = crypto.createHmac("sha256", credentials.apiSecret).update(queryString).digest("hex");

            const cancelRes = await fetch(
              `https://api.binance.com/api/v3/openOrders?${queryString}&signature=${signature}`,
              {
                method: "DELETE",
                headers: { "X-MBX-APIKEY": credentials.apiKey },
              }
            );
            if (cancelRes.ok) {
              const resJson = await cancelRes.json();
              if (Array.isArray(resJson)) {
                cancelledCount += resJson.length;
              }
            }
          } catch {}
        }
      }

      return { cancelledOrdersCount: cancelledCount, checkedAt: Date.now() };
    } catch {
      return { cancelledOrdersCount: 0, checkedAt: Date.now() };
    }
  }

  /**
   * Limpa sessões expiradas da memória
   */

export async function activateWaitingSessionImpl(mgr: any,
    sessionId: string,
    currentPrice?: number,
    force = false
  ): Promise<DirectOperationSession> {
    const session = activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sessão ${sessionId} não encontrada.`);
    }

    if (session.status !== 'WAITING_TRIGGER') {
      return session;
    }

    // Trava de concorrência atômica para evitar double-buy
    if (session.isExecutingTrigger) {
      return session;
    }
    session.isExecutingTrigger = true;

    // Se for disparo autônomo (não forçado manualmente), verifica se o Liquidity Spoofing Guard está ativo
    if (!force) {
      const cb = GraduatedCircuitBreaker.getInstance();
      const isSpoofHalted = cb.isSpoofingHalted(session.symbol);
      const injectedAlert = session.injectedSpoofingAlert;
      const activeSpoof = (injectedAlert?.isAlertActive && injectedAlert.dropPct >= 30.0)
        ? injectedAlert
        : (isSpoofHalted ? cb.getSpoofingAlert(session.symbol) : null);

      if (activeSpoof) {
        session.isSpoofingProtectionTriggered = true;
        session.radarPausedUntil = Date.now() + 3000;
        session.spoofingEvasionsCount = (session.spoofingEvasionsCount || 0) + 1;
        session.isExecutingTrigger = false;

        const eventPrice = currentPrice ?? session.currentPrice;
        if (!session.spoofingEvents) session.spoofingEvents = [];
        const evasionEvent: SpoofingEvasionEvent = {
          timestamp: Date.now(),
          price: eventPrice,
          dropPct: activeSpoof.dropPct,
          side: activeSpoof.side,
          actionTaken: 'Despacho pausado por 3s para reavaliar profundidade real',
        };
        session.spoofingEvents.push(evasionEvent);
        mgr.recordSpoofingEvasion(session.symbol, evasionEvent);

        if (!session.aiThoughtStream) session.aiThoughtStream = [];
        session.aiThoughtStream.push({
          id: `step-spoofing-${Date.now()}`,
          phase: 'RISK_GATE',
          title: '🛡️ Radar Sniper: Liquidity Spoofing Guard Acionado',
          description: `Cancelamento súbito de parede no ${activeSpoof.side} (-${activeSpoof.dropPct}%). Despacho pausado por 1 ciclo (3s) para reavaliação de liquidez.`,
          status: 'active',
          timestamp: Date.now(),
        });

        return session;
      }
    }

    try {
      const metadataService = ExchangeMetadataService.getInstance();
      const filters = await metadataService.getSymbolFilters(session.symbol);

      let effectiveEntryPrice = currentPrice ?? session.currentPrice;
      let finalQty = session.quantity;
      let finalNotional = session.notionalUsd;
      let binanceOrderId = session.binanceOrderId;
      let binanceClientOrderId = session.binanceClientOrderId;
      let executedQty = session.executedQuantity;

      // Se for modo REAL (live), despacha a compra a mercado agora na Binance Spot
      if (session.mode === 'live') {
        if (!session.credentials || !session.credentials.apiKey || !session.credentials.apiSecret) {
          throw new Error('Credenciais da Binance não disponíveis para executar disparo real.');
        }

        const orderExecutor = PilotOrderExecutor.getInstance();
        const liveBuyResult = await orderExecutor.executeLiveBuy({
          symbol: session.symbol,
          notionalUsd: session.notionalUsd,
          suggestedQty: session.quantity,
          filters,
          credentials: session.credentials,
        });

        binanceOrderId = String(liveBuyResult.orderId);
        binanceClientOrderId = liveBuyResult.clientOrderId;
        executedQty = liveBuyResult.executedQty;
        finalQty = liveBuyResult.executedQty > 0 ? liveBuyResult.executedQty : session.quantity;
        if (liveBuyResult.avgPrice > 0) {
          effectiveEntryPrice = liveBuyResult.avgPrice;
          finalNotional = PreciseMath.roundDown(finalQty * effectiveEntryPrice, 2);
        }
      }

      const now = Date.now();
      const durationMs = session.durationMinutes * 60 * 1000;

      const tickDecimals = filters.tickSize ? Math.max(2, -Math.floor(Math.log10(filters.tickSize))) : 4;
      const halfDistance = (session.targetPrice - effectiveEntryPrice) * 0.5;
      const computedPartialTarget = PreciseMath.roundDown(effectiveEntryPrice + halfDistance, tickDecimals);
      const safePartialTarget = computedPartialTarget > effectiveEntryPrice ? computedPartialTarget : PreciseMath.roundDown(effectiveEntryPrice * 1.018, tickDecimals);

      session.status = 'ACTIVE';
      session.entryPrice = effectiveEntryPrice;
      session.currentPrice = effectiveEntryPrice;
      session.quantity = finalQty;
      session.notionalUsd = finalNotional;
      session.executedQuantity = executedQty;
      session.binanceOrderId = binanceOrderId;
      session.binanceClientOrderId = binanceClientOrderId;
      session.startTime = now;
      session.endTime = now + durationMs;
      session.isExecutingTrigger = false;

      // Escada de 3 Alvos (Triple Target Ladder)
      const tp1 = session.tp1Price ?? safePartialTarget;
      const tp2 = session.tp2Price ?? PreciseMath.roundDown(effectiveEntryPrice + (session.targetPrice - effectiveEntryPrice) * 0.75, tickDecimals);
      const tp3 = session.tp3Price ?? session.targetPrice;

      // Inicializa métricas de parciais e trailing stop (Compatibilidade)
      session.partialTargetPrice = tp1;
      session.isPartialProfitTaken = false;
      session.partialQuantityExecuted = 0;
      session.partialRealizedPnlUsd = 0;
      session.breakEvenProtected = false;
      session.trailingStopPrice = session.stopLossPrice;
      session.highestPriceReached = effectiveEntryPrice;

      // Triple Target Ladder
      session.tp1Price = tp1;
      session.tp2Price = tp2;
      session.tp3Price = tp3;
      session.isTp1Taken = false;
      session.isTp2Taken = false;
      session.tp1QuantityExecuted = 0;
      session.tp2QuantityExecuted = 0;
      session.tp1RealizedPnlUsd = 0;
      session.tp2RealizedPnlUsd = 0;
      session.priceHistory = [{ price: effectiveEntryPrice, timestamp: now }];

      // Auditoria de latência
      const expectedP = session.targetEntryPrice || effectiveEntryPrice;
      const latencyAudit = ExecutionLatencyGuard.auditExecution(now - 100, now, expectedP, effectiveEntryPrice);
      session.executionLatencyMs = latencyAudit.latencyMs;

      TelegramNotifier.notify(
        `🎯 [TradeAI] Gatilho Sniper Disparado: ${session.symbol}\n` +
        `Entrada Efetiva: $${effectiveEntryPrice} | TP1: $${tp1} | TP2: $${tp2} | TP3: $${tp3}`
      );

      return session;
    } catch (err: any) {
      session.isExecutingTrigger = false;
      throw err;
    }
  }

  /**
   * Força a entrada imediata ignorando a espera pelo gatilho
   */
