import { test, expect } from "@playwright/test";

test.describe("AGY Runtime & UX Audit Suite (Zero Tolerance)", () => {
  test("1. Console & Runtime Exception Audit across /, /smart-trading, /mobile", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => {
      errors.push(`RUNTIME ERROR: ${err.message}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (!text.includes("401 (Unauthorized)") && !text.includes("ERR_CONNECTION_REFUSED") && !text.includes("Account fetch failed: TypeError: Failed to fetch")) {
          errors.push(`CONSOLE ERROR: ${text}`);
        }
      }
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1000);

    for (const tab of ["Ordens", "Carteira", "Posições", "Watchlists", "Sinais", "Journal", "Análises", "Notícias", "Dashboard"]) {
      const el = page.locator(`text=${tab}`).first();
      if (await el.count()) {
        await el.click({ force: true, timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(200);
      }
    }

    await page.goto("/smart-trading", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await page.goto("/mobile", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);

    expect(errors).toEqual([]);
  });

  test("2. Google OAuth Settings API accepts POST without 405 or empty JSON", async ({ request }) => {
    const res = await request.post("/api/ai/settings", {
      data: { googleOAuthClientId: "test-client-id", googleOAuthClientSecret: "test-secret" },
    });
    expect(res.status()).toBeLessThan(500);
    expect(res.status()).not.toBe(405);
    const text = await res.text();
    expect(text.length).toBeGreaterThan(0);
    expect(() => JSON.parse(text)).not.toThrow();
  });

  test("3. Responsive & Visual Overflow Audit (320px to 1920px)", async ({ page }) => {
    for (const width of [320, 375, 768, 1024, 1366, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(300);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
    }
  });
});
