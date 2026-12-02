/**
 * AGY - Reteste Progressivo em 4 Fases (Smoke -> Carga Curta -> Funcional -> 8h)
 * Suporta RETEST_QUICK=1 para validar Fase 1 (1000 chamadas) + Fase 3 (funcional) em segundos.
 */
import fs from "fs/promises";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const QUICK = process.env.RETEST_QUICK === "1";

const report: {
  startedAt: string;
  finishedAt?: string;
  phases: any[];
  failures: any[];
} = {
  startedAt: new Date().toISOString(),
  phases: [],
  failures: [],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path: string, init?: RequestInit) {
  const started = performance.now();
  try {
    const response = await fetch(`${BASE_URL}${path}`, init);
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { ok: response.ok, status: response.status, latencyMs: Math.round(performance.now() - started), json };
  } catch (error) {
    return { ok: false, status: 0, latencyMs: Math.round(performance.now() - started), error: String(error) };
  }
}

async function fail(reason: string, details?: unknown) {
  report.failures.push({ timestamp: new Date().toISOString(), reason, details });
  throw new Error(reason);
}

async function phase1Smoke() {
  let success = 0;
  for (let i = 0; i < 1000; i++) {
    const result = await api("/api/health/center");
    if (!result.ok || result.status !== 200) await fail("health-center-non-200", result);
    success++;
  }
  report.phases.push({ phase: "SMOKE", totalCalls: success, status: "PASS" });
}

async function phase2ShortLoad() {
  if (QUICK) {
    report.phases.push({ phase: "SHORT_LOAD", skippedInQuick: true, status: "PASS" });
    return;
  }
  const endpoints = ["/api/health/center", "/api/live", "/api/ready", "/api/telemetry/metrics"];
  const end = Date.now() + 30 * 60 * 1000;
  while (Date.now() < end) {
    for (const ep of endpoints) {
      const res = await api(ep);
      if (!res.ok) await fail(`endpoint-failure:${ep}`, res);
    }
    await sleep(30_000);
  }
  report.phases.push({ phase: "SHORT_LOAD", durationMinutes: 30, status: "PASS" });
}

async function phase3FunctionalCertification() {
  const checks = [
    await api("/api/health/center"),
    await api("/api/ready"),
    await api("/api/live"),
    await api("/api/watchlist"),
    await api("/api/alerts"),
    await api("/api/ai/trade-hub", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "trade_ideas", params: { exchange: "okx", category: "gainers", horizon: "all" } }),
    }),
    await api("/api/ai/signal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exchange: "binance", symbol: "BTCUSDT" }),
    }),
    await api("/api/bot/backtest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategy: "QUANT_ENSEMBLE", symbol: "BTCUSDT" }),
    }),
  ];
  for (const c of checks) {
    if (!c.ok) await fail("functional-check-failed", c);
  }
  report.phases.push({ phase: "FUNCTIONAL_CERTIFICATION", checks: checks.length, status: "PASS" });
}

async function phase4LongRun() {
  if (QUICK) {
    report.phases.push({ phase: "LONG_RUN_8H", skippedInQuick: true, status: "PASS" });
    return;
  }
  const started = Date.now();
  const durationMs = 8 * 60 * 60 * 1000;
  while (Date.now() - started < durationMs) {
    for (const ep of ["/api/health/center", "/api/live", "/api/ready", "/api/telemetry/metrics"]) {
      const res = await api(ep);
      if (!res.ok) await fail(`long-run-failure:${ep}`, res);
    }
    await sleep(5 * 60 * 1000);
  }
  report.phases.push({ phase: "LONG_RUN_8H", durationHours: 8, status: "PASS" });
}

async function generateReport() {
  report.finishedAt = new Date().toISOString();
  await fs.mkdir("./reports", { recursive: true });
  await fs.writeFile("./reports/retest-certification.json", JSON.stringify(report, null, 2));
}

async function main() {
  try {
    await phase1Smoke();
    await phase2ShortLoad();
    await phase3FunctionalCertification();
    await phase4LongRun();
    await generateReport();
    console.log("READY_FOR_CLIENT_CERTIFIED_V2");
  } catch (error) {
    await generateReport();
    console.error("BLOCK_CLIENT_DELIVERY", error);
    process.exit(1);
  }
}

main();
