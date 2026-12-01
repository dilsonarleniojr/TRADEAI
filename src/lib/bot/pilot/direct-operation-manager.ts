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

import { processPriceTickLockedImpl, closeOperationImpl, generatePostTradeReflectionImpl, addJournalEntryImpl, getTradeJournalImpl, reconcileOrphanOrdersImpl} from "./direct-op-execution";
import { activateWaitingSessionImpl } from "./direct-op-activation";

export * from "./direct-op-types";
export { ExecutionLatencyGuard, RateLimitMonitor, TelegramNotifier } from "./direct-op-guards";
import { type DirectOperationSession, type SpoofingEvasionEvent, type TradeJournalEntry, activeSessions, tradeJournalMemory } from "./direct-op-types";
import { ExecutionLatencyGuard, RateLimitMonitor, TelegramNotifier } from "./direct-op-guards";

export class DirectOperationManager {
  // Fila circular Lock-Free SPSC para despacho atômico de ordens com zero alocações
  private static atomicOrderQueue: LockFreeSPSCQueue | null = null;
  private static readonly scratchOrderSlot = new Float64Array(8);

  /**
   * Inicializa ou conecta a fila atômica Lock-Free SPSC para ordens
   */
  public static initAtomicOrderQueue(capacity = 256): LockFreeSPSCQueue {
    this.atomicOrderQueue = LockFreeSPSCQueue.create(capacity, 8);
    return this.atomicOrderQueue;
  }

  /**
   * Retorna a fila atômica de ordens atual
   */
  public static getAtomicOrderQueue(): LockFreeSPSCQueue | null {
    return this.atomicOrderQueue;
  }

  /**
   * Enfileira uma ordem de compra ou venda na fila atômica em tempo O(1) sem locks.
   * Stride 8: [0: idNumeric, 1: symbolHash, 2: side, 3: quantity, 4: price, 5: timestamp, 6: status, 7: notional]
   */
  public static enqueueAtomicOrder(payload: {
    idNumeric: number;
    symbolHash: number;
    side: 1 | -1;
    quantity: number;
    price: number;
    timestamp?: number;
  }): boolean {
    if (!this.atomicOrderQueue) {
      this.initAtomicOrderQueue();
    }
    const slot = this.scratchOrderSlot;
    slot[0] = payload.idNumeric;
    slot[1] = payload.symbolHash;
    slot[2] = payload.side;
    slot[3] = payload.quantity;
    slot[4] = payload.price;
    slot[5] = payload.timestamp ?? Date.now();
    slot[6] = 0; // PENDING
    slot[7] = payload.quantity * payload.price;

    return this.atomicOrderQueue!.push(slot);
  }

  /**
   * Drena ordens pendentes da fila atômica em lote sem alocação transitória
   */
  public static drainAtomicOrders(
    maxCount = 32,
    onOrder?: (order: Float64Array) => void
  ): number {
    if (!this.atomicOrderQueue) return 0;
    return this.atomicOrderQueue.drain(maxCount, (data) => {
      if (onOrder) onOrder(data);
    });
  }

  // Histórico em memória de símbolos operados recentemente para rotação de ativos
  private static recentSymbolsHistory: { symbol: string; timestamp: number }[] = [];

  // Mock determinístico de Order Book Ratio para testes unitários e simulação de caos
  private static mockOrderBookRatios = new Map<string, number>();

  // Mock determinístico de CVD Delta para testes unitários e simulação de caos
  private static mockCvdDeltas = new Map<string, number>();

  /**
   * Configura ou limpa a razão mock Bid/Ask Depth para testes e simulação de caos
   */
  public static setMockOrderBookRatio(symbol: string, ratio: number | null): void {
    if (ratio === null) {
      this.mockOrderBookRatios.delete(symbol);
    } else {
      this.mockOrderBookRatios.set(symbol, ratio);
    }
  }

  /**
   * Configura ou limpa o mock de CVD Delta para testes e simulação de caos
   */
  public static setMockCvdDelta(symbol: string, delta: number | null): void {
    if (delta === null) {
      this.mockCvdDeltas.delete(symbol);
    } else {
      this.mockCvdDeltas.set(symbol, delta);
    }
  }

  // Mock determinístico de Runner Momentum Acceleration para testes unitários e simulação de caos
  private static mockRunnerSpikes = new Map<string, { isSpike: boolean; isExhausted: boolean; volumeRatio?: number }>();

  /**
   * Configura ou limpa o mock de Runner Momentum Spike para testes determinísticos
   */
  public static setMockRunnerSpike(
    symbol: string,
    mock: { isSpike: boolean; isExhausted: boolean; volumeRatio?: number } | null
  ): void {
    if (mock === null) {
      this.mockRunnerSpikes.delete(symbol);
    } else {
      this.mockRunnerSpikes.set(symbol, mock);
    }
  }

  // Registro global de eventos de evasão de spoofing para plotagem no gráfico principal
  private static globalSpoofingEvents: (SpoofingEvasionEvent & { symbol: string; id: string })[] = [];

  /**
   * Registra um evento de evasão de spoofing no histórico global
   */
  public static recordSpoofingEvasion(
    symbol: string,
    event: SpoofingEvasionEvent
  ): void {
    const id = `spoof-${symbol}-${event.timestamp}-${Math.random().toString(36).substring(2, 6)}`;
    this.globalSpoofingEvents.push({ ...event, symbol, id });
    if (this.globalSpoofingEvents.length > 200) {
      this.globalSpoofingEvents.shift();
    }
  }

  /**
   * Retorna os eventos de evasão de spoofing, opcionalmente filtrados por símbolo
   */
  public static getSpoofingEvents(symbol?: string): (SpoofingEvasionEvent & { symbol: string; id: string })[] {
    const results: (SpoofingEvasionEvent & { symbol: string; id: string })[] = [];
    const seen = new Set<string>();

    for (const ev of this.globalSpoofingEvents) {
      if (!symbol || ev.symbol === symbol) {
        const key = `${ev.symbol}-${ev.timestamp}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push(ev);
        }
      }
    }

    for (const s of activeSessions.values()) {
      if ((!symbol || s.symbol === symbol) && s.spoofingEvents) {
        for (const ev of s.spoofingEvents) {
          const key = `${s.symbol}-${ev.timestamp}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({
              ...ev,
              symbol: s.symbol,
              id: `session-spoof-${s.id}-${ev.timestamp}`,
            });
          }
        }
      }
    }

    return results.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Limpa os eventos de spoofing (para testes unitários)
   */
  public static clearSpoofingEvents(): void {
    this.globalSpoofingEvents = [];
  }

  /**
   * Limpa todos os mocks estáticos configurados para testes unitários
   */
  public static resetMocks(): void {
    this.mockOrderBookRatios.clear();
    this.mockCvdDeltas.clear();
    this.mockRunnerSpikes.clear();
    this.clearSpoofingEvents();
  }

  /**
   * Audita o Momentum e Volume do Runner na janela de 1m via Binance Klines
   * Verifica se o candle de 1m recente apresenta amplitude volumétrica > 2.5x a média dos últimos 15 períodos
   * e fechamento acima da Upper Bollinger Band (2.0 stdDev dos últimos 15 períodos).
   * Detecta também exaustão volumétrica (volume recuando para < 1.5x média).
   */
  public static async auditRunnerMomentum(symbol: string): Promise<{
    isSpike: boolean;
    isExhausted: boolean;
    volumeRatio: number;
    upperBB: number;
    closePrice: number;
  }> {
    if (this.mockRunnerSpikes.has(symbol)) {
      const mock = this.mockRunnerSpikes.get(symbol)!;
      return {
        isSpike: mock.isSpike,
        isExhausted: mock.isExhausted,
        volumeRatio: mock.volumeRatio ?? (mock.isSpike ? 2.8 : 1.1),
        upperBB: 0,
        closePrice: 0,
      };
    }

    try {
      // Busca 16 klines de 1m: 15 anteriores para baseline e a última para teste de spike
      const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=1m&limit=16`;
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) {
        return { isSpike: false, isExhausted: false, volumeRatio: 1.0, upperBB: 0, closePrice: 0 };
      }
      const klines: any[] = await res.json();
      if (!Array.isArray(klines) || klines.length < 16) {
        return { isSpike: false, isExhausted: false, volumeRatio: 1.0, upperBB: 0, closePrice: 0 };
      }

      // 15 períodos de baseline: klines[0..14]
      let totalVol15 = 0;
      const closes15: number[] = [];

      for (let i = 0; i < 15; i++) {
        const v = parseFloat(klines[i][5]) || 0; // volume base
        const c = parseFloat(klines[i][4]) || 0; // close
        totalVol15 += v;
        closes15.push(c);
      }

      const avgVol15 = totalVol15 / 15;
      const meanClose15 = closes15.reduce((acc, c) => acc + c, 0) / 15;
      const variance15 = closes15.reduce((acc, c) => acc + Math.pow(c - meanClose15, 2), 0) / 15;
      const stdDev15 = Math.sqrt(variance15);
      const upperBB = meanClose15 + (2.0 * stdDev15);

      // Candle recente (último concluído/ativo): klines[15]
      const currentVol = parseFloat(klines[15][5]) || 0;
      const currentClose = parseFloat(klines[15][4]) || 0;
      const volumeRatio = avgVol15 > 0 ? (currentVol / avgVol15) : 1.0;

      const isSpike = volumeRatio > 2.5 && currentClose > upperBB;
      const isExhausted = volumeRatio < 1.5;

      return {
        isSpike,
        isExhausted,
        volumeRatio: PreciseMath.roundDown(volumeRatio, 2),
        upperBB: PreciseMath.roundDown(upperBB, 6),
        closePrice: currentClose,
      };
    } catch {
      return { isSpike: false, isExhausted: false, volumeRatio: 1.0, upperBB: 0, closePrice: 0 };
    }
  }

  /**
   * Audita o Delta Acumulado de Volume (CVD) dos últimos 5 minutos via Binance Klines
   * Retorna a variação percentual líquida de agressão compradora vs vendedora:
   * ((takerBuyQuoteVolume - takerSellQuoteVolume) / totalQuoteVolume) * 100
   * Valor negativo (< 0) indica exaustão de compradores / dominância de venda a mercado.
   */
  public static async auditCvdDelta5m(symbol: string): Promise<number> {
    if (this.mockCvdDeltas.has(symbol)) {
      return this.mockCvdDeltas.get(symbol)!;
    }

    try {
      const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=1m&limit=5`;
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) {
        return 0; // Fallback neutro em caso de falha de rede/HTTP
      }
      const klines: any[] = await res.json();
      if (!Array.isArray(klines) || klines.length === 0) {
        return 0;
      }

      let totalQuoteVolume = 0;
      let totalTakerBuyQuoteVolume = 0;

      for (const k of klines) {
        // Índice 7: quote asset volume (volume total USDT)
        // Índice 10: taker buy quote asset volume (volume agressor comprador USDT)
        const quoteVol = parseFloat(k[7]) || 0;
        const takerBuyQuoteVol = parseFloat(k[10]) || 0;
        totalQuoteVolume += quoteVol;
        totalTakerBuyQuoteVolume += takerBuyQuoteVol;
      }

      const totalTakerSellQuoteVolume = Math.max(0, totalQuoteVolume - totalTakerBuyQuoteVolume);
      if (totalQuoteVolume <= 0) return 0;

      const netDeltaQuote = totalTakerBuyQuoteVolume - totalTakerSellQuoteVolume;
      const cvdDeltaPct = PreciseMath.roundDown((netDeltaQuote / totalQuoteVolume) * 100, 2);
      return cvdDeltaPct;
    } catch (err: any) {
      console.warn(`[DirectOperationManager] Falha não-bloqueante ao auditar CVD Delta 5m para ${symbol}: ${err.message}. Retornando neutro 0.`);
      return 0;
    }
  }

  /**
   * Recupera os símbolos operados dentro da janela de cooldown (padrão 30 minutos)
   */
  public static getCooldownSymbols(cooldownMs = 30 * 60 * 1000): string[] {
    const cutoff = Date.now() - cooldownMs;
    return this.recentSymbolsHistory
      .filter((h) => h.timestamp > cutoff)
      .map((h) => h.symbol);
  }

  /**
   * Registra um símbolo no histórico de rotação recente
   */
  public static recordSymbolExecution(symbol: string): void {
    this.recentSymbolsHistory = [
      { symbol, timestamp: Date.now() },
      ...this.recentSymbolsHistory.filter((h) => h.symbol !== symbol),
    ].slice(0, 20);
  }

  /**
   * Limpa histórico de cooldown (útil para testes ou reset manual)
   */
  public static clearCooldownHistory(): void {
    this.recentSymbolsHistory = [];
  }

  /**
   * Inicia uma nova Operação Direta com IA
   */
  public static async startOperation(params: {
    amount: number;
    durationMinutes: number;
    strategy?: string;
    mode?: 'live' | 'paper';
    binanceCredentials?: BinanceCredentials;
    overrideSymbol?: string;
  }): Promise<{ session: DirectOperationSession; validation: ValidationResult }> {
    const { amount, durationMinutes, strategy = 'AUTO', mode = 'paper', binanceCredentials, overrideSymbol } = params;

    // 1. Validação estrita de valor de investimento
    if (!Number.isFinite(amount) || amount < 11.00) {
      throw new Error('Valor mínimo para operação direta é $11.00 USD para cumprir o MIN_NOTIONAL da Binance com margem de segurança.');
    }
    if (amount > 500.00) {
      throw new Error('Valor máximo por operação direta é de $500.00 USD para preservação de capital.');
    }

    // 2. Sincronização de relógio da exchange e limpeza de travas
    const cleanupService = EnvironmentCleanupService.getInstance();
    await cleanupService.syncServerTime();

    // 3. Seleção inteligente do melhor ativo com rotação automática (Cooldown de 30 min)
    const sanitizedOverride =
      overrideSymbol && isTradableBinanceSpotSymbol(overrideSymbol)
        ? overrideSymbol.toUpperCase()
        : undefined;
    const cooldownSymbols = DirectOperationManager.getCooldownSymbols();
    const selector = MarketOpportunitySelector.getInstance();
    const opportunity: EvaluatedOpportunity = await selector.findBestOpportunity(
      amount,
      "https://api.binance.com",
      strategy,
      cooldownSymbols,
      sanitizedOverride
    );

    // Registra o símbolo selecionado para que a próxima operação priorize outro ativo
    DirectOperationManager.recordSymbolExecution(opportunity.symbol);

    // 4. Normalização de convenção de cotação cambial/cripto (ISO 4217 / Interbank)
    const normalized = CurrencyPairNormalizer.normalizeQuote({
      rawSymbol: opportunity.symbol,
      bidPrice: opportunity.marketData.bestBid,
      askPrice: opportunity.marketData.bestAsk,
    });

    if (normalized.isCrossed) {
      throw new Error(`[DirectOperationManager] Livro de ofertas cruzado detectado em ${opportunity.symbol}. Operação abortada.`);
    }

    // 5. Ingestão de filtros de microestrutura (exchangeInfo)
    const metadataService = ExchangeMetadataService.getInstance();
    const filters: SymbolFilters = await metadataService.getSymbolFilters(opportunity.symbol);

    // 6. Dimensionamento proporcional ao valor informado pelo usuário
    const entryPrice = opportunity.signal.suggestedPrice;
    const rawQty = amount / entryPrice;
    const quantizedQty = PreciseMath.quantizeLotDown(rawQty, filters.stepSize);
    const notionalUsd = PreciseMath.roundDown(quantizedQty * entryPrice, 2);

    // 7. Auto-cura de Stop Loss e garantia de R:R Líquido >= 1.80x contra atrito de comissões e tickSize
    const maxStopLossDist = entryPrice * 0.0175;
    if (entryPrice - opportunity.signal.stopLoss > maxStopLossDist) {
      opportunity.signal.stopLoss = metadataService.quantizePrice(
        Math.max(filters.tickSize, entryPrice - maxStopLossDist),
        filters
      );
    }
    const minSafeTakeProfit = PilotTradeValidator.calculateTargetTakeProfit(
      opportunity.signal.suggestedPrice,
      opportunity.signal.stopLoss,
      1.80,
      filters
    );
    if (opportunity.signal.takeProfit < minSafeTakeProfit) {
      opportunity.signal.takeProfit = minSafeTakeProfit;
    }

    // 8. Validação de risco através do PilotTradeValidator
    const validator = PilotTradeValidator.getInstance();
    const validation = await validator.validateSignal(
      opportunity.signal,
      amount,
      false,
      filters
    );

    if (!validation.valid || !validation.order) {
      throw new Error(`[DirectOperationManager] Falha na validação de risco: ${validation.rejectionReason}`);
    }

    // Validação mandatória de credenciais para modo real antes de qualquer agendamento ou execução
    if (mode === 'live') {
      if (!binanceCredentials || !binanceCredentials.apiKey || !binanceCredentials.apiSecret) {
        throw new Error('Chaves da API da Binance não encontradas ou inválidas para o modo Real.');
      }
    }

    // 9. Usa estritamente o dimensionamento validado pelo PilotTradeValidator
    const validatedQty = validation.order.quantity;
    const validatedNotional = validation.order.notionalUsd;
    const isImmediate = opportunity.triggerCondition.type === 'IMMEDIATE';
    let finalEntryPrice = entryPrice;
    let finalQty = validatedQty;
    let finalNotional = validatedNotional;
    let binanceOrderId: string | undefined;
    let binanceClientOrderId: string | undefined;
    let executedQty: number | undefined;

    // 10. Se for modo REAL (live) e o gatilho for IMEDIATO, executa a compra a mercado agora na Binance Spot
    if (mode === 'live' && isImmediate) {
      const orderExecutor = PilotOrderExecutor.getInstance();
      const liveBuyResult = await orderExecutor.executeLiveBuy({
        symbol: opportunity.symbol,
        notionalUsd: validatedNotional,
        suggestedQty: validatedQty,
        filters,
        credentials: binanceCredentials!,
      });

      binanceOrderId = String(liveBuyResult.orderId);
      binanceClientOrderId = liveBuyResult.clientOrderId;
      executedQty = liveBuyResult.executedQty;
      finalQty = liveBuyResult.executedQty > 0 ? liveBuyResult.executedQty : validatedQty;
      if (liveBuyResult.avgPrice > 0) {
        finalEntryPrice = liveBuyResult.avgPrice;
        finalNotional = PreciseMath.roundDown(finalQty * finalEntryPrice, 2);
      }
    }

    const sessionId = `direct-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();
    const durationMs = durationMinutes * 60 * 1000;
    const radarExpiresAt = now + (opportunity.triggerCondition.expirationMinutes * 60 * 1000);

    const tickDecimals = filters.tickSize ? Math.max(2, -Math.floor(Math.log10(filters.tickSize))) : 4;
    const halfDistance = (opportunity.signal.takeProfit - finalEntryPrice) * 0.5;
    const computedPartialTarget = PreciseMath.roundDown(finalEntryPrice + halfDistance, tickDecimals);
    const safePartialTarget = computedPartialTarget > finalEntryPrice ? computedPartialTarget : PreciseMath.roundDown(finalEntryPrice * 1.018, tickDecimals);

    // Escada de 3 Alvos (Triple Target Ladder)
    const ladder = opportunity.tripleTargetLadder;
    const tp1 = ladder?.tp1Price ?? safePartialTarget;
    const tp2 = ladder?.tp2Price ?? PreciseMath.roundDown(finalEntryPrice + (opportunity.signal.takeProfit - finalEntryPrice) * 0.75, tickDecimals);
    const tp3 = ladder?.tp3Price ?? opportunity.signal.takeProfit;

    // Auditoria de Latência de Execução & Slippage (Pilar 3 Chaos & Infra)
    const latencyAudit = ExecutionLatencyGuard.auditExecution(
      opportunity.timestamp || now,
      now,
      entryPrice,
      finalEntryPrice
    );

    const session: DirectOperationSession = {
      id: sessionId,
      symbol: opportunity.symbol,
      baseCurrency: normalized.baseCurrency,
      quoteCurrency: normalized.quoteCurrency,
      investedAmountUsd: finalNotional,
      durationMinutes,
      startTime: isImmediate ? now : 0,
      endTime: isImmediate ? now + durationMs : 0,
      entryPrice: finalEntryPrice,
      targetPrice: opportunity.signal.takeProfit,
      stopLossPrice: opportunity.signal.stopLoss,
      quantity: finalQty,
      notionalUsd: finalNotional,
      riskUsd: validation.order.riskAmountUsd,
      rewardRiskRatio: validation.order.netRewardRiskRatio,
      aiScore: Math.round(opportunity.score),
      mode,
      status: isImmediate ? 'ACTIVE' : 'WAITING_TRIGGER',
      currentPrice: opportunity.marketData.lastPrice,
      unrealizedPnlUsd: 0,
      unrealizedPnlPercent: 0,
      rationale: `Oportunidade selecionada pela IA (${opportunity.effectiveStrategy}) com Score ${Math.round(opportunity.score)}/100. ${opportunity.triggerCondition.conditionDescription}`,
      binanceOrderId,
      binanceClientOrderId,
      executedQuantity: executedQty,
      credentials: binanceCredentials,
      triggerCondition: opportunity.triggerCondition,
      strategyChosen: opportunity.effectiveStrategy,
      targetEntryPrice: opportunity.triggerCondition.targetPrice,
      radarExpiresAt,
      isExecutingTrigger: false,
      topRanked: opportunity.topRanked,
      isCooldownApplied: opportunity.isCooldownApplied,

      // Fase 1: Escada de Parciais 50/50 & Trailing Stop Parabólico (Compatibilidade)
      partialTargetPrice: tp1,
      isPartialProfitTaken: false,
      partialQuantityExecuted: 0,
      partialRealizedPnlUsd: 0,
      breakEvenProtected: false,
      trailingStopPrice: opportunity.signal.stopLoss,
      highestPriceReached: finalEntryPrice,

      // Fase 2 & 3: IA Thought Stream & Microestrutura L2
      aiThoughtStream: opportunity.aiThoughtStream,
      orderFlowMetrics: opportunity.orderFlowMetrics,

      // Pilares de Próxima Geração: Triple Ladder, Regime, MTF, Sizing & Telemetria
      tp1Price: tp1,
      tp2Price: tp2,
      tp3Price: tp3,
      isTp1Taken: false,
      isTp2Taken: false,
      tp1QuantityExecuted: 0,
      tp2QuantityExecuted: 0,
      tp1RealizedPnlUsd: 0,
      tp2RealizedPnlUsd: 0,
      marketRegime: opportunity.marketRegime?.regime,
      multiTimeframeSummary: opportunity.multiTimeframe?.summary,
      sentimentScore: opportunity.sentimentFilter?.sentimentScore,
      volatilitySizingUsd: opportunity.volatilitySizing?.recommendedAllocationUsd,
      executionLatencyMs: latencyAudit.latencyMs,
      priceHistory: [{ price: finalEntryPrice, timestamp: now }],
      targetRecalibration: opportunity.targetRecalibration,
      spoofingEvasionsCount: 0,
      spoofingEvents: [],
    };

    activeSessions.set(sessionId, session);

    // Notificação institucional assíncrona
    TelegramNotifier.notify(
      `⚡ [TradeAI] Operação Iniciada: ${opportunity.symbol} (${mode.toUpperCase()})\n` +
      `Entrada: $${finalEntryPrice} | TP1: $${tp1} | TP2: $${tp2} | TP3: $${tp3} | SL: $${opportunity.signal.stopLoss}\n` +
      `Regime: ${session.marketRegime || 'NORMAL'} | MTF: ${session.multiTimeframeSummary || 'ALINHADO'}`
    );

    return { session, validation };
  }

  /**
   * Ativa a ordem de compra quando o gatilho ótimo for atingido ou forçado pelo usuário
   */
  public static async activateWaitingSession(sessionId: string, currentPrice: number, force = false): Promise<DirectOperationSession> {
    return activateWaitingSessionImpl(this, sessionId, currentPrice, force);
  }
  public static async forceEntry(sessionId: string): Promise<DirectOperationSession> {
    const session = activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sessão ${sessionId} não encontrada.`);
    }
    if (session.status !== 'WAITING_TRIGGER') {
      return session;
    }
    return await this.activateWaitingSession(sessionId, session.currentPrice, true);
  }

  /**
   * Cancela a espera no radar sem realizar nenhum trade
   */
  public static cancelRadar(sessionId: string): DirectOperationSession {
    const session = activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sessão ${sessionId} não encontrada.`);
    }
    if (session.status !== 'WAITING_TRIGGER') {
      return session;
    }
    session.status = 'CANCELLED';
    session.closeReason = 'RADAR_CANCELLED';
    session.unrealizedPnlUsd = 0;
    session.unrealizedPnlPercent = 0;
    session.realizedPnlUsd = 0;
    session.realizedPnlPercent = 0;
    return session;
  }

  /**
   * Atualiza e consulta a telemetria ao vivo de uma sessão
   */
  public static async pollSession(sessionId: string): Promise<DirectOperationSession> {
    const session = activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Sessão de operação ${sessionId} não encontrada.`);
    }

    if (session.status === 'CLOSED' || session.status === 'CANCELLED') {
      return session;
    }

    // Consultar preço em tempo real na Binance
    let latestPrice = session.currentPrice;
    try {
      const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${session.symbol}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const data = await res.json();
        const p = parseFloat(data.price);
        if (Number.isFinite(p) && p > 0) latestPrice = p;
      }
    } catch {
      latestPrice = session.currentPrice;
    }

    return await this.processPriceTick(sessionId, latestPrice);
  }

  private static activeTickLocks = new Set<string>();

  /**
   * Processa um tick de preço recebido (via WebSocket nativo ou Polling)
   * Executa a escada de parciais 50/50, break-even blindado (+0.35%) e trailing stop adaptativo
   */
  public static async processPriceTick(sessionId: string, latestPrice: number): Promise<DirectOperationSession> {
    const session = activeSessions.get(sessionId);
    if (!session || session.status === 'CLOSED' || session.status === 'CANCELLED') {
      return session!;
    }
    if (this.activeTickLocks.has(sessionId)) {
      return session;
    }
    this.activeTickLocks.add(sessionId);
    try {
      return await this.processPriceTickLocked(sessionId, session, latestPrice);
    } finally {
      this.activeTickLocks.delete(sessionId);
    }
  }

  private static async processPriceTickLocked(sessionId: string, session: DirectOperationSession, latestPrice: number): Promise<DirectOperationSession> {
    return processPriceTickLockedImpl(this, sessionId, session, latestPrice);
  }
  public static async closeOperation(sessionId: string, reason: "TIME_EXPIRED" | "TARGET_REACHED" | "STOP_LOSS" | "MANUAL_CLOSE", exitPrice?: number, credentials?: any): Promise<DirectOperationSession> {
    return closeOperationImpl(this, sessionId, reason, exitPrice, credentials);
  }
  public static generatePostTradeReflection(session: DirectOperationSession): TradeJournalEntry {
    return generatePostTradeReflectionImpl(this, session);
  }
  public static addJournalEntry(entry: TradeJournalEntry) {
    return addJournalEntryImpl(this, entry);
  }
  public static getTradeJournal(): TradeJournalEntry[] {
    return getTradeJournalImpl(this);
  }
  public static async reconcileOrphanOrders(credentials?: any): Promise<{ cancelledOrdersCount: number; checkedAt: number }> {
    return reconcileOrphanOrdersImpl(this, credentials);
  }
  public static clearSession(sessionId: string): boolean {
    return activeSessions.delete(sessionId);
  }

  /**
   * Atualiza propriedades de sessão em memória exclusivamente para cenários de testes
   */
  public static updateSessionForTesting(sessionId: string, updates: Partial<DirectOperationSession>): boolean {
    const session = activeSessions.get(sessionId);
    if (!session) return false;
    Object.assign(session, updates);
    return true;
  }

  /**
   * Cria uma sessão mockada em memória exclusivamente para cenários de testes
   */
  public static createSessionForTesting(overrides: Partial<DirectOperationSession>): DirectOperationSession {
    const id = overrides.id || `test-session-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();
    const session: DirectOperationSession = {
      id,
      symbol: overrides.symbol || 'BTCUSDT',
      baseCurrency: 'BTC',
      quoteCurrency: 'USDT',
      investedAmountUsd: 50.0,
      durationMinutes: 15,
      startTime: now,
      endTime: now + 15 * 60 * 1000,
      entryPrice: overrides.entryPrice || 60000,
      targetPrice: overrides.targetPrice || 61000,
      stopLossPrice: overrides.stopLossPrice || 59000,
      quantity: 0.001,
      notionalUsd: 50.0,
      riskUsd: 1.0,
      rewardRiskRatio: 2.0,
      aiScore: 85,
      mode: 'paper',
      status: overrides.status || 'WAITING_TRIGGER',
      currentPrice: overrides.entryPrice || 60000,
      unrealizedPnlUsd: 0,
      unrealizedPnlPercent: 0,
      rationale: 'Teste unitário automatizado',
      ...overrides,
    };
    activeSessions.set(id, session);
    return session;
  }
}
