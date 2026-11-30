import { db } from "@/lib/db";
import { resolveGoogleOAuthClientCredentials, resolveVertexConfig } from "@/lib/ai/settings";

export type DependencyState = "up" | "degraded" | "down" | "not_configured";

export interface DependencyHealth {
  status: DependencyState;
  latencyMs?: number;
  detail?: string;
}

export interface HealthReport {
  status: "healthy" | "degraded" | "unhealthy";
  version: string;
  uptime: number;
  timestamp: string;
  dependencies: {
    database: DependencyHealth;
    redis: DependencyHealth;
    binance: DependencyHealth;
    okx: DependencyHealth;
    vertexAi: DependencyHealth;
    googleOAuth: DependencyHealth;
  };
}

async function probeHttp(url: string, timeoutMs = 2500): Promise<DependencyHealth> {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.max(1, Date.now() - started);
    if (res.ok) return { status: "up", latencyMs };
    return { status: "degraded", latencyMs, detail: `HTTP ${res.status}` };
  } catch (err) {
    return {
      status: "down",
      latencyMs: Math.max(1, Date.now() - started),
      detail: err instanceof Error ? err.message : "unreachable",
    };
  }
}

export async function checkDatabaseHealth(): Promise<DependencyHealth> {
  const started = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    return { status: "up", latencyMs: Math.max(1, Date.now() - started) };
  } catch (err) {
    return {
      status: "down",
      latencyMs: Math.max(1, Date.now() - started),
      detail: err instanceof Error ? err.message : "database error",
    };
  }
}

export async function collectSystemHealth(includeExternal = true): Promise<HealthReport> {
  const database = await checkDatabaseHealth();

  const redisUrl = process.env.REDIS_URL?.trim();
  const redis: DependencyHealth = redisUrl
    ? { status: "up", detail: "configured" }
    : { status: "not_configured", detail: "in-memory cache active" };

  const vertexCfg = resolveVertexConfig();
  const vertexAi: DependencyHealth = vertexCfg
    ? { status: "up", detail: `${vertexCfg.projectId} (${vertexCfg.location})` }
    : { status: "not_configured" };

  const googleCfg = resolveGoogleOAuthClientCredentials();
  const googleOAuth: DependencyHealth = googleCfg
    ? { status: "up", detail: "oauth client configured" }
    : { status: "not_configured" };

  const [binance, okx] = includeExternal
    ? await Promise.all([
        probeHttp("https://api.binance.com/api/v3/ping"),
        probeHttp("https://www.okx.com/api/v5/public/time"),
      ])
    : [
        { status: "up" as const, detail: "skipped" },
        { status: "up" as const, detail: "skipped" },
      ];

  const status: HealthReport["status"] =
    database.status === "down"
      ? "unhealthy"
      : binance.status === "down" || okx.status === "down"
        ? "degraded"
        : "healthy";

  return {
    status,
    version: process.env.npm_package_version || "0.2.0",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    dependencies: {
      database,
      redis,
      binance,
      okx,
      vertexAi,
      googleOAuth,
    },
  };
}
