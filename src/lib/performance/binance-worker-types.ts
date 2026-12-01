

export class OrderBookFetchError extends Error {
  public readonly statusCode?: number;
  public readonly symbol: string;
  public readonly isRateLimit: boolean;

  constructor(message: string, symbol: string = "ALL", statusCode?: number) {
    super(message);
    this.name = "OrderBookFetchError";
    this.symbol = symbol;
    this.statusCode = statusCode;
    this.isRateLimit = statusCode === 429 || statusCode === 418;
    Object.setPrototypeOf(this, OrderBookFetchError.prototype);
  }
}

export interface WorkerTickerUpdate {
  symbol: string;
  price: number;
  priceChange: number;
  priceChangePercent: number;
  high: number;
  low: number;
  volume: number;
  quoteVolume: number;
  bidPrice?: number;
  bidQty?: number;
  askPrice?: number;
  askQty?: number;
  spreadBps?: number;
  midPrice?: number;
  flags?: number;
  updateId?: number;
  timestamp: number;
}

export type WorkerBatchCallback = (tickers: WorkerTickerUpdate[]) => void;
export type WorkerErrorCallback = (error: OrderBookFetchError) => void;
export type WorkerDepthCallback = (depth: {
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
  timestamp: number;
}) => void;

// Offsets do Slot Float64 (Microstructure Stride = 16 = 128 bytes = 2 Cache Lines de 64B)
export const SLOT_OFFSET_TIMESTAMP = 0;
export const SLOT_OFFSET_SYMBOL_ID = 1;
export const SLOT_OFFSET_PRICE = 2; // Mid-Price ou Last Close
export const SLOT_OFFSET_PRICE_CHANGE = 3;
export const SLOT_OFFSET_PRICE_CHANGE_PCT = 4;
export const SLOT_OFFSET_HIGH = 5;
export const SLOT_OFFSET_LOW = 6;
export const SLOT_OFFSET_VOLUME = 7;
export const SLOT_OFFSET_QUOTE_VOLUME = 8;
export const SLOT_OFFSET_BID_PRICE = 9; // Best Bid
export const SLOT_OFFSET_BID_QTY = 10;
export const SLOT_OFFSET_ASK_PRICE = 11; // Best Ask
export const SLOT_OFFSET_ASK_QTY = 12;
export const SLOT_OFFSET_SPREAD_BPS = 13; // Spread em Basis Points ((Ask-Bid)/Mid)*10000
export const SLOT_OFFSET_FLAGS = 14; // Bitmask: 1 = @bookTicker, 2 = @ticker
export const SLOT_OFFSET_UPDATE_ID = 15; // Binance updateId
export const MICROSTRUCTURE_STRIDE = 16;
export const DEFAULT_TICKER_STRIDE = MICROSTRUCTURE_STRIDE;

