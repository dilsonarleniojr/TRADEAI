"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useCryptoStore, type BotInstance, type TradeData } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { formatPrice, formatPercent } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Bot,
  Search,
  Download,
  ChevronDown,
  ChevronUp,
  Layers,
  Activity,
  CheckCircle2,
  XCircle,
  Percent,
  RotateCcw,
  RefreshCw,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
  ShieldAlert,
  Zap,
  Trophy,
  Award,
  Sparkles,
  Play,
  Pause,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@/hooks/use-toast";
import {
  calculateBotProfitabilityScore,
  rotateFleetWithTopScanner,
  getCircuitBreakerStatus,
  resetCircuitBreaker,
} from "@/lib/bot/multi-bot-engine";


export interface BotRowData {
  bot: BotInstance;
  tradesCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  grossProfit: number;
  grossLoss: number;
  netPnl: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
  trades: TradeData[];
  hasPosition: boolean;
  unrealizedPnl: number;
  profitScore: number;
  rank: number;
  recommendation: "CHAMPION" | "PROFITABLE" | "NEUTRAL" | "DEFICIT";
}


export interface BotPnLRowItemProps {
  row: BotRowData;
  isExpanded: boolean;
  onToggleExpand: (id: string) => void;
  onToggleBotActive: (id: string) => void;
  onDeleteBot?: (id: string) => void;
}

export function BotPnLRowItem({
  row,
  isExpanded,
  onToggleExpand,
  onToggleBotActive,
  onDeleteBot,
}: BotPnLRowItemProps) {
  const { toast } = useToast();
              const isProfit = row.netPnl >= 0;

              return (
                <div
                  key={row.bot.id}
                  className={`rounded-xl border transition-all duration-200 overflow-hidden ${
                    row.hasPosition
                      ? "border-amber-500/40 bg-card/90 shadow-sm"
                      : isProfit && row.netPnl > 0
                      ? "border-emerald-500/30 bg-card/80"
                      : row.netPnl < 0
                      ? "border-rose-500/30 bg-card/80"
                      : "border-border/30 bg-card/60"
                  }`}
                >
                  {/* Linha Principal do Robô */}
                  <div className="p-3 sm:p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
                    {/* Identificação do Robô */}
                    <div className="flex items-center gap-3 min-w-[220px]">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                          row.bot.active
                            ? "bg-crypto-green/15 text-crypto-green border border-crypto-green/30"
                            : "bg-secondary text-muted-foreground border border-border/40"
                        }`}
                      >
                        <Bot className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold font-mono px-1.5 py-0.5 rounded bg-secondary/80 border border-border/50 text-foreground">
                            {row.rank === 1 ? "🥇 #1" : row.rank === 2 ? "🥈 #2" : row.rank === 3 ? "🥉 #3" : `#${row.rank}`}
                          </span>
                          <h4 className="text-sm font-bold text-foreground">{row.bot.name}</h4>
                          <Badge variant="outline" className="text-[10px] py-0 px-1.5 border-border/50 text-foreground font-mono">
                            {row.bot.symbol}
                          </Badge>
                          {row.recommendation === "CHAMPION" && (
                            <Badge className="text-[9px] py-0 px-1.5 bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-bold border-none shadow-xs">
                              ⭐ Top Campeão
                            </Badge>
                          )}
                          {row.recommendation === "PROFITABLE" && (
                            <Badge className="text-[9px] py-0 px-1.5 bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold">
                              ✓ Recomendado
                            </Badge>
                          )}
                          {row.recommendation === "DEFICIT" && (
                            <Badge className="text-[9px] py-0 px-1.5 bg-rose-500/15 text-rose-300 border-rose-500/30">
                              ⚠️ Deficitário
                            </Badge>
                          )}
                          <Badge
                            variant="secondary"
                            className="text-[9px] py-0 px-1 bg-secondary text-muted-foreground uppercase"
                          >
                            {row.bot.strategy}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                row.bot.active ? (row.hasPosition ? "bg-amber-400 animate-pulse" : "bg-emerald-400") : "bg-zinc-500"
                              }`}
                            />
                            {row.bot.active
                              ? row.hasPosition
                                ? "Em Operação"
                                : "Analisando Mercado"
                              : "Pausado"}
                          </span>
                          <span>•</span>
                          <span>Alocação: ${row.bot.allocationAmount || 40} USDT</span>
                        </div>
                      </div>
                    </div>

                    {/* Bloco de Lucro, Perda e PnL Líquido */}
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-4 w-full md:w-auto items-center">
                      {/* Lucro Bruto */}
                      <div className="text-left sm:text-right">
                        <span className="text-[10px] text-muted-foreground uppercase block font-semibold">Lucro</span>
                        <div className="text-xs sm:text-sm font-bold text-emerald-400">
                          +${formatPrice(row.grossProfit)}
                        </div>
                        <span className="text-[10px] text-emerald-400/80">{row.winCount} wins</span>
                      </div>

                      {/* Perda Bruta */}
                      <div className="text-left sm:text-right">
                        <span className="text-[10px] text-muted-foreground uppercase block font-semibold">Perda</span>
                        <div className="text-xs sm:text-sm font-bold text-rose-400">
                          -${formatPrice(row.grossLoss)}
                        </div>
                        <span className="text-[10px] text-rose-400/80">{row.lossCount} losses</span>
                      </div>

                      {/* Resultado Líquido (PnL) */}
                      <div className="text-left sm:text-right">
                        <span className="text-[10px] text-muted-foreground uppercase block font-semibold">PnL Líquido</span>
                        <div
                          className={`text-xs sm:text-sm font-black ${
                            row.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {row.netPnl >= 0 ? "+" : ""}${formatPrice(row.netPnl)}
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                          {row.winRate.toFixed(1)}% acerto
                        </span>
                      </div>

                      {/* Posição Aberta (se houver) */}
                      <div className="hidden sm:block text-right">
                        <span className="text-[10px] text-muted-foreground uppercase block font-semibold">Posição Atual</span>
                        {row.hasPosition ? (
                          <div>
                            <span
                              className={`text-xs font-bold ${
                                row.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"
                              }`}
                            >
                              {row.unrealizedPnl >= 0 ? "+" : ""}${formatPrice(row.unrealizedPnl)}
                            </span>
                            <span className="text-[10px] text-amber-400 block font-semibold">Aberta</span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Nenhuma</span>
                        )}
                      </div>
                    </div>

                    {/* Ações Rápidas: Ativar/Pausar e Expandir Trades */}
                    <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                      <Button
                        size="sm"
                        variant={row.bot.active ? "outline" : "default"}
                        onClick={() => {
                          onToggleBotActive(row.bot.id);
                          toast({
                            title: row.bot.active ? "Robô Pausado" : "Robô Ativado",
                            description: `${row.bot.name} (${row.bot.symbol}) foi ${row.bot.active ? "pausado" : "ativado"}.`,
                          });
                        }}
                        className={`h-8 px-2.5 text-xs font-semibold cursor-pointer ${
                          row.bot.active
                            ? "border-border/60 hover:bg-rose-500/10 hover:text-rose-400 hover:border-rose-500/40"
                            : "bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs"
                        }`}
                      >
                        {row.bot.active ? (
                          <>
                            <Pause className="w-3.5 h-3.5 mr-1 text-muted-foreground" />
                            Pausar
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 mr-1 text-white fill-current" />
                            Ativar
                          </>
                        )}
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onToggleExpand(row.bot.id)}
                        className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {isExpanded ? (
                          <>
                            Ocultar Trades <ChevronUp className="w-3.5 h-3.5 ml-1" />
                          </>
                        ) : (
                          <>
                            Ver Trades ({row.trades.length}) <ChevronDown className="w-3.5 h-3.5 ml-1" />
                          </>
                        )}
                      </Button>
                    </div>
                  </div>

                  {/* Detalhe Expansível: Lista de Trades do Robô */}
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        className="border-t border-border/30 bg-secondary/15 p-3 sm:p-4"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <h5 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-crypto-cyan" />
                            Histórico de Operações de {row.bot.name} ({row.bot.symbol})
                          </h5>
                          <span className="text-[10px] text-muted-foreground">
                            Fator de Lucro: <strong className="text-foreground">{row.profitFactor.toFixed(2)}x</strong>
                            {row.avgWin > 0 && ` • Ganho Médio: +$${row.avgWin.toFixed(2)}`}
                            {row.avgLoss > 0 && ` • Perda Média: -$${row.avgLoss.toFixed(2)}`}
                          </span>
                        </div>

                        {row.trades.length === 0 ? (
                          <div className="text-center py-4 text-xs text-muted-foreground">
                            Nenhuma operação individual gravada no cache recente para este robô.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-[11px] text-left">
                              <thead>
                                <tr className="border-b border-border/30 text-muted-foreground text-[10px] uppercase font-semibold">
                                  <th className="py-1.5 px-2">Data/Hora</th>
                                  <th className="py-1.5 px-2">Lado</th>
                                  <th className="py-1.5 px-2">Preço</th>
                                  <th className="py-1.5 px-2">Montante</th>
                                  <th className="py-1.5 px-2">PnL Líquido</th>
                                  <th className="py-1.5 px-2">Estratégia</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/20">
                                {row.trades.map((t) => {
                                  const pnlVal = t.netPnl ?? t.pnl;
                                  const isTradeProfit = pnlVal > 0;
                                  const isTradeLoss = pnlVal < 0;

                                  return (
                                    <tr key={t.id} className="hover:bg-secondary/20 transition-colors">
                                      <td className="py-2 px-2 text-muted-foreground whitespace-nowrap">
                                        {new Date(t.timestamp).toLocaleDateString("pt-BR")}{" "}
                                        {new Date(t.timestamp).toLocaleTimeString("pt-BR", {
                                          hour: "2-digit",
                                          minute: "2-digit",
                                          second: "2-digit",
                                        })}
                                      </td>
                                      <td className="py-2 px-2">
                                        <Badge
                                          variant="outline"
                                          className={`text-[9px] py-0 px-1.5 font-bold ${
                                            t.side === "BUY"
                                              ? "border-emerald-500/40 text-emerald-400 bg-emerald-500/10"
                                              : "border-rose-500/40 text-rose-400 bg-rose-500/10"
                                          }`}
                                        >
                                          {t.side === "BUY" ? "COMPRA" : "VENDA"}
                                        </Badge>
                                      </td>
                                      <td className="py-2 px-2 font-mono font-medium text-foreground">
                                        ${formatPrice(t.price)}
                                      </td>
                                      <td className="py-2 px-2 font-mono text-muted-foreground">
                                        ${t.total.toFixed(2)} USDT
                                      </td>
                                      <td className="py-2 px-2 font-mono font-bold">
                                        {pnlVal !== 0 ? (
                                          <span className={isTradeProfit ? "text-emerald-400" : "text-rose-400"}>
                                            {isTradeProfit ? "+" : ""}${formatPrice(pnlVal)}
                                          </span>
                                        ) : (
                                          <span className="text-muted-foreground">-</span>
                                        )}
                                      </td>
                                      <td className="py-2 px-2 text-muted-foreground">
                                        {t.strategy || row.bot.strategy}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
}
