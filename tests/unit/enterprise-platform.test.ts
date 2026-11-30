import { describe, expect, it } from "bun:test";
import { getFeatureFlagsSnapshot } from "@/lib/feature-flags";
import {
  captureException,
  getSreMetricsSnapshot,
  recordSreError,
  recordSreTiming,
  trackEvent,
} from "@/lib/observability/telemetry";

describe("Enterprise Platform — Feature Flags & SRE Observability", () => {
  it("getFeatureFlagsSnapshot expõe todas as 6 flags e respeita overrides", () => {
    const defaults = getFeatureFlagsSnapshot();
    expect(defaults.ENABLE_AI_TRADING).toBe(true);
    expect(defaults.ENABLE_VERTEX_AI).toBe(true);
    expect(defaults.ENABLE_PAPER_TRADING).toBe(true);
    expect(typeof defaults.ENABLE_SOCIAL_TRADING).toBe("boolean");
    expect(typeof defaults.ENABLE_EXPERIMENTAL_UI).toBe("boolean");
    expect(typeof defaults.ENABLE_ADVANCED_SIGNALS).toBe("boolean");

    const custom = getFeatureFlagsSnapshot({ ENABLE_SOCIAL_TRADING: true });
    expect(custom.ENABLE_SOCIAL_TRADING).toBe(true);
  });

  it("telemetry registra métricas SRE (API, Binance, OKX, AI, DB, Cache) e eventos de trading", () => {
    recordSreTiming("api", 24);
    recordSreTiming("binance_sync", 310);
    recordSreTiming("okx_sync", 280);
    recordSreTiming("ai", 420);
    recordSreTiming("database", 4);
    recordSreTiming("cache", 1);
    recordSreError();
    trackEvent("Binance Sync", { symbolsCount: 1964 });
    captureException(new Error("Simulated SRE test error"), { scope: "unit-test" });

    const snap = getSreMetricsSnapshot();
    expect(snap.totalRequests).toBeGreaterThanOrEqual(1);
    expect(snap.totalErrors).toBeGreaterThanOrEqual(2);
    expect(snap.timings.binance_sync.lastMs).toBe(310);
    expect(snap.timings.okx_sync.lastMs).toBe(280);
    expect(snap.timings.ai.lastMs).toBe(420);
    expect(snap.timings.database.lastMs).toBe(4);
    expect(snap.timings.cache.lastMs).toBe(1);
    expect(snap.recentEvents.some((e) => e.event === "Binance Sync")).toBe(true);
  });
});
