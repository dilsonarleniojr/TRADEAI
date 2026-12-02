"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, TrendingUp, TrendingDown, ShieldAlert, BarChart3, Play, Square } from "lucide-react";
import dynamic from "next/dynamic";
const SoakAndTestResults = dynamic(
  () => import("@/components/soak-and-test-results").then((m) => m.SoakAndTestResults),
  { ssr: false }
);
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";

interface TradeItem {
  timestamp: number;
  symbol: string;
  action: "BUY" | "SELL";
  outcome: "TP" | "SL" | "EXPIRED";
  entry_exec: number;
  exit_exec: number;
  pnl_usdt: number;
  pnl_pct: number;
  r_multiple: number;
  fee_usdt: number;
  candles_held: number;
}

interface ProfitabilityPayload {
  empty?: boolean;
  file?: string;
  reports?: string[];
  metrics?: {
    total_trades: number;
    wins: number;
    losses: number;
    hold_count: number;
    error_count: number;
    initial_capital_usdt: number;
    net_pnl_usdt: number;
    net_pnl_pct: number;
    win_rate_pct: number;
    payoff_ratio: number;
    profit_factor: number;
    expectancy_usdt: number;
    expectancy_r: number;
    max_drawdown_pct: number;
    max_losing_streak: number;
    buy_and_hold_pct: number;
    gatekeeper_audit?: {
      vetoed_count: number;
      vetoed_hypothetical_pnl_usdt: number;
    };
  };
  trades?: TradeItem[];
}

export function AiProfitabilityDashboard() {
  const [data, setData] = useState<ProfitabilityPayload | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [outcomeFilter, setOutcomeFilter] = useState<"ALL" | "TP" | "SL" | "EXPIRED">("ALL");
  const [runSymbol, setRunSymbol] = useState("BTCUSDT");
  const [runDays, setRunDays] = useState(7);
  const [runTimeframe, setRunTimeframe] = useState<"15m" | "1h" | "4h">("15m");
  const [runMaxCalls, setRunMaxCalls] = useState(30);
  const [jobState, setJobState] = useState<{ jobId?: string; status: string; elapsedMs?: number; error?: string; lastLog?: string }>({ status: "idle" });
  const [activeSubTab, setActiveSubTab] = useState<"profitability" | "soak">("profitability");
  const [soakStatus, setSoakStatus] = useState<{ daysRunning: number; uptimePct: number; rssMb: number; forwardTrades: number; verdict: string } | null>(null);

  const loadReport = useCallback(async (file?: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = file ? `?file=${encodeURIComponent(file)}` : "";
      const res = await fetch(`/api/ai/profitability${qs}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
      if (json.file) setSelectedFile(json.file);
    } catch (e: any) {
      setError(e?.message || "Erro ao carregar relatório.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport();
    fetch("/api/ai/soak-status").then((r) => (r.ok ? r.json() : null)).then((j) => j && setSoakStatus(j)).catch(() => {});
  }, [loadReport]);

  useEffect(() => {
    if (jobState.status !== "running") return;
    const timer = setInterval(async () => {
      try {
        const qs = jobState.jobId ? `?jobId=${encodeURIComponent(jobState.jobId)}` : "";
        const res = await fetch(`/api/ai/profitability/run${qs}`);
        const j = await res.json();
        const lastLog = Array.isArray(j.logs) && j.logs.length > 0 ? j.logs[j.logs.length - 1] : undefined;
        setJobState({ jobId: j.jobId, status: j.status, elapsedMs: j.elapsedMs, error: j.error, lastLog });
        if (j.status === "completed") {
          await loadReport(j.reportFile);
        }
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [jobState.status, jobState.jobId, loadReport]);

  const handleRunEvaluation = async () => {
    setError(null);
    try {
      const res = await fetch("/api/ai/profitability/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: runSymbol,
          days: runDays,
          timeframe: runTimeframe,
          maxCalls: runMaxCalls,
          mode: "replay",
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setJobState({ jobId: j.jobId, status: "running", elapsedMs: 0 });
    } catch (e: any) {
      setError(e?.message || "Falha ao iniciar avaliação.");
    }
  };

  const handleCancelEvaluation = async () => {
    if (!jobState.jobId) return;
    await fetch(`/api/ai/profitability/run?jobId=${encodeURIComponent(jobState.jobId)}`, { method: "DELETE" });
    setJobState((prev) => ({ ...prev, status: "failed", error: "Cancelado pelo usuário." }));
  };

  const equityData = useMemo(() => {
    const trades = data?.trades || [];
    const init = data?.metrics?.initial_capital_usdt || 1000;
    const bhTotal = data?.metrics?.buy_and_hold_pct || 0;
    let eq = init;
    return trades.map((t, idx) => {
      eq += t.pnl_usdt;
      const bhEq = init * (1 + ((bhTotal / 100) * (idx + 1)) / Math.max(1, trades.length));
      return {
        idx: `#${idx + 1}`,
        date: new Date(t.timestamp).toLocaleDateString("pt-BR"),
        aiEquity: Number(eq.toFixed(2)),
        buyHoldEquity: Number(bhEq.toFixed(2)),
      };
    });
  }, [data]);

  const filteredTrades = useMemo(() => {
    const list = data?.trades || [];
    if (outcomeFilter === "ALL") return list;
    return list.filter((t) => t.outcome === outcomeFilter);
  }, [data, outcomeFilter]);

  if (loading && !data) {
    return <div className="p-6 text-sm text-muted-foreground">Carregando relatórios de lucratividade...</div>;
  }

  if (error) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="p-6 flex items-center justify-between">
          <span className="text-sm text-destructive">{error}</span>
          <Button size="sm" variant="outline" onClick={() => loadReport(selectedFile)}>Tentar novamente</Button>
        </CardContent>
      </Card>
    );
  }

  const runControlBar = (
    <Card>
      <CardContent className="p-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold mr-1">Nova Avaliação:</span>
        <select value={runSymbol} onChange={(e) => setRunSymbol(e.target.value)} className="h-8 rounded border bg-background px-2">
          {["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={runDays} onChange={(e) => setRunDays(Number(e.target.value))} className="h-8 rounded border bg-background px-2">
          <option value={7}>7d</option>
          <option value={14}>14d</option>
          <option value={30}>30d</option>
        </select>
        <select value={runTimeframe} onChange={(e) => setRunTimeframe(e.target.value as any)} className="h-8 rounded border bg-background px-2">
          <option value="15m">15m</option>
          <option value="1h">1h</option>
          <option value="4h">4h</option>
        </select>
        <input
          type="number"
          min={5}
          max={100}
          value={runMaxCalls}
          onChange={(e) => setRunMaxCalls(Math.min(100, Math.max(5, Number(e.target.value) || 30)))}
          className="h-8 w-16 rounded border bg-background px-2"
          title="Limite de chamadas (controle de custo)"
        />
        {jobState.status === "running" ? (
          <>
            <Button size="sm" disabled className="h-8 text-xs">
              <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" />
              Executando ({Math.round((jobState.elapsedMs || 0) / 1000)}s)
            </Button>
            <Button size="sm" variant="destructive" onClick={handleCancelEvaluation} className="h-8 text-xs">
              <Square className="w-3 h-3 mr-1" /> Cancelar
            </Button>
          </>
        ) : (
          <Button size="sm" onClick={handleRunEvaluation} className="h-8 text-xs">
            <Play className="w-3.5 h-3.5 mr-1" /> Executar Avaliação
          </Button>
        )}
        {jobState.status === "failed" && jobState.error && (
          <span className="text-rose-400 text-[11px]">{jobState.error}</span>
        )}
      </CardContent>
    </Card>
  );

  const subTabBar = (
    <div className="flex gap-2 border-b pb-2">
      <Button size="sm" variant={activeSubTab === "profitability" ? "default" : "outline"} onClick={() => setActiveSubTab("profitability")} className="h-8 text-xs">
        Lucratividade Real (Replay/Audit)
      </Button>
      <Button size="sm" variant={activeSubTab === "soak" ? "default" : "outline"} onClick={() => setActiveSubTab("soak")} className="h-8 text-xs">
        Validação & Longo Prazo
      </Button>
    </div>
  );

  if (activeSubTab === "soak") {
    return (
      <div className="space-y-4">
        {subTabBar}
        <SoakAndTestResults />
      </div>
    );
  }

  if (!data || data.empty || !data.metrics) {
    return (
      <div className="space-y-4">
        {subTabBar}
        {runControlBar}
        <Card>
          <CardContent className="p-8 text-center space-y-2">
            <BarChart3 className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="text-sm font-medium">Nenhum relatório gerado</p>
            <p className="text-xs text-muted-foreground">
              Clique em <strong>Executar Avaliação</strong> acima ou rode <code>python3 scripts/evaluate_ai_profitability.py</code>.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const m = data.metrics;
  const alpha = Number((m.net_pnl_pct - m.buy_and_hold_pct).toFixed(2));
  const pfColor = m.profit_factor >= 1.3 ? "text-emerald-400" : m.profit_factor >= 1.0 ? "text-amber-400" : "text-rose-400";

  return (
    <div className="space-y-4">
      {subTabBar}
      {soakStatus && (
        <Card>
          <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold">Soak Test 24/7 (Forward-Testing):</span>
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>Dias: {soakStatus.daysRunning}</span>
              <span>Uptime: {soakStatus.uptimePct}%</span>
              <span>RAM: {soakStatus.rssMb} MB</span>
              <span>Trades: {soakStatus.forwardTrades}</span>
              <Badge variant={soakStatus.verdict === "GO" ? "default" : "outline"}>{soakStatus.verdict}</Badge>
            </div>
          </CardContent>
        </Card>
      )}
      {runControlBar}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <select
            value={selectedFile}
            onChange={(e) => loadReport(e.target.value)}
            className="h-9 rounded-md border bg-background px-3 text-xs"
          >
            {(data.reports || []).map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <Badge variant="outline" className="text-[11px]">Capital: ${m.initial_capital_usdt}</Badge>
        </div>
        <Button size="sm" variant="outline" onClick={() => loadReport(selectedFile)} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardHeader className="pb-1"><CardTitle className="text-xs text-muted-foreground">PnL Líquido</CardTitle></CardHeader>
          <CardContent>
            <div className={`text-xl font-bold flex items-center gap-1 ${m.net_pnl_usdt >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {m.net_pnl_usdt >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              ${m.net_pnl_usdt.toFixed(2)} ({m.net_pnl_pct >= 0 ? "+" : ""}{m.net_pnl_pct}%)
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">Alpha vs Buy&Hold: {alpha >= 0 ? "+" : ""}{alpha}%</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1"><CardTitle className="text-xs text-muted-foreground">Profit Factor</CardTitle></CardHeader>
          <CardContent>
            <div className={`text-xl font-bold ${pfColor}`}>{m.profit_factor.toFixed(2)}</div>
            <p className="text-[11px] text-muted-foreground mt-1">Expectância: ${m.expectancy_usdt} ({m.expectancy_r}R)</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1"><CardTitle className="text-xs text-muted-foreground">Win Rate & Payoff</CardTitle></CardHeader>
          <CardContent>
            <div className="text-xl font-bold">{m.win_rate_pct}%</div>
            <p className="text-[11px] text-muted-foreground mt-1">{m.wins}W / {m.losses}L • Payoff {m.payoff_ratio}x</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1"><CardTitle className="text-xs text-muted-foreground">Max Drawdown</CardTitle></CardHeader>
          <CardContent>
            <div className="text-xl font-bold text-rose-400">{m.max_drawdown_pct}%</div>
            <p className="text-[11px] text-muted-foreground mt-1">Max Losing Streak: {m.max_losing_streak}</p>
          </CardContent>
        </Card>
      </div>

      {equityData.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Curva de Capital (IA Líquido vs Buy & Hold)</CardTitle></CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={equityData}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="idx" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} domain={["auto", "auto"]} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="aiEquity" name="Capital IA (USDT)" stroke="#10b981" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="buyHoldEquity" name="Buy & Hold (USDT)" stroke="#64748b" strokeWidth={1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {m.gatekeeper_audit && (
        <Card>
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>
                <strong>Auditoria do Gatekeeper:</strong> {m.gatekeeper_audit.vetoed_count} sinais vetados (R:R &lt; 2.0) • {m.hold_count} HOLD • {m.error_count} erros
              </span>
            </div>
            <span className="font-mono">
              PnL hipotético vetado: ${m.gatekeeper_audit.vetoed_hypothetical_pnl_usdt.toFixed(2)}
            </span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm">Trades Auditados ({filteredTrades.length})</CardTitle>
          <div className="flex gap-1">
            {(["ALL", "TP", "SL", "EXPIRED"] as const).map((f) => (
              <Button key={f} size="sm" variant={outcomeFilter === f ? "default" : "outline"} onClick={() => setOutcomeFilter(f)} className="h-7 text-[11px]">
                {f === "ALL" ? "Todos" : f}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-muted-foreground text-left">
                <th className="py-2 pr-3">Data/Hora</th>
                <th className="py-2 pr-3">Ativo</th>
                <th className="py-2 pr-3">Direção</th>
                <th className="py-2 pr-3">Entrada</th>
                <th className="py-2 pr-3">Saída</th>
                <th className="py-2 pr-3">Motivo</th>
                <th className="py-2 pr-3">Taxa</th>
                <th className="py-2">PnL Líquido</th>
              </tr>
            </thead>
            <tbody>
              {filteredTrades.map((t, i) => (
                <tr key={i} className="border-b border-border/40">
                  <td className="py-2 pr-3">{new Date(t.timestamp).toLocaleString("pt-BR")}</td>
                  <td className="py-2 pr-3 font-medium">{t.symbol}</td>
                  <td className="py-2 pr-3">{t.action}</td>
                  <td className="py-2 pr-3 font-mono">{t.entry_exec}</td>
                  <td className="py-2 pr-3 font-mono">{t.exit_exec}</td>
                  <td className="py-2 pr-3"><Badge variant="outline">{t.outcome}</Badge></td>
                  <td className="py-2 pr-3 font-mono">${t.fee_usdt.toFixed(2)}</td>
                  <td className={`py-2 font-mono font-semibold ${t.pnl_usdt >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    ${t.pnl_usdt.toFixed(2)} ({t.pnl_pct >= 0 ? "+" : ""}{t.pnl_pct}%)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
