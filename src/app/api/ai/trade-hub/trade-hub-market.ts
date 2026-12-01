

import { fetchOkxKlines } from '@/lib/okx/okx-market';

import { isTradableBinanceSpotSymbol, type VerifiedSpotSymbolMeta } from '@/lib/binance-spot-sync';

export interface BaseResponse {
  success: boolean;
  tool: string;
  data: any;
  cached?: boolean;
  fallback?: boolean;
  error?: string;
}

// Helper: fetch 24hr tickers from Binance (filtered strictly for tradable Binance Spot crypto pairs)
export async function fetchBinanceTickers(
  spotRegistry?: Map<string, VerifiedSpotSymbolMeta> | null
): Promise<Record<string, any>> {
  try {
    const res = await fetch('https://api.binance.com/api/v3/ticker/24hr', {
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    });
    if (!res.ok) return {};
    const list: any[] = await res.json();
    const map: Record<string, any> = {};
    for (const item of list) {
      if (item?.symbol && isTradableBinanceSpotSymbol(item.symbol, item, spotRegistry)) {
        map[item.symbol] = {
          price: parseFloat(item.lastPrice),
          priceChangePercent: parseFloat(item.priceChangePercent),
          quoteVolume: parseFloat(item.quoteVolume),
          high: parseFloat(item.highPrice),
          low: parseFloat(item.lowPrice),
          bidPrice: parseFloat(item.bidPrice || '0'),
          askPrice: parseFloat(item.askPrice || '0'),
        };
      }
    }
    return map;
  } catch (err) {
    console.warn('[TradeHub] Erro ao buscar tickers da Binance:', err);
    return {};
  }
}

// Helper: fetch klines from Binance
export async function fetchBinanceKlines(symbol: string, interval = '1d', limit = 50): Promise<number[]> {
  try {
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
      { signal: AbortSignal.timeout(6000), cache: 'no-store' }
    );
    if (!res.ok) {
      if (symbol.toUpperCase().endsWith('USDC')) {
        const okx = await fetchOkxKlines(symbol, interval, limit).catch(() => []);
        return okx.map((c) => parseFloat(c.close));
      }
      return [];
    }
    const raw: any[] = await res.json();
    return raw.map((c) => parseFloat(c[4])); // close prices
  } catch (err) {
    console.warn(`[TradeHub] Erro ao buscar klines para ${symbol}:`, err);
    return [];
  }
}

// Helper: fetch live RSS news from CoinTelegraph
export async function fetchLiveNews(): Promise<Array<{ title: string; summary: string; pubDate: string; url: string; source: string }>> {
  try {
    const res = await fetch('https://cointelegraph.com/rss', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TradeAI/1.0' },
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items: Array<{ title: string; summary: string; pubDate: string; url: string; source: string }> = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let match;
    let count = 0;
    while ((match = itemRegex.exec(xml)) !== null && count < 8) {
      const block = match[1];
      const titleMatch = block.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || block.match(/<title>(.*?)<\/title>/);
      const descMatch = block.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>/) || block.match(/<description>(.*?)<\/description>/);
      const dateMatch = block.match(/<pubDate>(.*?)<\/pubDate>/);
      const linkMatch = block.match(/<link><!\[CDATA\[(.*?)\]\]><\/link>/) || block.match(/<link>(.*?)<\/link>/);

      const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
      const summary = descMatch ? descMatch[1].replace(/<[^>]+>/g, '').slice(0, 300).trim() : '';
      const rawDate = dateMatch ? dateMatch[1] : new Date().toISOString();
      const url = linkMatch ? linkMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim() : '';

      let formattedDate = rawDate;
      try {
        const d = new Date(rawDate);
        if (!isNaN(d.getTime())) {
          formattedDate = d.toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
        }
      } catch {
        formattedDate = rawDate;
      }

      if (title) {
        items.push({ title, summary, pubDate: formattedDate, url, source: 'Cointelegraph' });
        count++;
      }
    }
    return items;
  } catch (err) {
    console.warn('[TradeHub] Falha ao buscar RSS da CoinTelegraph:', err);
    return [];
  }
}

