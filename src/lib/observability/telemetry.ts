export type TradeEventName =
  | "Login"
  | "Trade Opened"
  | "Trade Closed"
  | "Portfolio Viewed"
  | "AI Analysis"
  | "Binance Sync"
  | "OKX Sync";

export type SreTimingDomain =
  | "api"
  | "binance_sync"
  | "okx_sync"
  | "ai"
  | "database"
  | "cache";

interface SreDomainStats {
  count: number;
  avgMs: number;
  p95Ms: number;
  lastMs: number;
}

export interface SreMetricsSnapshot {
  uptimeSec: number;
  totalRequests: number;
  totalErrors: number;
  errorRate: number;
  timings: Record<SreTimingDomain, SreDomainStats>;
  integrations: {
    sentryConfigured: boolean;
    posthogConfigured: boolean;
    logrocketConfigured: boolean;
  };
  recentEvents: Array<{
    event: string;
    timestamp: string;
    properties?: Record<string, unknown>;
  }>;
}

const MAX_SAMPLES = 200;
const timingBuffers: Record<SreTimingDomain, number[]> = {
  api: [],
  binance_sync: [],
  okx_sync: [],
  ai: [],
  database: [],
  cache: [],
};

let totalRequests = 0;
let totalErrors = 0;
const recentEvents: SreMetricsSnapshot["recentEvents"] = [];

export function recordSreTiming(domain: SreTimingDomain, durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const buf = timingBuffers[domain];
  buf.push(Math.round(durationMs * 100) / 100);
  if (buf.length > MAX_SAMPLES) buf.shift();
  if (domain === "api") totalRequests++;
}

export function recordSreError(): void {
  totalErrors++;
}

function summarizeSamples(samples: number[]): SreDomainStats {
  if (samples.length === 0) {
    return { count: 0, avgMs: 0, p95Ms: 0, lastMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    count: sorted.length,
    avgMs: Math.round((sum / sorted.length) * 100) / 100,
    p95Ms: sorted[p95Idx],
    lastMs: samples[samples.length - 1],
  };
}

export function getSreMetricsSnapshot(): SreMetricsSnapshot {
  const denom = Math.max(1, totalRequests);
  return {
    uptimeSec: typeof process !== "undefined" && typeof process.uptime === "function" ? Math.round(process.uptime()) : 0,
    totalRequests,
    totalErrors,
    errorRate: Math.round((totalErrors / denom) * 10_000) / 10_000,
    timings: {
      api: summarizeSamples(timingBuffers.api),
      binance_sync: summarizeSamples(timingBuffers.binance_sync),
      okx_sync: summarizeSamples(timingBuffers.okx_sync),
      ai: summarizeSamples(timingBuffers.ai),
      database: summarizeSamples(timingBuffers.database),
      cache: summarizeSamples(timingBuffers.cache),
    },
    integrations: {
      sentryConfigured: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN),
      posthogConfigured: Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY),
      logrocketConfigured: Boolean(process.env.NEXT_PUBLIC_LOGROCKET_APP_ID),
    },
    recentEvents: [...recentEvents],
  };
}

function parseSentryDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+/, "");
    if (!projectId || !u.username) return null;
    return {
      endpoint: `${u.protocol}//${u.host}/api/${projectId}/store/`,
      publicKey: u.username,
    };
  } catch {
    return null;
  }
}

export function captureException(
  error: unknown,
  context?: Record<string, unknown>
): void {
  recordSreError();
  const errObj = error instanceof Error ? error : new Error(String(error));

  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN;
  if (dsn) {
    const parsed = parseSentryDsn(dsn);
    if (parsed) {
      void fetch(parsed.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}`,
        },
        body: JSON.stringify({
          level: "error",
          platform: typeof window === "undefined" ? "node" : "javascript",
          message: errObj.message,
          exception: {
            values: [{ type: errObj.name, value: errObj.message }],
          },
          extra: context || {},
          timestamp: Math.floor(Date.now() / 1000),
        }),
      }).catch(() => {});
    }
  }

  if (process.env.NODE_ENV !== "production") {
    console.error("[Observability] Exception captured:", errObj.message, context || "");
  }
}

export function trackEvent(
  event: TradeEventName,
  properties?: Record<string, unknown>
): void {
  recentEvents.unshift({
    event,
    timestamp: new Date().toISOString(),
    properties,
  });
  if (recentEvents.length > 50) recentEvents.pop();

  const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (posthogKey) {
    const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://app.posthog.com").replace(/\/+$/, "");
    void fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: posthogKey,
        event,
        properties: {
          ...properties,
          distinct_id: String(properties?.userId || "tradeai-session"),
          logrocket_app_id: process.env.NEXT_PUBLIC_LOGROCKET_APP_ID || undefined,
        },
      }),
    }).catch(() => {});
  }
}
