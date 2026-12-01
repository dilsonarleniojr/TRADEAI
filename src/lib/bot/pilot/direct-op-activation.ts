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
