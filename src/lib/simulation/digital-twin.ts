/**
 * Trading Digital Twin (#9)
 * Gêmeo digital determinístico para simular choques extremos de mercado,
 * latência de corretoras e comportamento simultâneo de robôs.
 */

import { shadowModeEngine } from "@/lib/bot/shadow-mode";

export interface DigitalTwinScenario {
  name: string;
  symbol: string;
  exchange: "binance" | "okx";
  initialPrice: number;
  pricePath: number[];
  allocationUsd: number;
  takeProfitPct: number;
  stopLossPct: number;
}

export interface DigitalTwinResult {
  scenario: string;
  exchange: "binance" | "okx";
  executedTrades: number;
  finalNetPnlUsd: number;
  outcome: "TP_HIT" | "SL_HIT" | "OPEN_AT_END";
}

export class TradingDigitalTwin {
  static runScenario(scenario: DigitalTwinScenario): DigitalTwinResult {
    const botId = `twin-${scenario.exchange}-${scenario.symbol}-${Date.now()}`;
    const qty = scenario.allocationUsd / scenario.initialPrice;

    shadowModeEngine.openVirtualPosition({
      botId,
      symbol: scenario.symbol,
      exchange: scenario.exchange,
      entryPrice: scenario.initialPrice,
      quantity: qty,
      notionalUsd: scenario.allocationUsd,
    });

    const tpPrice = scenario.initialPrice * (1 + scenario.takeProfitPct / 100);
    const slPrice = scenario.initialPrice * (1 - scenario.stopLossPct / 100);

    for (const p of scenario.pricePath) {
      if (p >= tpPrice) {
        const closed = shadowModeEngine.closeVirtualPosition(botId, p);
        return {
          scenario: scenario.name,
          exchange: scenario.exchange,
          executedTrades: 1,
          finalNetPnlUsd: closed?.netPnlUsd ?? 0,
          outcome: "TP_HIT",
        };
      }
      if (p <= slPrice) {
        const closed = shadowModeEngine.closeVirtualPosition(botId, p);
        return {
          scenario: scenario.name,
          exchange: scenario.exchange,
          executedTrades: 1,
          finalNetPnlUsd: closed?.netPnlUsd ?? 0,
          outcome: "SL_HIT",
        };
      }
    }

    const lastPrice = scenario.pricePath[scenario.pricePath.length - 1] ?? scenario.initialPrice;
    const closed = shadowModeEngine.closeVirtualPosition(botId, lastPrice);
    return {
      scenario: scenario.name,
      exchange: scenario.exchange,
      executedTrades: 1,
      finalNetPnlUsd: closed?.netPnlUsd ?? 0,
      outcome: "OPEN_AT_END",
    };
  }
}

