/**
 * Cliente unificado e tipado da plataforma para o Frontend (Fases 21 & 22: 100% API Coverage + Excellence).
 * Fornece telemetria de latência, detecção de offline, tratamento padronizado de erros e métodos HTTP exatos.
 */

export interface ApiCallResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
  offline: boolean;
  latencyMs: number;
  timestamp: number;
}

export interface PriceAlertRecord {
  id: string;
  symbol: string;
  targetPrice: number;
  direction: "above" | "below";
  triggered?: boolean;
  createdAt?: string;
}

export interface UserPreferencesRecord {
  id: string;
  lang: string;
  themes: string;
  preferredHour: string;
}

export interface NewsMetricsSnapshot {
  totalEvents: number;
  totalArticles: number;
  avgConfidence: number;
  statusCounts: Record<string, number>;
}

export interface SorSplitItem {
  exchange: string;
  volume: number;
  percentage: number;
  estSlippagePct: number;
}

export interface SorSimulationResponse {
  symbol: string;
  exchange: "binance" | "okx";
  quoteAsset: "USDT" | "USDC";
  side: "BUY" | "SELL";
  totalVolume: number;
  referencePrice: number;
  weightedSlippagePct: number;
  splits: SorSplitItem[];
  simulatedAveragePrice: number;
  savingUsd: number;
}

async function requestJson<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<ApiCallResult<T>> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;

  if (isOffline) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: "Sem conexão de rede (modo offline detectado).",
      offline: true,
      latencyMs: 0,
      timestamp: Date.now(),
    };
  }

  try {
    const res = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers || {}),
      },
      signal: init?.signal ?? AbortSignal.timeout(10_000),
    });

    const elapsed = Math.max(
      1,
      Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started)
    );
    const json = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: json?.error || json?.message || `Falha HTTP ${res.status}`,
        offline: false,
        latencyMs: elapsed,
        timestamp: Date.now(),
      };
    }

    const payload = (json && typeof json === "object" && "data" in json ? json.data : json) as T;
    return {
      ok: true,
      status: res.status,
      data: payload,
      error: null,
      offline: false,
      latencyMs: elapsed,
      timestamp: Date.now(),
    };
  } catch (err: any) {
    const elapsed = Math.max(
      1,
      Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started)
    );
    const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
    return {
      ok: false,
      status: 0,
      data: null,
      error: offlineNow ? "Conexão perdida durante a requisição." : err?.message || "Erro de comunicação com a API.",
      offline: offlineNow,
      latencyMs: elapsed,
      timestamp: Date.now(),
    };
  }
}

export const platformApiClient = {
  // 1. Alertas de preço (/api/alerts)
  getAlerts: () => requestJson<PriceAlertRecord[]>("/api/alerts"),
  createAlert: (input: { symbol: string; targetPrice: number; direction: "above" | "below" }) =>
    requestJson<PriceAlertRecord>("/api/alerts", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteAlert: (id: string) =>
    requestJson<{ message: string }>(`/api/alerts?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // 2. Watchlist persistida (/api/watchlist)
  getWatchlist: () => requestJson<string[]>("/api/watchlist"),
  addWatchlistSymbol: (symbol: string) =>
    requestJson<{ symbol: string }>("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ symbol }),
    }),
  removeWatchlistSymbol: (symbol: string) =>
    requestJson<{ message: string }>(`/api/watchlist?symbol=${encodeURIComponent(symbol)}`, {
      method: "DELETE",
    }),

  // 3. Preferências do usuário (/api/user/preferences)
  getUserPreferences: () => requestJson<UserPreferencesRecord>("/api/user/preferences"),
  saveUserPreferences: (prefs: Partial<Omit<UserPreferencesRecord, "id">>) =>
    requestJson<UserPreferencesRecord>("/api/user/preferences", {
      method: "POST",
      body: JSON.stringify(prefs),
    }),

  // 4. Métricas de risco calculadas no banco (/api/bot/risk-metrics)
  getBotRiskMetrics: (params?: { mode?: "live" | "paper"; botId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.mode) qs.set("mode", params.mode);
    if (params?.botId) qs.set("botId", params.botId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<Record<string, any>>(`/api/bot/risk-metrics${suffix}`);
  },

  // 5. Diário de Operação Direta (/api/bot/direct-operation/journal)
  getDirectOperationJournal: () =>
    requestJson<{ totalEntries: number; journal: Array<Record<string, any>> }>(
      "/api/bot/direct-operation/journal"
    ),

  // 6. Reconciliação de Ordens Órfãs da Operação Direta (/api/bot/direct-operation/reconcile)
  reconcileDirectOperation: (params?: { exchange?: "binance" | "okx"; allowPaperFallback?: boolean }) =>
    requestJson<Record<string, any>>("/api/bot/direct-operation/reconcile", {
      method: "POST",
      body: JSON.stringify({
        exchange: params?.exchange ?? "binance",
        allowPaperFallback: params?.allowPaperFallback ?? true,
      }),
    }),

  // 7. Métricas do Motor de Notícias (/api/news/metrics)
  getNewsMetrics: () => requestJson<NewsMetricsSnapshot>("/api/news/metrics"),

  // 8. Smart Order Routing Optimizer (/api/optimizer/sor)
  simulateSorOptimizer: (payload: {
    symbol: string;
    totalVolume: number;
    side: "BUY" | "SELL";
    exchange?: "binance" | "okx";
    referencePrice?: number;
  }) =>
    requestJson<SorSimulationResponse>("/api/optimizer/sor", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // 9. Quant AI Microservice Proxy (/api/quant-ai/[...path])
  getQuantAiHealth: () =>
    requestJson<{ status: string; service: string; python_microservice_online: boolean }>(
      "/api/quant-ai/health"
    ),
  runQuantConformalPredict: (payload: {
    residuals: number[];
    point_predictions: number[];
    alpha?: number;
  }) =>
    requestJson<Record<string, any>>("/api/quant-ai/conformal/predict", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  runQuantAdversarialAudit: (payload: {
    features: number[];
    decision_threshold?: number;
    epsilon?: number;
    flip_tolerance_pct?: number;
    n_trials?: number;
  }) =>
    requestJson<Record<string, any>>("/api/quant-ai/adversarial/audit", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // 10. Telemetria SRE (/api/telemetry/metrics)
  getTelemetryMetrics: () =>
    requestJson<{ success: boolean; metrics: Record<string, any> }>("/api/telemetry/metrics"),
};
