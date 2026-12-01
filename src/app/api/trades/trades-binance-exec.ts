

import crypto from 'crypto';

import { formatStepExact, formatTickExact } from '@/lib/format-step';
import { splitSymbolPair } from '@/lib/binance-spot-sync';

// Limites de segurança para ordens em dinheiro real (em USDT). Configuráveis por variável de ambiente.
import { GET, POST } from "./route";

export const MAX_ORDER_USD = Number(process.env.MAX_LIVE_ORDER_USD) || 500;
export const MAX_DAILY_BUY_USD = Number(process.env.MAX_LIVE_DAILY_USD) || 2000;

// Preço de referência buscado pelo servidor na Binance: o preço enviado pelo navegador não é confiável.
export let binanceServerTimeOffsetMs = 0;
export let lastTimeSync = 0;

/**
 * Utilitários decimais de precisão exata para evitar discrepâncias de arredondamento IEEE 754
 */
export function formatStepDecimal(value: number | string, stepSize: number | string): string {
  return formatStepExact(value, stepSize);
}

export function formatTickDecimal(price: number | string, tickSize: number | string): string {
  return formatTickExact(price, tickSize);
}

export async function getSynchronizedTimestamp(baseUrl: string, force = false): Promise<number> {
  const now = Date.now();
  // Sincroniza a cada 30 minutos, na inicialização ou quando forçada (ex: erro -1021)
  if (force || now - lastTimeSync > 30 * 60 * 1000 || lastTimeSync === 0) {
    try {
      const res = await fetch(`${baseUrl}/api/v3/time`, { signal: AbortSignal.timeout(2500), cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.serverTime) {
          binanceServerTimeOffsetMs = data.serverTime - now;
          lastTimeSync = now;
          console.log(`[Binance Time Sync] Relógio sincronizado com a Binance. Offset: ${binanceServerTimeOffsetMs}ms (force=${force})`);
        }
      }
    } catch (e: any) {
      console.warn('[Binance Time Sync] Erro temporário ao consultar tempo do servidor:', e.message);
    }
  }
  return Date.now() + binanceServerTimeOffsetMs;
}

export async function fetchReferencePrice(symbol: string, testnet: boolean): Promise<number | null> {
  const baseUrl = testnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
  try {
    const res = await fetch(`${baseUrl}/api/v3/ticker/price?symbol=${symbol}`, {
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const price = parseFloat(data.price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

/**
 * Executa requisição HTTP com backoff exponencial para lidar com HTTP 429 e 5xx da Binance
 */
export async function fetchBinanceWithBackoff(url: string, init?: RequestInit, maxRetries = 3): Promise<Response> {
  let attempt = 0;
  let delayMs = 300;
  while (attempt < maxRetries) {
    try {
      const response = await fetch(url, init);
      if (response.status === 429 || (response.status >= 500 && response.status <= 599)) {
        attempt++;
        if (attempt >= maxRetries) return response;
        const retryAfter = response.headers.get("retry-after");
        const waitMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : delayMs;
        console.warn(`[Binance API] HTTP ${response.status} detectado. Aguardando ${waitMs}ms para retry (${attempt}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, waitMs));
        delayMs *= 2;
        continue;
      }
      return response;
    } catch (err: any) {
      attempt++;
      if (attempt >= maxRetries) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
      delayMs *= 2;
    }
  }
  return fetch(url, init);
}

export async function executeBinanceOrder(
  symbol: string,
  side: string,
  quantity: number,
  apiKey: string,
  apiSecret: string,
  testnet: boolean,
  totalVal?: number,
  sellAll?: boolean,
  orderType: 'MARKET' | 'LIMIT' | 'LIMIT_MAKER' = 'MARKET',
  limitPrice?: number,
  clientOrderId?: string
) {
  if (!apiKey || !apiSecret) {
    throw new Error("Chave de API ou segredo da Binance não configurados para Live Trading.");
  }

  const baseUrl = testnet
    ? 'https://testnet.binance.vision'
    : 'https://api.binance.com';

  // 1. Fetch symbol exchange filters (LOT_SIZE, NOTIONAL, PRICE_FILTER)
  let stepSize = 0.00001;
  let minQty = 0.00001;
  let minNotional = 5.0;
  let tickSize = 0.01;
  let quoteOrderQtyAllowed = true;

  try {
    const infoRes = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/exchangeInfo?symbol=${symbol}`);
    if (infoRes.ok) {
      const info = await infoRes.json();
      const symbolInfo = info.symbols?.[0];
      if (symbolInfo) {
        quoteOrderQtyAllowed = !!symbolInfo.quoteOrderQtyMarketAllowed;
        const lotFilter = symbolInfo.filters?.find((f: any) => f.filterType === 'LOT_SIZE');
        if (lotFilter) {
          stepSize = parseFloat(lotFilter.stepSize) || stepSize;
          minQty = parseFloat(lotFilter.minQty) || minQty;
        }
        const notionalFilter = symbolInfo.filters?.find(
          (f: any) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL'
        );
        if (notionalFilter) {
          minNotional = parseFloat(notionalFilter.minNotional) || 5.0;
        }
        const priceFilter = symbolInfo.filters?.find((f: any) => f.filterType === 'PRICE_FILTER');
        if (priceFilter) {
          tickSize = parseFloat(priceFilter.tickSize) || 0.01;
        }
      }
    }
  } catch (err: any) {
    console.warn('[Trades API] Failed to fetch symbol filters:', err.message);
  }

  // 2. Fetch current market price
  let currentPrice = 0;
  try {
    const priceRes = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/ticker/price?symbol=${symbol}`);
    if (priceRes.ok) {
      const priceData = await priceRes.json();
      currentPrice = parseFloat(priceData.price) || 0;
    }
  } catch (err: any) {
    console.warn('[Trades API] Failed to fetch ticker price:', err.message);
  }

  const clientOrderIdParam = clientOrderId ? `&newClientOrderId=${encodeURIComponent(clientOrderId.slice(0, 36))}` : "";

  // Helper local para despachar ordem com suporte a resync de relógio no erro -1021
  const dispatchOrder = async (isRetry = false): Promise<any> => {
    let queryString = "";
    const timestamp = await getSynchronizedTimestamp(baseUrl, isRetry);

    if (side === "BUY") {
      // 1. Verificar saldo Spot livre da moeda de cotação (ex: USDT, BRL, USDC, BTC) na Binance
      const { quote: quoteAsset } = splitSymbolPair(symbol);
      let freeQuote = -1;
      let lockedQuote = 0;
      try {
        const accQuery = `omitZeroBalances=true&timestamp=${timestamp}&recvWindow=60000`;
        const accSig = crypto.createHmac('sha256', apiSecret).update(accQuery).digest('hex');
        const accRes = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/account?${accQuery}&signature=${accSig}`, {
          headers: { 'X-MBX-APIKEY': apiKey },
        });
        if (accRes.ok) {
          const accData = await accRes.json();
          const qBal = accData.balances?.find((b: any) => b.asset === quoteAsset);
          if (qBal) {
            freeQuote = parseFloat(qBal.free) || 0;
            lockedQuote = parseFloat(qBal.locked) || 0;
          } else {
            freeQuote = 0;
            lockedQuote = 0;
          }
        } else {
          const errText = await accRes.text().catch(() => '');
          throw new Error(`Falha ao consultar saldo Spot na Binance (${accRes.status}): ${errText.slice(0, 120)}`);
        }
      } catch (e: any) {
        if (e?.message?.includes('Falha ao consultar saldo Spot')) throw e;
        throw new Error(`Falha ao verificar saldo livre na Binance antes da compra: ${e?.message || 'erro de rede'}`);
      }

      const desiredTotal = totalVal || (currentPrice > 0 ? quantity * currentPrice : 10.0);
      let finalSpend = Math.max(minNotional * 1.05, desiredTotal);

      // Se conseguimos ler o saldo Spot da Binance:
      if (freeQuote >= 0) {
        if (freeQuote < minNotional) {
          if (lockedQuote > 0 && freeQuote + lockedQuote >= minNotional) {
            throw new Error(
              `Saldo livre de ${quoteAsset} na Carteira Spot da Binance é de $${freeQuote.toFixed(2)} ($${lockedQuote.toFixed(2)} está travado em ordens abertas). Cancele ordens em aberto na Binance para liberar margem.`
            );
          }
          throw new Error(
            `Saldo livre na Carteira Spot da Binance é de apenas $${freeQuote.toFixed(2)} ${quoteAsset}, inferior ao mínimo para compra ($${minNotional.toFixed(2)} ${quoteAsset}). Se você possui USDT na Binance, certifique-se de transferi-los da Carteira de 'Fundos' (Funding) ou 'Earn/Ganhos' para a Carteira 'Spot'.`
          );
        }

        const maxSpendable = parseFloat((freeQuote * 0.98).toFixed(2));
        if (finalSpend > maxSpendable) {
          finalSpend = Math.min(finalSpend, maxSpendable);
        }

        if (finalSpend > freeQuote) {
          throw new Error(
            `Saldo insuficiente na Binance: a ordem requer $${finalSpend.toFixed(2)} ${quoteAsset}, mas seu saldo livre na Carteira Spot é de $${freeQuote.toFixed(2)} ${quoteAsset}.`
          );
        }
        if (finalSpend < minNotional) {
          throw new Error(
            `O valor disponível para esta ordem ($${finalSpend.toFixed(2)} ${quoteAsset}) é inferior ao lote mínimo exigido pela Binance ($${minNotional.toFixed(2)} ${quoteAsset}).`
          );
        }
      }

      const isLimit = orderType === 'LIMIT' || orderType === 'LIMIT_MAKER';
      if (isLimit) {
        const targetPrice = limitPrice && limitPrice > 0 ? limitPrice : currentPrice;
        const priceClean = formatTickDecimal(targetPrice, tickSize);
        const rawTargetQty = finalSpend / targetPrice;
        const qtyClean = formatStepDecimal(Math.max(minQty, rawTargetQty), stepSize);

        if (orderType === 'LIMIT_MAKER') {
          queryString = `symbol=${symbol}&side=BUY&type=LIMIT_MAKER&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
        } else {
          queryString = `symbol=${symbol}&side=BUY&type=LIMIT&timeInForce=GTC&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
        }
      } else if (quoteOrderQtyAllowed) {
        const quoteClean = finalSpend.toFixed(2);
        queryString = `symbol=${symbol}&side=BUY&type=MARKET&quoteOrderQty=${quoteClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
      } else {
        const refPrice = currentPrice > 0 ? currentPrice : (desiredTotal / quantity);
        const safeQty = Math.max(quantity, (minNotional * 1.05) / refPrice);
        const qtyClean = formatStepDecimal(Math.max(minQty, safeQty), stepSize);
        queryString = `symbol=${symbol}&side=BUY&type=MARKET&quantity=${qtyClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
      }
    } else {
      // For SELL: Verify available base asset balance on Binance
      const targetPrice = limitPrice && limitPrice > 0 ? limitPrice : currentPrice;
      const priceClean = formatTickDecimal(targetPrice, tickSize);

      const baseAsset = symbol.replace(/USDT$|BUSD$|USDC$/, "");
      try {
        const accQuery = `omitZeroBalances=true&timestamp=${timestamp}&recvWindow=60000`;
        const accSig = crypto.createHmac('sha256', apiSecret).update(accQuery).digest('hex');
        const accRes = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/account?${accQuery}&signature=${accSig}`, {
          headers: { 'X-MBX-APIKEY': apiKey },
        });
        if (accRes.ok) {
          const accData = await accRes.json();
          const assetBal = accData.balances?.find((b: any) => b.asset === baseAsset);
          const freeQty = assetBal ? parseFloat(assetBal.free) : 0;
          
          if (freeQty <= 0) {
            const err: any = new Error(`Você não possui saldo de ${baseAsset} na sua conta da Binance para vender no mercado Spot.`);
            err.code = "NO_BALANCE";
            throw err;
          }

          const maxSellableStr = formatStepDecimal(freeQty, stepSize);
          const maxSellable = parseFloat(maxSellableStr);

          // Se sellAll for solicitado ou se a quantidade for >= 80% do saldo, vende TODO o montante livre na Binance
          const isFullClose = Boolean(sellAll) || quantity >= maxSellable * 0.8;
          const qtyTarget = isFullClose ? maxSellable : Math.min(quantity, maxSellable);
          const qtyClean = formatStepDecimal(qtyTarget, stepSize);

          if (currentPrice > 0 && parseFloat(qtyClean) * currentPrice < minNotional) {
            const err: any = new Error(
              `O valor da sua posição de ${baseAsset} ($${(parseFloat(qtyClean) * currentPrice).toFixed(2)} USDT) é inferior ao mínimo exigido pela Binance ($${minNotional} USDT).`
            );
            err.code = "MIN_NOTIONAL_DUST";
            err.residualUsdt = parseFloat(qtyClean) * currentPrice;
            err.baseAsset = baseAsset;
            throw err;
          }

          if (orderType === 'LIMIT_MAKER') {
            queryString = `symbol=${symbol}&side=SELL&type=LIMIT_MAKER&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
          } else if (orderType === 'LIMIT') {
            queryString = `symbol=${symbol}&side=SELL&type=LIMIT&timeInForce=GTC&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
          } else {
            queryString = `symbol=${symbol}&side=SELL&type=MARKET&quantity=${qtyClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
          }
        }
      } catch (accErr: any) {
        if (accErr.code === "NO_BALANCE" || accErr.code === "MIN_NOTIONAL_DUST" || accErr.message.includes("inferior ao mínimo")) {
          throw accErr;
        }
        console.warn('[Trades API] Account balance check bypassed:', accErr.message);
      }

      if (!queryString) {
        const qtyClean = formatStepDecimal(quantity, stepSize);
        if (orderType === 'LIMIT_MAKER') {
          queryString = `symbol=${symbol}&side=SELL&type=LIMIT_MAKER&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
        } else if (orderType === 'LIMIT') {
          queryString = `symbol=${symbol}&side=SELL&type=LIMIT&timeInForce=GTC&quantity=${qtyClean}&price=${priceClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
        } else {
          queryString = `symbol=${symbol}&side=SELL&type=MARKET&quantity=${qtyClean}${clientOrderIdParam}&timestamp=${timestamp}&recvWindow=60000`;
        }
      }
    }

    const signature = crypto
      .createHmac('sha256', apiSecret)
      .update(queryString)
      .digest('hex');

    const url = `${baseUrl}/api/v3/order?${queryString}&signature=${signature}`;

    const response = await fetchBinanceWithBackoff(url, {
      method: 'POST',
      headers: {
        'X-MBX-APIKEY': apiKey,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      let errorMsg = errorText;
      let errCode: number | null = null;
      try {
        const errJson = JSON.parse(errorText);
        errCode = errJson.code;
        if (errJson.code === -2010) {
          errorMsg = "Saldo insuficiente na Carteira Spot da Binance. Na Binance, o saldo para robôs precisa estar na Carteira 'Spot' (Fiat e Spot). Se seus USDT estiverem na Carteira de 'Fundos' (Funding) ou no 'Simple Earn' (Ganhos), faça uma transferência interna gratuita para a Carteira 'Spot' na Binance.";
        } else if (errJson.code === -1013) {
          errorMsg = `Ordem rejeitada pela Binance: ${errJson.msg || 'Filtro NOTIONAL ou LOT_SIZE violado'}. O valor mínimo por ordem é $${minNotional} USDT.`;
        } else if (errJson.code === -1021) {
          lastTimeSync = 0; // Força re-sincronização imediata de relógio com a Binance
          errorMsg = "Descompasso temporal com o servidor da Binance (erro -1021: Timestamp outside recvWindow).";
        } else if (errJson.code === -5022) {
          errorMsg = "Ordem LIMIT_MAKER rejeitada (código -5022: Order would immediately match and take). A ordem cruzaria o livro como Taker; a proteção institucional Post-Only cancelou o envio para garantir zero taxa de Taker.";
        } else if (errJson.code === -2015) {
          errorMsg = "Chave API da Binance inválida, IP não autorizado ou permissão 'Enable Spot & Margin Trading' desativada na Binance. Verifique a lista de IPs confiáveis no Gerenciamento de API da Binance.";
        } else {
          errorMsg = errJson.msg || errorText;
        }
      } catch {}

      // Se for erro -1021 (clock drift) e ainda não tiver feito retry, re-sincroniza com force=true e retenta imediatamente 1 vez
      if (errCode === -1021 && !isRetry) {
        console.warn('[Trades API] Detectado erro -1021 da Binance. Re-sincronizando relógio e retentando ordem imediatamente...');
        await getSynchronizedTimestamp(baseUrl, true);
        return await dispatchOrder(true);
      }

      throw new Error(`Erro na API da Binance: ${errorMsg}`);
    }

    return await response.json();
  };

  return await dispatchOrder(false);
}

// GET /api/trades - Get all trades (com suporte a filtro por modo e símbolo ou consulta de status de ordem)
