"use client";

import { useState, useEffect, useMemo } from "react";
import { useCryptoStore, type BotInstance, type BotStrategy } from "@/lib/store";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Brain,
  Sparkles,
  Zap,
  Clock,
  DollarSign,
  TrendingUp,
  ShieldAlert,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  Loader2,
  Activity,
  Grid,
  BarChart2,
  Sliders,
  Cpu,
  Layers,
  AlertTriangle,
  Shuffle,
  Flame,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useShallow } from "zustand/react/shallow";
import { motion, AnimatePresence } from "framer-motion";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";


export interface AIBotRecommendationCardProps {
  rec: any;
  editedAmounts: Record<string, number>;
  addingId: string | null;
  addedIds: Set<string>;
  selectedIds: Set<string>;
  existingSymbols: Set<string>;
  toggleSelect: (id: string, symbol?: string) => void;
  handleAmountChange: (id: string, val: any) => void;
  handleApplyBot: (rec: any, active: boolean) => void;
  getAiBadgeColor: (p: string) => string;
  getAiBorderAccent: (p: string) => string;
  getStrategyIcon: (s: string) => React.ReactNode;
  tickers: Record<string, any>;
  portfolio: any;
}

export function AIBotRecommendationCard({
  rec,
  editedAmounts,
  addingId,
  addedIds,
  selectedIds,
  existingSymbols,
  toggleSelect,
  handleAmountChange,
  handleApplyBot,
  getAiBadgeColor,
  getAiBorderAccent,
  getStrategyIcon,
  tickers,
  portfolio,
}: AIBotRecommendationCardProps) {
                const currentVal = editedAmounts[rec.id] !== undefined ? editedAmounts[rec.id] : rec.allocationAmount;
                const isAdding = addingId === rec.id;
                const isAdded = addedIds.has(rec.id);
                const isSelected = selectedIds.has(rec.id);
                const isAlreadyInFleet = existingSymbols.has(rec.symbol.trim().toUpperCase());

                return (
                  <Card
                    key={rec.id}
                    className={cn(
                      "relative overflow-hidden bg-card/50 border transition-all duration-200 shadow-md group",
                      isAlreadyInFleet
                        ? "border-amber-500/30 bg-amber-950/10 opacity-80"
                        : isAdded
                          ? "border-emerald-500/40 bg-emerald-950/10"
                          : isSelected
                            ? "border-cyan-500/60 bg-cyan-950/20 shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                            : "border-white/[0.08]",
                      getAiBorderAccent(rec.aiProvider)
                    )}
                  >
                    {/* Top Confidence Bar with Origin AI Gradient */}
                    <div
                      className={cn(
                        "absolute top-0 left-0 right-0 h-1",
                        isAlreadyInFleet
                          ? "bg-amber-500/60"
                          : isAdded
                            ? "bg-emerald-500"
                            : "bg-gradient-to-r from-cyan-500 via-purple-500 to-emerald-400"
                      )}
                    />

                    <CardContent className="p-4 space-y-3 pt-4">
                      {/* Selection Checkbox + Origin AI Badge & Operational Timeframe */}
                      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            checked={isSelected || isAdded || isAlreadyInFleet}
                            disabled={isAdded || isAlreadyInFleet}
                            onCheckedChange={() => toggleSelect(rec.id, rec.symbol)}
                            className="border-white/30 data-[state=checked]:bg-cyan-500 data-[state=checked]:border-cyan-500 cursor-pointer"
                          />
                          {/* IA Badge Identificadora */}
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px] font-bold px-2 py-0.5 flex items-center gap-1.5 shadow-sm",
                              getAiBadgeColor(rec.aiProvider)
                            )}
                          >
                            <Sparkles className="w-2.5 h-2.5 shrink-0" />
                            <span>{rec.aiProviderName}</span>
                            <span className="font-mono text-[9px] opacity-75 font-normal">
                              ({rec.aiModel})
                            </span>
                          </Badge>
                        </div>

                        {/* Status / Time Horizon Pill */}
                        <div className="flex items-center gap-1.5">
                          {isAlreadyInFleet && (
                            <Badge className="bg-amber-500/20 border-amber-500/40 text-amber-300 text-[10px] font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3 text-amber-400" />
                              Já na Frota
                            </Badge>
                          )}
                          {isAdded && !isAlreadyInFleet && (
                            <Badge className="bg-emerald-500/20 border-emerald-500/40 text-emerald-300 text-[10px] font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                              Já Adicionado
                            </Badge>
                          )}
                          <Badge className="bg-purple-500/15 border-purple-500/30 text-purple-300 text-[10px] flex items-center gap-1">
                            <Clock className="w-3 h-3 text-purple-400" />
                            {rec.operationalTimeframe}
                          </Badge>
                        </div>
                      </div>

                      {/* Title & Strategy */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-foreground group-hover:text-cyan-400 transition-colors">
                              {rec.name}
                            </span>
                            <Badge variant="outline" className="border-cyan-500/30 text-cyan-400 bg-cyan-500/10 text-[10px] font-semibold">
                              {rec.symbol.replace("USDT", "")}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-1.5 mt-1">
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 flex items-center gap-1 bg-white/[0.05]">
                              {getStrategyIcon(rec.strategy)}
                              {rec.strategy}
                            </Badge>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-emerald-500/30 text-emerald-400 bg-emerald-500/10 font-bold">
                              {rec.confidenceScore}% Confiança
                            </Badge>
                          </div>
                        </div>

                        {/* Live Price & 24h variation from Binance tickers */}
                        {tickers[rec.symbol] && (
                          <div className="flex flex-col items-end shrink-0">
                            <span className="font-mono text-xs font-bold text-foreground">
                              ${formatPrice(tickers[rec.symbol].price)}
                            </span>
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[9px] px-1 py-0 font-bold mt-0.5",
                                tickers[rec.symbol].priceChangePercent >= 0
                                  ? "border-emerald-500/40 text-emerald-400 bg-emerald-500/10"
                                  : "border-red-500/40 text-red-400 bg-red-500/10"
                              )}
                            >
                              {tickers[rec.symbol].priceChangePercent >= 0 ? "+" : ""}
                              {tickers[rec.symbol].priceChangePercent.toFixed(2)}%
                            </Badge>
                          </div>
                        )}
                      </div>

                      {/* Montante & Tempo — Destaque Principal */}
                      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-black/30 border border-white/[0.06]">
                        {/* 1. Montante de Entrada */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-muted-foreground font-medium">
                            <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                              <DollarSign className="w-3 h-3" />
                              Montante de Entrada
                            </span>
                            <span className="text-[9px] text-muted-foreground">{rec.allocationPct}% da banca</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-muted-foreground font-mono">$</span>
                            <Input
                              type="number"
                              min="10"
                              max={Math.max(100, portfolio.cashBalance)}
                              value={currentVal}
                              disabled={isAdded || isAlreadyInFleet}
                              onChange={(e) => handleAmountChange(rec.id, e.target.value)}
                              className="h-7 text-xs font-mono font-bold bg-white/[0.05] border-white/[0.1] text-emerald-400 px-2 w-24"
                            />
                            <span className="text-[10px] text-muted-foreground font-mono">USDT</span>
                          </div>
                        </div>

                        {/* 2. Tempo de Operação */}
                        <div className="space-y-1 border-l border-white/[0.07] pl-2.5">
                          <span className="text-[10px] text-purple-400 font-semibold flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Tempo Estimado
                          </span>
                          <p className="text-xs font-semibold text-foreground truncate" title={rec.estimatedDuration}>
                            {rec.estimatedDuration}
                          </p>
                          <span className="text-[9px] text-muted-foreground block">
                            Gráfico base: {rec.operationalTimeframe}
                          </span>
                        </div>
                      </div>

                      {/* Parâmetros de Lucro e Proteção */}
                      <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
                        <div className="bg-white/[0.02] p-1.5 rounded-md border border-white/[0.05]">
                          <span className="text-muted-foreground text-[9px] block">Take Profit</span>
                          <span className="font-bold text-emerald-400 font-mono">+{rec.takeProfit}%</span>
                        </div>
                        <div className="bg-white/[0.02] p-1.5 rounded-md border border-white/[0.05]">
                          <span className="text-muted-foreground text-[9px] block">Stop Loss</span>
                          <span className="font-bold text-rose-400 font-mono">-{rec.stopLoss}%</span>
                        </div>
                        <div className="bg-white/[0.02] p-1.5 rounded-md border border-white/[0.05]">
                          <span className="text-muted-foreground text-[9px] block">Risco/Retorno</span>
                          <span className="font-bold text-cyan-400 font-mono">{rec.riskRewardRatio}</span>
                        </div>
                      </div>

                      {/* Racional Técnico da IA de Origem */}
                      <p className="text-[11px] text-muted-foreground/90 line-clamp-2 leading-relaxed bg-white/[0.02] p-2 rounded-md border border-white/[0.04]">
                        🧠 <span className="font-medium text-foreground/90">Análise {rec.aiProviderName}:</span> {rec.technicalReasoning}
                      </p>

                      {/* Action Buttons */}
                      <div className="flex items-center gap-2 pt-1">
                        {isAlreadyInFleet ? (
                          <div className="w-full h-8 flex items-center justify-center gap-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                            <CheckCircle2 className="w-4 h-4 text-amber-400" />
                            <span>Já Existe Robô para {rec.symbol.replace("USDT", "")}</span>
                          </div>
                        ) : isAdded ? (
                          <div className="w-full h-8 flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-semibold">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Robô Adicionado à Frota ✓</span>
                          </div>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              onClick={() => handleApplyBot(rec, true)}
                              disabled={isAdding}
                              className="flex-1 h-8 text-xs font-bold bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white shadow-sm shadow-emerald-500/20 cursor-pointer min-w-0"
                            >
                              <Zap className="w-3.5 h-3.5 mr-1 shrink-0 fill-current" />
                              <span className="truncate">Ativar Esta Sugestão</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleApplyBot(rec, false)}
                              disabled={isAdding}
                              className="h-8 text-xs font-semibold border-white/[0.1] hover:bg-white/[0.05] cursor-pointer shrink-0 whitespace-nowrap"
                              title="Adicionar à frota pausado para revisar antes"
                            >
                              Salvar Pausado
                            </Button>
                          </>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
}
