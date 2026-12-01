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


export class ExecutionLatencyGuard {
  private static readonly MAX_LATENCY_MS = 1200;
  private static readonly MAX_SLIPPAGE_PCT = 0.0015; // 0.15%

  public static auditExecution(
    signalTime: number,
    executionTime: number,
    expectedPrice: number,
    executedPrice: number
  ): { latencyMs: number; slippagePct: number; isWithinSla: boolean; warning?: string } {
    const latencyMs = Math.max(0, executionTime - signalTime);
    const slippagePct = expectedPrice > 0 ? Math.abs(executedPrice - expectedPrice) / expectedPrice : 0;
    const latencyBreached = latencyMs > this.MAX_LATENCY_MS;
    const slippageBreached = slippagePct > this.MAX_SLIPPAGE_PCT;
    const isWithinSla = !latencyBreached && !slippageBreached;

    let warning: string | undefined;
    if (latencyBreached) {
      warning = `Latência de execução elevada (${latencyMs}ms > ${this.MAX_LATENCY_MS}ms).`;
    }
    if (slippageBreached) {
      warning = (warning ? `${warning} ` : "") + `Slippage de book excessivo (${(slippagePct * 100).toFixed(3)}% > 0.15%).`;
    }

    return { latencyMs, slippagePct: PreciseMath.roundDown(slippagePct * 100, 3), isWithinSla, warning };
  }
}

/**
 * Monitor de Rate Limits da Exchange com Throttling Preventivo
 */
export class RateLimitMonitor {
  private static usedWeight1m = 0;
  private static lastUpdated = Date.now();
  private static readonly WEIGHT_CAP = 1200;

  public static recordRequest(weight = 1): void {
    const now = Date.now();
    if (now - this.lastUpdated > 60_000) {
      this.usedWeight1m = 0;
      this.lastUpdated = now;
    }
    this.usedWeight1m += weight;
  }

  public static getRateLimitStatus(): { usedWeight1m: number; usageRatio: number; shouldThrottle: boolean } {
    const now = Date.now();
    if (now - this.lastUpdated > 60_000) {
      this.usedWeight1m = 0;
      this.lastUpdated = now;
    }
    const usageRatio = PreciseMath.roundDown(this.usedWeight1m / this.WEIGHT_CAP, 2);
    const shouldThrottle = usageRatio >= 0.8;
    return { usedWeight1m: this.usedWeight1m, usageRatio, shouldThrottle };
  }
}

/**
 * Despachante Assíncrono de Notificações Telegram / Webhook
 */
export class TelegramNotifier {
  private static botToken = process.env.TELEGRAM_BOT_TOKEN;
  private static chatId = process.env.TELEGRAM_CHAT_ID;

  public static async notify(message: string): Promise<boolean> {
    if (!this.botToken || !this.chatId) {
      return false;
    }
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: this.chatId,
          text: message,
          parse_mode: "Markdown",
        }),
        signal: AbortSignal.timeout(3000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

