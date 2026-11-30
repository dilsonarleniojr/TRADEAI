import { NextResponse } from 'next/server';
import { getVerifiedBinanceSpotRegistry, isTradableBinanceSpotSymbol } from '@/lib/binance-spot-sync';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Cache em memória com stale-while-revalidate: responde na hora com o último dado e atualiza em segundo plano
let cachedData: Record<string, unknown>[] | null = null;
let lastFetchTime = 0;
let inflight: Promise<Record<string, unknown>[]> | null = null;
const CACHE_TTL = 4000; // dado considerado fresco
const STALE_MAX = 30000; // dado ainda utilizável enquanto atualiza em segundo plano

const BINANCE_TICKER_URLS = [
  'https://api.binance.com/api/v3/ticker/24hr',
  'https://data-api.binance.vision/api/v3/ticker/24hr',
];

async function fetchTickers(): Promise<Record<string, unknown>[]> {
  const registryPromise = getVerifiedBinanceSpotRegistry().catch(() => null);
  let data: unknown = null;
  let lastErr = 'sem resposta';
  for (const url of BINANCE_TICKER_URLS) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });
      if (response.ok) {
        data = await response.json();
        break;
      }
      lastErr = `status ${response.status}`;
    } catch (e: unknown) {
      lastErr = e instanceof Error ? e.message : 'falha de rede';
    }
  }
  if (!Array.isArray(data)) throw new Error(`Binance API indisponível (${lastErr})`);
  const spotRegistry = await registryPromise;

  // Apenas pares Spot válidos (exclui ações tokenizadas, BREAK/delisted, non-ASCII e stablecoins)
  const pairs = data.filter(
    (item: Record<string, unknown>) =>
      typeof item.symbol === 'string' &&
      isTradableBinanceSpotSymbol(
        item.symbol,
        {
          lastPrice: item.lastPrice as string,
          bidPrice: item.bidPrice as string,
          askPrice: item.askPrice as string,
          highPrice: item.highPrice as string,
          lowPrice: item.lowPrice as string,
          quoteVolume: item.quoteVolume as string,
        },
        spotRegistry
      )
  );
  cachedData = pairs;
  lastFetchTime = Date.now();
  return pairs;
}

function refresh(): Promise<Record<string, unknown>[]> {
  if (!inflight) {
    inflight = fetchTickers().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export async function GET() {
  try {
    const age = Date.now() - lastFetchTime;
    if (cachedData && age < CACHE_TTL) {
      return NextResponse.json(cachedData);
    }
    if (cachedData && age < STALE_MAX) {
      void refresh().catch(() => undefined);
      return NextResponse.json(cachedData);
    }
    return NextResponse.json(await refresh());
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[API Market Ticker] Error fetching from Binance:', message);

    if (cachedData) {
      return NextResponse.json(cachedData);
    }

    return NextResponse.json(
      { error: 'Failed to fetch market tickers', details: message },
      { status: 500 }
    );
  }
}
