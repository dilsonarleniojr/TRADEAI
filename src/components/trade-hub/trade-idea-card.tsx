"use client";

import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useCryptoStore } from "@/lib/store";
import { useToast } from "@/hooks/use-toast";
import { FastCloseBadge } from "@/components/bot/fast-close-badge";
import { isTradableBinanceSpotSymbol } from "@/lib/binance-spot-sync";
import {
  Sparkles,
  TrendingUp,
  TrendingDown,
  ArrowUpRight,
  ShieldAlert,
  Target,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  Bot,
  Zap,
  Radio,
  Layers,
  Cpu,
  Info,
  AlertTriangle,
  Clock,
  ShieldCheck,
} from "lucide-react";

import type { BotInstance, TickerData } from "@/lib/store";

export interface TradeIdeaCardProps {
  idea: any;
  index: number;
  bots: BotInstance[];
  tickers: Record<string, TickerData>;
  onCreateBot: (idea: any) => void;
  onOpenChart: (symbol: string) => void;
  onExecuteSetup: (idea: any, mode?: any) => void;
  onCopySetup: (idea: any) => void;
  copiedSymbol: string | null;
}

export function TradeIdeaCard({
  idea,
  index,
  bots,
  tickers,
  onCreateBot: handleCreateBot,
  onOpenChart: handleOpenChart,
  onExecuteSetup: handleExecuteSetup,
  onCopySetup: copySetup,
  copiedSymbol,
}: TradeIdeaCardProps) {
            const isLong = idea.type === "LONG";
            const isFast = idea.horizon === "RAPIDO";
            const cleanSym = idea.symbol.toUpperCase();
            const activeBot = bots.find((b) => b.symbol === cleanSym && b.active);
            const isBotInPosition = activeBot && (activeBot.status === "in_position" || (!!activeBot.position && activeBot.position.quantity > 0));

            // Cálculo de PnL Flutuante (Unrealized PnL) em tempo real
            let floatingPnlPct = 0;
            let hasFloatingPnl = false;
            if (isBotInPosition && activeBot.position) {
              const curPrice = tickers[cleanSym]?.price ?? (activeBot.position.currentPrice || 0);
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
              <Card
                key={`${idea.symbol}-${index}`}
                onClick={() => handleCreateBot(idea)}
                className={`group relative overflow-hidden border-border/50 bg-gradient-to-b from-card/95 via-card/60 to-card/40 backdrop-blur-md transition-all duration-300 shadow-md flex flex-col justify-between cursor-pointer hover:scale-[1.01] active:scale-[0.99] ${
                  activeBot
                    ? "border-emerald-500/50 hover:border-emerald-500/80 shadow-emerald-950/25"
                    : "hover:border-cyan-500/60 hover:shadow-cyan-950/30"
                }`}
              >
                {/* Header Strip Indicating Long/Short */}
                <div
                  className={`h-1.5 w-full ${
                    isLong
                      ? "bg-gradient-to-r from-emerald-500 to-teal-400"
                      : "bg-gradient-to-r from-rose-500 to-amber-500"
                  }`}
                />
                <CardHeader className="pb-3">
                  {/* Top Badge: Horizon (Rápido vs Médio/Longo) & Holding Period */}
                  <div className="flex items-center justify-between gap-1 mb-2">
                    {isFast ? (
                      <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/40 text-[10px] font-bold flex items-center gap-1 px-2 py-0.5">
                        <Zap className="w-3 h-3 text-amber-400" />
                        {idea.horizonLabel || "Aplicação Rápida (Day / Scalp)"}
                      </Badge>
                    ) : (
                      <Badge className="bg-cyan-500/15 text-cyan-300 border-cyan-500/40 text-[10px] font-bold flex items-center gap-1 px-2 py-0.5">
                        <Layers className="w-3 h-3 text-cyan-400" />
                        {idea.horizonLabel || "Médio / Longo Prazo (Swing)"}
                      </Badge>
                    )}
                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground font-mono">
                      <Clock className="w-3 h-3 text-muted-foreground/60" />
                      {idea.holdingPeriod || (isFast ? "30m a 4h" : "2 a 7 dias")}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="font-black text-xl text-foreground tracking-tight">
                        {idea.symbol}
                      </div>
                      <Badge variant="outline" className="text-[11px] text-muted-foreground border-border/60 font-mono">
                        {idea.timeframe}
                      </Badge>

                      {/* Badge Dinâmico de Status do Robô com PnL Flutuante e Zeragem Rápida */}
                      <FastCloseBadge
                        symbol={idea.symbol}
                        onActivateClick={() => handleCreateBot(idea)}
                      />
                    </div>
                    <Badge
                      className={`${
                        isLong
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/40"
                          : "bg-rose-500/15 text-rose-400 border-rose-500/40"
                      } font-bold text-xs flex items-center gap-1.5 px-2.5 py-0.5 shrink-0`}
                    >
                      {isLong ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                      {isLong ? "LONG (COMPRA)" : "SHORT (VENDA)"}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs flex items-center justify-between pt-1 text-muted-foreground">
                    <span>{idea.name}</span>
                    <span className="font-semibold text-emerald-400/90 font-mono">
                      Probabilidade: {idea.winProbability}%
                    </span>
                  </CardDescription>

                  {idea.strategyType && (
                    <div className="text-[11px] text-cyan-400/90 font-medium flex items-center gap-1 pt-1 border-t border-border/20 mt-1">
                      <span className="opacity-70">Estratégia:</span>
                      <span className="text-foreground/90 font-normal">{idea.strategyType}</span>
                    </div>
                  )}

                  {/* Setor & Beta Cross-Asset de Correlação */}
                  <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-border/20 mt-1 flex-wrap">
                    {idea.sector ? (
                      <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-border/60 text-muted-foreground bg-muted/20">
                        {idea.sector}
                      </Badge>
                    ) : <span />}
                    {idea.correlationBeta !== undefined && (
                      <Badge
                        variant="outline"
                        className={`text-[10px] h-5 px-1.5 font-mono flex items-center gap-1 ${
                          idea.correlationBeta <= 0.60
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : idea.correlationBeta <= 0.85
                            ? "bg-blue-500/10 text-blue-400 border-blue-500/30"
                            : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                        }`}
                        title={idea.correlationLabel || `Beta Pearson r: ${idea.correlationBeta}`}
                      >
                        {idea.correlationBeta <= 0.60 ? "🌿" : idea.correlationBeta <= 0.85 ? "⚖️" : "⚠️"}
                        r = {idea.correlationBeta.toFixed(2)}
                        {idea.correlationBeta <= 0.60 ? " (Desacoplado)" : idea.correlationBeta > 0.85 ? " (Alta Corr.)" : ""}
                      </Badge>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 text-xs flex-1 flex flex-col justify-between">
                  {/* Prices & Targets Matrix */}
                  <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-background/60 border border-border/40 font-mono">
                    <div>
                      <div className="text-[10px] text-muted-foreground uppercase font-semibold">Entrada Sugerida</div>
                      <div className="font-black text-sm text-foreground">${idea.entryPrice}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground uppercase font-semibold">Stop Loss</div>
                      <div className="font-black text-sm text-rose-400">${idea.stopLoss}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground uppercase font-semibold">Alvo 1 (TP1)</div>
                      <div className="font-black text-sm text-emerald-400">${idea.tp1}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground uppercase font-semibold">Alvo 2 (TP2)</div>
                      <div className="font-black text-sm text-cyan-400">${idea.tp2}</div>
                    </div>
                  </div>

                  {/* R:R Ratio Highlight */}
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-cyan-950/20 border border-cyan-800/30 text-cyan-300 font-medium">
                    <span className="flex items-center gap-1 text-[11px]">
                      <Target className="w-3.5 h-3.5 text-cyan-400" />
                      Relação Risco-Recompensa:
                    </span>
                    <span className="font-bold text-xs font-mono">{idea.riskReward}:1</span>
                  </div>

                  {/* Reasons */}
                  <div className="space-y-2 text-[11px] leading-relaxed">
                    <div className="p-2.5 rounded-lg bg-muted/20 border border-border/30">
                      <span className="font-bold text-foreground block mb-0.5 text-[10px] uppercase text-cyan-400">
                        Insights Técnicos:
                      </span>
                      <p className="text-muted-foreground text-[11px] leading-snug">{idea.technicalReason}</p>
                    </div>

                    <div className="p-2.5 rounded-lg bg-muted/20 border border-border/30">
                      <span className="font-bold text-foreground block mb-0.5 text-[10px] uppercase text-amber-400">
                        Insights Fundamentais:
                      </span>
                      <p className="text-muted-foreground text-[11px] leading-snug">{idea.fundamentalReason}</p>
                    </div>
                  </div>

                  {/* Proveniência / Fontes de Informação */}
                  <div className="pt-2 border-t border-border/30 flex flex-wrap gap-1 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-background/50 border border-border/40 text-muted-foreground">
                      📡 {idea.sources?.exchange || "Binance Spot Live"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-background/50 border border-border/40 text-muted-foreground">
                      📐 {idea.sources?.indicators || "Pivots Floor Trader & RSI 14"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-background/50 border border-border/40 text-muted-foreground">
                      🧠 {idea.sources?.aiModel || "TradeAI Quant Engine v3"}
                    </span>
                  </div>

                  {/* Botão de Ação Primária: Executar Venda/Compra Direta com Boleta Preenchida */}
                  <div className="pt-2 space-y-2">
                    {isLong ? (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExecuteSetup(idea);
                        }}
                        className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold h-9 shadow-md shadow-emerald-950/30 flex items-center justify-center gap-1.5 transition-all active:scale-[0.98]"
                      >
                        <TrendingUp className="w-4 h-4" />
                        Comprar {idea.symbol} ({isFast ? "⚡ Day Trade" : "🏛️ Swing Trade"})
                      </Button>
                    ) : (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExecuteSetup(idea);
                        }}
                        className="w-full bg-rose-600 hover:bg-rose-500 text-white font-bold h-9 shadow-md shadow-rose-950/30 flex items-center justify-center gap-1.5 transition-all active:scale-[0.98]"
                      >
                        <TrendingDown className="w-4 h-4" />
                        Vender {idea.symbol} ({isFast ? "⚡ Day Trade" : "🏛️ Swing Trade"})
                      </Button>
                    )}

                    {/* Secondary Action Buttons */}
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          copySetup(idea);
                        }}
                        className="text-xs text-muted-foreground hover:text-foreground h-8 px-2"
                        title="Copiar configuração"
                      >
                        {copiedSymbol === idea.symbol ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400 mr-1" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 mr-1" />
                            Copiar
                          </>
                        )}
                      </Button>

                      <div className="flex items-center gap-1.5">
                        {isBotInPosition && activeBot && (
                          <FastCloseBadge
                            symbol={idea.symbol}
                            size="sm"
                            showInactiveBadge={false}
                          />
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCreateBot(idea);
                          }}
                          className={`text-xs h-8 px-2.5 transition-all cursor-pointer ${
                            activeBot
                              ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                              : "border-border/60 hover:border-cyan-500/50"
                          }`}
                        >
                          <Bot className={`w-3.5 h-3.5 mr-1 ${activeBot ? "text-emerald-400" : "text-cyan-400"}`} />
                          {activeBot ? "Ver Bot Ativo" : "Criar Bot"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenChart(idea.symbol);
                          }}
                          className="text-xs h-8 px-2.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 mr-1" />
                          Gráfico
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
}
