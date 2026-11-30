import type { OkxCredentials } from "./okx-session";
import {
  requestOkxApi,
  toOkxInstrument,
  fromOkxInstrument,
  formatOkxStep,
  getOkxInstrumentFilters,
  fetchOkxAccountConfig,
} from "./okx-client";

export interface OkxOrderInput {
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  price?: number;
  orderType?: "MARKET" | "LIMIT" | "market" | "limit";
  totalVal?: number;
  clientOrderId?: string;
  sellAll?: boolean;
}

/**
 * Consulta status e quantidade executada de uma ordem Spot na OKX (GET /api/v5/trade/order)
 */
export async function getOkxOrderStatus(symbol: string, orderId: string, creds: OkxCredentials) {
  const instId = toOkxInstrument(symbol);
  const requestPath = `/api/v5/trade/order?instId=${encodeURIComponent(instId)}&ordId=${encodeURIComponent(orderId)}`;
  const res = await requestOkxApi("GET", requestPath, "", creds);

  if (res.status < 200 || res.status >= 300 || String(res.json?.code) !== "0") {
    throw new Error(res.json?.msg || `Erro ao consultar status da ordem na OKX (${res.status})`);
  }

  const order = res.json?.data?.[0];
  if (!order) {
    throw new Error("Ordem não encontrada na OKX.");
  }

  const state = String(order.state || "").toLowerCase();
  const mappedStatus =
    state === "filled"
      ? "FILLED"
      : state === "partially_filled"
        ? "PARTIALLY_FILLED"
        : state === "canceled" || state === "mmp_canceled"
          ? "CANCELED"
          : "NEW";

  return {
    orderId: String(order.ordId || orderId),
    symbol: fromOkxInstrument(order.instId || instId),
    status: mappedStatus,
    executedQty: parseFloat(order.accFillSz || "0") || 0,
    origQty: parseFloat(order.sz || "0") || 0,
    price: parseFloat(order.avgPx || order.px || "0") || 0,
    rawState: state,
  };
}

/**
 * Cancela uma ordem aberta na OKX (POST /api/v5/trade/cancel-order)
 */
export async function cancelOkxOrder(symbol: string, orderId: string, creds: OkxCredentials) {
  const instId = toOkxInstrument(symbol);
  const requestPath = "/api/v5/trade/cancel-order";
  const bodyStr = JSON.stringify({ instId, ordId: orderId });
  const res = await requestOkxApi("POST", requestPath, bodyStr, creds);

  const item = res.json?.data?.[0];
  if (res.status < 200 || res.status >= 300 || String(res.json?.code) !== "0" || (item?.sCode && item.sCode !== "0")) {
    throw new Error(item?.sMsg || res.json?.msg || `Erro ao cancelar ordem na OKX (${res.status})`);
  }

  return item || res.json;
}

/**
 * Executa uma ordem Spot a mercado ou a limite na OKX (POST /api/v5/trade/order)
 */
export async function executeOkxOrder(
  symbolOrCreds: string | OkxCredentials,
  sideOrInput: "BUY" | "SELL" | OkxOrderInput,
  quantity?: number,
  creds?: OkxCredentials,
  price?: number,
  orderType: "MARKET" | "LIMIT" = "MARKET",
  totalVal?: number,
  clientOrderId?: string,
  sellAll?: boolean
) {
  let resolvedSymbol: string;
  let resolvedSide: "BUY" | "SELL";
  let resolvedQty: number;
  let resolvedCreds: OkxCredentials;
  let resolvedPrice: number | undefined;
  let resolvedOrdType: "MARKET" | "LIMIT";
  let resolvedTotalVal: number | undefined;
  let resolvedClientOrderId: string | undefined;
  let resolvedSellAll: boolean;

  if (typeof symbolOrCreds === "object" && typeof sideOrInput === "object") {
    resolvedCreds = symbolOrCreds;
    resolvedSymbol = sideOrInput.symbol;
    resolvedSide = sideOrInput.side;
    resolvedQty = sideOrInput.quantity;
    resolvedPrice = sideOrInput.price;
    resolvedOrdType = (sideOrInput.orderType || "MARKET").toUpperCase() as "MARKET" | "LIMIT";
    resolvedTotalVal = sideOrInput.totalVal;
    resolvedClientOrderId = sideOrInput.clientOrderId;
    resolvedSellAll = Boolean(sideOrInput.sellAll);
  } else {
    resolvedSymbol = String(symbolOrCreds);
    resolvedSide = sideOrInput as "BUY" | "SELL";
    resolvedQty = Number(quantity || 0);
    resolvedCreds = creds!;
    resolvedPrice = price;
    resolvedOrdType = orderType;
    resolvedTotalVal = totalVal;
    resolvedClientOrderId = clientOrderId;
    resolvedSellAll = Boolean(sellAll);
  }

  const requestPath = "/api/v5/trade/order";
  const instId = toOkxInstrument(resolvedSymbol);
  const baseCcy = instId.split("-")[0];
  const normalizedSide = resolvedSide.toLowerCase() as "buy" | "sell";
  const normalizedOrdType = resolvedOrdType.toLowerCase() as "market" | "limit";

  const filters = await getOkxInstrumentFilters(instId);

  const clOrdId = (resolvedClientOrderId || `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`)
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 32);

  let szStr = formatOkxStep(resolvedQty, filters.lotSz, "floor");

  // Na venda na OKX Spot, a taxa da compra anterior foi descontada na moeda base; consulta saldo livre real.
  if (normalizedSide === "sell") {
    try {
      const balRes = await requestOkxApi(
        "GET",
        `/api/v5/account/balance?ccy=${encodeURIComponent(baseCcy)}`,
        "",
        resolvedCreds
      );
      const balDetails = balRes.json?.data?.[0]?.details;
      if (balRes.status >= 200 && balRes.status < 300 && String(balRes.json?.code) === "0" && Array.isArray(balDetails)) {
        const assetDetail = balDetails.find((d: any) => String(d.ccy || "").toUpperCase() === baseCcy);
        const availBal = assetDetail ? parseFloat(assetDetail.availBal || assetDetail.availEq || "0") || 0 : 0;

        if (availBal <= 0) {
          const err: any = new Error(`Você não possui saldo de ${baseCcy} na sua conta Trading da OKX para vender no Spot.`);
          err.code = "NO_BALANCE";
          throw err;
        }

        const targetQty = resolvedSellAll || resolvedQty >= availBal * 0.85 ? availBal : Math.min(resolvedQty, availBal);
        szStr = formatOkxStep(targetQty, filters.lotSz, "floor");
        const finalSellQty = parseFloat(szStr);
        const minSzNum = parseFloat(filters.minSz) || 0;
        const estUsd = resolvedPrice && resolvedPrice > 0 ? finalSellQty * resolvedPrice : (resolvedTotalVal || 0);

        if (finalSellQty <= 0 || finalSellQty < minSzNum || (estUsd > 0 && estUsd < 1.0)) {
          const err: any = new Error(
            `Quantidade de ${baseCcy} (${szStr}) é inferior ao mínimo exigido pela OKX (minSz: ${filters.minSz}).`
          );
          err.code = "MIN_NOTIONAL_DUST";
          err.residualUsdt = estUsd;
          err.baseAsset = baseCcy;
          throw err;
        }
      }
    } catch (balErr: any) {
      if (balErr?.code === "NO_BALANCE" || balErr?.code === "MIN_NOTIONAL_DUST") {
        throw balErr;
      }
      // Prossegue com szStr sanitizado caso a consulta pontual de saldo oscile
    }
  }

  const buildOrderPayload = (tdMode: "cash" | "cross") => {
    const payload: Record<string, any> = {
      instId,
      tdMode,
      side: normalizedSide,
      ordType: normalizedOrdType,
      clOrdId,
    };

    if (tdMode === "cross") {
      payload.ccy = instId.split("-")[1] || "USDC";
    }

    if (normalizedOrdType === "market") {
      if (normalizedSide === "buy") {
        // Na OKX, ordens a mercado de compra Spot usam tgtCcy para comprar por montante nocional na moeda de cotação (USDC)
        if (resolvedTotalVal && resolvedTotalVal > 0) {
          payload.tgtCcy = "quote_ccy";
          payload.sz = resolvedTotalVal.toFixed(2);
        } else {
          payload.tgtCcy = "base_ccy";
          payload.sz = szStr;
        }
      } else {
        payload.sz = szStr;
      }
    } else {
      if (!resolvedPrice || resolvedPrice <= 0) {
        throw new Error("Preço limite obrigatório para ordens LIMIT na OKX.");
      }
      payload.px = formatOkxStep(resolvedPrice, filters.tickSz, "round");
      payload.sz = szStr;
    }

    return payload;
  };

  let bodyStr = JSON.stringify(buildOrderPayload("cash"));
  let res = await requestOkxApi("POST", requestPath, bodyStr, resolvedCreds);
  let json = res.json || {};
  let orderData = json.data?.[0] || {};

  const firstAttemptCode = String(orderData.sCode || json.code || "");
  const firstAttemptMsg = String(orderData.sMsg || json.msg || "");
  const firstAttemptRejected =
    res.status < 200 ||
    res.status >= 300 ||
    (json.code !== "0" && json.code !== 0) ||
    (orderData.sCode && String(orderData.sCode) !== "0");

  if (firstAttemptRejected) {
    console.warn(
      `[OKX Order] Tentativa tdMode=cash rejeitada em ${instId} (${normalizedSide}): sCode=${firstAttemptCode} sMsg="${firstAttemptMsg}"`
    );
  }

  // Fallback automático caso a conta OKX esteja em modo Single/Multi-currency Margin (51010)
  // ou a chave permita apenas margem cruzada/Spot específico (50124)
  if (firstAttemptRejected && (firstAttemptCode === "51010" || firstAttemptCode === "50124")) {
    const crossPayload = buildOrderPayload("cross");
    crossPayload.clOrdId = `${clOrdId.slice(0, 30)}x`;
    bodyStr = JSON.stringify(crossPayload);
    res = await requestOkxApi("POST", requestPath, bodyStr, resolvedCreds);
    json = res.json || {};
    orderData = json.data?.[0] || {};
  }

  const finalCode = String(orderData.sCode || json.code || res.status || "");
  const isOrderRejected =
    res.status < 200 ||
    res.status >= 300 ||
    (json.code !== "0" && json.code !== 0) ||
    (orderData.sCode && String(orderData.sCode) !== "0");

  if (isOrderRejected) {
    if (firstAttemptCode === "51010" && finalCode === "50124") {
      throw new Error(
        `Conta OKX recusou modo cash (${firstAttemptCode}: ${firstAttemptMsg}) e a chave não tem permissão de margem cross (${finalCode}). Verifique o modo da conta na OKX (Trading -> Configurações -> Modo de conta).`
      );
    }
    if (finalCode === "50124") {
      const cfg = await fetchOkxAccountConfig(resolvedCreds);
      const perm = cfg?.perm || "";
      const acctLv = cfg?.acctLv || "desconhecido";
      if (perm && !perm.toLowerCase().includes("trade")) {
        throw new Error(
          `Chave API da OKX sem permissão de negociação (perm: ${perm}, código 50124). Acesse OKX → Perfil → API → Editar na sua chave e marque a permissão 'Negociar (Trade)'.`
        );
      }
      if (perm) {
        throw new Error(
          `A OKX recusou a ordem no par ${instId} com código 50124 (perm: ${perm}, conta nível ${acctLv}, detalhe: ${orderData.sMsg || json.msg || firstAttemptMsg || "sem detalhe"}). Se 'Spot' e '${baseCcy}' já estão liberados na chave, esse par pode estar restrito via API na sua conta/região ou exigir modo de conta nível 2 (Single-currency margin).`
        );
      }
      throw new Error(
        "Ordem rejeitada pela OKX (código 50124): esta chave API não possui permissão de negociação no mercado Spot. Acesse OKX → Perfil → API → Editar e habilite 'Trade' + mercado 'Spot' (e verifique se Real vs Demo coincidem)."
      );
    }
    const errorMsg = orderData.sMsg || json.msg || `Erro HTTP ${res.status}`;
    const errCode = orderData.sCode || json.code || res.status;
    throw new Error(`Ordem rejeitada pela OKX: ${errorMsg} (código ${errCode})`);
  }

  let executedQty = normalizedSide === "sell" ? parseFloat(szStr) || resolvedQty : resolvedQty;
  let cummulativeQuoteQty = resolvedTotalVal || 0;

  if (orderData.ordId && normalizedOrdType === "market") {
    try {
      const fillInfo = await getOkxOrderStatus(resolvedSymbol, String(orderData.ordId), resolvedCreds);
      if (fillInfo.executedQty > 0) {
        executedQty = fillInfo.executedQty;
        if (fillInfo.price > 0) {
          cummulativeQuoteQty = parseFloat((fillInfo.executedQty * fillInfo.price).toFixed(4));
        }
      }
    } catch {
      // Mantém estimativa informada se consulta pós-execução ainda estiver propagando
    }
  }

  return {
    orderId: orderData.ordId,
    clientOrderId: orderData.clOrdId,
    status: String(orderData.sCode) === "0" ? "FILLED" : "NEW",
    executedQty,
    cummulativeQuoteQty,
    symbol: resolvedSymbol,
    side: resolvedSide,
    raw: orderData,
  };
}
