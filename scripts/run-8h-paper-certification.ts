/**
 * AGY - 8 Hour Paper Trading Certification Orchestrator
 * Executa ciclos contínuos a cada 5 minutos por 8 horas (ou CERT_DURATION_HOURS)
 * validando Health Center, Trade Hub (Binance & OKX), Signal Agent e Backtest.
 */

import fs from "fs";
const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const TEST_DURATION_HOURS = Number(process.env.CERT_DURATION_HOURS ?? 8);
const POLL_INTERVAL_MINUTES = Number(process.env.CERT_POLL_MINUTES ?? 5);

const report: {
  startedAt: string;
  finishedAt?: string;
  cycles: number;
  trades: any[];
  signals: any[];
  health: any[];
  failures: any[];
  status?: "READY_FOR_CLIENT_8H_CERTIFIED" | "BLOCK_CLIENT_DELIVERY";
} = {
  startedAt: new Date().toISOString(),
  cycles: 0,
  trades: [],
  signals: [],
  health: [],
  failures: [],
};

async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} => ${res.status}`);
  return res.json();
}

async function validateHealth() {
  const health = await getJson(`${BASE_URL}/api/health/center`);
  report.health.push({ timestamp: new Date().toISOString(), status: health.status, globalScore: health.globalScore });
  if (health.status !== "HEALTHY") {
    report.failures.push({ type: "health", status: health.status });
  }
}

async function validateTradeHub(exchange: "binance" | "okx") {
  const res = await fetch(`${BASE_URL}/api/ai/trade-hub`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool: "trade_ideas", params: { exchange, category: "gainers", horizon: "all" } }),
  });
  const data = await res.json();
  const ideas = data?.data || data?.ideas || [];
  report.signals.push({ exchange, timestamp: new Date().toISOString(), count: ideas.length, top: ideas[0]?.symbol });
  if (!res.ok || !Array.isArray(ideas) || ideas.length === 0) {
    report.failures.push({ type: "empty_trade_hub", exchange, status: res.status });
  }
  return data;
}

async function validateSignalAgent() {
  const res = await fetch(`${BASE_URL}/api/ai/signal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exchange: "binance", symbol: "BTCUSDT" }),
  });
  const signal = await res.json();
  if (!res.ok || !signal) {
    report.failures.push({ type: "signal_missing", status: res.status });
  }
  report.signals.push({ type: "signal_agent", timestamp: new Date().toISOString(), action: signal?.action || signal?.signal });
}

async function validateBacktest() {
  const res = await fetch(`${BASE_URL}/api/bot/backtest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ strategy: "QUANT_ENSEMBLE", symbol: "BTCUSDT" }),
  });
  const data = await res.json();
  if (!res.ok || !data) {
    report.failures.push({ type: "backtest_missing", status: res.status });
  }
}

async function runCycle() {
  report.cycles += 1;
  await validateHealth();
  await validateTradeHub("binance");
  await validateTradeHub("okx");
  await validateSignalAgent();
  await validateBacktest();
}

async function main() {
  const end = Date.now() + TEST_DURATION_HOURS * 60 * 60 * 1000;
  do {
    try {
      await runCycle();
    } catch (error) {
      report.failures.push({ timestamp: new Date().toISOString(), error: String(error) });
    }
    if (Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MINUTES * 60 * 1000));
    }
  } while (Date.now() < end);

  report.finishedAt = new Date().toISOString();
  report.status = report.failures.length === 0 ? "READY_FOR_CLIENT_8H_CERTIFIED" : "BLOCK_CLIENT_DELIVERY";
  fs.mkdirSync("reports", { recursive: true });
  fs.writeFileSync("reports/8h-certification-report.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ cycles: report.cycles, failures: report.failures.length, status: report.status }, null, 2));
  if (report.failures.length > 0) process.exit(1);
}

main();
