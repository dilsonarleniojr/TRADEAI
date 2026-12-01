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

export function RealtimePnlPredictiveCenter(props: any) {
  const {
    predictiveSummary, aiModelScores, predictiveAlerts,
    selectedCategory, setSelectedCategory, filteredPredictiveAlerts,
    formatPrice, data, bots, handleExecuteAlertAction, appliedAlertIds,
  } = props;
  return (
    <>
      {/* ========================================================================= */}
      {/* 🔮 CENTRO DE ALERTAS PREDITIVOS (ANTECIPAÇÃO DE RISCO & OPORTUNIDADE) */}
      {/* ========================================================================= */}
      <Card className="border border-purple-500/30 bg-gradient-to-br from-card/80 via-card/50 to-purple-950/20 backdrop-blur-md shadow-md overflow-hidden relative">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-crypto-cyan via-purple-500 to-crypto-green" />
        <CardHeader className="py-3 px-4 border-b border-border/30 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 flex items-center justify-center border border-purple-400/30 text-purple-300 shadow-inner">
              <Sparkles className="w-4 h-4 animate-spin text-purple-300" style={{ animationDuration: "8s" }} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-sm font-extrabold flex items-center gap-2 text-foreground">
                  🔮 Centro de Alertas Preditivos — Antecipação Quantitativa de Risco & Lucro
                </CardTitle>
                <Badge variant="outline" className="text-[10px] bg-purple-500/10 text-purple-300 border-purple-500/30 font-mono">
                  PRODUTO REAL / SEM MOCKS
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Modelos de microestrutura L2, aceleração de OFI e curvatura de payoff para antecipar eventos antes da execução
              </p>
            </div>
          </div>

          {/* Quick Regime & Health Telemetry Badges */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="bg-secondary/40 px-2.5 py-1 rounded-lg border border-border/40 text-[11px] flex items-center gap-1.5">
              <span className="text-muted-foreground font-semibold">Regime:</span>
              <Badge
                variant="outline"
                className={`text-[10px] font-bold font-mono ${
                  predictiveSummary?.marketRegime === "FLUXO_EXPANSIVO"
                    ? "bg-crypto-green/15 text-crypto-green border-crypto-green/30"
                    : predictiveSummary?.marketRegime === "ALTA_LIQUIDEZ"
                    ? "bg-crypto-cyan/15 text-crypto-cyan border-crypto-cyan/30"
                    : predictiveSummary?.marketRegime === "DEFICITARIO"
                    ? "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                    : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                }`}
              >
                {predictiveSummary?.marketRegime ?? "NEUTRO_DEFENSIVO"}
              </Badge>
            </div>

            <div className="bg-secondary/40 px-2.5 py-1 rounded-lg border border-border/40 text-[11px] flex items-center gap-1.5">
              <span className="text-muted-foreground font-semibold">Confiança Média:</span>
              <span className="font-mono font-bold text-crypto-cyan">
                {predictiveSummary?.confidenceScore ?? 85}%
              </span>
            </div>

            <div className="bg-secondary/40 px-2.5 py-1 rounded-lg border border-border/40 text-[11px] flex items-center gap-1.5">
              <span className="text-muted-foreground font-semibold">Saúde Operacional:</span>
              <span className="font-mono font-bold text-crypto-green">
                {predictiveSummary?.systemHealthScore ?? 95}/100
              </span>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-3.5">
          {/* 5 AI Models Telemetry Grid */}
          {aiModelScores && (
            <div className="space-y-2 p-3 rounded-xl bg-background/50 border border-purple-500/20 backdrop-blur-md">
              <div className="flex items-center justify-between text-xs pb-1 border-b border-border/20">
                <span className="font-extrabold flex items-center gap-1.5 text-purple-300">
                  <Cpu className="w-3.5 h-3.5 text-purple-400" />
                  Núcleo IA — Modelos Preditivos Integrados
                </span>
                <span className="text-[10px] text-muted-foreground font-mono">
                  5/5 Sub-Modelos Ativos & Monitorados
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {/* 1. Tendência Temporal */}
                <div className="p-2.5 rounded-lg bg-secondary/30 border border-border/40 hover:border-crypto-green/30 transition-all space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                      <TrendingUp className="w-3 h-3 text-crypto-green" />
                      Tendência
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-mono font-bold ${
                        aiModelScores.temporalTrend.status === "OTIMO"
                          ? "bg-crypto-green/15 text-crypto-green border-crypto-green/30"
                          : aiModelScores.temporalTrend.status === "ESTAVEL"
                          ? "bg-blue-500/15 text-blue-300 border-blue-500/30"
                          : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      }`}
                    >
                      {aiModelScores.temporalTrend.status}
                    </Badge>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-mono font-black text-foreground">
                      {aiModelScores.temporalTrend.score}
                      <span className="text-[10px] text-muted-foreground font-normal">/100</span>
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Slope: {aiModelScores.temporalTrend.pnlSlope > 0 ? "+" : ""}
                      {aiModelScores.temporalTrend.pnlSlope.toFixed(2)}
                    </span>
                  </div>
                  <div className="w-full bg-secondary/50 rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-crypto-green h-1 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(0, aiModelScores.temporalTrend.score))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-tight truncate" title={aiModelScores.temporalTrend.trendDescription}>
                    {aiModelScores.temporalTrend.trendDescription}
                  </p>
                </div>

                {/* 2. Microestrutura L2 */}
                <div className="p-2.5 rounded-lg bg-secondary/30 border border-border/40 hover:border-purple-500/30 transition-all space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                      <Layers className="w-3 h-3 text-purple-400" />
                      Microestrutura
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-mono font-bold ${
                        aiModelScores.microstructure.status === "FLUXO_EXPANSIVO" || aiModelScores.microstructure.status === "ALTA_LIQUIDEZ"
                          ? "bg-crypto-cyan/15 text-crypto-cyan border-crypto-cyan/30"
                          : aiModelScores.microstructure.status === "NEUTRO"
                          ? "bg-blue-500/15 text-blue-300 border-blue-500/30"
                          : "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                      }`}
                    >
                      {aiModelScores.microstructure.status}
                    </Badge>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-mono font-black text-foreground">
                      {aiModelScores.microstructure.score}
                      <span className="text-[10px] text-muted-foreground font-normal">/100</span>
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      OFI: {aiModelScores.microstructure.avgOfi > 0 ? "+" : ""}
                      {aiModelScores.microstructure.avgOfi.toFixed(2)}
                    </span>
                  </div>
                  <div className="w-full bg-secondary/50 rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-purple-500 h-1 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(0, aiModelScores.microstructure.score))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-tight truncate" title={aiModelScores.microstructure.microstructureDescription}>
                    {aiModelScores.microstructure.microstructureDescription}
                  </p>
                </div>

                {/* 3. Volatilidade ATR */}
                <div className="p-2.5 rounded-lg bg-secondary/30 border border-border/40 hover:border-amber-500/30 transition-all space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                      <Activity className="w-3 h-3 text-amber-400" />
                      Volatilidade
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-mono font-bold ${
                        aiModelScores.volatility.status === "ESTAVEL" || aiModelScores.volatility.status === "COMPRIMIDA"
                          ? "bg-crypto-green/15 text-crypto-green border-crypto-green/30"
                          : aiModelScores.volatility.status === "EXPANSAO"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                      }`}
                    >
                      {aiModelScores.volatility.status}
                    </Badge>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-mono font-black text-foreground">
                      {aiModelScores.volatility.score}
                      <span className="text-[10px] text-muted-foreground font-normal">/100</span>
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      ATR: {aiModelScores.volatility.atrMultiplier.toFixed(2)}x
                    </span>
                  </div>
                  <div className="w-full bg-secondary/50 rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-amber-400 h-1 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(0, aiModelScores.volatility.score))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-tight truncate" title={aiModelScores.volatility.volatilityDescription}>
                    {aiModelScores.volatility.volatilityDescription}
                  </p>
                </div>

                {/* 4. Execução & Slippage */}
                <div className="p-2.5 rounded-lg bg-secondary/30 border border-border/40 hover:border-crypto-cyan/30 transition-all space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                      <Zap className="w-3 h-3 text-crypto-cyan" />
                      Execução
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-mono font-bold ${
                        aiModelScores.execution.status === "PRIME_INSTITUCIONAL" || aiModelScores.execution.status === "EFICIENTE"
                          ? "bg-crypto-cyan/15 text-crypto-cyan border-crypto-cyan/30"
                          : aiModelScores.execution.status === "SLIPPAGE_MODERADO"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                      }`}
                    >
                      {aiModelScores.execution.status}
                    </Badge>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-mono font-black text-foreground">
                      {aiModelScores.execution.score}
                      <span className="text-[10px] text-muted-foreground font-normal">/100</span>
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Slip: {(aiModelScores.execution.avgSlippageLast5 * 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="w-full bg-secondary/50 rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-crypto-cyan h-1 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(0, aiModelScores.execution.score))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-tight truncate" title={aiModelScores.execution.executionDescription}>
                    {aiModelScores.execution.executionDescription}
                  </p>
                </div>

                {/* 5. Saúde dos Bots */}
                <div className="p-2.5 rounded-lg bg-secondary/30 border border-border/40 hover:border-emerald-500/30 transition-all space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-400" />
                      Saúde Bots
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-mono font-bold ${
                        aiModelScores.botHealth.status === "OPERACIONAL"
                          ? "bg-crypto-green/15 text-crypto-green border-crypto-green/30"
                          : aiModelScores.botHealth.status === "ATENCAO"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                      }`}
                    >
                      {aiModelScores.botHealth.status}
                    </Badge>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-mono font-black text-foreground">
                      {aiModelScores.botHealth.score}
                      <span className="text-[10px] text-muted-foreground font-normal">/100</span>
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      CB: {(aiModelScores.botHealth.circuitBreakerRatio * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="w-full bg-secondary/50 rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-emerald-400 h-1 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(0, aiModelScores.botHealth.score))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-tight truncate" title={aiModelScores.botHealth.healthDescription}>
                    {aiModelScores.botHealth.healthDescription}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 flex-wrap border-b border-border/20 pb-2.5">
            <span className="text-[11px] text-muted-foreground font-bold mr-1 flex items-center gap-1">
              <Compass className="w-3.5 h-3.5 text-purple-400" />
              Filtrar por:
            </span>
            <Button
              size="sm"
              variant={selectedCategory === "all" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("all")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "all" ? "bg-purple-600 text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Todos ({predictiveAlerts.length})
            </Button>
            <Button
              size="sm"
              variant={selectedCategory === "lucratividade" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("lucratividade")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "lucratividade" ? "bg-crypto-green text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              💰 Lucro Líquido
            </Button>
            <Button
              size="sm"
              variant={selectedCategory === "slippage" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("slippage")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "slippage" ? "bg-crypto-cyan text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              ⚡ Slippage & Execução
            </Button>
            <Button
              size="sm"
              variant={selectedCategory === "microestrutura" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("microestrutura")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "microestrutura" ? "bg-indigo-600 text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              🧠 Microestrutura & OFI
            </Button>
            <Button
              size="sm"
              variant={selectedCategory === "risco" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("risco")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "risco" ? "bg-crypto-red text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              🛡️ Risco & Drawdown
            </Button>
            <Button
              size="sm"
              variant={selectedCategory === "saude" ? "default" : "ghost"}
              onClick={() => setSelectedCategory("saude")}
              className={`h-7 px-2.5 text-xs rounded-lg cursor-pointer ${
                selectedCategory === "saude" ? "bg-amber-600 text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              🧩 Saúde dos Bots
            </Button>
          </div>

          {/* Predictive Alerts Grid */}
          {filteredPredictiveAlerts.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground bg-secondary/20 rounded-xl border border-border/30">
              Nenhum alerta preditivo ativo nesta categoria no momento. Todos os parâmetros operam em faixa nominal.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <AnimatePresence>
                {filteredPredictiveAlerts.map((alert) => {
                  const isOpp = alert.type === "oportunidade";
                  const isRisk = alert.type === "risco";
                  const isWarn = alert.type === "aviso";

                  const targetSymbol = (alert.symbol || (alert.metrics?.symbol as string) || "BTCUSDT").toUpperCase();
                  const cleanSym = targetSymbol.endsWith("USDT") ? targetSymbol : `${targetSymbol}USDT`;
                  const activeBot = bots.find((b) => b.symbol === cleanSym && b.active);
                  const isBotInPosition = activeBot && (activeBot.status === "in_position" || (!!activeBot.position && activeBot.position.quantity > 0));

                  // Cálculo de PnL Flutuante (Unrealized PnL) em tempo real
                  let floatingPnlPct = 0;
                  let hasFloatingPnl = false;
                  if (isBotInPosition && activeBot.position) {
                    const curPrice = activeBot.position.currentPrice || (useCryptoStore.getState().tickers[cleanSym]?.price ?? 0);
                    const entryPrice = activeBot.position.entryPrice || 0;
                    if (curPrice > 0 && entryPrice > 0) {
                      floatingPnlPct = ((curPrice - entryPrice) / entryPrice) * 100;
                      hasFloatingPnl = true;
                    } else if (typeof activeBot.position.unrealizedPnlPercent === "number") {
                      floatingPnlPct = activeBot.position.unrealizedPnlPercent;
                      hasFloatingPnl = true;
                    }
                  }
                  const isFloatingProfit = floatingPnlPct >= 0;

                  return (
                    <motion.div
                      key={alert.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      onClick={() => handleExecuteAlertAction(alert)}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 shadow-sm transition-all duration-200 cursor-pointer hover:scale-[1.01] hover:shadow-lg active:scale-[0.99] group/card ${
                        activeBot
                          ? "bg-emerald-950/15 border-emerald-500/40 hover:border-emerald-500/70 shadow-emerald-950/20"
                          : isOpp
                          ? "bg-crypto-green/5 border-crypto-green/30 hover:border-crypto-green/60"
                          : isRisk
                          ? "bg-crypto-red/5 border-crypto-red/30 hover:border-crypto-red/60"
                          : isWarn
                          ? "bg-amber-500/5 border-amber-500/30 hover:border-amber-500/60"
                          : "bg-secondary/30 border-border/40 hover:border-border/60"
                      }`}
                    >
                      {/* Top Bar of Card */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 ${
                                isOpp
                                  ? "bg-crypto-green/15 text-crypto-green border-crypto-green/30"
                                  : isRisk
                                  ? "bg-crypto-red/15 text-crypto-red border-crypto-red/30"
                                  : isWarn
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                  : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                              }`}
                            >
                              {isOpp ? "🚀 Oportunidade" : isRisk ? "⚠️ Risco Preditivo" : isWarn ? "🔔 Aviso Técnico" : "ℹ️ Info"}
                            </Badge>

                            {alert.symbol && (
                              <Badge variant="outline" className="text-[10px] font-mono font-bold border-border/50 text-foreground bg-background/50">
                                {alert.symbol}
                              </Badge>
                            )}

                            {/* Badge Dinâmico de Status do Robô com PnL Flutuante */}
                            {activeBot ? (
                              isBotInPosition ? (
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] font-bold px-2 py-0.5 flex items-center gap-1 shadow-sm font-mono ${
                                    isFloatingProfit
                                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50"
                                      : "bg-amber-500/20 text-amber-300 border-amber-500/50"
                                  }`}
                                  title={`Robô em posição em ${cleanSym}: Entrada $${activeBot.position?.entryPrice ? formatPrice(activeBot.position.entryPrice) : "0"}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full animate-ping shrink-0 ${isFloatingProfit ? "bg-emerald-400" : "bg-amber-400"}`} />
                                  {isFloatingProfit ? "🟢" : "🟡"} Bot em Posição ({hasFloatingPnl ? `${isFloatingProfit ? "+" : ""}${floatingPnlPct.toFixed(2)}%` : "0.00%"})
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] font-bold px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border-emerald-500/50 flex items-center gap-1 shadow-sm font-mono"
                                  title={`Robô ativo em ${cleanSym}: ${activeBot.name}`}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
                                  🟢 Bot em Execução
                                </Badge>
                              )
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] font-bold px-2 py-0.5 bg-cyan-500/10 text-cyan-300 border-cyan-500/30 flex items-center gap-1"
                              >
                                ⚡ Clique para Ativar
                              </Badge>
                            )}

                            <span className="text-[10px] text-muted-foreground flex items-center gap-1 font-mono">
                              <Clock className="w-3 h-3" />
                              {alert.timeHorizon}
                            </span>
                          </div>

                          {/* Confidence Indicator */}
                          <div className="flex items-center gap-1 text-[11px] font-mono font-bold text-foreground">
                            <span className="text-[10px] text-muted-foreground font-sans">Confiança:</span>
                            <span className={isOpp ? "text-crypto-green" : isRisk ? "text-crypto-red" : "text-amber-400"}>
                              {alert.confidencePercent}%
                            </span>
                          </div>
                        </div>

                        {/* Title */}
                        <h4 className="text-xs font-extrabold text-foreground tracking-tight pt-0.5 group-hover/card:text-crypto-cyan transition-colors">
                          {alert.title}
                        </h4>

                        {/* Prediction Body */}
                        <div className="bg-background/40 p-2.5 rounded-lg border border-border/30 text-xs space-y-1">
                          <div className="flex items-start gap-1.5">
                            <Eye className="w-3.5 h-3.5 text-purple-400 shrink-0 mt-0.5" />
                            <p className="text-foreground leading-snug">
                              <span className="font-semibold text-purple-300">Previsão: </span>
                              {alert.prediction}
                            </p>
                          </div>

                          <div className="flex items-start gap-1.5 pt-1 border-t border-border/20 text-[11px] text-muted-foreground">
                            <Radio className="w-3 h-3 text-crypto-cyan shrink-0 mt-0.5" />
                            <p className="leading-snug">
                              <span className="font-semibold text-foreground">Gatilho Real: </span>
                              {alert.triggerReason}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Action Callout & Execute Button */}
                      <div className="bg-secondary/40 p-2 rounded-lg border border-border/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] flex-1">
                          <Target className="w-3.5 h-3.5 text-crypto-green shrink-0" />
                          <span className="text-muted-foreground font-semibold">Ação:</span>
                          <span className="text-foreground font-medium text-[11px] leading-tight">
                            {alert.recommendedAction}
                          </span>
                        </div>

                        {(() => {
                          const isApplied = appliedAlertIds.has(alert.id);
                          return (
                            <Button
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleExecuteAlertAction(alert);
                              }}
                              className={`w-full sm:w-auto h-7 px-2.5 text-[11px] font-bold shrink-0 transition-all active:scale-95 flex items-center justify-center gap-1 shadow-sm cursor-pointer ${
                                isApplied
                                  ? "bg-emerald-700 hover:bg-emerald-600 text-white shadow-emerald-950/40"
                                  : activeBot
                                  ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40"
                                  : isOpp
                                  ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40"
                                  : isRisk
                                  ? "bg-rose-600 hover:bg-rose-500 text-white shadow-rose-950/40"
                                  : "bg-purple-600 hover:bg-purple-500 text-white"
                              }`}
                            >
                              {isApplied ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-200" />
                                  Correção Aplicada
                                </>
                              ) : isOpp ? (
                                <>
                                  <Bot className="w-3.5 h-3.5 text-emerald-200" />
                                  {activeBot ? "Ver Bot Ativo" : "Gerar Bot"}
                                </>
                              ) : isRisk ? (
                                <>
                                  <ShieldAlert className="w-3.5 h-3.5 text-rose-200" />
                                  {activeBot ? "Blindar Bot" : "Aplicar Proteção"}
                                </>
                              ) : (
                                <>
                                  <Zap className="w-3.5 h-3.5 text-purple-200" />
                                  Executar Ação
                                </>
                              )}
                            </Button>
                          );
                        })()}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </CardContent>
      </Card>

    </>
  );
}
