"use client";

import React, { useState, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { formatCurrency } from "@/lib/format";
import { useUnifiedPortfolioMetrics } from "@/hooks/use-unified-portfolio-metrics";
import {
  AppBadge,
  AppButton,
  AppTable,
  AppTableHeaderRow,
  AppTableRow,
  EmptyStateView,
} from "./atoms";
import { cn } from "@/lib/utils";
import { Download, Wallet } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

export function PortfolioView() {
  const { trades, setActiveSection } = useCryptoStore(
    useShallow((s) => ({
      trades: s.trades,
      setActiveSection: s.setActiveSection,
    }))
  );

  const metrics = useUnifiedPortfolioMetrics();
  const [tableFilter, setTableFilter] = useState<"todos" | "ganhos" | "perdas" | "robos" | "ia">("todos");

  const displayRows = useMemo(() => {
    if (!trades || trades.length === 0) return [];
    return trades.map((t) => {
      const net = Number(t.netPnl ?? t.pnl ?? 0);
      const isGain = net >= 0;
      return {
        id: t.id,
        ativo: t.symbol,
        robo: t.botName || t.strategy || "Manual",
        entradaSaida: t.price ? formatCurrency(t.price) : "—",
        duracao: "Executado",
        resultado: formatCurrency(net, { showSign: true }),
        isGain,
        motivo: t.side === "BUY" ? "Compra executada" : "Venda executada",
        tipo: (t as { source?: string }).source === "ai" ? "ia" : "robos",
      };
    });
  }, [trades]);

  const filteredRows = useMemo(() => {
    if (tableFilter === "ganhos") return displayRows.filter((r) => r.isGain);
    if (tableFilter === "perdas") return displayRows.filter((r) => !r.isGain);
    if (tableFilter === "ia") return displayRows.filter((r) => r.tipo === "ia");
    if (tableFilter === "robos") return displayRows.filter((r) => r.tipo === "robos");
    return displayRows;
  }, [tableFilter, displayRows]);

  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;
    const header = "Ativo,Estrategia,Preco,Status,Resultado,Motivo\n";
    const body = filteredRows
      .map((r) => `"${r.ativo}","${r.robo}","${r.entradaSaida}","${r.duracao}","${r.resultado}","${r.motivo}"`)
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tradeai-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const isPositiveNet = metrics.netPnl >= 0;

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-bold leading-tight tracking-tight text-foreground">
            Carteira & Diário
          </h1>
          <p className="text-[12px] text-muted-foreground mt-1">
            Métricas consolidadas de resultado, taxa de acerto e histórico de execução
          </p>
        </div>
        <AppButton variant="secondary" onClick={handleExportCsv} disabled={filteredRows.length === 0}>
          <Download className="w-4 h-4" />
          <span>Exportar CSV</span>
        </AppButton>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-card border border-border rounded-[12px] shadow-sm p-6 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-muted-foreground">Resultado Líquido</span>
            <AppBadge variant={isPositiveNet ? "positive" : "negative"}>
              {metrics.totalOrders} ordens
            </AppBadge>
          </div>
          <div
            className={cn(
              "text-[24px] font-semibold tracking-tight tabular-nums",
              isPositiveNet ? "text-[#22C55E]" : "text-[#EF4444]"
            )}
          >
            {metrics.netPnlFormatted}
          </div>
          <p className="text-[12px] text-muted-foreground pt-2 border-t border-border">
            {metrics.totalOrders > 0
              ? `${metrics.winningTradesCount} ganhos · ${metrics.losingTradesCount} perdas`
              : "Sem operações fechadas na sessão."}
          </p>
        </div>

        <div className="bg-card border border-border rounded-[12px] shadow-sm p-6 space-y-2">
          <span className="text-[12px] font-medium text-muted-foreground block">Taxa de Acerto</span>
          <div className="text-[24px] font-semibold tracking-tight text-foreground tabular-nums">
            {metrics.winRateFormatted}
          </div>
          <p className="text-[12px] text-muted-foreground pt-2 border-t border-border">
            {metrics.winningTradesCount} ganhos, {metrics.losingTradesCount} perdas
          </p>
        </div>

        <div className="bg-card border border-border rounded-[12px] shadow-sm p-6 space-y-2">
          <span className="text-[12px] font-medium text-muted-foreground block">Fator de Lucro</span>
          <div className="text-[24px] font-semibold tracking-tight text-foreground tabular-nums">
            {metrics.closedTradesCount >= 1 ? `${metrics.profitFactor.toFixed(2)}x` : "—"}
          </div>
          <p className="text-[12px] text-muted-foreground pt-2 border-t border-border">
            {metrics.closedTradesCount >= 1
              ? `Payoff: ${metrics.payoffRatio.toFixed(2)}x`
              : "Aguardando operações fechadas"}
          </p>
        </div>
      </div>

      {/* Tabela de Trades (1 Surface -> Tabela 44px) */}
      <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[18px] font-semibold text-foreground">Histórico de Trades</h3>

          <div className="inline-flex p-0.5 bg-secondary rounded-[8px] border border-border text-xs">
            {[
              { id: "todos", label: "Todos" },
              { id: "ganhos", label: "Ganhos" },
              { id: "perdas", label: "Perdas" },
              { id: "robos", label: "Robôs" },
              { id: "ia", label: "IA" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTableFilter(f.id as typeof tableFilter)}
                className={cn(
                  "px-3 py-1 rounded-[6px] font-medium transition-colors duration-150 cursor-pointer",
                  tableFilter === f.id
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-6">
            <EmptyStateView
              title="Nenhuma operação registrada"
              description="Execute ordens no Smart Trading ou ative um robô para visualizar seu histórico aqui."
              icon={<Wallet className="w-5 h-5" />}
              action={
                <AppButton variant="primary" size="sm" onClick={() => setActiveSection("chart")}>
                  Ir para Smart Trading
                </AppButton>
              }
            />
          </div>
        ) : (
          <AppTable>
            <thead>
              <AppTableHeaderRow>
                <th className="px-6">Ativo</th>
                <th className="px-4">Estratégia</th>
                <th className="px-4 text-right">Preço</th>
                <th className="px-4">Status</th>
                <th className="px-4 text-right">Resultado</th>
                <th className="px-6">Motivo</th>
              </AppTableHeaderRow>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <AppTableRow key={row.id}>
                  <td className="px-6 font-semibold text-foreground font-mono">{row.ativo}</td>
                  <td className="px-4 text-muted-foreground">{row.robo}</td>
                  <td className="px-4 text-right text-muted-foreground">{row.entradaSaida}</td>
                  <td className="px-4 text-muted-foreground">{row.duracao}</td>
                  <td className="px-4 text-right">
                    <AppBadge variant={row.isGain ? "positive" : "negative"}>{row.resultado}</AppBadge>
                  </td>
                  <td className="px-6 text-muted-foreground">{row.motivo}</td>
                </AppTableRow>
              ))}
            </tbody>
          </AppTable>
        )}
      </section>
    </div>
  );
}
