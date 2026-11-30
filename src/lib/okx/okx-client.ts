import crypto from "crypto";
import type { OkxCredentials } from "./okx-session";
import { formatStepExact, formatTickExact } from "@/lib/format-step";

export const OKX_BASE_URL = "https://www.okx.com";
const OKX_HOST = "www.okx.com";

// Captura a referência original do fetch na inicialização do módulo para detectar mocks em testes unitários.
const INITIAL_FETCH = typeof globalThis.fetch === "function" ? globalThis.fetch : null;

export interface OkxSessionStatus {
  connected: boolean;
  simulated: boolean;
}

export interface OkxInstrumentFilters {
  lotSz: string;
  minSz: string;
  tickSz: string;
  fetchedAt: number;
}

const instrumentFilterCache = new Map<string, OkxInstrumentFilters>();
const INSTRUMENT_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Converte símbolo padrão do TradeAI (ex: BTCUSDT, BTCUSDC ou BTC) para o padrão Spot USDC da OKX (BTC-USDC)
 */
export function toOkxInstrument(symbol: string): string {
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (clean.includes("-")) {
    const [base, quote] = clean.split("-");
    if (base && quote === "USDT" && base !== "USDC") {
      return `${base}-USDC`;
    }
    return clean;
  }
  const quotes = [
    "FDUSD", "USDT", "USDC", "TUSD", "USDP", "BUSD", "AEUR", "EURI",
    "BRL", "EUR", "TRY", "GBP", "AUD", "JPY", "ARS", "MXN",
    "BTC", "ETH", "BNB", "SOL", "OKB", "DAI", "USD",
  ];
  for (const quote of quotes) {
    if (clean.endsWith(quote) && clean.length > quote.length) {
      const base = clean.slice(0, -quote.length);
      if (quote === "USDT" && base !== "USDC") {
        return `${base}-USDC`;
      }
      return `${base}-${quote}`;
    }
  }
  return clean === "USDC" ? "USDC-USDT" : `${clean}-USDC`;
}

/**
 * Converte instrumento da OKX (ex: BTC-USDT) para símbolo padrão do TradeAI (BTCUSDT)
 */
export function fromOkxInstrument(instId: string): string {
  return instId.replace(/-/g, "").toUpperCase();
}

/**
 * Retorna timestamp ISO 8601 UTC estrito no formato exigido pela OKX v5.
 */
export function formatOkxTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Gera headers assinados para a API v5 da OKX conforme a especificação institucional:
 * Prehash: timestamp + METHOD + requestPath + body
 * HMAC-SHA256 codificado em Base64
 */
export function signOkxHeaders(
  method: string,
  requestPath: string,
  body: string = "",
  creds: OkxCredentials
): Record<string, string> {
  const timestamp = new Date().toISOString();
  const upperMethod = method.toUpperCase();
  const prehash = `${timestamp}${upperMethod}${requestPath}${body}`;

  const signature = crypto
    .createHmac("sha256", creds.apiSecret)
    .update(prehash)
    .digest("base64");

  return {
    "OK-ACCESS-KEY": creds.apiKey,
    "OK-ACCESS-SIGN": signature,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": creds.passphrase,
    "x-simulated-trading": creds.simulated ? "1" : "0",
    "Content-Type": "application/json",
  };
}

/**
 * Formata quantidade ou preço conforme o step/tick da OKX usando aritmética decimal exata.
 */
export function formatOkxStep(
  value: number | string,
  stepStr: string,
  rounding: "floor" | "round" = "floor"
): string {
  if (rounding === "round") {
    return formatTickExact(value, stepStr);
  }
  return formatStepExact(value, stepStr);
}

interface OkxHttpResponse {
  status: number;
  text: string;
  json: any;
}

async function httpsRequestWithFamily(
  method: string,
  requestPath: string,
  bodyStr: string,
  headers: Record<string, string>,
  family: 4 | 6,
  timeoutMs = 8000
): Promise<OkxHttpResponse> {
  if (typeof window !== "undefined") {
    throw new Error("Requisições privadas à OKX só podem ser executadas no servidor.");
  }
  const { default: https } = await import(/* webpackIgnore: true */ "https");
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string | number> = { ...headers };
    if (bodyStr) {
      reqHeaders["Content-Length"] = Buffer.byteLength(bodyStr);
    }

    const req = https.request(
      {
        hostname: OKX_HOST,
        port: 443,
        path: requestPath,
        method: method.toUpperCase(),
        headers: reqHeaders,
        family,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json: any = null;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode || 500, text, json });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Timeout (${timeoutMs}ms) ao conectar na OKX via IPv${family}`));
    });
    req.on("error", (err) => reject(err));

    if (bodyStr) {
      req.write(bodyStr);
    }
    req.end();
  });
}

function isIpWhitelistError(res: OkxHttpResponse): boolean {
  const code = String(res.json?.code ?? "");
  const msg = String(res.json?.msg || res.text || "").toLowerCase();
  return code === "50110" || msg.includes("ip") && msg.includes("whitelist");
}

/**
 * Executa requisição na API OKX V5 priorizando IPv4 (`family: 4`) com fallback automático para IPv6 (`family: 6`)
 * caso ocorra erro de whitelist IP (code 50110), evitando o problema dual-stack do `fetch` do Bun no Cloudflare.
 */
export async function requestOkxApi(
  method: string,
  requestPath: string,
  bodyStr: string,
  creds: OkxCredentials,
  isPublic = false
): Promise<OkxHttpResponse> {
  // Se globalThis.fetch foi substituído por um mock em testes unitários, delega para ele.
  const isMockedFetch =
    typeof globalThis.fetch === "function" &&
    (INITIAL_FETCH !== null ? globalThis.fetch !== INITIAL_FETCH : Boolean((globalThis.fetch as any)?.mock));

  if (isMockedFetch) {
    const headers: Record<string, string> = isPublic
      ? { "Content-Type": "application/json" }
      : signOkxHeaders(method, requestPath, bodyStr, creds);
    const res = await globalThis.fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: method.toUpperCase(),
      headers,
      ...(bodyStr && method.toUpperCase() !== "GET" ? { body: bodyStr } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text().catch(() => "");
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  }

  const runAttempt = async (family: 4 | 6): Promise<OkxHttpResponse> => {
    const headers: Record<string, string> = isPublic
      ? { "Content-Type": "application/json" }
      : signOkxHeaders(method, requestPath, bodyStr, creds);
    return httpsRequestWithFamily(method, requestPath, bodyStr, headers, family, 8000);
  };

  let firstRes: OkxHttpResponse;
  try {
    firstRes = await runAttempt(4);
  } catch (ipv4Err: any) {
    // Se IPv4 falhar por rede, tenta IPv6
    try {
      return await runAttempt(6);
    } catch {
      throw ipv4Err;
    }
  }

  if (!isPublic && (firstRes.status === 401 || isIpWhitelistError(firstRes))) {
    if (isIpWhitelistError(firstRes)) {
      const secondRes = await runAttempt(6).catch(() => null);
      if (secondRes && secondRes.status >= 200 && secondRes.status < 300 && String(secondRes.json?.code) === "0") {
        return secondRes;
      }
      if (secondRes && !isIpWhitelistError(secondRes) && secondRes.status !== 401) {
        return secondRes;
      }
      const rawMsg = firstRes.json?.msg || firstRes.text;
      const ipMatch = String(rawMsg).match(/Your IP\s+([^\s]+)\s+is not included/i);
      const blockedIp = ipMatch?.[1] || "atual do servidor";
      throw new Error(
        `IP bloqueado pela whitelist da API OKX (${blockedIp}). Adicione o IPv4/IPv6 do servidor na lista de IPs confiáveis da sua chave API na OKX. Detalhe: ${rawMsg}`
      );
    }
  }

  return firstRes;
}

/**
 * Busca e cacheia filtros de lote e tick do instrumento Spot na OKX.
 */
export async function getOkxInstrumentFilters(instId: string): Promise<OkxInstrumentFilters> {
  const cached = instrumentFilterCache.get(instId);
  if (cached && Date.now() - cached.fetchedAt < INSTRUMENT_CACHE_TTL_MS) {
    return cached;
  }

  const fallback: OkxInstrumentFilters = {
    lotSz: "0.000001",
    minSz: "0.00001",
    tickSz: "0.0001",
    fetchedAt: Date.now(),
  };

  try {
    const requestPath = `/api/v5/public/instruments?instType=SPOT&instId=${encodeURIComponent(instId)}`;
    const res = await requestOkxApi("GET", requestPath, "", {
      apiKey: "",
      apiSecret: "",
      passphrase: "",
      simulated: false,
    }, true);

    const item = res.json?.data?.[0];
    if (res.status >= 200 && res.status < 300 && String(res.json?.code) === "0" && item) {
      const filters: OkxInstrumentFilters = {
        lotSz: String(item.lotSz || fallback.lotSz),
        minSz: String(item.minSz || fallback.minSz),
        tickSz: String(item.tickSz || fallback.tickSz),
        fetchedAt: Date.now(),
      };
      instrumentFilterCache.set(instId, filters);
      return filters;
    }
  } catch {
    // Fallback silencioso para não impedir envio se endpoint público oscilar
  }

  return cached || fallback;
}

export interface OkxAccountConfig {
  acctLv: string;
  perm: string;
  ip: string;
  fetchedAt: number;
}

const accountConfigCache = new Map<string, OkxAccountConfig>();
const ACCOUNT_CONFIG_TTL_MS = 60 * 1000;

/**
 * Consulta configuração de conta e permissões da API Key (GET /api/v5/account/config).
 */
export async function fetchOkxAccountConfig(creds: OkxCredentials): Promise<OkxAccountConfig | null> {
  const cacheKey = `${creds.apiKey}:${Boolean(creds.simulated)}`;
  const cached = accountConfigCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < ACCOUNT_CONFIG_TTL_MS) {
    return cached;
  }

  try {
    const res = await requestOkxApi("GET", "/api/v5/account/config", "", creds);
    const item = res.json?.data?.[0];
    if (res.status >= 200 && res.status < 300 && String(res.json?.code) === "0" && item && (item.perm || item.acctLv)) {
      const cfg: OkxAccountConfig = {
        acctLv: String(item.acctLv || ""),
        perm: String(item.perm || ""),
        ip: String(item.ip || ""),
        fetchedAt: Date.now(),
      };
      accountConfigCache.set(cacheKey, cfg);
      return cfg;
    }
  } catch {
    // Falha opcional não impede consulta de saldo
  }
  return cached || null;
}

/**
 * Consulta a carteira / saldo da conta unificada na OKX (GET /api/v5/account/balance)
 */
export async function fetchOkxAccount(creds: OkxCredentials) {
  const requestPath = "/api/v5/account/balance";
  const [res, accountCfg] = await Promise.all([
    requestOkxApi("GET", requestPath, "", creds),
    fetchOkxAccountConfig(creds),
  ]);

  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      `Falha ao consultar saldo OKX (${res.status}): ${(res.json?.msg || res.text || "").slice(0, 180)}`
    );
  }

  const json = res.json || {};
  if (json.code !== "0" && json.code !== 0) {
    throw new Error(`Erro na API OKX: ${json.msg || `Código ${json.code}`}`);
  }

  const data = json.data?.[0];
  const details: any[] = data?.details || [];

  let cashBalance = 0;
  let cashFree = 0;
  let usdtBalance = 0;
  let totalEquityUsd = parseFloat(data?.totalEq || "0") || 0;
  let assetQuantity = 0;
  const positions: Array<{
    symbol: string;
    quantity: number;
    avgPrice: number;
    marketPrice: number;
    marketValue: number;
    currentPrice: number;
    currentValue: number;
    totalCost: number;
    unrealizedPnl: number;
    unrealizedPnlPercent: number;
    realizedPnl: number;
    costKnown: boolean;
  }> = [];

  for (const item of details) {
    const ccy = (item.ccy || "").toUpperCase();
    const availBal = parseFloat(item.availBal || item.availEq || item.cashBal || "0") || 0;
    const totalQty = parseFloat(item.cashBal || item.eq || item.availBal || "0") || 0;
    const eqUsd = parseFloat(item.eqUsd || "0") || 0;

    if (ccy === "USDC") {
      cashBalance += totalQty > 0 ? totalQty : availBal;
      cashFree += availBal;
    } else if (ccy === "USDT") {
      usdtBalance += totalQty > 0 ? totalQty : availBal;
    } else if (totalQty > 0 || availBal > 0) {
      const qty = availBal > 0 ? availBal : totalQty;
      const sym = `${ccy}USDC`;
      const priceBasisQty = totalQty > 0 ? totalQty : qty;
      const currentPrice = priceBasisQty > 0 && eqUsd > 0 ? eqUsd / priceBasisQty : 0;
      const marketValue = eqUsd > 0 ? eqUsd : qty * currentPrice;

      positions.push({
        symbol: sym,
        quantity: qty,
        avgPrice: currentPrice,
        marketPrice: currentPrice,
        marketValue,
        currentPrice,
        currentValue: marketValue,
        totalCost: marketValue,
        unrealizedPnl: 0,
        unrealizedPnlPercent: 0,
        realizedPnl: 0,
        costKnown: currentPrice > 0,
      });

      if (ccy === "BTC") {
        assetQuantity = qty;
      }
    }
  }

  let fundingBalance = 0;
  let fundingWarning: string | undefined;

  if (cashBalance === 0 && usdtBalance > 0) {
    fundingWarning = `Detectados $${usdtBalance.toFixed(2)} USDT na Conta de Trading da OKX, mas as negociações estão configuradas em USDC. Converta para USDC para os robôs operarem.`;
  }

  if (totalEquityUsd === 0 && cashBalance === 0 && positions.length === 0) {
    try {
      const fundingRes = await requestOkxApi("GET", "/api/v5/asset/balances?ccy=USDC", "", creds);
      if (fundingRes.status >= 200 && fundingRes.status < 300 && String(fundingRes.json?.code) === "0") {
        const fundingList: any[] = fundingRes.json?.data || [];
        for (const fItem of fundingList) {
          if ((fItem.ccy || "").toUpperCase() === "USDC") {
            fundingBalance += parseFloat(fItem.availBal || fItem.bal || "0") || 0;
          }
        }
        if (fundingBalance > 0) {
          fundingWarning = `Detectados $${fundingBalance.toFixed(2)} USDC na Conta de Fundos (Funding) da OKX. Transfira para a Conta de Trading (Unified) na OKX para os robôs operarem.`;
          console.warn(`[OKX Account] ${fundingWarning}`);
        }
      }
    } catch {
      // Ignora erro opcional no endpoint de funding
    }
  }

  const assetBalance = positions.reduce((acc, p) => acc + p.marketValue, 0);
  if (totalEquityUsd === 0) {
    totalEquityUsd = cashBalance + assetBalance;
  }

  let permissionWarning: string | undefined;
  if (accountCfg?.perm && !accountCfg.perm.toLowerCase().includes("trade")) {
    permissionWarning =
      "Sua chave API da OKX possui apenas permissão de Leitura (read_only). Acesse OKX → Perfil → API → Editar e marque 'Negociar (Trade)' com a opção 'Spot' habilitada.";
  }

  const combinedWarning = [permissionWarning, fundingWarning].filter(Boolean).join(" ") || undefined;

  return {
    id: "okx-live-account",
    userId: "okx_user",
    cashBalance,
    cashFree,
    totalValue: totalEquityUsd,
    totalBalance: totalEquityUsd,
    assetBalance,
    assetQuantity,
    symbol: "BTCUSDC",
    pnl: 0,
    pnlPercent: 0,
    realizedPnl: 0,
    unrealizedPnl: 0,
    source: creds.simulated ? "okx-demo" : "okx-live",
    positions,
    portfolio: positions,
    fundingBalance,
    permissions: accountCfg?.perm,
    accountLevel: accountCfg?.acctLv,
    warning: combinedWarning,
    syncedAt: Date.now(),
  };
}

export * from "./okx-orders";


// Helpers do navegador (client-side)
export async function restoreOkxSession(): Promise<OkxSessionStatus> {
  try {
    const res = await fetch("/api/okx/login", { cache: "no-store" });
    const data = await res.json();
    return { connected: !!data.connected, simulated: Boolean(data.simulated) };
  } catch {
    return { connected: false, simulated: false };
  }
}

export async function disconnectOkxSession(): Promise<void> {
  await fetch("/api/okx/login", { method: "DELETE" }).catch(() => { });
}
