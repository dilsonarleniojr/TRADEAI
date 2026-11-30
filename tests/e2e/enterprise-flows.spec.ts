import { test, expect } from "@playwright/test";

test.describe("TradeAI Enterprise E2E — Rotas, Health Checks & Fluxos Críticos", () => {
  test("1. Health checks (/api/live, /api/ready, /api/health, /api/telemetry/metrics) respondem com contrato esperado", async ({
    request,
  }) => {
    const liveRes = await request.get("/api/live");
    expect(liveRes.status()).toBe(200);
    const liveJson = await liveRes.json();
    expect(liveJson.status).toBe("alive");

    const readyRes = await request.get("/api/ready");
    expect(readyRes.status()).toBe(200);
    const readyJson = await readyRes.json();
    expect(readyJson.ready).toBe(true);
    expect(readyJson.dependencies?.database?.status).toBe("up");

    const healthRes = await request.get("/api/health");
    expect([200, 503]).toContain(healthRes.status());
    const healthJson = await healthRes.json();
    expect(healthJson.dependencies).toBeTruthy();

    const metricsRes = await request.get("/api/telemetry/metrics");
    expect(metricsRes.status()).toBe(200);
    const metricsJson = await metricsRes.json();
    expect(metricsJson.success).toBe(true);
    expect(metricsJson.metrics.timings).toBeTruthy();
  });

  test("2. Rotas App Router (/, /mobile, /smart-trading) renderizam sem erros de console", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveTitle(/Crypto IA Pro|TradeAI/i);

    await page.goto("/mobile", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible();

    await page.goto("/smart-trading", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("3. API multi-cotação Binance + OKX inclui pares BRL e USDT", async ({ request }) => {
    const res = await request.get("/api/market/symbols?exchange=all");
    expect(res.status()).toBe(200);
    const json = await res.json();
    const list: Array<{ symbol: string }> = json.symbols || [];
    expect(list.length).toBeGreaterThan(500);
    expect(list.some((s) => s.symbol === "BTCUSDT")).toBe(true);
    expect(list.some((s) => s.symbol === "USDTBRL")).toBe(true);
  });
});
