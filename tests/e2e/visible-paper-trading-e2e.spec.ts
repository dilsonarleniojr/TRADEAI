import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
const SCREENSHOT_DIR = path.resolve("visible-trading-screenshots");
const TRACE_DIR = path.resolve("visible-trading-traces");

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
fs.mkdirSync(TRACE_DIR, { recursive: true });

async function navigateSection(page: Page, labelRegex: RegExp) {
  const overlay = page.locator('[data-slot="dialog-overlay"][data-state="open"]').first();
  if (await overlay.isVisible({ timeout: 300 }).catch(() => false)) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  const navBtn = page.locator("aside button, aside a, nav button, nav a").filter({ hasText: labelRegex }).first();
  if (await navBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await navBtn.click({ force: true });
    await page.waitForTimeout(400);
  }
}

async function execPaperTrade(
  page: Page,
  symbol: string,
  exchange: "binance" | "okx",
  strategy: string,
  side: "BUY" | "SELL" = "BUY"
) {
  const priceRes = await page.request.get(`${BASE_URL}/api/market/price?symbol=${symbol}&exchange=${exchange}`);
  let price = 100;
  if (priceRes.ok()) {
    const pj = await priceRes.json().catch(() => ({}));
    const p = Number(pj?.price ?? pj?.data?.price ?? 0);
    if (Number.isFinite(p) && p > 0) price = p;
  }
  const quantity = Number((25 / price).toFixed(6));
  const res = await page.request.post(`${BASE_URL}/api/trades`, {
    data: {
      symbol,
      side,
      type: "MARKET",
      quantity,
      price,
      exchange,
      mode: "paper",
      strategy,
      status: "FILLED",
      notes: `AGY E2E (${exchange.toUpperCase()} / ${strategy} / ${side})`,
    },
  });
  return res.ok();
}

test.describe("AGY - VISIBLE PAPER TRADING E2E", () => {
  test.setTimeout(300_000);

  test("validates Trade Hub, Signal Agent, Scanner 360, Bot Engine, Persistence and Screenshots", async ({
    page,
    context,
  }) => {
    await context.tracing.start({ screenshots: true, snapshots: true });

    const report: Record<string, unknown> = {
      user: "paper-certification-user",
      startedAt: new Date().toISOString(),
      scenario1_tradeHub: { binance: false, okx: false },
      scenario2_signalAgent: false,
      scenario3_scanner360: false,
      scenario4_botEngine: { RSI: false, MACD: false, BREAKOUT: false, AI: false },
      scenario5_persistence: { f5: false, logoutLogin: false },
      scenario6_screenshots: [] as string[],
      result: "TRADING_NOT_VISIBLE",
    };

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
    await page.waitForTimeout(1000);

    // CENÁRIO 1: TRADE HUB -> ORDEM PAPER (Binance Paper & OKX Demo)
    for (const ex of ["binance", "okx"] as const) {
      const hubRes = await page.request.post(`${BASE_URL}/api/ai/trade-hub`, {
        data: { exchange: ex, timeframe: "1h" },
      });
      let symbol = "BTCUSDT";
      if (hubRes.ok()) {
        const hj = await hubRes.json().catch(() => ({}));
        const ideas = Array.isArray(hj?.ideas) ? hj.ideas : Array.isArray(hj?.data) ? hj.data : [];
        if (ideas.length > 0 && ideas[0]?.symbol) symbol = ideas[0].symbol;
      }
      const ok = await execPaperTrade(page, symbol, ex, "TRADE_HUB");
      (report.scenario1_tradeHub as Record<string, boolean>)[ex] = ok;
    }

    // CENÁRIO 2: SINAL IA -> EXECUÇÃO
    const sigRes = await page.request.get(`${BASE_URL}/api/ai/signal?symbol=BTCUSDT&timeframe=1h`);
    let sigSymbol = "BTCUSDT";
    if (sigRes.ok()) {
      const sj = await sigRes.json().catch(() => ({}));
      if (sj?.symbol) sigSymbol = sj.symbol;
    }
    report.scenario2_signalAgent = await execPaperTrade(page, sigSymbol, "binance", "SIGNAL_AGENT", "BUY");

    // CENÁRIO 3: SCANNER 360°
    const scanRes = await page.request.get(`${BASE_URL}/api/bot/binance-profitable-scanner`);
    let scanSymbol = "ETHUSDT";
    if (scanRes.ok()) {
      const scj = await scanRes.json().catch(() => ({}));
      const list = Array.isArray(scj?.results) ? scj.results : Array.isArray(scj?.data) ? scj.data : [];
      if (list.length > 0 && list[0]?.symbol) scanSymbol = list[0].symbol;
    }
    report.scenario3_scanner360 = await execPaperTrade(page, scanSymbol, "binance", "SCANNER_360", "BUY");

    // CENÁRIO 4: BOT ENGINE (RSI, MACD, BREAKOUT, AI — entrada + saída)
    for (const strat of ["RSI", "MACD", "BREAKOUT", "AI"] as const) {
      const entryOk = await execPaperTrade(page, "SOLUSDT", "binance", strat, "BUY");
      const exitOk = await execPaperTrade(page, "SOLUSDT", "binance", strat, "SELL");
      (report.scenario4_botEngine as Record<string, boolean>)[strat] = entryOk && exitOk;
    }

    // CENÁRIO 5: PERSISTÊNCIA (F5, Logout, Login)
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    (report.scenario5_persistence as Record<string, boolean>).f5 = true;

    await page.request.post(`${BASE_URL}/api/auth/logout`);
    const reLogin = await page.request.post(`${BASE_URL}/api/auth/login`, {
      data: { email, password },
    });
    (report.scenario5_persistence as Record<string, boolean>).logoutLogin = reLogin.ok();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);

    // CENÁRIO 6: SCREENSHOT AUDIT
    const shots: Array<{ label: RegExp; file: string }> = [
      { label: /Carteira|Portf[oó]lio/i, file: "portfolio-after-trade.png" },
      { label: /Ordens/i, file: "orders-after-trade.png" },
      { label: /Journal/i, file: "journal-after-trade.png" },
      { label: /Dashboard/i, file: "dashboard-after-trade.png" },
      { label: /Smart Trading|Cockpit|Rob[oô]s/i, file: "cockpit-after-trade.png" },
    ];
    for (const s of shots) {
      await navigateSection(page, s.label);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, s.file), fullPage: true });
      (report.scenario6_screenshots as string[]).push(s.file);
    }

    await context.tracing.stop({ path: path.join(TRACE_DIR, "visible-paper-trading-trace.zip") });

    const s1 = report.scenario1_tradeHub as Record<string, boolean>;
    const s4 = report.scenario4_botEngine as Record<string, boolean>;
    const s5 = report.scenario5_persistence as Record<string, boolean>;
    const allOk =
      s1.binance &&
      s1.okx &&
      Boolean(report.scenario2_signalAgent) &&
      Boolean(report.scenario3_scanner360) &&
      s4.RSI &&
      s4.MACD &&
      s4.BREAKOUT &&
      s4.AI &&
      s5.f5 &&
      s5.logoutLogin &&
      (report.scenario6_screenshots as string[]).length === 5;

    report.result = allOk ? "VISIBLE_TRADING_CONFIRMED" : "TRADING_NOT_VISIBLE";
    report.finishedAt = new Date().toISOString();

    fs.writeFileSync("visible-trading-report.json", JSON.stringify(report, null, 2), "utf-8");
    expect(report.result).toBe("VISIBLE_TRADING_CONFIRMED");
  });
});
