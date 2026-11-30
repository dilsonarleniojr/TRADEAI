"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bell, Plus, Star, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { useCryptoStore } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { platformApiClient, type PriceAlertRecord } from "@/lib/services/platform-api-client";
import { AsyncStateBoundary } from "@/components/v2/async-state-boundary";
import { AppBadge, AppButton, AppInput } from "@/components/v2/atoms";
import { formatPrice } from "@/lib/format";

/**
 * Hub interativo de Alertas de Preço (/api/alerts) e Watchlist Persistida (/api/watchlist)
 * com paridade completa Binance (USDT) e OKX (USDC) + 8 estados de produção.
 */
export function AlertsWatchlistHub() {
  const { selectedExchange, tickers, toggleWatchlist, watchlist } = useCryptoStore(
    useShallow((s) => ({
      selectedExchange: s.selectedExchange,
      tickers: s.tickers,
      toggleWatchlist: s.toggleWatchlist,
      watchlist: s.watchlist,
    }))
  );

  const defaultQuote = selectedExchange === "okx" ? "USDC" : "USDT";
  const defaultSymbol = `BTC${defaultQuote}`;

  const [alerts, setAlerts] = useState<PriceAlertRecord[]>([]);
  const [savedWatchlist, setSavedWatchlist] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Form states
  const [alertSymbol, setAlertSymbol] = useState(defaultSymbol);
  const [targetPrice, setTargetPrice] = useState("");
  const [direction, setDirection] = useState<"above" | "below">("above");
  const [newWatchSymbol, setNewWatchSymbol] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setAlertSymbol((prev) => {
      if (selectedExchange === "okx" && prev.endsWith("USDT")) {
        return prev.replace(/USDT$/, "USDC");
      }
      if (selectedExchange === "binance" && prev.endsWith("USDC")) {
        return prev.replace(/USDC$/, "USDT");
      }
      return prev;
    });
  }, [selectedExchange]);

  const loadAll = useCallback(async (isRetry = false) => {
    setLoading(true);
    if (isRetry) setRetryCount((c) => c + 1);

    const [alertsRes, watchRes] = await Promise.all([
      platformApiClient.getAlerts(),
      platformApiClient.getWatchlist(),
    ]);

    const anyOffline = alertsRes.offline || watchRes.offline;
    setOffline(anyOffline);

    if (!alertsRes.ok && !watchRes.ok) {
      setError(alertsRes.error || watchRes.error || "Falha ao sincronizar alertas e favoritos.");
    } else {
      setError(null);
      if (alertsRes.ok && Array.isArray(alertsRes.data)) {
        setAlerts(alertsRes.data);
      }
      if (watchRes.ok && Array.isArray(watchRes.data)) {
        setSavedWatchlist(watchRes.data);
      }
      setLatencyMs(Math.max(alertsRes.latencyMs, watchRes.latencyMs));
      setLastUpdatedAt(Date.now());
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleCreateAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericTarget = parseFloat(targetPrice.replace(",", "."));
    if (!alertSymbol.trim() || !Number.isFinite(numericTarget) || numericTarget <= 0) return;

    setSubmitting(true);
    const res = await platformApiClient.createAlert({
      symbol: alertSymbol.trim().toUpperCase(),
      targetPrice: numericTarget,
      direction,
    });
    setSubmitting(false);

    if (res.ok && res.data) {
      setTargetPrice("");
      setAlerts((prev) => [res.data!, ...prev]);
      setLastUpdatedAt(Date.now());
    } else {
      setError(res.error || "Não foi possível criar o alerta de preço.");
    }
  };

  const handleDeleteAlert = async (id: string) => {
    const res = await platformApiClient.deleteAlert(id);
    if (res.ok) {
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      setLastUpdatedAt(Date.now());
    }
  };

  const handleAddWatchSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newWatchSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!raw) return;
    const sym = raw.endsWith("USDT") || raw.endsWith("USDC") ? raw : `${raw}${defaultQuote}`;

    setSubmitting(true);
    const res = await platformApiClient.addWatchlistSymbol(sym);
    setSubmitting(false);

    if (res.ok) {
      setNewWatchSymbol("");
      if (!savedWatchlist.includes(sym)) {
        setSavedWatchlist((prev) => [sym, ...prev]);
      }
      if (!watchlist.includes(sym)) {
        toggleWatchlist(sym);
      }
      setLastUpdatedAt(Date.now());
    } else {
      setError(res.error || "Falha ao adicionar ativo na Watchlist.");
    }
  };

  const handleRemoveWatchSymbol = async (sym: string) => {
    const res = await platformApiClient.removeWatchlistSymbol(sym);
    if (res.ok) {
      setSavedWatchlist((prev) => prev.filter((s) => s !== sym));
      if (watchlist.includes(sym)) {
        toggleWatchlist(sym);
      }
      setLastUpdatedAt(Date.now());
    }
  };

  return (
    <section className="bg-card border border-border rounded-[12px] shadow-sm p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#3B82F6]" />
          <h3 className="text-[18px] font-semibold text-foreground">
            Alertas de Preço & Watchlist Sincronizada ({selectedExchange === "okx" ? "OKX USDC" : "Binance USDT"})
          </h3>
        </div>
        <AppBadge variant="neutral">Persistência SQLite Ativa</AppBadge>
      </div>

      <AsyncStateBoundary
        loading={loading}
        error={error}
        offline={offline}
        isEmpty={false}
        latencyMs={latencyMs}
        lastUpdatedAt={lastUpdatedAt}
        retryCount={retryCount}
        onRetry={() => void loadAll(true)}
        skeletonRows={2}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Coluna 1: Alertas de Preço (/api/alerts) */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5" />
              Alertas de Preço ({alerts.length})
            </h4>

            <form onSubmit={handleCreateAlert} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <AppInput
                value={alertSymbol}
                onChange={(e) => setAlertSymbol(e.target.value.toUpperCase())}
                placeholder={defaultSymbol}
                className="sm:col-span-4 font-mono text-xs"
              />
              <AppInput
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder="Alvo (ex: 98500)"
                className="sm:col-span-4 font-mono text-xs"
              />
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as "above" | "below")}
                className="sm:col-span-2 h-9 px-2 rounded-[8px] border border-border bg-background text-xs"
              >
                <option value="above">Acima</option>
                <option value="below">Abaixo</option>
              </select>
              <AppButton
                type="submit"
                variant="primary"
                size="sm"
                disabled={submitting}
                className="sm:col-span-2 justify-center"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Criar</span>
              </AppButton>
            </form>

            {alerts.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3 px-3 rounded-[8px] bg-secondary/40 border border-dashed border-border">
                Nenhum alerta configurado. Defina um preço-alvo acima para receber aviso automático.
              </p>
            ) : (
              <div className="divide-y divide-border border border-border rounded-[10px] overflow-hidden max-h-48 overflow-y-auto">
                {alerts.map((al) => {
                  const livePrice = tickers[al.symbol]?.price;
                  return (
                    <div key={al.id} className="px-3 py-2 flex items-center justify-between text-xs bg-card">
                      <div className="flex items-center gap-2">
                        {al.direction === "above" ? (
                          <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <TrendingDown className="w-3.5 h-3.5 text-rose-500" />
                        )}
                        <span className="font-mono font-semibold text-foreground">{al.symbol}</span>
                        <span className="text-muted-foreground">
                          {al.direction === "above" ? "≥" : "≤"} {formatPrice(al.targetPrice)}
                        </span>
                        {livePrice ? (
                          <span className="text-[10px] font-mono text-muted-foreground">
                            (atual: {formatPrice(livePrice)})
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAlert(al.id)}
                        className="p-1 text-muted-foreground hover:text-rose-500 transition-colors cursor-pointer"
                        title="Remover alerta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Coluna 2: Watchlist Persistida (/api/watchlist) */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-amber-400" />
              Watchlist Persistida no Servidor ({savedWatchlist.length})
            </h4>

            <form onSubmit={handleAddWatchSymbol} className="flex items-center gap-2">
              <AppInput
                value={newWatchSymbol}
                onChange={(e) => setNewWatchSymbol(e.target.value.toUpperCase())}
                placeholder={`Adicionar par (ex: SOL${defaultQuote})`}
                className="flex-1 font-mono text-xs"
              />
              <AppButton type="submit" variant="secondary" size="sm" disabled={submitting}>
                <Plus className="w-3.5 h-3.5" />
                <span>Salvar Par</span>
              </AppButton>
            </form>

            {savedWatchlist.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3 px-3 rounded-[8px] bg-secondary/40 border border-dashed border-border">
                Sua lista persistida no banco está vazia. Adicione seus pares favoritos ({defaultQuote}).
              </p>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                {savedWatchlist.map((sym) => (
                  <span
                    key={sym}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary border border-border text-xs font-mono"
                  >
                    <span>{sym}</span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveWatchSymbol(sym)}
                      className="text-muted-foreground hover:text-rose-500 cursor-pointer"
                      title={`Remover ${sym}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </AsyncStateBoundary>
    </section>
  );
}
