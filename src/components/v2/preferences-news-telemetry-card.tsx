"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Newspaper, Sliders } from "lucide-react";
import {
  platformApiClient,
  type NewsMetricsSnapshot,
  type UserPreferencesRecord,
} from "@/lib/services/platform-api-client";
import { AsyncStateBoundary } from "./async-state-boundary";

/**
 * Painel de Preferências Persistentes do Usuário (/api/user/preferences)
 * e Telemetria do Motor de Notícias (/api/news/metrics) com 8 estados completos.
 */
export function PreferencesNewsTelemetryCard() {
  const [prefs, setPrefs] = useState<UserPreferencesRecord>({
    id: "user_demo_123",
    lang: "pt-BR",
    themes: "Market,Regulation",
    preferredHour: "09:00",
  });
  const [newsMetrics, setNewsMetrics] = useState<NewsMetricsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const loadData = useCallback(async (isRetry = false) => {
    setLoading(true);
    if (isRetry) setRetryCount((c) => c + 1);

    const [prefsRes, newsRes] = await Promise.all([
      platformApiClient.getUserPreferences(),
      platformApiClient.getNewsMetrics(),
    ]);

    setOffline(prefsRes.offline || newsRes.offline);

    if (!prefsRes.ok && !newsRes.ok) {
      setError(prefsRes.error || newsRes.error || "Falha ao carregar preferências e métricas.");
    } else {
      setError(null);
      if (prefsRes.ok && prefsRes.data) setPrefs(prefsRes.data);
      if (newsRes.ok && newsRes.data) setNewsMetrics(newsRes.data);
      setLatencyMs(Math.max(prefsRes.latencyMs, newsRes.latencyMs));
      setLastUpdatedAt(Date.now());
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedFeedback(false);

    const res = await platformApiClient.saveUserPreferences({
      lang: prefs.lang,
      themes: prefs.themes,
      preferredHour: prefs.preferredHour,
    });
    setSaving(false);

    if (res.ok && res.data) {
      setPrefs(res.data);
      setSavedFeedback(true);
      setLastUpdatedAt(Date.now());
      setTimeout(() => setSavedFeedback(false), 3000);
    } else {
      setError(res.error || "Falha ao salvar preferências no banco.");
    }
  };

  return (
    <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs space-y-4">
      <AsyncStateBoundary
        title="Preferências Editoriais & Telemetria de Notícias"
        loading={loading}
        error={error}
        offline={offline}
        isEmpty={false}
        latencyMs={latencyMs}
        lastUpdatedAt={lastUpdatedAt}
        retryCount={retryCount}
        onRetry={() => void loadData(true)}
        skeletonRows={2}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Preferências do Usuário (/api/user/preferences) */}
          <form onSubmit={handleSavePrefs} className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#3B82F6]" />
              Preferências de Briefing & Idioma
            </h4>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="text-muted-foreground block">Idioma</label>
                <select
                  value={prefs.lang}
                  onChange={(e) => setPrefs((p) => ({ ...p, lang: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-[8px] border border-border bg-background text-xs"
                >
                  <option value="pt-BR">Português (pt-BR)</option>
                  <option value="en-US">English (en-US)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-muted-foreground block">Horário do Resumo</label>
                <input
                  type="time"
                  value={prefs.preferredHour}
                  onChange={(e) => setPrefs((p) => ({ ...p, preferredHour: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-[8px] border border-border bg-background font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1 text-xs">
              <label className="text-muted-foreground block">Temas Monitorados</label>
              <input
                value={prefs.themes}
                onChange={(e) => setPrefs((p) => ({ ...p, themes: e.target.value }))}
                placeholder="Market,Regulation,Macro,DeFi"
                className="w-full h-9 px-3 rounded-[8px] border border-border bg-background text-xs"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="h-8 px-4 rounded-full bg-[#3B82F6] text-white text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {saving ? "Salvando..." : "Salvar Preferências"}
              </button>
              {savedFeedback && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-500 font-medium">
                  <Check className="w-3.5 h-3.5" />
                  Salvo no SQLite
                </span>
              )}
            </div>
          </form>

          {/* Métricas do Motor de Notícias (/api/news/metrics) */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Newspaper className="w-3.5 h-3.5 text-emerald-500" />
              Qualidade do Pipeline de Notícias
            </h4>

            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div className="p-3 rounded-[10px] bg-secondary/40 border border-border">
                <span className="text-muted-foreground block text-[11px]">Eventos IA</span>
                <span className="text-lg font-bold font-mono text-foreground">
                  {newsMetrics?.totalEvents ?? 0}
                </span>
              </div>
              <div className="p-3 rounded-[10px] bg-secondary/40 border border-border">
                <span className="text-muted-foreground block text-[11px]">Artigos Lidos</span>
                <span className="text-lg font-bold font-mono text-foreground">
                  {newsMetrics?.totalArticles ?? 0}
                </span>
              </div>
              <div className="p-3 rounded-[10px] bg-secondary/40 border border-border">
                <span className="text-muted-foreground block text-[11px]">Confiança Média</span>
                <span className="text-lg font-bold font-mono text-emerald-500">
                  {((newsMetrics?.avgConfidence ?? 0) * 100).toFixed(1)}%
                </span>
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground">
              Status dos clusters:{" "}
              {newsMetrics && Object.keys(newsMetrics.statusCounts || {}).length > 0
                ? Object.entries(newsMetrics.statusCounts)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ")
                : "Pipeline aguardando novos eventos relevantes."}
            </p>
          </div>
        </div>
      </AsyncStateBoundary>
    </div>
  );
}
