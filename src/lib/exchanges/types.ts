/**
 * Camada Universal de Corretoras (ExchangeAdapter)
 * Contrato único para operar múltiplas corretoras com paridade garantida.
 */

export type ExchangeId = "binance" | "okx" | "bybit" | "coinbase" | "kraken" | "mexc";

export const ACTIVE_EXCHANGES = ["binance", "okx"] as const;
export type ActiveExchangeId = (typeof ACTIVE_EXCHANGES)[number];

export type ExchangeFeature =
  | "spotTrading"
  | "limitOrder"
  | "marketOrder"
  | "klines"
  | "depth"
  | "price"
  | "tickers"
  | "account"
  | "cancelOrder"
  | "orderStatus"
  | "scanner"
  | "tradeIdeas";

export const REQUIRED_EXCHANGE_FEATURES: ExchangeFeature[] = [
  "spotTrading",
  "limitOrder",
  "marketOrder",
  "klines",
  "depth",
  "price",
  "tickers",
  "account",
  "cancelOrder",
  "orderStatus",
  "scanner",
  "tradeIdeas",
];

export interface ExchangeOrderInput {
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  price?: number;
  orderType?: "MARKET" | "LIMIT";
  totalVal?: number;
  clientOrderId?: string;
  sellAll?: boolean;
}

export interface ExchangeAdapter {
  readonly id: ActiveExchangeId;
  readonly name: string;
  readonly quoteCurrency: "USDT" | "USDC";
  readonly features: Record<ExchangeFeature, boolean>;

  normalizeSymbol(symbol: string): string;
  getKlines(symbol: string, interval: string, limit: number): Promise<any[]>;
  getDepth(symbol: string, limit: number): Promise<any>;
  getPrice(symbol: string): Promise<{ price: string; timestamp: number }>;
  getAccount(creds: any): Promise<any>;
  placeOrder(creds: any, input: ExchangeOrderInput): Promise<any>;
  cancelOrder(symbol: string, orderId: string, creds: any): Promise<any>;
  getOrderStatus(symbol: string, orderId: string, creds: any): Promise<any>;
}
