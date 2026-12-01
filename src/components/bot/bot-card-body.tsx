"use client";

import { useState, memo } from "react";
import { type BotInstance } from "@/lib/store";
import { useCryptoStore } from "@/lib/store";
import { formatPrice, formatCurrency } from "@/lib/format";
import { manualCloseBotPosition, manualOpenBotPosition, resetCircuitBreaker } from "@/lib/bot/multi-bot-engine";
import { PauseBotDialog } from "./pause-bot-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Play,
  Pause,
  Trash2,
  Settings,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Zap,
  Target,
  ShieldAlert,
  ShieldCheck,
  Flame,
  Clock,
  Sparkles,
  ArrowUpRight,
  Brain,
  Layers,
  Activity,
  Grid,
  RotateCcw,
  CheckCircle2,
  FileText,
  Rocket,
  BookOpen,
  Pin,
  ChevronDown,
  Check,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { motion, AnimatePresence } from "framer-motion";
import { useShallow } from "zustand/react/shallow";
import { strategyName } from "@/lib/bot/strategy-catalog";

const OVERRIDE_PAIRS = [
  { symbol: "BTCUSDT", name: "Bitcoin", tag: "Major" },
  { symbol: "ETHUSDT", name: "Ethereum", tag: "Major" },
  { symbol: "SOLUSDT", name: "Solana", tag: "L1 Fast" },
  { symbol: "BNBUSDT", name: "BNB Chain", tag: "Major" },
  { symbol: "NEARUSDT", name: "NEAR Protocol", tag: "AI/L1" },
  { symbol: "RENDERUSDT", name: "Render", tag: "AI/GPU" },
  { symbol: "ONDOUSDT", name: "Ondo Finance", tag: "RWA" },
  { symbol: "SUIUSDT", name: "Sui Network", tag: "L1" },
  { symbol: "PEPEUSDT", name: "Pepe Meme", tag: "Meme" },
  { symbol: "DOGEUSDT", name: "Dogecoin", tag: "Meme" },
  { symbol: "AVAXUSDT", name: "Avalanche", tag: "L1" },
  { symbol: "FETUSDT", name: "Artificial Superintel.", tag: "AI" },
  { symbol: "LINKUSDT", name: "Chainlink", tag: "Oracle" },
  { symbol: "ADAUSDT", name: "Cardano", tag: "L1" },
  { symbol: "XRPUSDT", name: "Ripple", tag: "Pay" },
];


export function BotCardBody(props: any) {
  const {
    bot, hasPosition, activeSymbol, currentPrice, isLiveAccount,
    entryPrice, gainPercent, unrealizedPnlUsdt, effectiveTakeProfit, tpProgress, handleTakeProfitNow,
    isClosing, isOpening, isProfit, ticker, updateBot, handleTakeProfitAndStop, handleOpenPositionNow,
    setTradingMode, toggleBotActive, resetConsecutiveLossBrake,
    manualTriggerBotEntry, isManualTriggering, toast,
  } = props;
  return (
        <AnimatePresence mode="wait">
          {hasPosition ? (
            <motion.div
              key="in-position"
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              className={`rounded-xl p-3 border space-y-2.5 ${
                isProfit
                  ? "bg-crypto-green/5 border-crypto-green/25"
                  : "bg-crypto-red/5 border-crypto-red/25"
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground flex items-center gap-1">
                  <Flame className={`w-3.5 h-3.5 ${isProfit ? "text-crypto-green animate-pulse" : "text-crypto-red"}`} />
                  Posição Aberta ({bot.position!.quantity.toFixed(4)} {bot.symbol.replace("USDT", "")})
                </span>
                <div className={`flex items-center gap-1 font-bold ${isProfit ? "text-crypto-green" : "text-crypto-red"}`}>
                  {isProfit ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                  <span>{isProfit ? "+" : ""}{gainPercent.toFixed(2)}%</span>
                  <span className="text-[10px] opacity-80">
                    ({isProfit ? "+" : "-"}${Math.abs(unrealizedPnlUsdt).toFixed(2)})
                  </span>
                </div>
              </div>

              {/* Break-Even Armed (Risco Zero Ativo) Banner */}
              {bot.position?.isBreakEvenArmed && (
                <div className="flex items-center justify-between text-[11px] bg-amber-500/15 border border-amber-500/40 px-2.5 py-1.5 rounded-lg text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.15)]">
                  <span className="flex items-center gap-1.5 font-bold">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0 animate-pulse" />
                    Risco Zero Armado (Break-Even)
                  </span>
                  <span className="text-[10px] font-mono text-amber-200">
                    Stop: ${formatPrice(bot.position.breakEvenPrice || entryPrice * 1.0025)}
                  </span>
                </div>
              )}

              {/* Trailing Take-Profit Armed (Surfando Pump) Banner */}
              {bot.position?.isTakeProfitArmed && (
                <div className="flex items-center justify-between text-[11px] bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-1.5 rounded-lg text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)]">
                  <span className="flex items-center gap-1.5 font-bold">
                    <Rocket className="w-3.5 h-3.5 text-emerald-400 shrink-0 animate-bounce" />
                    Surfando Pump (Trailing Parabólico Ativo)
                  </span>
                  <span className="text-[10px] font-mono text-emerald-200">
                    Pico: ${formatPrice(bot.position.tpPeakPrice || currentPrice)}
                  </span>
                </div>
              )}

              {/* DCA Re-entry Applied Badge */}
              {Boolean(bot.position?.dcaCount && bot.position.dcaCount > 0) && (
                <div className="flex items-center justify-between text-[11px] bg-cyan-500/15 border border-cyan-500/40 px-2.5 py-1.5 rounded-lg text-cyan-300">
                  <span className="flex items-center gap-1.5 font-bold">
                    <TrendingUp className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    Preço Médio Estratégico (DCA Executado)
                  </span>
                  <span className="text-[10px] font-mono text-cyan-200">
                    {bot.position!.dcaCount} reentrada(s)
                  </span>
                </div>
              )}

              {/* Price comparison */}
              <div className="grid grid-cols-2 gap-2 text-[11px] bg-secondary/30 p-2 rounded-lg">
                <div>
                  <span className="text-muted-foreground block text-[10px]">Preço de Entrada</span>
                  <span className="font-semibold">${formatPrice(entryPrice)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px]">Preço Atual</span>
                  <span className={`font-semibold ${isProfit ? "text-crypto-green" : "text-crypto-red"}`}>
                    ${formatPrice(currentPrice)}
                  </span>
                </div>
              </div>

              {/* Progress towards Take Profit */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Target className="w-2.5 h-2.5 text-crypto-cyan" />
                    Meta de Lucro: +{effectiveTakeProfit}% {bot.position?.dynamicTakeProfit ? "(ATR Adaptativo)" : ""}
                  </span>
                  <span className="font-semibold text-crypto-cyan">{tpProgress.toFixed(0)}% do alvo</span>
                </div>
                <Progress value={tpProgress} className="h-1.5 bg-secondary/50" />
              </div>

              {/* Quick Close / Take Profit / Stop Loss Button */}
              <div className="space-y-1.5">
                <Button
                  size="sm"
                  onClick={handleTakeProfitNow}
                  disabled={isClosing}
                  className={`w-full h-7 text-xs font-semibold text-white shadow-sm cursor-pointer transition-colors ${
                    isProfit
                      ? "bg-gradient-to-r from-crypto-green to-emerald-500 hover:from-crypto-green/90 hover:to-emerald-500/90"
                      : "bg-gradient-to-r from-crypto-red to-rose-600 hover:from-crypto-red/90 hover:to-rose-600/90"
                  }`}
                >
                  {isProfit ? (
                    <Sparkles className="w-3 h-3 mr-1" />
                  ) : (
                    <TrendingDown className="w-3 h-3 mr-1" />
                  )}
                  {isClosing
                    ? "Executando..."
                    : isProfit
                      ? `Realizar Lucro Agora (+$${Math.abs(unrealizedPnlUsdt).toFixed(2)})`
                      : `Realizar Prejuízo Agora (-$${Math.abs(unrealizedPnlUsdt).toFixed(2)})`}
                </Button>

                {isProfit && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleTakeProfitAndStop}
                    disabled={isClosing}
                    className="w-full h-7 text-xs font-semibold border-emerald-500/50 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3 mr-1" />
                    {isClosing ? "Executando..." : "Realizar Lucro e Encerrar Robô (Pausar)"}
                  </Button>
                )}
              </div>
            </motion.div>
          ) : bot.active ? (
            <motion.div
              key="scanning"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="bg-secondary/20 rounded-xl p-3 border border-border/40 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-crypto-cyan font-mono text-sm font-bold">${formatPrice(currentPrice)}</span>
                  <span className={`text-[10px] font-semibold ${(ticker?.priceChangePercent || 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                    {(ticker?.priceChangePercent || 0) >= 0 ? "+" : ""}{(ticker?.priceChangePercent || 0).toFixed(2)}%
                  </span>
                </div>
                <Badge variant="outline" className="border-crypto-cyan/40 text-crypto-cyan bg-crypto-cyan/10 text-[10px] py-0.5 px-2 font-semibold flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-crypto-cyan animate-ping" />
                  Escaneando Mercado
                </Badge>
              </div>

              {/* Real-time status / lastAction feedback */}
              {bot.stats.lastAction?.includes("Circuit Breaker") ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-rose-300 bg-rose-500/15 px-2.5 py-1.5 rounded-lg border border-rose-500/40">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0 animate-pulse" />
                    <span className="truncate font-medium">{bot.stats.lastAction}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      resetCircuitBreaker();
                      fetch("/api/bot/circuit-breaker", { method: "POST" }).catch(() => {});
                      toast({
                        title: "🛡️ Circuit Breakers Destravados",
                        description: "Limites zerados e frota normalizada para operar.",
                      });
                    }}
                    className="h-5 px-2 text-[10px] font-bold cursor-pointer shrink-0 ml-1"
                  >
                    <RotateCcw className="w-2.5 h-2.5 mr-1" />
                    Destravar
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground bg-secondary/35 px-2.5 py-1.5 rounded-lg border border-border/20">
                  <Clock className="w-3.5 h-3.5 text-crypto-cyan shrink-0 animate-spin" style={{ animationDuration: "6s" }} />
                  <span className="truncate">{bot.stats.lastAction || "Analisando volatilidade e ponto ideal de entrada..."}</span>
                </div>
              )}

              {/* Telemetria de Frequência de Disparo (Entry Frequency Telemetry) */}
              <div className="bg-secondary/35 rounded-lg p-2.5 border border-border/30 space-y-2">
                <div className="flex items-center justify-between text-[10px]">
                  <div className="flex items-center gap-1.5 text-muted-foreground font-semibold">
                    <Activity className="w-3 h-3 text-crypto-cyan animate-pulse" />
                    <span className="text-foreground/90">Telemetria de Gatilho</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-crypto-cyan font-bold bg-crypto-cyan/10 px-1.5 py-0.5 rounded border border-crypto-cyan/25" title="Varreduras de mercado avaliadas por minuto (janela deslizante de 60s)">
                      ⚡ {bot.stats.scansPerMinute || 0} scans/min
                    </span>
                    <span className="text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded border border-border/30" title="Pares avaliados no ciclo atual">
                      🎯 {bot.stats.evaluatedPairsCount || 1} {bot.stats.evaluatedPairsCount === 1 ? "par" : "pares"}
                    </span>
                  </div>
                </div>

                {/* Trigger Proximity Gauge */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[9px]">
                    <span className="text-muted-foreground flex items-center gap-1">
                      <Target className="w-2.5 h-2.5 text-crypto-cyan" />
                      Proximidade do Disparo
                    </span>
                    <span className={`font-mono font-bold ${
                      (bot.stats.triggerProximityPercent ?? 0) >= 75
                        ? "text-amber-400 animate-pulse"
                        : (bot.stats.triggerProximityPercent ?? 0) >= 50
                        ? "text-crypto-cyan"
                        : "text-muted-foreground"
                    }`}>
                      {bot.stats.approvalsCount ?? 0}/{bot.stats.totalChecksCount ?? 4} aprovados ({bot.stats.triggerProximityPercent ?? 0}%)
                    </span>
                  </div>
                  <div className="w-full bg-secondary/60 h-1.5 rounded-full overflow-hidden border border-border/20">
                    <div
                      className={`h-full transition-all duration-300 rounded-full ${
                        (bot.stats.triggerProximityPercent ?? 0) >= 75
                          ? "bg-gradient-to-r from-amber-500 to-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]"
                          : (bot.stats.triggerProximityPercent ?? 0) >= 50
                          ? "bg-gradient-to-r from-blue-500 to-crypto-cyan"
                          : "bg-muted-foreground/30"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(5, bot.stats.triggerProximityPercent ?? 0))}%` }}
                    />
                  </div>

                  {/* Sparkline de Histórico Gráfico de Proximidade (10 Ticks) */}
                  {Array.isArray(bot.stats.proximityHistory) && bot.stats.proximityHistory.length >= 2 && (
                    <div className="pt-1 space-y-1">
                      <div className="flex items-center justify-between text-[8px] text-muted-foreground">
                        <span className="flex items-center gap-1 font-medium">
                          <Activity className="w-2.5 h-2.5 text-crypto-cyan/70" />
                          Linha de Tendência (10 ticks)
                        </span>
                        {(() => {
                          const history = bot.stats.proximityHistory!;
                          const currentVal = history[history.length - 1];
                          const prevVal = history[history.length - 2];
                          const delta = currentVal - prevVal;
                          if (delta > 0) {
                            return (
                              <span className="text-emerald-400 font-semibold flex items-center gap-0.5">
                                ↗ Acelerando (+{delta}%)
                              </span>
                            );
                          }
                          if (delta < 0) {
                            return (
                              <span className="text-rose-400 font-semibold flex items-center gap-0.5">
                                ↘ Rejeição recente ({delta}%)
                              </span>
                            );
                          }
                          return (
                            <span className="text-muted-foreground font-mono">
                              → Estável ({currentVal}%)
                            </span>
                          );
                        })()}
                      </div>

                      {/* SVG Sparkline Gráfico */}
                      {(() => {
                        const history = bot.stats.proximityHistory!;
                        const n = history.length;
                        const points = history.map((val, idx) => {
                          const x = Number(((idx / Math.max(1, n - 1)) * 96 + 2).toFixed(1));
                          const y = Number((15 - (Math.min(100, Math.max(0, val)) / 100) * 12).toFixed(1));
                          return { x, y, val };
                        });
                        const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
                        const polygonPoints = `2,16 ${polylinePoints} 98,16`;
                        const lastPoint = points[points.length - 1];

                        const isAccelerating = history[history.length - 1] > history[history.length - 2];
                        const isRejection = history[history.length - 1] < history[history.length - 2];
                        const strokeColor = isAccelerating ? "#34d399" : isRejection ? "#f43f5e" : "#06b6d4";

                        return (
                          <div className="w-full h-[18px] bg-black/25 rounded px-1 py-0.5 border border-white/[0.06]">
                            <svg viewBox="0 0 100 16" className="w-full h-full overflow-visible" preserveAspectRatio="none">
                              <defs>
                                <linearGradient id={`sparkGrad-${bot.id}`} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.4" />
                                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
                                </linearGradient>
                              </defs>
                              {/* Filled Area */}
                              <polygon points={polygonPoints} fill={`url(#sparkGrad-${bot.id})`} />
                              {/* Trend Line */}
                              <polyline
                                fill="none"
                                stroke={strokeColor}
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                points={polylinePoints}
                              />
                              {/* Points */}
                              {points.map((p, i) => (
                                <circle
                                  key={i}
                                  cx={p.x}
                                  cy={p.y}
                                  r={i === points.length - 1 ? "2.2" : "1.2"}
                                  fill={i === points.length - 1 ? strokeColor : "#94a3b8"}
                                  className={i === points.length - 1 ? "animate-pulse" : ""}
                                />
                              ))}
                            </svg>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Indicador de Veto Mais Recente */}
                {bot.stats.lastVetoReason && (
                  <div className="flex items-start gap-1.5 text-[9px] bg-red-500/10 border border-red-500/20 px-2 py-1 rounded text-red-300/90">
                    <ShieldAlert className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-red-400 mr-1">
                        Veto [{bot.stats.lastVetoIndicator || "Filtro Técnico"}]:
                      </span>
                      <span className="text-red-200/80 truncate block">{bot.stats.lastVetoReason}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Por que o robô ainda não comprou: cada verificação do motor */}
              {bot.stats.entryChecks && bot.stats.entryChecks.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {bot.stats.entryChecks.map((c) => (
                    <span
                      key={c.label}
                      title={c.detail}
                      className={`text-[9px] px-1.5 py-0.5 rounded border ${
                        c.ok
                          ? "border-crypto-green/30 bg-crypto-green/10 text-crypto-green"
                          : "border-crypto-red/30 bg-crypto-red/10 text-crypto-red"
                      }`}
                    >
                      {c.ok ? "✓" : "✕"} {c.label}
                    </span>
                  ))}
                </div>
              )}

              {/* Instant Manual Entry Trigger Button */}
              <Button
                size="sm"
                onClick={handleOpenPositionNow}
                disabled={isOpening}
                className="w-full h-7 text-xs font-semibold bg-gradient-to-r from-crypto-cyan to-blue-600 hover:from-crypto-cyan/90 text-white shadow-sm cursor-pointer"
              >
                <Zap className="w-3 h-3 mr-1 fill-current" />
                {isOpening ? "Executando Entrada..." : "Entrar a Mercado Agora (Comprar)"}
              </Button>
            </motion.div>
          ) : (
            <motion.div
              key="paused"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="bg-secondary/15 rounded-xl p-3 border border-border/30 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground font-mono text-sm font-semibold">${formatPrice(currentPrice)}</span>
                  <span className={`text-[10px] font-medium ${(ticker?.priceChangePercent || 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
                    {(ticker?.priceChangePercent || 0) >= 0 ? "+" : ""}{(ticker?.priceChangePercent || 0).toFixed(2)}%
                  </span>
                </div>
                <Badge variant="outline" className="border-border text-muted-foreground bg-secondary/20 text-[10px] py-0.5 px-2">
                  Desligado
                </Badge>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-0.5">
                <span className="text-muted-foreground flex items-center gap-1 truncate max-w-[200px]">
                  <Clock className="w-3 h-3 shrink-0" />
                  {bot.stats.lastAction || "Pronto para operar"}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => toggleBotActive(bot.id, true)}
                  className="h-6 px-2 text-[11px] text-crypto-green hover:bg-crypto-green/10 font-semibold cursor-pointer shrink-0"
                >
                  <Play className="w-3 h-3 mr-1 fill-current" /> Iniciar
                </Button>
              </div>

              {/* Alerta e Desbloqueio da Trava de Perda Consecutiva */}
              {(bot.stats.lastAction?.includes("CIRCUIT BREAKER") || bot.stats.lastAction?.includes("Perdas Consecutivas")) && (
                <div className="bg-rose-500/15 border border-rose-500/40 rounded-lg p-2.5 space-y-2 mt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-rose-400 font-bold flex items-center gap-1.5 text-[11px]">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      Trava de Perdas Consecutivas Ativa
                    </span>
                    <Badge variant="outline" className="text-[9px] border-rose-500/40 text-rose-300 bg-rose-500/20 py-0">
                      Pausado
                    </Badge>
                  </div>
                  <p className="text-[10px] text-rose-200/80 leading-relaxed">
                    Este robô foi travado após sequência de stop-loss para proteger a banca. Você pode retirar a trava agora e iniciá-lo ou desativar a trava permanentemente.
                  </p>
                  <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                    <Button
                      size="sm"
                      onClick={() => {
                        resetConsecutiveLossBrake(bot.id);
                        toggleBotActive(bot.id, true);
                        toast({
                          title: "Trava Removida com Sucesso!",
                          description: `A trava de perdas foi retirada e o robô ${bot.name} foi iniciado.`,
                        });
                      }}
                      className="h-6 px-2.5 text-[10px] bg-crypto-green hover:bg-crypto-green/90 text-white font-bold cursor-pointer shadow-sm"
                    >
                      <Play className="w-3 h-3 mr-1 fill-current" />
                      Remover Trava e Iniciar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const nextVal = !bot.disableConsecutiveLossBrake;
                        updateBot(bot.id, { disableConsecutiveLossBrake: nextVal });
                        resetConsecutiveLossBrake(bot.id);
                        toast({
                          title: nextVal ? "Trava Desativada" : "Trava Reativada",
                          description: nextVal
                            ? `Trava de perdas desativada para ${bot.name}. O robô agora operará sem interrupção por stop-loss.`
                            : `Trava de perdas reativada para ${bot.name}.`,
                        });
                      }}
                      className="h-6 px-2 text-[10px] border-rose-500/30 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      {bot.disableConsecutiveLossBrake ? "Reativar Trava" : "Desativar Trava Neste Robô"}
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
  );
}
