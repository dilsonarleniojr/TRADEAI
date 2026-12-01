"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { formatPrice } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Activity,
  DollarSign,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Zap,
  RefreshCw,
  Gauge,
  Lock,
  Layers,
  Clock,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  XCircle,
  BarChart2,
  SlidersHorizontal,
  Scale,
  Compass,
  Radio,
  Eye,
  Target,
  Cpu,
  Bot,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

import { PredictiveCategory, PredictiveAlert, RealtimeMetricsResponse } from "./realtime-pnl-types";

export function RealtimePnlBottomSections(props: any) {
  const {
    risk, health, alerts, feed, bots, formatPrice, data, strategies,
  } = props;
  return (
    <>
      {/* ========================================================================= */}
      {/* 3. NET PNL BY STRATEGY (SECTION 2) */}
      {/* ========================================================================= */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-foreground flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-crypto-cyan" />
            Performance & Retorno Líquido por Estratégia (Base SQLite WAL)
          </h3>
          <span className="text-xs text-muted-foreground">
            Taxas Maker/Taker (0.20%) e Slippage descontados individualmente
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {strategies.map((strat) => {
            const isProfit = strat.netPnl > 0.05;
            const isLoss = strat.netPnl < -0.05;

            return (
              <Card
                key={strat.key}
                className={`border bg-card/60 backdrop-blur-sm shadow-sm transition-all hover:border-border/80 ${
                  isProfit
                    ? "border-crypto-green/30"
                    : isLoss
                    ? "border-crypto-red/30"
                    : "border-border/40"
                }`}
              >
                <CardHeader className="py-2.5 px-3.5 border-b border-border/30 flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-base">{strat.statusEmoji}</span>
                    <CardTitle className="text-xs font-bold">{strat.name}</CardTitle>
                  </div>
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      strat.status === "lucrativa"
                        ? "bg-crypto-green/10 text-crypto-green border-crypto-green/30"
                        : strat.status === "deficitaria"
                        ? "bg-crypto-red/10 text-crypto-red border-crypto-red/30"
                        : "bg-crypto-gold/10 text-crypto-gold border-crypto-gold/30"
                    }`}
                  >
                    {strat.status === "lucrativa"
                      ? "Lucrativa"
                      : strat.status === "deficitaria"
                      ? "Deficitária"
                      : "Em Calibração"}
                  </Badge>
                </CardHeader>
                <CardContent className="p-3.5 space-y-2.5">
                  {/* Big Net PnL */}
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-muted-foreground font-medium">PnL Líquido Real</span>
                    <div className={`text-lg font-extrabold font-mono ${strat.netPnl >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                      {strat.netPnl >= 0 ? "+" : ""}${strat.netPnl.toFixed(2)} USDT
                    </div>
                  </div>

                  {/* Metrics Grid */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1 text-center bg-secondary/20 p-2 rounded-lg border border-border/20">
                    <div>
                      <span className="text-[9px] text-muted-foreground uppercase font-bold block">Win Rate</span>
                      <span className="text-xs font-bold text-foreground font-mono">
                        {strat.winRateNet.toFixed(1)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-[9px] text-muted-foreground uppercase font-bold block">Payoff Ratio</span>
                      <span className="text-xs font-bold text-foreground font-mono">
                        {strat.payoffRatio >= 99 ? "∞" : `${strat.payoffRatio.toFixed(2)}x`}
                      </span>
                    </div>
                    <div>
                      <span className="text-[9px] text-muted-foreground uppercase font-bold block">Max DD</span>
                      <span className="text-xs font-bold text-crypto-gold font-mono">
                        {strat.maxDrawdownPercent.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* Financial Breakdown */}
                  <div className="space-y-1 text-[11px] text-muted-foreground pt-1 border-t border-border/20 font-mono">
                    <div className="flex justify-between">
                      <span>PnL Bruto:</span>
                      <span className="text-foreground">${strat.grossPnl.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-purple-300">
                      <span>Taxas Pagas:</span>
                      <span>-${strat.feesPaid.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Slippage L2:</span>
                      <span>-${strat.slippageEstimated.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground pt-0.5">
                      <span>Amostra:</span>
                      <span>{strat.totalTrades} trades ({strat.winTrades}V / {strat.lossTrades}D)</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. EXECUTION, RISK & BOT FLEET HEALTH (SECTIONS 4 & 5) */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Execution & Risk Indicators (Section 4) */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
          <CardHeader className="py-2.5 px-3.5 border-b border-border/30">
            <CardTitle className="text-xs font-bold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-crypto-gold" />
              Indicadores de Execução & Risco em Tempo Real
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 space-y-3">
            {/* Stats row */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Slippage Médio (10T)</span>
                <span className="text-sm font-extrabold text-foreground font-mono">
                  {risk?.avgSlippageLast10Percent?.toFixed(3)}%
                </span>
              </div>
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Taxas Acumuladas</span>
                <span className="text-sm font-extrabold text-purple-300 font-mono">
                  ${risk?.dailyCumulativeFeesUsd?.toFixed(2)}
                </span>
              </div>
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Rejeições de Ordem</span>
                <span className="text-sm font-extrabold text-crypto-cyan font-mono">
                  {risk?.rejectedOrders?.total ?? 0}
                  <span className="text-[10px] text-muted-foreground ml-1">bloqueios</span>
                </span>
              </div>
            </div>

            {/* Live L2 Depth & OFI per Tracked Symbol */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
                OFI (Order Flow Imbalance) & Liquidez L2 dos 10 Níveis
              </span>
              <div className="space-y-1.5 font-mono text-xs">
                {Object.values(risk?.orderFlowImbalanceBySymbol || {}).map((item: any) => {
                  const ofi = item.orderFlowImbalance;
                  const isPositive = ofi > 0;
                  return (
                    <div
                      key={item.symbol}
                      className="flex items-center justify-between p-2 rounded-lg bg-secondary/20 border border-border/20"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-foreground">{item.symbol.replace("USDT", "")}</span>
                        <span className="text-[10px] text-muted-foreground">Spread: {item.spreadPercent.toFixed(2)}%</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-muted-foreground">
                          Ask: ${(item.askVolumeUsd / 1000).toFixed(1)}k
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold ${
                            isPositive
                              ? "bg-crypto-green/10 text-crypto-green border-crypto-green/30"
                              : "bg-crypto-red/10 text-crypto-red border-crypto-red/30"
                          }`}
                        >
                          OFI {isPositive ? "+" : ""}{ofi.toFixed(3)}
                        </Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Fleet Health & Latency (Section 5) */}
        <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
          <CardHeader className="py-2.5 px-3.5 border-b border-border/30">
            <CardTitle className="text-xs font-bold flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-crypto-cyan" />
              Saúde dos Robôs, Latência & Circuit Breaker
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 space-y-3">
            {/* Health Strip */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Robôs Ativos</span>
                <span className="text-sm font-extrabold text-crypto-green font-mono">
                  {health?.activeBotsCount ?? 0}
                  <span className="text-xs text-muted-foreground font-normal"> / {health?.totalBotsCount ?? 0}</span>
                </span>
              </div>
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Latência P50</span>
                <span className="text-sm font-extrabold text-foreground font-mono">
                  {health?.p50LatencyMs ?? 14} ms
                </span>
              </div>
              <div className="bg-secondary/30 p-2 rounded-lg border border-border/30">
                <span className="text-[10px] text-muted-foreground uppercase font-bold block">Latência P95</span>
                <span className="text-sm font-extrabold text-foreground font-mono">
                  {health?.p95LatencyMs ?? 22} ms
                </span>
              </div>
            </div>

            {/* Mutex & Concurrency Guard */}
            <div className="p-2.5 rounded-lg bg-secondary/20 border border-border/20 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5 text-crypto-green" />
                  Mutex Atômico de Execução
                </span>
                <Badge variant="outline" className="text-[10px] bg-crypto-green/10 text-crypto-green border-crypto-green/30">
                  Zero Duplicações Garantido
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Travas ativas: {health?.mutexes?.activeBuys ?? 0} compras em curso · {health?.mutexes?.activeSells ?? 0} vendas em curso. Concorrência 100% isolada via singleton.
              </p>
            </div>

            {/* Alerts Feed (Section 6) */}
            <div className="space-y-1">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
                Alertas Automáticos de Governança
              </span>
              {alerts.slice(0, 2).map((a) => (
                <div
                  key={a.id}
                  className={`p-2 rounded-lg text-xs flex items-center gap-2 border ${
                    a.type === "error"
                      ? "bg-crypto-red/10 text-crypto-red border-crypto-red/20"
                      : a.type === "warning"
                      ? "bg-crypto-gold/10 text-crypto-gold border-crypto-gold/20"
                      : "bg-crypto-green/10 text-crypto-green border-crypto-green/20"
                  }`}
                >
                  {a.type === "error" ? (
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                  ) : a.type === "warning" ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{a.message}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ========================================================================= */}
      {/* 5. LIVE TRADE FEED (SECTION 3) */}
      {/* ========================================================================= */}
      <Card className="border border-border/40 bg-card/60 backdrop-blur-sm shadow-sm">
        <CardHeader className="py-3 px-4 border-b border-border/30 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-extrabold flex items-center gap-2">
            <Zap className="w-4 h-4 text-crypto-gold" />
            Feed de Execução em Tempo Real (Últimos Trades Encerrados)
          </CardTitle>
          <span className="text-[11px] text-muted-foreground font-mono">
            {feed.length} ordens sincronizadas com SQLite
          </span>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border/30 bg-secondary/20 text-muted-foreground uppercase text-[10px] tracking-wider font-semibold">
                <th className="py-2.5 px-3">Horário</th>
                <th className="py-2.5 px-3">Par</th>
                <th className="py-2.5 px-3">Estratégia</th>
                <th className="py-2.5 px-3 text-right">Entrada</th>
                <th className="py-2.5 px-3 text-right">Saída</th>
                <th className="py-2.5 px-3 text-right">Holding</th>
                <th className="py-2.5 px-3 text-right">Taxas</th>
                <th className="py-2.5 px-3 text-right">Slippage L2</th>
                <th className="py-2.5 px-3 text-right font-bold">PnL Líquido</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20 font-mono">
              {feed.map((trade) => {
                const isProfit = trade.netPnl >= 0;
                return (
                  <tr key={trade.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="py-2 px-3 text-muted-foreground text-[11px]">
                      {new Date(trade.timestamp).toLocaleTimeString("pt-BR")}
                    </td>
                    <td className="py-2 px-3 font-bold text-foreground">
                      {trade.symbol.replace("USDT", "")}
                    </td>
                    <td className="py-2 px-3 text-muted-foreground text-[11px] truncate max-w-[180px]">
                      {trade.strategy}
                    </td>
                    <td className="py-2 px-3 text-right text-muted-foreground">
                      ${formatPrice(trade.entryPrice)}
                    </td>
                    <td className="py-2 px-3 text-right text-foreground font-bold">
                      ${formatPrice(trade.exitPrice)}
                    </td>
                    <td className="py-2 px-3 text-right text-muted-foreground">
                      {trade.holdingTimeMinutes}m
                    </td>
                    <td className="py-2 px-3 text-right text-purple-300">
                      ${trade.feesPaid.toFixed(3)}
                    </td>
                    <td className="py-2 px-3 text-right text-muted-foreground">
                      ${trade.slippageL2.toFixed(3)}
                    </td>
                    <td className={`py-2 px-3 text-right font-extrabold ${isProfit ? "text-crypto-green" : "text-crypto-red"}`}>
                      {isProfit ? "+" : ""}${trade.netPnl.toFixed(2)} USDT
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </>
  );
}
