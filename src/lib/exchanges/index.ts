import { EXCHANGE_ADAPTERS } from "./feature-matrix";
import type { ActiveExchangeId, ExchangeAdapter } from "./types";

export * from "./types";
export * from "./feature-matrix";
export { binanceAdapter } from "./binance-adapter";
export { okxAdapter } from "./okx-adapter";

export function getExchangeAdapter(exchange?: string): ExchangeAdapter {
  const id: ActiveExchangeId = String(exchange || "binance").toLowerCase() === "okx" ? "okx" : "binance";
  return EXCHANGE_ADAPTERS[id];
}
