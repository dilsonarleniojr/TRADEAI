import { NextRequest, NextResponse } from 'next/server';
import { fetchOkxKlines, isUsdcQuoted } from '@/lib/okx/okx-market';

interface RawBinanceKline {
  0: number; // openTime
  1: string; // open
  2: string; // high
  3: string; // low
  4: string; // close
  5: string; // volume
  6: number; // closeTime
  7: string; // quoteVolume
  8: number; // trades
  9: string; // takerBuyBaseVolume
  10: string; // takerBuyQuoteVolume
  11: string; // ignore
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawSymbol = searchParams.get('symbol') || 'BTCUSDT';
    const symbol = rawSymbol.toUpperCase() === 'AUTO' ? 'BTCUSDT' : rawSymbol.toUpperCase();
    const interval = searchParams.get('interval') || '1h';
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '100', 10), 10), 1000);

    const exchangeParam = (searchParams.get('exchange') || '').toLowerCase();
    const preferOkx = exchangeParam === 'okx';

    const respondFormatted = (data: any[], source: string) =>
      NextResponse.json({ success: true, symbol, interval, count: data.length, data, source });

    // 1) OKX primeiro quando explicitamente solicitado
    if (preferOkx) {
      try {
        const okxData = await fetchOkxKlines(symbol, interval, limit);
        if (okxData.length > 0) return respondFormatted(okxData, 'okx');
      } catch (err: any) {
        console.warn(`[Klines API] OKX falhou para ${symbol}: ${err.message}`);
      }
    }

    const endpoints = [
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
      `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
      `https://api1.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
      `https://api3.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
    ];

    let rawData: any = null;
    let lastError = '';

    for (const url of endpoints) {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(4000),
          cache: 'no-store',
        });

        if (response.ok) {
          const json = await response.json();
          if (Array.isArray(json) && json.length > 0) {
            rawData = json;
            break;
          }
        } else {
          lastError = `Status ${response.status} from ${url}`;
          // Símbolo inexistente na Binance: não adianta tentar espelhos
          if (response.status === 400 || response.status === 404) break;
        }
      } catch (err: any) {
        lastError = err.message;
      }
    }

    // 2) Fallback para a OKX (símbolos USDC existentes apenas na OKX)
    if (!Array.isArray(rawData) && !preferOkx && isUsdcQuoted(symbol)) {
      try {
        const okxData = await fetchOkxKlines(symbol, interval, limit);
        if (okxData.length > 0) return respondFormatted(okxData, 'okx');
      } catch (err: any) {
        lastError = `${lastError} | OKX: ${err.message}`;
      }
    }

    if (!Array.isArray(rawData)) {
      // Nunca fabrica candles: decisões de trading exigem dados reais (guardrail de Data Freshness)
      console.warn(`[Klines API] Sem candles reais para ${symbol} (${lastError})`);
      return NextResponse.json(
        { success: false, error: 'Candles indisponíveis para este par no momento', symbol, details: lastError },
        { status: 502 }
      );
    }

    // Formata os candles da Binance para o padrão esperado pela interface
    const formatted = rawData.map((k: any) => {
      // Formato array nativo da Binance [openTime, open, high, low, close, volume, closeTime, quoteVolume, trades, ...]
      if (Array.isArray(k)) {
        return {
          openTime: k[0],
          open: String(k[1]),
          high: String(k[2]),
          low: String(k[3]),
          close: String(k[4]),
          volume: String(k[5]),
          closeTime: k[6],
          quoteVolume: String(k[7]),
          trades: Number(k[8] || 0),
        };
      }
      return k;
    });

    return NextResponse.json({
      success: true,
      symbol,
      interval,
      count: formatted.length,
      data: formatted,
    });
  } catch (error: any) {
    console.error('[API Proxy] Klines error:', error.message);
    return NextResponse.json(
      { error: 'Falha ao processar candles', details: error.message },
      { status: 500 }
    );
  }
}
