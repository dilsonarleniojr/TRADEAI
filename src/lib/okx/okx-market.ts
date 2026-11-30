/**
 * Dados de mercado públicos da OKX (V5) no formato canônico do TradeAI.
 * Paridade com as rotas da Binance: klines, livro de ofertas (depth) e preço.
 * Todas as chamadas têm timeout curto e NUNCA fabricam dados: em falha, lançam erro.
 */

import { toOkxInstrument } from "./okx-client";

const OKX_PUBLIC = "https://www.okx.com";

const BAR_MAP: Record<string, string> = {
  "1m": "1m",
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1H",
  "2h": "2H",
  "4h": "4H",
  "6h": "6H",
  "12h": "12H",
  "1d": "1D",
  "1w": "1W",
};

export interface OkxKline {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
  quoteVolume: string;
  trades: number;
}

const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "6h": 21_600_000,
  "12h": 43_200_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

async function okxPublicGet(path: string, timeoutMs = 4000): Promise<any[]> {
  const res = await fetch(`${OKX_PUBLIC}${path}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`OKX HTTP ${res.status} em ${path.split("?")[0]}`);
  const json = await res.json();
  if (String(json?.code) !== "0" || !Array.isArray(json?.data)) {
    throw new Error(`OKX respondeu erro: ${json?.msg || "formato inesperado"}`);
  }
  return json.data;
}

function mapCandle(row: string[], intervalMs: number): OkxKline {
  const openTime = Number(row[0]);
  return {
    openTime,
    open: String(row[1]),
    high: String(row[2]),
    low: String(row[3]),
    close: String(row[4]),
    volume: String(row[5]),
    closeTime: openTime + intervalMs - 1,
    quoteVolume: String(row[7] ?? row[6] ?? "0"),
    trades: 0,
  };
}

/** Candles Spot da OKX em ordem cronológica crescente (mais antigo → mais recente). */
export async function fetchOkxKlines(symbol: string, interval: string, limit: number): Promise<OkxKline[]> {
  const instId = toOkxInstrument(symbol);
  const bar = BAR_MAP[interval] || "1H";
  const intervalMs = INTERVAL_MS[interval] || 3_600_000;
  const target = Math.max(1, limit);

  if (target <= 300) {
    const rows = await okxPublicGet(
      `/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=${target}`
    );
    return rows.map((r) => mapCandle(r, intervalMs)).reverse();
  }

  // Histórico longo (ex.: backtest 365d): pagina em lotes de 100 até 4 páginas por vez
  const all: string[][] = [];
  let after: string | undefined;
  for (let page = 0; page < 8 && all.length < target; page++) {
    const rows = await okxPublicGet(
      `/api/v5/market/history-candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=100${after ? `&after=${after}` : ""}`,
      5000
    );
    if (rows.length === 0) break;
    all.push(...rows);
    after = rows[rows.length - 1][0];
  }
  return all
    .slice(0, target)
    .map((r) => mapCandle(r, intervalMs))
    .reverse();
}

export interface OkxDepthLevel {
  price: number;
  volume: number;
}

export async function fetchOkxDepth(
  symbol: string,
  limit: number
): Promise<{ symbol: string; bids: OkxDepthLevel[]; asks: OkxDepthLevel[]; timestamp: number }> {
  const instId = toOkxInstrument(symbol);
  const sz = Math.min(Math.max(limit, 1), 400);
  const rows = await okxPublicGet(`/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=${sz}`, 3000);
  const book = rows[0];
  if (!book) throw new Error(`OKX sem livro de ofertas para ${instId}`);
  const mapLevel = (l: string[]): OkxDepthLevel => ({ price: parseFloat(l[0]), volume: parseFloat(l[1]) });
  return {
    symbol: symbol.toUpperCase(),
    bids: (book.bids || []).map(mapLevel),
    asks: (book.asks || []).map(mapLevel),
    timestamp: Number(book.ts) || Date.now(),
  };
}

export async function fetchOkxPrice(symbol: string): Promise<{ price: string; timestamp: number }> {
  const instId = toOkxInstrument(symbol);
  const rows = await okxPublicGet(`/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`, 2500);
  const t = rows[0];
  const last = parseFloat(t?.last || "0");
  if (!(last > 0)) throw new Error(`OKX sem cotação para ${instId}`);
  return { price: String(t.last), timestamp: Number(t.ts) || Date.now() };
}

/** Símbolo cotado em USDC é candidato a existir apenas na OKX (fallback automático). */
export function isUsdcQuoted(symbol: string): boolean {
  return symbol.trim().toUpperCase().endsWith("USDC");
}
