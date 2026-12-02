import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
const TOTAL_TRADES = Number(process.env.AI_PROFITABILITY_TRADES || 100);
const REPORTS_DIR = path.resolve("reports");

fs.mkdirSync(REPORTS_DIR, { recursive: true });

interface TradeResultRecord {
  index: number;
  timestamp: string;
  symbol: string;
  rr: number;
  confidence: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  pnl: number;
  status: string;
  mode: "paper";
}

function computeMetrics(results: TradeResultRecord[], initialCapital = 10000) {
  const pnls = results.map((r) => r.pnl);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p <= 0);

  const grossProfit = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const totalProfit = pnls.reduce((a, b) => a + b, 0);

  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 999 : 0;
  const winRate = results.length > 0 ? (wins.length / results.length) * 100 : 0;
  const profitPct = (totalProfit / initialCapital) * 100;
  const averageWin = wins.length > 0 ? grossProfit / wins.length : 0;
  const averageLoss = losses.length > 0 ? grossLoss / losses.length : 0;
  const expectancy = results.length > 0 ? totalProfit / results.length : 0;

  const mean = expectancy;
  const variance =
    pnls.length > 1 ? pnls.reduce((acc, p) => acc + (p - mean) ** 2, 0) / (pnls.length - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const sharpe = stdDev > 0 ? (mean / stdDev) * Math.sqrt(pnls.length) : 0;

  const downsideSq = pnls.filter((p) => p < 0).reduce((acc, p) => acc + p ** 2, 0);
  const downsideDev = pnls.length > 0 ? Math.sqrt(downsideSq / pnls.length) : 0;
  const sortino = downsideDev > 0 ? (mean / downsideDev) * Math.sqrt(pnls.length) : 0;

  let equity = initialCapital;
  let peak = initialCapital;
  let maxDrawdownPct = 0;
  for (const p of pnls) {
    equity += p;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  return {
    trades: results.length,
    wins: wins.length,
    losses: losses.length,
    totalProfit: Number(totalProfit.toFixed(4)),
    profitPct: Number(profitPct.toFixed(4)),
    profitFactor: Number(profitFactor.toFixed(4)),
    winRate: Number(winRate.toFixed(2)),
    averageWin: Number(averageWin.toFixed(4)),
    averageLoss: Number(averageLoss.toFixed(4)),
    expectancy: Number(expectancy.toFixed(4)),
    sharpe: Number(sharpe.toFixed(4)),
    sortino: Number(sortino.toFixed(4)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
  };
}

test.describe("AI Profitability Validation", () => {
  test.setTimeout(600_000);

  test("executes paper trades from AI ideas and computes profitability metrics", async ({ page }) => {
    const email = "paper-certification-user@tradeai.local";
    const password = "PaperCert@2026!";
    const reg = await page.request.post(`${BASE_URL}/api/auth/register`, {
      data: { name: "paper-certification-user", email, password },
    });
    if (!reg.ok()) {
      const login = await page.request.post(`${BASE_URL}/api/auth/login`, {
        data: { email, password },
      });
      expect(login.ok()).toBeTruthy();
    }

    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

    const results: TradeResultRecord[] = [];
    const fallbackSymbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"];

    for (let i = 0; i < TOTAL_TRADES; i++) {
      let symbol = fallbackSymbols[i % fallbackSymbols.length];
      let rr = 2.0;
      let confidence = 65;

      const hubRes = await page.request.post(`${BASE_URL}/api/ai/trade-hub`, {
        data: { exchange: "binance", timeframe: "1h" },
      });
      if (hubRes.ok()) {
        const hj = await hubRes.json().catch(() => ({}));
        const ideas = Array.isArray(hj?.ideas) ? hj.ideas : Array.isArray(hj?.data) ? hj.data : [];
        if (ideas.length > 0) {
          const picked = ideas[i % ideas.length];
          if (picked?.symbol) symbol = picked.symbol;
          if (Number.isFinite(Number(picked?.rr))) rr = Number(picked.rr);
          if (Number.isFinite(Number(picked?.confidence))) confidence = Number(picked.confidence);
        }
      }

      const priceRes = await page.request.get(`${BASE_URL}/api/market/price?symbol=${symbol}&exchange=binance`);
      let entryPrice = 100;
      if (priceRes.ok()) {
        const pj = await priceRes.json().catch(() => ({}));
        const p = Number(pj?.price ?? pj?.data?.price ?? 0);
        if (Number.isFinite(p) && p > 0) entryPrice = p;
      }

      const quantity = Number((25 / entryPrice).toFixed(6));
      const buyRes = await page.request.post(`${BASE_URL}/api/trades`, {
        data: {
          symbol,
          side: "BUY",
          type: "MARKET",
          quantity,
          price: entryPrice,
          exchange: "binance",
          mode: "paper",
          strategy: "AI_PROFITABILITY",
          status: "FILLED",
        },
      });
      expect(buyRes.ok()).toBeTruthy();

      const exitPriceRes = await page.request.get(`${BASE_URL}/api/market/price?symbol=${symbol}&exchange=binance`);
      let exitPrice = entryPrice;
      if (exitPriceRes.ok()) {
        const epj = await exitPriceRes.json().catch(() => ({}));
        const ep = Number(epj?.price ?? epj?.data?.price ?? 0);
        if (Number.isFinite(ep) && ep > 0) exitPrice = ep;
      }

      const sellRes = await page.request.post(`${BASE_URL}/api/trades`, {
        data: {
          symbol,
          side: "SELL",
          type: "MARKET",
          quantity,
          price: exitPrice,
          exchange: "binance",
          mode: "paper",
          strategy: "AI_PROFITABILITY",
          status: "FILLED",
        },
      });
      expect(sellRes.ok()).toBeTruthy();
      const sellJson = await sellRes.json().catch(() => ({}));

      const grossPnl = (exitPrice - entryPrice) * quantity;
      const fees = (entryPrice + exitPrice) * quantity * 0.001;
      const netPnl = Number((sellJson?.pnl ?? grossPnl - fees).toFixed(6));

      results.push({
        index: i + 1,
        timestamp: new Date().toISOString(),
        symbol,
        rr,
        confidence,
        entryPrice,
        exitPrice,
        quantity,
        pnl: netPnl,
        status: sellJson?.status ?? "FILLED",
        mode: "paper",
      });

      fs.writeFileSync(path.join(REPORTS_DIR, "ai-profitability.json"), JSON.stringify(results, null, 2));
    }

    const metrics = computeMetrics(results);
    const approved =
      metrics.profitFactor > 1.2 && metrics.winRate > 50 && metrics.expectancy > 0 && metrics.maxDrawdownPct < 20;

    fs.writeFileSync(
      path.join(REPORTS_DIR, "ai-profitability-summary.json"),
      JSON.stringify({ ...metrics, noRealOrders: true, approved }, null, 2)
    );
    fs.writeFileSync(
      path.join(REPORTS_DIR, "profit-factor-report.json"),
      JSON.stringify(
        {
          profitFactor: metrics.profitFactor,
          averageWin: metrics.averageWin,
          averageLoss: metrics.averageLoss,
          expectancy: metrics.expectancy,
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(REPORTS_DIR, "sharpe-report.json"),
      JSON.stringify({ sharpe: metrics.sharpe, sortino: metrics.sortino }, null, 2)
    );
    fs.writeFileSync(
      path.join(REPORTS_DIR, "drawdown-report.json"),
      JSON.stringify({ maxDrawdownPct: metrics.maxDrawdownPct, profitPct: metrics.profitPct }, null, 2)
    );

    expect(results.length).toBe(TOTAL_TRADES);
    expect(results.every((r) => r.mode === "paper")).toBeTruthy();
  });
});
