import { binanceAdapter } from "./binance-adapter";
import { okxAdapter } from "./okx-adapter";
import {
  ACTIVE_EXCHANGES,
  REQUIRED_EXCHANGE_FEATURES,
  type ActiveExchangeId,
  type ExchangeAdapter,
  type ExchangeFeature,
} from "./types";

export const EXCHANGE_ADAPTERS: Record<ActiveExchangeId, ExchangeAdapter> = {
  binance: binanceAdapter,
  okx: okxAdapter,
};

const REQUIRED_ADAPTER_METHODS: Array<keyof ExchangeAdapter> = [
  "normalizeSymbol",
  "getKlines",
  "getDepth",
  "getPrice",
  "getAccount",
  "placeOrder",
  "cancelOrder",
  "getOrderStatus",
];

export interface ParityReport {
  ok: boolean;
  exchanges: ActiveExchangeId[];
  features: ExchangeFeature[];
  matrix: Record<ExchangeFeature, Record<ActiveExchangeId, boolean>>;
  divergences: string[];
}

export function assertExchangeParity(): ParityReport {
  const divergences: string[] = [];
  const matrix = {} as Record<ExchangeFeature, Record<ActiveExchangeId, boolean>>;

  for (const feature of REQUIRED_EXCHANGE_FEATURES) {
    matrix[feature] = {
      binance: Boolean(EXCHANGE_ADAPTERS.binance.features[feature]),
      okx: Boolean(EXCHANGE_ADAPTERS.okx.features[feature]),
    };

    const states = ACTIVE_EXCHANGES.map((ex) => matrix[feature][ex]);
    if (states.some((v) => !v)) {
      const missing = ACTIVE_EXCHANGES.filter((ex) => !matrix[feature][ex]);
      divergences.push(`Feature "${feature}" ausente em: ${missing.join(", ")}`);
    }
  }

  for (const ex of ACTIVE_EXCHANGES) {
    const adapter = EXCHANGE_ADAPTERS[ex];
    for (const method of REQUIRED_ADAPTER_METHODS) {
      if (typeof adapter[method] !== "function") {
        divergences.push(`Método "${String(method)}" não implementado em ${ex}`);
      }
    }
  }

  return {
    ok: divergences.length === 0,
    exchanges: [...ACTIVE_EXCHANGES],
    features: [...REQUIRED_EXCHANGE_FEATURES],
    matrix,
    divergences,
  };
}
