"use client";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { formatPrice } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { 
  TrendingUp, 
  TrendingDown, 
  Zap, 
  ShoppingCart, 
  Target, 
  RefreshCw, 
  Trash2, 
  Clock, 
  Wallet, 
  DollarSign,
  Shield,
  ShieldCheck,
  Lock,
  Timer,
  Scale,
  AlertTriangle,
  Layers,
  Loader2
} from "lucide-react";
import {
  validateQuickTradeExecution,
  stripQuoteAsset,
  formatQuantityByPrice,
} from "./quick-trade-guard";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useShallow } from "zustand/react/shallow";

export function QuickTradeSetupAndMargin(props: any) {
  const {
    tradePrefill, marginMode, setMarginMode,
    leverage, setLeverage, timeStopActive, setTimeStopActive,
    timeStopHours, setTimeStopHours, usdtAmount, cleanSym, clearTradePrefill, currentPrice, selectedSymbol,
    formatPrice, toast,
  } = props;
  return (
    <>
        {/* Banner de Setup Pré-Carregado do Estúdio Quant */}
        {tradePrefill && (tradePrefill.symbol === selectedSymbol || stripQuoteAsset(tradePrefill.symbol) === cleanSym) && (() => {
          const isPrefillFast = tradePrefill.horizon === "RAPIDO";
          const slDistancePct = tradePrefill.entryPrice && tradePrefill.stopLoss
            ? Math.abs(((tradePrefill.stopLoss - tradePrefill.entryPrice) / tradePrefill.entryPrice) * 100).toFixed(1)
            : "1.2";

          return (
            <div className="mb-3 p-3 rounded-xl border border-cyan-500/40 bg-gradient-to-r from-cyan-950/40 via-card/80 to-cyan-950/20 backdrop-blur-md shadow-lg shadow-cyan-950/20 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <div className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${tradePrefill.side === 'BUY' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                    <Zap className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-xs text-foreground">Setup Estúdio Quant</span>
                      <Badge
                        className={`${
                          tradePrefill.side === 'BUY'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        } text-[10px] font-bold px-2 py-0`}
                      >
                        {tradePrefill.side === 'BUY' ? 'ORDEM COMPRA (LONG)' : 'ORDEM VENDA (SHORT)'}
                      </Badge>
                      {tradePrefill.horizon && (
                        <Badge
                          className={cn(
                            "text-[10px] font-bold px-2 py-0",
                            isPrefillFast
                              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                              : "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
                          )}
                        >
                          {isPrefillFast ? "⚡ Day/Scalp (Rápida)" : "🏛️ Médio/Longo Prazo"}
                        </Badge>
                      )}
                      {tradePrefill.winProbability && (
                        <span className="text-[10px] text-emerald-400 font-mono">
                          {tradePrefill.winProbability}% Prob.
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                      <span>Entrada: <strong className="text-foreground">${tradePrefill.entryPrice || formatPrice(currentPrice)}</strong></span>
                      <span>•</span>
                      <span>Alvo: <strong className="text-emerald-400">${tradePrefill.takeProfit || tradePrefill.tp1}</strong></span>
                      <span>•</span>
                      <span>Stop: <strong className="text-rose-400">${tradePrefill.stopLoss}</strong></span>
                      {tradePrefill.riskReward && (
                        <>
                          <span>•</span>
                          <span className="text-cyan-300 font-bold">R:R {tradePrefill.riskReward}:1</span>
                        </>
                      )}
                    </div>

                    {/* Racional de Risco e Alavancagem Proporcional ao Horizonte */}
                    <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {isPrefillFast ? (
                        <div className="flex items-center gap-1.5 text-amber-300/90 bg-amber-950/40 border border-amber-500/30 px-2 py-0.5 rounded-md">
                          <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                          <span>Stop curto (~{slDistancePct}%): Alocação dinâmica calculada com Margem Isolada e trava Time-Stop de 4h.</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-emerald-300/90 bg-emerald-950/40 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                          <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span>Operação estritamente em Spot 1x para eliminar risco de liquidação em caudas de volatilidade (wicking).</span>
                        </div>
                      )}
                    </div>

                    {tradePrefill.source && (
                      <div className="text-[10px] text-cyan-400/80 flex items-center gap-1 pt-0.5">
                        <span>Fonte: {tradePrefill.source}</span>
                      </div>
                    )}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => clearTradePrefill()}
                  className="text-[11px] text-muted-foreground hover:text-foreground h-6 px-2 shrink-0"
                  title="Limpar configuração automática"
                >
                  Limpar
                </Button>
              </div>
            </div>
          );
        })()}

        {/* Gerenciador de Margem e Alavancagem Proporcional ao Horizonte */}
        <div className="mb-3 p-2.5 rounded-xl border border-border/60 bg-secondary/30 backdrop-blur-sm space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5 text-primary" />
              <span className="text-xs font-bold text-foreground">Gerenciador de Margem & Alavancagem</span>
            </div>
            {tradePrefill?.horizon ? (
              <Badge variant="outline" className={cn(
                "text-[9px] font-semibold",
                tradePrefill.horizon === "RAPIDO" ? "border-amber-500/50 text-amber-400 bg-amber-500/10" : "border-indigo-500/50 text-indigo-400 bg-indigo-500/10"
              )}>
                {tradePrefill.horizon === "RAPIDO" ? "⚡ Day/Scalp" : "🏛️ Médio/Longo"}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[9px] text-muted-foreground border-border/50">
                Padrão
              </Badge>
            )}
          </div>

          {/* Modo de Margem: Spot vs Isolada vs Cruzada */}
          <div className="grid grid-cols-3 gap-1 p-0.5 bg-background/80 rounded-lg border border-border/40">
            <button
              type="button"
              onClick={() => {
                setMarginMode("SPOT");
                setLeverage(1);
              }}
              className={cn(
                "py-1 text-[11px] font-bold rounded-md transition-all flex items-center justify-center gap-1",
                marginMode === "SPOT"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <ShieldCheck className="w-3 h-3" />
              Spot (1x)
            </button>
            <button
              type="button"
              disabled={tradePrefill?.horizon === "MEDIO_LONGO"}
              onClick={() => {
                if (tradePrefill?.horizon === "MEDIO_LONGO") return;
                setMarginMode("ISOLATED");
                if (leverage === 1) setLeverage(2);
              }}
              title={tradePrefill?.horizon === "MEDIO_LONGO" ? "Médio/Longo Prazo exige Spot para proteção contra liquidação" : "Margem Isolada"}
              className={cn(
                "py-1 text-[11px] font-bold rounded-md transition-all flex items-center justify-center gap-1",
                tradePrefill?.horizon === "MEDIO_LONGO"
                  ? "opacity-40 cursor-not-allowed text-muted-foreground"
                  : marginMode === "ISOLATED"
                    ? "bg-cyan-600 text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
              )}
            >
              {tradePrefill?.horizon === "MEDIO_LONGO" ? <Lock className="w-3 h-3" /> : <Shield className="w-3 h-3 text-cyan-400" />}
              Isolada
            </button>
            <button
              type="button"
              disabled={tradePrefill?.horizon === "MEDIO_LONGO"}
              onClick={() => {
                if (tradePrefill?.horizon === "MEDIO_LONGO") return;
                setMarginMode("CROSS");
                if (leverage === 1) setLeverage(2);
              }}
              title={tradePrefill?.horizon === "MEDIO_LONGO" ? "Médio/Longo Prazo exige Spot para proteção contra liquidação" : "Margem Cruzada"}
              className={cn(
                "py-1 text-[11px] font-bold rounded-md transition-all flex items-center justify-center gap-1",
                tradePrefill?.horizon === "MEDIO_LONGO"
                  ? "opacity-40 cursor-not-allowed text-muted-foreground"
                  : marginMode === "CROSS"
                    ? "bg-purple-600 text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
              )}
            >
              {tradePrefill?.horizon === "MEDIO_LONGO" ? <Lock className="w-3 h-3" /> : <Layers className="w-3 h-3 text-purple-400" />}
              Cruzada
            </button>
          </div>

          {/* Alavancagem e Trava Time-Stop */}
          {tradePrefill?.horizon === "MEDIO_LONGO" ? (
            <div className="flex items-center gap-1.5 p-2 rounded-lg bg-emerald-950/20 border border-emerald-500/20 text-[10px] text-emerald-300">
              <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                <strong>Spot 1x Mandatório</strong>: Proteção institucional ativada para impedir liquidações em caudas de volatilidade (wicking de mercado).
              </span>
            </div>
          ) : (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground flex items-center gap-1">
                  Alavancagem:
                  <strong className="text-foreground font-mono">{leverage}x</strong>
                </span>
                {/* Seletor rápido de Alavancagem */}
                <div className="flex items-center gap-1">
                  {[1, 2, 3].map((lvl) => (
                    <Button
                      key={lvl}
                      type="button"
                      variant={leverage === lvl ? "default" : "outline"}
                      size="sm"
                      onClick={() => {
                        setLeverage(lvl);
                        if (lvl === 1) setMarginMode("SPOT");
                        else if (marginMode === "SPOT") setMarginMode("ISOLATED");
                      }}
                      className={cn(
                        "h-5 text-[10px] px-2",
                        leverage === lvl ? "bg-cyan-600 hover:bg-cyan-700 text-white" : "border-border/60"
                      )}
                    >
                      {lvl}x
                    </Button>
                  ))}
                </div>
              </div>

              {/* Trava Automática de Tempo (Time-Stop) para Day/Scalp */}
              <div className="flex items-center justify-between p-1.5 rounded-lg bg-secondary/50 border border-border/50 text-[10px]">
                <div className="flex items-center gap-1.5">
                  <Timer className={cn("w-3.5 h-3.5 shrink-0", timeStopActive ? "text-amber-400" : "text-muted-foreground")} />
                  <div>
                    <span className="font-semibold text-foreground">Trava Automática de Tempo (Time-Stop)</span>
                    <p className="text-muted-foreground text-[9px]">Cancela/desarma a ordem se não evoluir em 4 horas</p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={timeStopActive ? "default" : "outline"}
                  onClick={() => {
                    setTimeStopActive(!timeStopActive);
                    if (!timeStopActive && timeStopHours === 0) setTimeStopHours(4);
                  }}
                  className={cn(
                    "h-6 text-[10px] px-2 font-bold shrink-0",
                    timeStopActive ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30" : "text-muted-foreground"
                  )}
                >
                  {timeStopActive ? "4h ATIVO" : "INATIVO"}
                </Button>
              </div>

              {leverage > 1 && parseFloat(usdtAmount || "0") > 0 && (
                <div className="text-[10px] text-cyan-300/90 font-mono flex items-center justify-between px-1">
                  <span>Poder Efetivo de Compra:</span>
                  <strong>${(parseFloat(usdtAmount || "0") * leverage).toFixed(2)} USDT ({leverage}x alavancado)</strong>
                </div>
              )}
            </div>
          )}
        </div>


    </>
  );
}
