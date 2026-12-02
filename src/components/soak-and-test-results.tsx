"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, CheckCircle2, AlertTriangle, Play } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";

export function SoakAndTestResults() {
  const [soak, setSoak] = useState<any>(null);
  const [tests, setTests] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [runningTests, setRunningTests] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [chartMode, setChartMode] = useState<"ram" | "pnl">("ram");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, tRes] = await Promise.all([
        fetch("/api/ai/soak-status").then((r) => r.json()),
        fetch("/api/ai/test-results").then((r) => r.json()),
      ]);
      setSoak(sRes);
      setTests(tRes);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(loadAll, 30_000);
    return () => clearInterval(t);
  }, [autoRefresh, loadAll]);

  const handleRerunTests = async () => {
    setRunningTests(true);
    try {
      const res = await fetch("/api/ai/test-results", { method: "POST" });
      const j = await res.json();
      setTests(j);
    } finally {
      setRunningTests(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            Auto-refresh (30s)
          </label>
        </div>
        <Button size="sm" variant="outline" onClick={loadAll} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      {!soak || soak.empty ? (
        <Card>
          <CardContent className="p-6 text-center space-y-2">
            <AlertTriangle className="w-7 h-7 mx-auto text-amber-400" />
            <p className="text-sm font-medium">Teste de Longo Prazo ainda não iniciado</p>
            <p className="text-xs text-muted-foreground">
              Execute <code>systemctl --user start tradeai-soak</code> para iniciar o Forward-Testing 24/7.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className={soak.verdict === "GO" ? "border-emerald-500/40" : "border-amber-500/40"}>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold">
                  Veredito: {soak.verdict === "GO" ? "APROVADO PARA PRODUÇÃO" : "EM VALIDAÇÃO / NO-GO"}
                </span>
                <Badge variant={soak.verdict === "GO" ? "default" : "outline"}>{soak.verdict}</Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                {(soak.criteria || []).map((c: any) => (
                  <div key={c.label} className="p-2 rounded border bg-background/50">
                    <div className="flex items-center gap-1 font-medium">
                      {c.passed ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />}
                      {c.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{c.current}</div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Card><CardContent className="p-3"><div className="text-muted-foreground">Dias / Uptime</div><div className="text-base font-bold">{soak.days_running}d • {soak.uptime_pct}%</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-muted-foreground">RAM Atual (Δ 24h)</div><div className="text-base font-bold">{soak.ram_mb_current} MB ({soak.ram_delta_24h_mb >= 0 ? "+" : ""}{soak.ram_delta_24h_mb})</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-muted-foreground">PnL Líquido</div><div className="text-base font-bold">${soak.pnl_usdt} ({soak.pnl_pct}%)</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-muted-foreground">PF / Win Rate</div><div className="text-base font-bold">{soak.profit_factor} • {soak.win_rate}%</div></CardContent></Card>
          </div>

          {Array.isArray(soak.series) && soak.series.length > 0 && (
            <Card>
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-sm">Telemetria & Evolução</CardTitle>
                <div className="flex gap-1">
                  <Button size="sm" variant={chartMode === "ram" ? "default" : "outline"} onClick={() => setChartMode("ram")} className="h-7 text-[11px]">Saúde (RAM)</Button>
                  <Button size="sm" variant={chartMode === "pnl" ? "default" : "outline"} onClick={() => setChartMode("pnl")} className="h-7 text-[11px]">Uptime (s)</Button>
                </div>
              </CardHeader>
              <CardContent className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={soak.series}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                    <XAxis dataKey="idx" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey={chartMode === "ram" ? "rss_mb" : "uptime_sec"} stroke="#3b82f6" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </>
      )}

      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm">Suite de Testes Automatizados (QA & Fail-Safe)</CardTitle>
          <Button size="sm" onClick={handleRerunTests} disabled={runningTests} className="h-8 text-xs">
            {runningTests ? <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Play className="w-3.5 h-3.5 mr-1" />}
            Reexecutar Testes
          </Button>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {!tests || tests.empty ? (
            <p className="text-muted-foreground">Nenhuma execução registrada ainda. Clique em <strong>Reexecutar Testes</strong>.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {(tests.suites || []).map((s: any) => (
                <Badge key={s.name} variant={s.failed === 0 ? "default" : "destructive"}>
                  {s.name}: {s.passed} pass / {s.failed} fail
                </Badge>
              ))}
              <span className="text-muted-foreground ml-auto">{new Date(tests.timestamp).toLocaleString("pt-BR")}</span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
