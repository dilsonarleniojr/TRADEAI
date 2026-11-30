import crypto from "node:crypto";
import type { ExchangeAdapter, ExchangeFeature, ExchangeOrderInput } from "./types";

const BINANCE_FEATURES: Record<ExchangeFeature, boolean> = {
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

function signBinanceQuery(params: Record<string, string | number>, secret: string): string {
  const qs = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)])
  ).toString();
  const sig = crypto.createHmac("sha256", secret).update(qs).digest("hex");
  return `${qs}&signature=${sig}`;
}

function getBinanceBaseUrl(isTestnet?: boolean): string {
  return isTestnet ? "https://testnet.binance.vision" : "https://api.binance.com";
}

export const binanceAdapter: ExchangeAdapter = {
  id: "binance",
  name: "Binance Spot",
  quoteCurrency: "USDT",
  features: BINANCE_FEATURES,

  normalizeSymbol(symbol: string): string {
    const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (clean.endsWith("USDT") || clean.endsWith("USDC") || clean.endsWith("BTC")) return clean;
    return `${clean}USDT`;
  },

  async getKlines(symbol: string, interval: string, limit: number) {
    const sym = this.normalizeSymbol(symbol);
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`,
      { signal: AbortSignal.timeout(5000), cache: "no-store" }
    );
    if (!res.ok) throw new Error(`Binance klines HTTP ${res.status}`);
    const raw: any[] = await res.json();
    return raw.map((k) => ({
      openTime: k[0],
      open: String(k[1]),
      high: String(k[2]),
      low: String(k[3]),
      close: String(k[4]),
      volume: String(k[5]),
      closeTime: k[6],
      quoteVolume: String(k[7]),
      trades: Number(k[8] || 0),
    }));
  },

  async getDepth(symbol: string, limit: number) {
    const sym = this.normalizeSymbol(symbol);
    const res = await fetch(
      `https://api.binance.com/api/v3/depth?symbol=${sym}&limit=${limit}`,
      { signal: AbortSignal.timeout(4000), cache: "no-store" }
    );
    if (!res.ok) throw new Error(`Binance depth HTTP ${res.status}`);
    const raw = await res.json();
    return {
      symbol: sym,
      bids: (raw.bids || []).map((b: string[]) => ({ price: parseFloat(b[0]), volume: parseFloat(b[1]) })),
      asks: (raw.asks || []).map((a: string[]) => ({ price: parseFloat(a[0]), volume: parseFloat(a[1]) })),
      lastUpdateId: raw.lastUpdateId,
      timestamp: Date.now(),
    };
  },

  async getPrice(symbol: string) {
    const sym = this.normalizeSymbol(symbol);
    const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Binance price HTTP ${res.status}`);
    const json = await res.json();
    return { price: String(json.price), timestamp: Date.now() };
  },

  async getAccount(creds: { apiKey: string; apiSecret: string; isTestnet?: boolean }) {
    const base = getBinanceBaseUrl(creds.isTestnet);
    const signed = signBinanceQuery({ timestamp: Date.now(), recvWindow: 10000 }, creds.apiSecret);
    const res = await fetch(`${base}/api/v3/account?${signed}`, {
      headers: { "X-MBX-APIKEY": creds.apiKey },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Binance account HTTP ${res.status}`);
    return res.json();
  },

  async placeOrder(
    creds: { apiKey: string; apiSecret: string; isTestnet?: boolean },
    input: ExchangeOrderInput
  ) {
    const base = getBinanceBaseUrl(creds.isTestnet);
    const params: Record<string, string | number> = {
      symbol: this.normalizeSymbol(input.symbol),
      side: input.side,
      type: input.orderType || "MARKET",
      timestamp: Date.now(),
      recvWindow: 10000,
    };
    if (input.orderType === "LIMIT") {
      params.timeInForce = "GTC";
      params.quantity = input.quantity;
      if (input.price) params.price = input.price;
    } else if (input.side === "BUY" && input.totalVal && input.totalVal > 0) {
      params.quoteOrderQty = input.totalVal.toFixed(2);
    } else {
      params.quantity = input.quantity;
    }
    if (input.clientOrderId) params.newClientOrderId = input.clientOrderId;

    const signed = signBinanceQuery(params, creds.apiSecret);
    const res = await fetch(`${base}/api/v3/order?${signed}`, {
      method: "POST",
      headers: { "X-MBX-APIKEY": creds.apiKey },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Binance order HTTP ${res.status}`);
    return res.json();
  },

  async cancelOrder(symbol: string, orderId: string, creds: { apiKey: string; apiSecret: string; isTestnet?: boolean }) {
    const base = getBinanceBaseUrl(creds.isTestnet);
    const signed = signBinanceQuery(
      { symbol: this.normalizeSymbol(symbol), orderId, timestamp: Date.now(), recvWindow: 10000 },
      creds.apiSecret
    );
    const res = await fetch(`${base}/api/v3/order?${signed}`, {
      method: "DELETE",
      headers: { "X-MBX-APIKEY": creds.apiKey },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Binance cancelOrder HTTP ${res.status}`);
    return res.json();
  },

  async getOrderStatus(symbol: string, orderId: string, creds: { apiKey: string; apiSecret: string; isTestnet?: boolean }) {
    const base = getBinanceBaseUrl(creds.isTestnet);
    const signed = signBinanceQuery(
      { symbol: this.normalizeSymbol(symbol), orderId, timestamp: Date.now(), recvWindow: 10000 },
      creds.apiSecret
    );
    const res = await fetch(`${base}/api/v3/order?${signed}`, {
      headers: { "X-MBX-APIKEY": creds.apiKey },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Binance orderStatus HTTP ${res.status}`);
    return res.json();
  },
};
