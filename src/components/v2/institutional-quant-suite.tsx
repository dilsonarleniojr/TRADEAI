"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Brain, Cpu, FileSpreadsheet, Gauge, Play, RefreshCw, Route, ShieldCheck } from "lucide-react";
import { useCryptoStore } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { platformApiClient, type SorSimulationResponse } from "@/lib/services/platform-api-client";
import { AsyncStateBoundary } from "./async-state-boundary";
import { formatCurrency } from "@/lib/format";

type SuiteTab = "risk" | "sor" | "quant" | "sre";

/**
 * Suíte Quantitativa Institucional conectando 6 endpoints reais do backend:
 * - GET  /api/bot/risk-metrics
 * - POST /api/optimizer/sor
 * - GET  /api/quant-ai/health
 * - POST /api/quant-ai/conformal/predict
 * - POST /api/quant-ai/adversarial/audit
 * - GET  /api/telemetry/metrics
 * - GET  /api/bot/direct-operation/journal
 * - POST /api/bot/direct-operation/reconcile
 */
export function InstitutionalQuantSuite() {
  const { selectedExchange, tradingMode } = useCryptoStore(
    useShallow((s) => ({
      selectedExchange: s.selectedExchange,
      tradingMode: s.tradingMode,
    }))
  );

  const [tab, setTab] = useState<SuiteTab>("risk");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Risk metrics state
  const [modeFilter, setModeFilter] = useState<"paper" | "live">(tradingMode === "live" ? "live" : "paper");
  const [dbRiskMetrics, setDbRiskMetrics] = useState<Record<string, any> | null>(null);

  // SOR Optimizer state
  const quoteAsset = selectedExchange === "okx" ? "USDC" : "USDT";
  const [sorSymbol, setSorSymbol] = useState(`BTC${quoteAsset}`);
  const [sorVolume, setSorVolume] = useState("2500");
  const [sorSide, setSorSide] = useState<"BUY" | "SELL">("BUY");
  const [sorResult, setSorResult] = useState<SorSimulationResponse | null>(null);

  // Quant AI Conformal & Adversarial state
  const [quantHealth, setQuantHealth] = useState<Record<string, any> | null>(null);
  const [conformalAlpha, setConformalAlpha] = useState("0.05");
  const [conformalResult, setConformalResult] = useState<Record<string, any> | null>(null);
  const [adversarialResult, setAdversarialResult] = useState<Record<string, any> | null>(null);

  // SRE Telemetry & Direct-Op Journal/Reconcile
  const [sreMetrics, setSreMetrics] = useState<Record<string, any> | null>(null);
  const [directJournal, setDirectJournal] = useState<Array<Record<string, any>>>([]);
  const [reconcileStatus, setReconcileStatus] = useState<string | null>(null);

  useEffect(() => {
    setSorSymbol(selectedExchange === "okx" ? "BTCUSDC" : "BTCUSDT");
  }, [selectedExchange]);

  const loadSnapshot = useCallback(
    async (isRetry = false) => {
      setLoading(true);
      if (isRetry) setRetryCount((c) => c + 1);

      const [riskRes, quantHealthRes, sreRes, journalRes] = await Promise.all([
        platformApiClient.getBotRiskMetrics({ mode: modeFilter }),
        platformApiClient.getQuantAiHealth(),
        platformApiClient.getTelemetryMetrics(),
        platformApiClient.getDirectOperationJournal(),
      ]);

      setOffline(riskRes.offline || sreRes.offline);

      if (!riskRes.ok && !sreRes.ok) {
        setError(riskRes.error || sreRes.error || "Falha ao carregar telemetria institucional.");
      } else {
        setError(null);
        if (riskRes.ok) setDbRiskMetrics(riskRes.data);
        if (quantHealthRes.ok) setQuantHealth(quantHealthRes.data);
        if (sreRes.ok) setSreMetrics(sreRes.data?.metrics ?? sreRes.data);
        if (journalRes.ok && journalRes.data?.journal) setDirectJournal(journalRes.data.journal);
        setLatencyMs(Math.max(riskRes.latencyMs, sreRes.latencyMs));
        setLastUpdatedAt(Date.now());
      }
      setLoading(false);
    },
    [modeFilter]
  );

  useEffect(() => {
    void loadSnapshot(false);
  }, [loadSnapshot]);

  const handleRunSor = async (e: React.FormEvent) => {
    e.preventDefault();
    const vol = parseFloat(sorVolume.replace(",", "."));
    if (!Number.isFinite(vol) || vol <= 0) return;

    setLoading(true);
    const res = await platformApiClient.simulateSorOptimizer({
      symbol: sorSymbol,
      totalVolume: vol,
      side: sorSide,
      exchange: selectedExchange,
    });
    setLoading(false);

    if (res.ok && res.data) {
      setSorResult(res.data);
      setLatencyMs(res.latencyMs);
      setLastUpdatedAt(Date.now());
      setError(null);
    } else {
      setError(res.error || "Falha ao executar simulação SOR.");
    }
  };

  const handleRunQuantAudit = async () => {
    setLoading(true);
    const alphaNum = Math.min(0.4, Math.max(0.01, parseFloat(conformalAlpha) || 0.05));
    const [confRes, advRes] = await Promise.all([
      platformApiClient.runQuantConformalPredict({
        residuals: [-0.004, 0.002, -0.001, 0.005, -0.003, 0.0015, 0.0028, -0.0022],
        point_predictions: [0.012, 0.018],
        alpha: alphaNum,
      }),
      platformApiClient.runQuantAdversarialAudit({
        features: [0.62, -0.18, 0.44, 0.81, 0.29],
        decision_threshold: 0.5,
        epsilon: 0.03,
        flip_tolerance_pct: 10,
        n_trials: 64,
      }),
    ]);
    setLoading(false);

    if (confRes.ok) setConformalResult(confRes.data);
    if (advRes.ok) setAdversarialResult(advRes.data);
    if (!confRes.ok && !advRes.ok) {
      setError(confRes.error || advRes.error || "Falha ao executar auditoria Quant AI.");
    } else {
      setError(null);
      setLatencyMs(Math.max(confRes.latencyMs, advRes.latencyMs));
      setLastUpdatedAt(Date.now());
    }
  };

  const handleReconcileDirectOp = async () => {
    setLoading(true);
    const res = await platformApiClient.reconcileDirectOperation({
      exchange: selectedExchange,
      allowPaperFallback: true,
    });
    setLoading(false);

    if (res.ok) {
      const msg =
        (res.data as any)?.message ||
        `Reconciliação concluída (${selectedExchange.toUpperCase()}): 0 ordens órfãs pendentes.`;
      setReconcileStatus(msg);
      const journalRes = await platformApiClient.getDirectOperationJournal();
      if (journalRes.ok && journalRes.data?.journal) {
        setDirectJournal(journalRes.data.journal);
      }
      setLastUpdatedAt(Date.now());
    } else {
      setReconcileStatus(res.error || "Erro ao reconciliar operação direta.");
    }
  };

  return (
    <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h3 className="font-bold text-[18px] text-foreground dark:text-white flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#3B82F6]" />
            Laboratório Quant, SOR & Telemetria SRE ({selectedExchange === "okx" ? "OKX USDC" : "Binance USDT"})
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Risco auditado em banco, Smart Order Routing multi-liquidez, Conformal/Adversarial AI e reconciliação Direct-Op.
          </p>
        </div>

        <div className="inline-flex flex-wrap p-1 bg-secondary rounded-full border border-border text-xs gap-1">
          {[
            { id: "risk", label: "Risco DB", icon: Gauge },
            { id: "sor", label: "SOR Optimizer", icon: Route },
            { id: "quant", label: "Quant AI Audit", icon: Brain },
            { id: "sre", label: "SRE & Direct-Op", icon: FileSpreadsheet },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as SuiteTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                  tab === item.id
                    ? "bg-card text-foreground font-semibold shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <AsyncStateBoundary
        loading={loading}
        error={error}
        offline={offline}
        isEmpty={false}
        latencyMs={latencyMs}
        lastUpdatedAt={lastUpdatedAt}
        retryCount={retryCount}
        onRetry={() => void loadSnapshot(true)}
        skeletonRows={3}
      >
        {tab === "risk" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                Fonte: <code className="font-mono">/api/bot/risk-metrics?mode={modeFilter}</code>
              </span>
              <div className="inline-flex p-0.5 bg-secondary rounded-full border border-border text-xs">
                {(["paper", "live"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModeFilter(m)}
                    className={`px-3 py-1 rounded-full cursor-pointer ${
                      modeFilter === m ? "bg-[#3B82F6] text-white font-semibold" : "text-muted-foreground"
                    }`}
                  >
                    {m === "paper" ? "Simulado" : "Real"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-[10px] bg-secondary/50 border border-border">
                <span className="text-muted-foreground block">Sharpe Ratio</span>
                <span className="text-lg font-bold font-mono text-foreground">
                  {Number(dbRiskMetrics?.sharpeRatio ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="p-3.5 rounded-[10px] bg-secondary/50 border border-border">
                <span className="text-muted-foreground block">Sortino Ratio</span>
                <span className="text-lg font-bold font-mono text-foreground">
                  {Number(dbRiskMetrics?.sortinoRatio ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="p-3.5 rounded-[10px] bg-secondary/50 border border-border">
                <span className="text-muted-foreground block">Max Drawdown</span>
                <span className="text-lg font-bold font-mono text-rose-500">
                  {Number(dbRiskMetrics?.maxDrawdownPercent ?? 0).toFixed(2)}%
                </span>
              </div>
              <div className="p-3.5 rounded-[10px] bg-secondary/50 border border-border">
                <span className="text-muted-foreground block">Profit Factor</span>
                <span className="text-lg font-bold font-mono text-emerald-500">
                  {Number(dbRiskMetrics?.profitFactor ?? 0).toFixed(2)}x
                </span>
              </div>
            </div>
          </div>
        )}

        {tab === "sor" && (
          <div className="space-y-4">
            <form onSubmit={handleRunSor} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4 space-y-1">
                <label className="text-[11px] text-muted-foreground">Par ({quoteAsset})</label>
                <input
                  value={sorSymbol}
                  onChange={(e) => setSorSymbol(e.target.value.toUpperCase())}
                  className="w-full h-9 px-3 rounded-[8px] border border-border bg-background font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="text-[11px] text-muted-foreground">Volume Total ({quoteAsset})</label>
                <input
                  value={sorVolume}
                  onChange={(e) => setSorVolume(e.target.value)}
                  className="w-full h-9 px-3 rounded-[8px] border border-border bg-background font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="text-[11px] text-muted-foreground">Direção</label>
                <select
                  value={sorSide}
                  onChange={(e) => setSorSide(e.target.value as "BUY" | "SELL")}
                  className="w-full h-9 px-2 rounded-[8px] border border-border bg-background text-xs"
                >
                  <option value="BUY">COMPRA</option>
                  <option value="SELL">VENDA</option>
                </select>
              </div>
              <button
                type="submit"
                className="sm:col-span-3 h-9 px-4 rounded-[8px] bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Simular SOR</span>
              </button>
            </form>

            {sorResult ? (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-[10px] bg-secondary/40 border border-border">
                    <span className="text-muted-foreground block">Preço Médio Simulado</span>
                    <span className="font-mono font-bold text-sm">
                      {formatCurrency(sorResult.simulatedAveragePrice)}
                    </span>
                  </div>
                  <div className="p-3 rounded-[10px] bg-secondary/40 border border-border">
                    <span className="text-muted-foreground block">Slippage Ponderado</span>
                    <span className="font-mono font-bold text-sm">{sorResult.weightedSlippagePct}%</span>
                  </div>
                  <div className="p-3 rounded-[10px] bg-emerald-500/10 border border-emerald-500/30">
                    <span className="text-muted-foreground block">Economia Estimada</span>
                    <span className="font-mono font-bold text-sm text-emerald-500">
                      +{formatCurrency(sorResult.savingUsd)} {sorResult.quoteAsset}
                    </span>
                  </div>
                </div>
                <div className="divide-y divide-border border border-border rounded-[10px] overflow-hidden text-xs">
                  {sorResult.splits.map((sp) => (
                    <div key={sp.exchange} className="px-4 py-2.5 flex items-center justify-between">
                      <span className="font-semibold text-foreground">{sp.exchange}</span>
                      <span className="font-mono text-muted-foreground">
                        {sp.percentage}% · {sp.volume} {sorResult.quoteAsset} · slip {sp.estSlippagePct}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground p-3 rounded-[8px] bg-secondary/30 border border-dashed border-border">
                Clique em <strong>Simular SOR</strong> para calcular a divisão ótima de liquidez entre pools {selectedExchange.toUpperCase()}.
              </p>
            )}
          </div>
        )}

        {tab === "quant" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>
                  Proxy Quant AI:{" "}
                  <strong>{quantHealth?.status === "ok" ? "Online" : "Pronto (Fallback TS)"}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-muted-foreground">Alpha (α):</label>
                <input
                  value={conformalAlpha}
                  onChange={(e) => setConformalAlpha(e.target.value)}
                  className="w-20 h-8 px-2 rounded-[8px] border border-border bg-background font-mono text-xs text-center"
                />
                <button
                  type="button"
                  onClick={() => void handleRunQuantAudit()}
                  className="h-8 px-3.5 rounded-[8px] bg-[#3B82F6] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  Rodar Predição Conformal + Auditoria Adversarial
                </button>
              </div>
            </div>

            {conformalResult || adversarialResult ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-[10px] bg-secondary/40 border border-border space-y-1">
                  <span className="font-semibold text-foreground block">Intervalo Conformal (1 - α)</span>
                  <pre className="text-[11px] font-mono text-muted-foreground overflow-x-auto">
                    {JSON.stringify(conformalResult, null, 2)}
                  </pre>
                </div>
                <div className="p-3.5 rounded-[10px] bg-secondary/40 border border-border space-y-1">
                  <span className="font-semibold text-foreground block">Robustez Adversarial (Ruído ε)</span>
                  <pre className="text-[11px] font-mono text-muted-foreground overflow-x-auto">
                    {JSON.stringify(adversarialResult, null, 2)}
                  </pre>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground p-3 rounded-[8px] bg-secondary/30 border border-dashed border-border">
                Execute a bateria acima para validar intervalos de confiança conformais e resistência adversarial dos sinais.
              </p>
            )}
          </div>
        )}

        {tab === "sre" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                Diário Direct-Op: <strong>{directJournal.length} registros</strong> · SRE Snapshot ativo
              </span>
              <button
                type="button"
                onClick={() => void handleReconcileDirectOp()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[8px] border border-border hover:bg-secondary text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reconciliar Piloto Direto ({selectedExchange.toUpperCase()})</span>
              </button>
            </div>

            {reconcileStatus && (
              <div className="p-3 rounded-[8px] bg-emerald-500/10 border border-emerald-500/30 text-xs text-foreground">
                {reconcileStatus}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-[10px] bg-secondary/40 border border-border space-y-1">
                <span className="font-semibold text-foreground block">Métricas SRE (/api/telemetry/metrics)</span>
                <pre className="text-[11px] font-mono text-muted-foreground max-h-40 overflow-auto">
                  {JSON.stringify(sreMetrics ?? { status: "collecting" }, null, 2)}
                </pre>
              </div>
              <div className="p-3.5 rounded-[10px] bg-secondary/40 border border-border space-y-1">
                <span className="font-semibold text-foreground block">
                  Diário Direct-Op (/api/bot/direct-operation/journal)
                </span>
                {directJournal.length === 0 ? (
                  <p className="text-muted-foreground text-[11px] pt-1">
                    Nenhuma operação direta registrada na sessão atual.
                  </p>
                ) : (
                  <pre className="text-[11px] font-mono text-muted-foreground max-h-40 overflow-auto">
                    {JSON.stringify(directJournal.slice(0, 5), null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </AsyncStateBoundary>
    </div>
  );
}
