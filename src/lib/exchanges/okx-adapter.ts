import type { ExchangeAdapter, ExchangeFeature, ExchangeOrderInput } from "./types";
import {
  cancelOkxOrder,
  executeOkxOrder,
  fetchOkxAccount,
  getOkxOrderStatus,
  toOkxInstrument,
} from "@/lib/okx/okx-client";
import type { OkxCredentials } from "@/lib/okx/okx-session";
import { fetchOkxDepth, fetchOkxKlines, fetchOkxPrice } from "@/lib/okx/okx-market";

const OKX_FEATURES: Record<ExchangeFeature, boolean> = {
  spotTrading: true,
  limitOrder: true,
  marketOrder: true,
  klines: true,
  depth: true,
  price: true,
  tickers: true,
  account: true,
  cancelOrder: true,
  orderStatus: true,
  scanner: true,
  tradeIdeas: true,
};

export const okxAdapter: ExchangeAdapter = {
  id: "okx",
  name: "OKX V5 Unified",
  quoteCurrency: "USDC",
  features: OKX_FEATURES,

  normalizeSymbol(symbol: string): string {
    return toOkxInstrument(symbol);
  },

  async getKlines(symbol: string, interval: string, limit: number) {
    return fetchOkxKlines(symbol, interval, limit);
  },

  async getDepth(symbol: string, limit: number) {
    return fetchOkxDepth(symbol, limit);
  },

  async getPrice(symbol: string) {
    return fetchOkxPrice(symbol);
  },

  async getAccount(creds: OkxCredentials) {
    return fetchOkxAccount(creds);
  },

  async placeOrder(creds: OkxCredentials, input: ExchangeOrderInput) {
    return executeOkxOrder(creds, input);
  },

  async cancelOrder(symbol: string, orderId: string, creds: OkxCredentials) {
    return cancelOkxOrder(symbol, orderId, creds);
  },

  async getOrderStatus(symbol: string, orderId: string, creds: OkxCredentials) {
    return getOkxOrderStatus(symbol, orderId, creds);
  },
};
