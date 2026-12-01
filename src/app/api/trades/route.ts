import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getBinanceCredentials } from '@/lib/binance-session';
import { getOkxCredentials } from '@/lib/okx/okx-session';
import { executeOkxOrder, getOkxOrderStatus, cancelOkxOrder } from '@/lib/okx/okx-client';
import { guardApiRequest } from '@/lib/auth/request-guard';
import crypto from 'crypto';
import { memoryCache } from '@/lib/cache/memory-cache';
import { formatStepExact, formatTickExact } from '@/lib/format-step';
import { KNOWN_QUOTE_ASSETS, splitSymbolPair } from '@/lib/binance-spot-sync';

// Limites de segurança para ordens em dinheiro real (em USDT). Configuráveis por variável de ambiente.
import { MAX_ORDER_USD, MAX_DAILY_BUY_USD, getSynchronizedTimestamp, fetchReferencePrice, fetchBinanceWithBackoff, executeBinanceOrder } from "./trades-binance-exec";
export * from "./trades-binance-exec";
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    // Consulta de status de ordem pontual (Binance Spot ou OKX V5)
    if (action === 'orderStatus') {
      const orderSymbol = (searchParams.get('symbol') || '').trim().toUpperCase();
      const targetOrderId = (searchParams.get('orderId') || '').trim();
      const explicitExch = (searchParams.get('exchange') || '').trim().toLowerCase();
      if (!/^[A-Z0-9]{4,20}$/.test(orderSymbol) || !/^[A-Za-z0-9_-]{1,64}$/.test(targetOrderId)) {
        return NextResponse.json(
          { success: false, error: 'Parâmetros "symbol" e "orderId" inválidos para consulta de status.' },
          { status: 400 }
        );
      }

      const okxCreds = getOkxCredentials(request);
      const { apiKey, apiSecret, testnet } = getBinanceCredentials(request);
      const targetExchange =
        explicitExch === 'okx' || explicitExch === 'binance'
          ? explicitExch
          : okxCreds.apiKey && !apiKey
            ? 'okx'
            : 'binance';

      if (targetExchange === 'okx') {
        if (!okxCreds.apiKey || !okxCreds.apiSecret || !okxCreds.passphrase) {
          return NextResponse.json(
            { success: false, error: 'Credenciais da OKX não configuradas para consulta de ordem.' },
            { status: 401 }
          );
        }
        try {
          const data = await getOkxOrderStatus(orderSymbol, targetOrderId, okxCreds);
          return NextResponse.json({ success: true, data });
        } catch (err: any) {
          return NextResponse.json(
            { success: false, error: err.message || 'Erro ao consultar ordem na OKX' },
            { status: 400 }
          );
        }
      }

      if (!/^\d+$/.test(targetOrderId)) {
        return NextResponse.json(
          { success: false, error: 'orderId numérico inválido para consulta na Binance.' },
          { status: 400 }
        );
      }
      if (!apiKey || !apiSecret) {
        return NextResponse.json(
          { success: false, error: 'Credenciais da Binance não configuradas para consulta de ordem.' },
          { status: 401 }
        );
      }
      const baseUrl = testnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
      const timestamp = await getSynchronizedTimestamp(baseUrl);
      const query = new URLSearchParams({
        symbol: orderSymbol,
        orderId: targetOrderId,
        timestamp: String(timestamp),
        recvWindow: '60000',
      }).toString();
      const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');

      const res = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/order?${query}&signature=${signature}`, {
        headers: { 'X-MBX-APIKEY': apiKey },
      });
      const data = await res.json();
      if (!res.ok) {
        return NextResponse.json(
          { success: false, error: data.msg || 'Erro ao consultar status da ordem' },
          { status: 400 }
        );
      }
      return NextResponse.json({
        success: true,
        data: {
          orderId: data.orderId,
          symbol: data.symbol,
          status: data.status,
          executedQty: parseFloat(data.executedQty || '0'),
          origQty: parseFloat(data.origQty || '0'),
          price: parseFloat(data.price || '0'),
        },
      });
    }

    const limit = parseInt(searchParams.get('limit') || '50');
    const symbol = searchParams.get('symbol');
    const mode = searchParams.get('mode'); // 'paper' | 'live'

    const cacheKey = `trades:${mode || 'all'}:${symbol || 'all'}:${limit}`;
    const { data: trades, isHit, durationMs } = await memoryCache.getOrFetch(
      cacheKey,
      async () => {
        const where: any = {};
        if (symbol) where.symbol = symbol;
        if (mode && (mode === 'paper' || mode === 'live')) where.mode = mode;

        return await db.trade.findMany({
          where: Object.keys(where).length > 0 ? where : undefined,
          orderBy: { timestamp: 'desc' },
          take: limit,
        });
      },
      1500
    );

    return NextResponse.json(
      {
        success: true,
        data: trades,
      },
      {
        headers: {
          'Server-Timing': `cache;desc="${isHit ? 'HIT' : 'MISS'}", total;dur=${durationMs}`,
        },
      }
    );
  } catch (error: any) {
    console.error('[Trades API] GET error:', error.message);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// POST /api/trades - Create a new trade and update balance in a transaction
export async function POST(request: NextRequest) {
  const blocked = guardApiRequest(request, { rateLimit: { limit: 120, windowMs: 60_000, scope: 'trades-post' } });
  if (blocked) return blocked;

  try {

    const body = await request.json();
    const { symbol, side, price, quantity, total, strategy, mode, pnl } = body;

    if (!symbol || !side || !price || !quantity) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }

    // 2. Input Sanitization and Validation
    let priceVal = parseFloat(price);
    let qtyVal = parseFloat(quantity);
    let totalVal = parseFloat(total) || priceVal * qtyVal;
    const pnlVal = parseFloat(pnl) || 0;

    if (isNaN(priceVal) || priceVal <= 0 || isNaN(qtyVal) || qtyVal <= 0 || isNaN(totalVal) || totalVal <= 0 || isNaN(pnlVal)) {
      return NextResponse.json(
        { success: false, error: 'Invalid numeric input values for price, quantity, total or pnl' },
        { status: 400 }
      );
    }

    const normalizedSide = String(side).trim().toUpperCase();
    if (normalizedSide !== "BUY" && normalizedSide !== "SELL") {
      return NextResponse.json(
        { success: false, error: 'Invalid trade side: expected BUY or SELL' },
        { status: 400 }
      );
    }
    const sideClean = normalizedSide;
    const symbolClean = symbol.replace(/[^A-Z0-9]/gi, "").toUpperCase();

    const hasKnownQuote = KNOWN_QUOTE_ASSETS.some(
      (q) => symbolClean.endsWith(q) && symbolClean.length > q.length
    );
    if (!symbolClean || symbolClean.length < 4 || !hasKnownQuote) {
      return NextResponse.json(
        {
          success: false,
          error: `Símbolo de negociação inválido: "${symbolClean}". Apenas pares oficiais (ex.: BTCUSDT, ETHUSDT) são aceitos.`,
          code: "INVALID_SYMBOL",
        },
        { status: 400 }
      );
    }

    const strategyClean = (strategy || "Manual").replace(/[<>]/g, "");
    const modeClean = mode === "live" ? "live" : "paper";

    // Verificação de Slippage: No modo LIVE é estrita (0.75% padrão); no modo PAPER é flexível (25% padrão) ou configurada
    const refPrice = await fetchReferencePrice(symbolClean, false);
    if (refPrice !== null) {
      const calculatedSlippage = Math.abs(priceVal - refPrice) / refPrice;
      const defaultTolerance = modeClean === 'live' ? 0.0075 : 0.25;
      const maxSlippageTolerance = typeof body.slippageTolerance === 'number'
        ? body.slippageTolerance / 100
        : typeof body.riskParams?.slippageTolerancePercent === 'number'
        ? body.riskParams.slippageTolerancePercent / 100
        : defaultTolerance;

      if (calculatedSlippage > maxSlippageTolerance) {
        return NextResponse.json(
          {
            success: false,
            error: `Slippage excessivo detectado (${(calculatedSlippage * 100).toFixed(2)}%). Limite máximo de tolerância é ${(maxSlippageTolerance * 100).toFixed(2)}%. Preço da ordem: $${priceVal}, Preço atual da Binance: $${refPrice}. Ordem rejeitada por governança de risco.`,
            code: 'SLIPPAGE_EXCEEDED',
          },
          { status: 400 }
        );
      }
    }

    let binanceOrderResult: any = null;

    // If live mode, run trade order on selected exchange (Binance or OKX) first
    if (modeClean === "live") {
      const { apiKey: binanceApiKey, apiSecret: binanceApiSecret, testnet: isTestnet } = getBinanceCredentials(request);
      const okxCreds = getOkxCredentials(request);
      const explicitExch = String(body.exchange || request.nextUrl.searchParams.get('exchange') || '').toLowerCase();
      const targetExchange =
        explicitExch === 'okx' || explicitExch === 'binance'
          ? explicitExch
          : okxCreds.apiKey && !binanceApiKey
            ? 'okx'
            : 'binance';

      const isSimulatedEnv = targetExchange === 'okx' ? okxCreds.simulated : isTestnet;

      // Trava de risco só vale para dinheiro real (testnet/demo é fictícia).
      // Usa o maior entre o total informado, preço × quantidade e o preço atual do servidor × quantidade.
      if (!isSimulatedEnv) {
        // Falha fechada: sem preço de referência do servidor, a ordem não passa pela trava.
        if (refPrice === null) {
          return NextResponse.json(
            {
              success: false,
              error: 'Não foi possível obter o preço atual de referência para validar os limites. Tente novamente.',
              code: 'PRICE_UNAVAILABLE',
            },
            { status: 503 }
          );
        }
        const notional = Math.max(totalVal, priceVal * qtyVal, refPrice * qtyVal);

        if (notional > MAX_ORDER_USD) {
          return NextResponse.json(
            {
              success: false,
              error: `Ordem de ${notional.toFixed(2)} USDT excede o limite por ordem de ${MAX_ORDER_USD} USDT.`,
              code: 'ORDER_LIMIT_EXCEEDED',
            },
            { status: 400 }
          );
        }

        if (sideClean === 'BUY') {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          const spent = await db.trade.aggregate({
            _sum: { total: true },
            where: { mode: 'live', side: 'BUY', timestamp: { gte: startOfDay } },
          });
          const spentToday = spent._sum.total || 0;
          if (spentToday + notional > MAX_DAILY_BUY_USD) {
            return NextResponse.json(
              {
                success: false,
                error: `Limite diário de compras (${MAX_DAILY_BUY_USD} USDT) seria excedido. Já usado hoje: ${spentToday.toFixed(2)} USDT.`,
                code: 'DAILY_LIMIT_EXCEEDED',
              },
              { status: 400 }
            );
          }
        }
      }

      try {
        const requestedOrderType = body.orderType === 'LIMIT_MAKER' || body.orderType === 'LIMIT' ? body.orderType : 'MARKET';
        const requestedLimitPrice = typeof body.limitPrice === 'number' && body.limitPrice > 0 ? body.limitPrice : priceVal;

        const clientOrderId = body.executionId || body.id || (body.botId ? `${body.botId}_${Date.now()}` : undefined);

        if (targetExchange === 'okx') {
          if (!okxCreds.apiKey || !okxCreds.apiSecret || !okxCreds.passphrase) {
            return NextResponse.json(
              {
                success: false,
                error: 'Credenciais da OKX não configuradas. Conecte sua conta da OKX em Conexão & Risco.',
                code: 'OKX_CREDENTIALS_MISSING',
              },
              { status: 400 }
            );
          }
          const okxResult = await executeOkxOrder(okxCreds, {
            symbol: symbolClean,
            side: sideClean as 'BUY' | 'SELL',
            quantity: qtyVal,
            price: requestedLimitPrice,
            orderType: requestedOrderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
            totalVal,
            clientOrderId: clientOrderId?.slice(0, 32),
            sellAll: Boolean(body.sellAll),
          });

          binanceOrderResult = {
            orderId: okxResult.orderId,
            clientOrderId: okxResult.clientOrderId,
            status: okxResult.status || 'FILLED',
            symbol: symbolClean,
            executedQty: String(okxResult.executedQty > 0 ? okxResult.executedQty : qtyVal),
            cummulativeQuoteQty: String(okxResult.cummulativeQuoteQty > 0 ? okxResult.cummulativeQuoteQty : totalVal),
          };
        } else {
          binanceOrderResult = await executeBinanceOrder(
            symbolClean,
            sideClean,
            qtyVal,
            binanceApiKey || '',
            binanceApiSecret || '',
            isTestnet,
            totalVal,
            Boolean(body.sellAll),
            requestedOrderType,
            requestedLimitPrice,
            clientOrderId
          );
        }
        // Extract real quantity and executed price if available
        if (binanceOrderResult) {
          const executedQty = parseFloat(binanceOrderResult.executedQty);
          const cummulativeQuoteQty = parseFloat(binanceOrderResult.cummulativeQuoteQty);
          if (!isNaN(executedQty) && executedQty > 0) {
            qtyVal = executedQty;
          }
          if (!isNaN(cummulativeQuoteQty) && cummulativeQuoteQty > 0) {
            totalVal = cummulativeQuoteQty;
            priceVal = qtyVal > 0 ? cummulativeQuoteQty / qtyVal : priceVal;
          } else if (requestedLimitPrice > 0) {
            priceVal = requestedLimitPrice;
            totalVal = parseFloat((qtyVal * priceVal).toFixed(2));
          }
        }
      } catch (err: any) {
        console.error('[Trades API] Live trade execution failed:', err.message);
        return NextResponse.json(
          {
            success: false,
            error: err.message,
            code: err.code || 'BINANCE_EXEC_ERROR',
            residualUsdt: err.residualUsdt,
            baseAsset: err.baseAsset,
          },
          { status: 400 }
        );
      }
    }

    // Use Prisma transaction to ensure atomic updates
    const result = await db.$transaction(async (tx) => {
      // 1. Create the trade
      const trade = await tx.trade.create({
        data: {
          id: body.executionId || body.id || undefined,
          symbol: symbolClean,
          side: sideClean,
          price: priceVal,
          quantity: qtyVal,
          total: totalVal,
          strategy: strategyClean,
          mode: modeClean,
          pnl: pnlVal,
        },
      });

      // 2. Fetch current account balance
      let account = await tx.account.findFirst();
      if (!account) {
        account = await tx.account.create({
          data: {
            id: "user-account",
            userId: "binance_live_user",
            cashBalance: 10000.0,
            assetQuantity: 0.0,
            symbol: symbol,
          },
        });
      }

      // 3. Compute new balances
      let newCash = account.cashBalance;
      let newAssetQty = account.assetQuantity;

      if (sideClean === "BUY") {
        newCash -= totalVal;
        newAssetQty += qtyVal;
      } else if (sideClean === "SELL") {
        newCash += totalVal;
        newAssetQty -= qtyVal;
      }

      // Ensure no negative values
      newCash = Math.max(0, newCash);
      newAssetQty = Math.max(0, newAssetQty);

      // 4. Save updated balance
      const updatedAccount = await tx.account.update({
        where: { id: account.id },
        data: {
          cashBalance: newCash,
          assetQuantity: newAssetQty,
          symbol: symbolClean,
        },
      });

      return { trade, account: updatedAccount };
    });

    // Send notifications to Socket.IO in the background
    try {
      const { io } = await import('socket.io-client');
      const socket = io('http://localhost:3002', {
        transports: ['websocket'],
        reconnection: false,
        timeout: 2000,
      });

      socket.on('connect', () => {
        socket.emit('trade-executed', result.trade);
        socket.emit('balance-update', {
          cashBalance: result.account.cashBalance,
          assetQuantity: result.account.assetQuantity,
          symbol: result.account.symbol,
        });
        
        // Emit telemetry event
        socket.emit('telemetry:event', {
          type: 'trade',
          timestamp: new Date().toISOString(),
          payload: {
            tradeId: result.trade.id,
            symbol: result.trade.symbol,
            side: result.trade.side,
            price: result.trade.price,
            quantity: result.trade.quantity,
            total: result.trade.total,
            cashBalance: result.account.cashBalance,
            assetQuantity: result.account.assetQuantity,
          },
        });
        
        socket.disconnect();
      });

      socket.on('connect_error', () => {
        socket.close();
      });
    } catch (ioErr: any) {
      console.warn('[Trades API] Failed to emit Socket.IO notification:', ioErr.message);
    }

    const auditTrade = {
      ...result.trade,
      executionId: body.executionId || result.trade.id,
      algorithmVersion: body.algorithmVersion || "v2.5.0-institutional",
      marketSnapshot: body.marketSnapshot,
      riskParams: body.riskParams,
      slippagePercent: body.slippagePercent,
    };

    memoryCache.invalidate('trades:*');
    memoryCache.invalidate('account:*');

    return NextResponse.json({
      success: true,
      data: auditTrade,
      binanceOrder: binanceOrderResult || undefined,
      // No modo LIVE, o saldo autoritativo vem de /api/account?mode=live&exchange=... e não do db.account local.
      account:
        modeClean === 'live'
          ? undefined
          : {
              cashBalance: result.account.cashBalance,
              assetQuantity: result.account.assetQuantity,
              symbol: result.account.symbol,
              positions: [{
                symbol: result.account.symbol,
                quantity: result.account.assetQuantity,
                marketValue: result.account.assetQuantity * priceVal,
              }],
              totalValue: result.account.cashBalance + (result.account.assetQuantity * priceVal),
              source: 'paper',
            },
    });
  } catch (error: any) {
    console.error('[Trades API] POST error:', error.message);
    const isClientError = error.code === "MIN_NOTIONAL_DUST" || error.code === "NO_BALANCE" || error.code === "INVALID_SYMBOL";
    return NextResponse.json(
      {
        success: false,
        error: error.message,
        code: error.code || "INTERNAL_ERROR",
        residualUsdt: error.residualUsdt,
      },
      { status: isClientError ? 400 : 500 }
    );
  }
}

// DELETE /api/trades - Clear trades and reset balance (supports ?mode=paper, ?mode=live or all)
// OR ?action=cancelOrder&symbol=BTCUSDT&orderId=123 to cancel open Binance orders
export async function DELETE(request: NextRequest) {
  const blocked = guardApiRequest(request, { rateLimit: { limit: 30, windowMs: 60_000, scope: 'trades-delete' } });
  if (blocked) return blocked;

  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    // Suporte a cancelamento pontual de ordem aberta (Binance Spot ou OKX V5)
    if (action === 'cancelOrder') {
      const orderSymbol = (searchParams.get('symbol') || '').trim().toUpperCase();
      const targetOrderId = (searchParams.get('orderId') || '').trim();
      const explicitExch = (searchParams.get('exchange') || '').trim().toLowerCase();
      if (!/^[A-Z0-9]{4,20}$/.test(orderSymbol) || !/^[A-Za-z0-9_-]{1,64}$/.test(targetOrderId)) {
        return NextResponse.json(
          { success: false, error: 'Parâmetros "symbol" e "orderId" inválidos para cancelamento de ordem.' },
          { status: 400 }
        );
      }

      const okxCreds = getOkxCredentials(request);
      const { apiKey, apiSecret, testnet } = getBinanceCredentials(request);
      const targetExchange =
        explicitExch === 'okx' || explicitExch === 'binance'
          ? explicitExch
          : okxCreds.apiKey && !apiKey
            ? 'okx'
            : 'binance';

      if (targetExchange === 'okx') {
        if (!okxCreds.apiKey || !okxCreds.apiSecret || !okxCreds.passphrase) {
          return NextResponse.json(
            { success: false, error: 'Credenciais da OKX não configuradas para cancelar ordem.' },
            { status: 401 }
          );
        }
        try {
          const cancelData = await cancelOkxOrder(orderSymbol, targetOrderId, okxCreds);
          return NextResponse.json({ success: true, data: cancelData });
        } catch (err: any) {
          return NextResponse.json(
            { success: false, error: err.message || 'Erro ao cancelar ordem na OKX' },
            { status: 400 }
          );
        }
      }

      if (!/^\d+$/.test(targetOrderId)) {
        return NextResponse.json(
          { success: false, error: 'orderId numérico inválido para cancelamento na Binance.' },
          { status: 400 }
        );
      }
      const baseUrl = testnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
      const timestamp = await getSynchronizedTimestamp(baseUrl);
      const query = new URLSearchParams({
        symbol: orderSymbol,
        orderId: targetOrderId,
        timestamp: String(timestamp),
        recvWindow: '60000',
      }).toString();
      const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');

      const cancelRes = await fetchBinanceWithBackoff(`${baseUrl}/api/v3/order?${query}&signature=${signature}`, {
        method: 'DELETE',
        headers: { 'X-MBX-APIKEY': apiKey },
      });
      const cancelData = await cancelRes.json();
      if (!cancelRes.ok) {
        return NextResponse.json(
          { success: false, error: cancelData.msg || 'Erro ao cancelar ordem na Binance' },
          { status: 400 }
        );
      }
      return NextResponse.json({ success: true, data: cancelData });
    }

    const mode = searchParams.get('mode'); // 'paper' | 'live' | undefined ('all')

    const whereClause: any = {};
    if (mode === 'paper' || mode === 'live') {
      whereClause.mode = mode;
    }

    const updatedAccount = await db.$transaction(async (tx) => {
      // 1. Deleta trades de acordo com o modo solicitado
      await tx.trade.deleteMany({
        where: Object.keys(whereClause).length > 0 ? whereClause : undefined,
      });

      // 2. Se a limpeza foi do modo simulado (paper) ou geral (all), reseta o saldo virtual da Account
      if (!mode || mode === 'paper' || mode === 'all') {
        return await tx.account.upsert({
          where: { id: "user-account" },
          update: {
            cashBalance: 10000.0,
            assetQuantity: 0.0,
          },
          create: {
            id: "user-account",
            userId: "binance_live_user",
            cashBalance: 10000.0,
            assetQuantity: 0.0,
          },
        });
      }

      // Se foi apenas live, mantém o registro de Account
      return await tx.account.findFirst();
    });

    try {
      const { io } = await import('socket.io-client');
      const socket = io('http://localhost:3002', {
        transports: ['websocket'],
        reconnection: false,
        timeout: 2000,
      });
      socket.on('connect', () => {
        if (updatedAccount) {
          socket.emit('balance-update', {
            cashBalance: updatedAccount.cashBalance,
            assetQuantity: updatedAccount.assetQuantity,
            symbol: updatedAccount.symbol,
          });
        }
        socket.emit('telemetry:event', {
          type: 'trades-cleared',
          timestamp: new Date().toISOString(),
          payload: { mode: mode || 'all' },
        });
        socket.disconnect();
      });
      socket.on('connect_error', () => {
        socket.close();
      });
    } catch {}

    memoryCache.invalidate('trades:*');
    memoryCache.invalidate('account:*');

    return NextResponse.json({
      success: true,
      message: mode === 'paper' 
        ? 'Dados do modo simulado limpos com sucesso'
        : mode === 'live'
        ? 'Histórico do modo real limpo com sucesso'
        : 'Todos os trades limpos e saldo redefinido',
      data: updatedAccount,
    });
  } catch (error: any) {
    console.error('[Trades API] DELETE error:', error.message);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
