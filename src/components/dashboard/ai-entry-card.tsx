"use client";

import { useEffect, useState, useMemo } from "react";
import { useCryptoStore, type AISignalData } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { formatPrice } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import {
  AlertTriangle,
  BarChart3,
  Crosshair,
  Loader2,
  LogOut,
  Sparkles,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Flame,
  Zap,
  Cpu,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ExitAction, ExitPlan, TradeEntry } from "@/lib/ai-entries";
import { FastCloseBadge } from "@/components/bot/fast-close-badge";
import { manualCloseBotPosition } from "@/lib/bot/multi-bot-engine";
import { isTradableBinanceSpotSymbol } from "@/lib/binance-spot-sync";

import type { BotInstance } from "@/lib/store";
import { SIDE_STYLE, SIDE_LABEL, SOURCE_LABEL, Level, pct } from "./ai-entries-constants";

export interface AIEntryCardProps {
  e: TradeEntry;
  showSizing: boolean;
  sizing: (e: TradeEntry) => any;
  bots: BotInstance[];
  selectedSymbols: string[];
  toggleSelectEntry: (sym: string, checked: boolean) => void;
  loading: boolean;
  onOpenChart: (sym: string) => void;
  onCreateBot: (e: TradeEntry) => void;
  onFastCloseEntry: (bot: BotInstance) => void;
  closingBotId: string | null;
}

export function AIEntryCard({
  e,
  showSizing,
  sizing,
  bots,
  selectedSymbols,
  toggleSelectEntry,
  loading,
  onOpenChart: openChart,
  onCreateBot: handleLinkBot,
  onFastCloseEntry: handleFastCloseEntry,
  closingBotId,
}: AIEntryCardProps) {
          const size = showSizing ? sizing(e) : null;
          const isActionable = e.side !== "WAIT";
          const cleanSym = e.symbol.toUpperCase();
          const activeBot = bots.find((b) => b.symbol.toUpperCase() === cleanSym && b.active);
          const isBotInPosition = activeBot && (activeBot.status === "in_position" || (!!activeBot.position && activeBot.position.quantity > 0));

          return (
            <div
              key={e.symbol}
              className={cn(
                "rounded-lg border p-3.5 space-y-2.5 transition-all duration-200",
                isActionable
                  ? "border-emerald-500/30 bg-emerald-950/10 shadow-sm"
                  : "border-border/30 bg-card/40 opacity-80",
                activeBot && "border-emerald-500/50 shadow-emerald-950/20",
                selectedSymbols.includes(e.symbol) && "ring-1 ring-emerald-500/60 border-emerald-500/60 bg-emerald-950/25",
                loading && "opacity-60"
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                {e.side === "BUY" && (
                  <div
                    className="flex items-center justify-center p-0.5 rounded cursor-pointer hover:bg-emerald-500/10 transition-colors"
                    onClick={(evt) => evt.stopPropagation()}
                  >
                    <Checkbox
                      id={`check-bot-${e.symbol}`}
                      checked={selectedSymbols.includes(e.symbol)}
                      onCheckedChange={(checked) => toggleSelectEntry(e.symbol, !!checked)}
                      className="cursor-pointer border-emerald-500/50 data-[state=checked]:bg-emerald-600 data-[state=checked]:border-emerald-600 w-4 h-4"
                      title={`Selecionar ${e.symbol.replace("USDT", "")} para gerar em lote`}
                    />
                  </div>
                )}

                <span
                  className="text-sm font-bold tracking-tight cursor-pointer hover:text-crypto-cyan transition-colors"
                  onClick={() => openChart(e.symbol)}
                  title={`Abrir gráfico de ${e.symbol}`}
                >
                  {e.symbol.replace("USDT", "")}
                  <span className="text-muted-foreground font-normal text-xs">/USDT</span>
                </span>

                <Badge variant="outline" className={cn("text-[10px] font-bold px-2 py-0.5", SIDE_STYLE[e.side])}>
                  {SIDE_LABEL[e.side]}
                </Badge>

                {isActionable && (
                  <Badge variant="outline" className="text-[10px] text-muted-foreground border-white/[0.08]">
                    {e.orderType === "LIMIT" ? "Ordem limite" : "A mercado"}
                  </Badge>
                )}

                <Badge variant="outline" className="text-[10px] text-muted-foreground border-white/[0.08]">
                  {e.aiProviderName || SOURCE_LABEL[e.source]}
                </Badge>

                {/* Badge Dinâmico de Status do Robô com PnL Flutuante e Gatilho de Zeragem Rápida */}
                <FastCloseBadge symbol={e.symbol} onActivateClick={() => handleLinkBot(e)} />

                {/* Chips de Indicadores Técnicos */}
                {e.indicators && (
                  <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-muted-foreground">
                    <span className={cn(
                      "px-1.5 py-0.5 rounded border text-[9px] font-semibold",
                      e.indicators.rsi >= 70 ? "bg-rose-500/10 text-rose-400 border-rose-500/20" :
                      e.indicators.rsi <= 35 ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" :
                      "bg-white/[0.03] text-muted-foreground border-white/[0.06]"
                    )}>
                      RSI {e.indicators.rsi}
                    </span>
                    <span className="px-1.5 py-0.5 rounded border border-white/[0.06] bg-white/[0.03] text-[9px]">
                      Vol {e.indicators.volumeRatio}x
                    </span>
                  </div>
                )}

                <span className="ml-auto text-[11px] text-muted-foreground font-mono">
                  Setup Score: <strong className="text-foreground">{e.score}/100</strong> · Confiança:{" "}
                  <strong className={e.confidence >= 0.75 ? "text-emerald-400" : "text-amber-400"}>
                    {Math.round(e.confidence * 100)}%
                  </strong>
                </span>
              </div>

              {isActionable && (
                <>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-white/[0.02] p-2.5 rounded-md border border-white/[0.04]">
                    <Level
                      label={e.orderType === "LIMIT" ? "Entrada (limite)" : "Entrada"}
                      value={e.entry}
                      hint={e.orderType === "LIMIT" ? pct(e.currentPrice, e.entry) : undefined}
                    />
                    <Level label="Stop" value={e.stopLoss} tone="red" hint={pct(e.entry, e.stopLoss)} />
                    <Level label="Alvo 1" value={e.takeProfit} tone="green" hint={pct(e.entry, e.takeProfit)} />
                    <Level label="Alvo 2" value={e.takeProfit2} tone="green" hint={pct(e.entry, e.takeProfit2)} />
                  </dl>

                  <p className="text-[11px] text-muted-foreground/90">
                    Risco/retorno 1 : {e.riskReward.toFixed(2)} até o alvo 1. No alvo 1, realize parte e passe o stop para a entrada; depois
                    acompanhe com stop móvel de ${formatPrice(e.trailingDistance)} abaixo do topo.
                  </p>

                  {size && (
                    <p className="text-[11px] text-foreground/80">
                      Tamanho sugerido: <strong className="font-mono text-emerald-400">${formatPrice(size.notional)}</strong> (arrisca cerca de ${formatPrice(size.riskUsd)},
                      1% do patrimônio, limitado a 25%).
                    </p>
                  )}
                </>
              )}

              <p className="text-xs text-muted-foreground leading-relaxed bg-white/[0.01] p-2 rounded border border-white/[0.03]">
                {e.reasoning}
              </p>

              {e.invalidation && (
                <p className="text-[11px] text-amber-400/90 font-medium">
                  ⚠️ {e.invalidation}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={() => openChart(e.symbol)} className="h-8 gap-1.5 text-xs cursor-pointer border-white/[0.1] hover:bg-white/[0.05]">
                  <BarChart3 className="w-3.5 h-3.5" /> Ver no gráfico
                </Button>
                {e.side === "BUY" && (
                  <Button
                    size="sm"
                    onClick={() => handleLinkBot(e)}
                    className={cn(
                      "h-8 gap-1.5 text-xs font-semibold cursor-pointer transition-all",
                      activeBot
                        ? isBotInPosition
                          ? "bg-gradient-to-r from-emerald-700 to-teal-700 hover:from-emerald-600 hover:to-teal-600 text-white shadow-emerald-950/40 border border-emerald-500/40"
                          : "bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-500/20"
                        : "bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-sm shadow-emerald-500/20"
                    )}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {activeBot
                      ? isBotInPosition
                        ? `🟢 Robô em Posição (${e.symbol.replace("USDT", "")})`
                        : `🟢 Robô Ativo (${e.symbol.replace("USDT", "")})`
                      : `Vincular Robô (${e.symbol.replace("USDT", "")})`}
                  </Button>
                )}

                {activeBot && isBotInPosition && (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={closingBotId === activeBot.id}
                    onClick={() => handleFastCloseEntry(activeBot)}
                    className="h-8 gap-1.5 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white shadow-sm shadow-rose-600/30 cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98]"
                    title={`Zerar posição de ${e.symbol.replace("USDT", "")} a mercado imediatamente`}
                  >
                    {closingBotId === activeBot.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5" />
                    )}
                    Zerar a Mercado ({e.symbol.replace("USDT", "")})
                  </Button>
                )}
              </div>
            </div>
          );
}
