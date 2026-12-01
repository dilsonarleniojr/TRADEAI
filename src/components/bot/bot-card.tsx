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

import { BotCardBody } from "./bot-card-body";
import { BotCardFooter } from "./bot-card-footer";
interface BotCardProps {
  bot: BotInstance;
  onEdit: (bot: BotInstance) => void;
}

export const BotCard = memo(function BotCard({ bot, onEdit }: BotCardProps) {
  const currentOverride = bot.overrideSymbol && bot.overrideSymbol !== "AUTO" ? bot.overrideSymbol : undefined;
  const activeSymbol = (bot.position && bot.position.quantity > 0)
    ? bot.position.symbol
    : (currentOverride || bot.symbol);
  const cleanActiveSymbol = activeSymbol.endsWith("USDT") ? activeSymbol : `${activeSymbol}USDT`;

  const {
    toggleBotActive,
    removeBot,
    resetBotStats,
    updateBot,
    ticker,
    tradingMode,
    setActiveExecutionReport,
    selectedBotId,
    setSelectedBotId,
    setSelectedSymbol,
    setActiveSection,
    resetConsecutiveLossBrake,
  } = useCryptoStore(
    useShallow((s) => ({
      toggleBotActive: s.toggleBotActive,
      removeBot: s.removeBot,
      resetBotStats: s.resetBotStats,
      updateBot: s.updateBot,
      ticker: s.tickers[activeSymbol] || s.tickers[cleanActiveSymbol],
      tradingMode: s.tradingMode,
      setActiveExecutionReport: s.setActiveExecutionReport,
      selectedBotId: s.selectedBotId,
      setSelectedBotId: s.setSelectedBotId,
      setSelectedSymbol: s.setSelectedSymbol,
      setActiveSection: s.setActiveSection,
      resetConsecutiveLossBrake: s.resetConsecutiveLossBrake,
    }))
  );
  const { toast } = useToast();
  const [isClosing, setIsClosing] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [pauseDialogOpen, setPauseDialogOpen] = useState(false);
  const [customSearch, setCustomSearch] = useState("");
  const [overrideTtl, setOverrideTtl] = useState<"indefinite" | "single_trade" | "1h" | "4h">(
    bot.overrideMode || "1h"
  );

  const handleSetOverride = (newSymbol: string, ttlMode?: "indefinite" | "single_trade" | "1h" | "4h") => {
    const chosenTtl = ttlMode || overrideTtl;
    const symClean = (newSymbol || "").trim().toUpperCase();
    if (!symClean || symClean === "AUTO" || symClean === "AUTOUSDT") {
      updateBot(bot.id, {
        overrideSymbol: undefined,
        overrideMode: undefined,
        overrideExpiresAt: undefined,
        stats: {
          ...bot.stats,
          lastAction: "🔥 Auto-Screener restaurado para modo dinâmico (Binance)",
          lastActionTime: new Date().toISOString(),
        },
      });
      toast({
        title: `${bot.name}`,
        description: "Auto-Screener restaurado: varredura dinâmica de momentum reativada.",
      });
    } else {
      const formatted = symClean.endsWith("USDT") ? symClean : `${symClean}USDT`;
      let expiresAt: number | undefined = undefined;
      let ttlDesc = "Até cancelamento manual";
      if (chosenTtl === "1h") {
        expiresAt = Date.now() + 60 * 60 * 1000;
        ttlDesc = "Expira em 1 hora (60m)";
      } else if (chosenTtl === "4h") {
        expiresAt = Date.now() + 4 * 60 * 60 * 1000;
        ttlDesc = "Expira em 4 horas (4h)";
      } else if (chosenTtl === "single_trade") {
        ttlDesc = "Apenas 1 trade (Auto-reset ao vender)";
      }

      updateBot(bot.id, {
        overrideSymbol: formatted,
        overrideMode: chosenTtl,
        overrideExpiresAt: expiresAt,
        stats: {
          ...bot.stats,
          lastAction: `📌 Override Manual ativo [${ttlDesc}]: fixado no par ${formatted.replace("USDT", "")}/USDT`,
          lastActionTime: new Date().toISOString(),
        },
      });
      toast({
        title: `📌 Fixação de Ativo: ${formatted.replace("USDT", "")}/USDT`,
        description: `${bot.name} agora rastreará exclusivamente ${formatted.replace("USDT", "")}/USDT · Modo: ${ttlDesc}.`,
      });
    }
  };

  const currentPrice = ticker?.price ?? (bot.position?.currentPrice || 0);

  // Position calculations
  const hasPosition = !!bot.position && bot.position.quantity > 0;
  const entryPrice = bot.position?.entryPrice || 0;
  const gainPercent = hasPosition && entryPrice > 0 ? ((currentPrice - entryPrice) / entryPrice) * 100 : 0;
  const unrealizedPnlUsdt = hasPosition ? (currentPrice - entryPrice) * bot.position!.quantity : 0;
  const isProfit = gainPercent >= 0;

  // Progress towards Take Profit (respeitando alvo adaptativo de ATR se configurado)
  const effectiveTakeProfit = bot.position?.dynamicTakeProfit || bot.takeProfit || 3.0;
  const tpProgress = hasPosition && effectiveTakeProfit > 0
    ? Math.min(100, Math.max(0, (gainPercent / effectiveTakeProfit) * 100))
    : 0;

  const handleTakeProfitNow = async () => {
    setIsClosing(true);
    try {
      await manualCloseBotPosition(bot.id, {
        onToast: (t) => toast(t),
      });
    } finally {
      setIsClosing(false);
    }
  };

  const handleTakeProfitAndStop = async () => {
    setIsClosing(true);
    try {
      await manualCloseBotPosition(bot.id, {
        onToast: (t) => toast(t),
        stopBotAfterClose: true,
      });
    } finally {
      setIsClosing(false);
    }
  };

  const handleOpenPositionNow = async () => {
    setIsOpening(true);
    try {
      await manualOpenBotPosition(bot.id, {
        onToast: (t) => toast(t),
      });
    } finally {
      setIsOpening(false);
    }
  };

  const getStrategyIcon = (strategy: string) => {
    switch (strategy) {
      case "QUANT_ENSEMBLE":
      case "AI":
        return <Brain className="w-3 h-3 text-crypto-cyan" />;
      case "MACD":
        return <Activity className="w-3 h-3 text-purple-400" />;
      case "RSI":
        return <TrendingUp className="w-3 h-3 text-emerald-400" />;
      case "GRID":
        return <Grid className="w-3 h-3 text-amber-400" />;
      case "BREAKOUT":
        return <Zap className="w-3 h-3 text-yellow-400" />;
      default:
        return <Layers className="w-3 h-3 text-blue-400" />;
    }
  };

  const isSelected = selectedBotId === bot.id;

  return (
    <Card
      className={`relative overflow-hidden transition-all duration-300 border ${isSelected
          ? "border-emerald-500/70 ring-2 ring-emerald-500/40 shadow-xl shadow-emerald-500/15 bg-card/90"
          : bot.active
            ? "bg-card/75 border-border/80 shadow-lg shadow-crypto-cyan/5"
            : "bg-card/40 border-border/40 opacity-75"
        }`}
    >
      {/* Top status indicator strip */}
      <div
        className={`absolute top-0 left-0 right-0 h-1 ${!bot.active
            ? "bg-muted-foreground/30"
            : hasPosition
              ? isProfit
                ? "bg-gradient-to-r from-crypto-green to-emerald-400"
                : "bg-gradient-to-r from-crypto-red to-rose-400"
              : "bg-gradient-to-r from-crypto-cyan to-blue-500 animate-pulse"
          }`}
      />

      <CardContent className="p-4 space-y-3.5 pt-4">
        {/* Header: Name, Symbol, Strategy & Status */}
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm truncate text-foreground">{bot.name}</span>
              <div className="flex items-center gap-1 shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${bot.active
                      ? "bg-crypto-green animate-pulse shadow-[0_0_8px_#22c55e]"
                      : "bg-muted-foreground/40"
                    }`}
                />
                <span className="text-[10px] text-muted-foreground font-medium">
                  {bot.active ? (hasPosition ? "Em Operação" : "Escaneando") : "Pausado"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Exchange Badge */}
              <Badge
                variant="outline"
                className={`text-[9px] font-bold px-1.5 py-0 border ${bot.exchange === "okx"
                    ? "bg-sky-500/15 border-sky-500/40 text-sky-400"
                    : "bg-amber-500/15 border-amber-500/40 text-amber-400"
                  }`}
                title={`Operando na ${bot.exchange === "okx" ? "OKX V5 Unified" : "Binance Spot"}`}
              >
                {bot.exchange === "okx" ? "OKX V5" : "BINANCE"}
              </Badge>

              {/* Symbol Badge */}
              <Badge
                variant="outline"
                onClick={() => {
                  if (activeSymbol !== "AUTO") {
                    setSelectedSymbol(cleanActiveSymbol);
                    setActiveSection("chart");
                  }
                }}
                title={activeSymbol !== "AUTO" ? `Abrir gráfico de ${cleanActiveSymbol}` : undefined}
                className={`text-[11px] font-semibold px-2 py-0 border-border/70 ${activeSymbol !== "AUTO" ? "cursor-pointer hover:border-crypto-cyan/60 hover:text-crypto-cyan transition-colors" : ""
                  } ${bot.symbol === "AUTO" || bot.useAutoScreener
                    ? currentOverride
                      ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-300"
                      : "bg-orange-500/15 border-orange-500/40 text-orange-400"
                    : "bg-secondary/30"
                  }`}
              >
                {activeSymbol === "AUTO" ? "🔥 TOP ALTAS" : activeSymbol.replace("USDT", "")}
                <span className="text-[9px] text-muted-foreground ml-0.5">/USDT</span>
              </Badge>

              {/* Auto-Screener: Seletor Manual de Ativo Override */}
              {(bot.useAutoScreener || bot.symbol === "AUTO" || Boolean(bot.overrideSymbol)) && (
                <div className="flex items-center gap-1">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      {currentOverride ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-5 px-2 py-0 text-[10px] font-semibold border-cyan-500/50 text-cyan-300 bg-cyan-500/15 hover:bg-cyan-500/25 hover:border-cyan-400 flex items-center gap-1 shadow-sm transition-all"
                          title={`Override Manual Ativo: ${currentOverride.replace("USDT", "")}/USDT (${bot.overrideMode === "1h" || bot.overrideMode === "4h"
                              ? `${Math.max(0, Math.ceil(((bot.overrideExpiresAt || 0) - Date.now()) / 60000))}m restantes`
                              : bot.overrideMode === "single_trade"
                                ? "Auto-reset após 1 trade"
                                : "Até cancelamento manual"
                            }). Clique para alterar o par ou validade.`}
                        >
                          <Pin className="w-2.5 h-2.5 text-cyan-400 rotate-45 shrink-0" />
                          <span>
                            Fixado: {currentOverride.replace("USDT", "")}
                            {bot.overrideMode === "1h" || bot.overrideMode === "4h" ? (
                              <span className="ml-1 text-[9px] font-mono text-cyan-300/90 font-semibold">
                                [{Math.max(0, Math.ceil(((bot.overrideExpiresAt || 0) - Date.now()) / 60000))}m]
                              </span>
                            ) : bot.overrideMode === "single_trade" ? (
                              <span className="ml-1 text-[9px] font-mono text-amber-300/90 font-semibold">
                                [1 trade]
                              </span>
                            ) : null}
                          </span>
                          <ChevronDown className="w-2.5 h-2.5 text-cyan-400/70 ml-0.5 shrink-0" />
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-5 px-1.5 py-0 text-[10px] font-medium border-orange-500/40 text-orange-400 bg-orange-500/10 hover:bg-orange-500/20 hover:border-orange-500/60 flex items-center gap-1 shadow-sm transition-all"
                          title="Auto-Screener Dinâmico. Clique para fixar um ativo manualmente (Override com validade opcional)."
                        >
                          <Flame className="w-2.5 h-2.5 text-orange-400 animate-pulse shrink-0" />
                          <span>Auto-Screener</span>
                          <ChevronDown className="w-2.5 h-2.5 text-orange-400/70 ml-0.5 shrink-0" />
                        </Button>
                      )}
                    </DropdownMenuTrigger>

                    <DropdownMenuContent
                      align="start"
                      className="w-[270px] max-h-[400px] overflow-y-auto bg-[#0d131f] border border-white/[0.12] shadow-2xl p-1.5 rounded-xl z-50 text-xs"
                    >
                      <DropdownMenuLabel className="px-2 py-1.5 text-[11px] font-semibold text-slate-200 flex flex-col gap-0.5">
                        <div className="flex items-center justify-between">
                          <span>Rastreio de Ativo</span>
                          <Badge variant="outline" className="text-[9px] px-1 py-0 border-white/10 text-muted-foreground">
                            {currentOverride ? "Override Ativo" : "Dinâmico"}
                          </Badge>
                        </div>
                        <span className="text-[10px] text-muted-foreground font-normal">
                          Fixe temporariamente um par ou mantenha o screener dinâmico da Binance.
                        </span>
                      </DropdownMenuLabel>

                      <DropdownMenuSeparator className="bg-white/10 my-1" />

                      {/* Opção 1: Modo Dinâmico */}
                      <DropdownMenuItem
                        onClick={() => handleSetOverride("AUTO")}
                        className={`px-2 py-1.5 rounded-lg flex items-center justify-between cursor-pointer transition-colors ${!currentOverride ? "bg-orange-500/20 text-orange-300 font-semibold" : "hover:bg-white/5 text-slate-300"
                          }`}
                      >
                        <div className="flex items-center gap-2">
                          <Flame className="w-3.5 h-3.5 text-orange-400" />
                          <div className="flex flex-col">
                            <span className="text-[11px]">🔥 Modo Dinâmico (Top Altas)</span>
                            <span className="text-[9px] text-muted-foreground">Varre as maiores altas da Binance</span>
                          </div>
                        </div>
                        {!currentOverride && <Check className="w-3.5 h-3.5 text-orange-400" />}
                      </DropdownMenuItem>

                      {/* Seletor de Validade (TTL Auto-Reset) */}
                      <div className="px-2 py-1.5 flex flex-col gap-1 bg-black/40 rounded-lg border border-white/10 my-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-muted-foreground flex items-center gap-1 font-semibold">
                            <Clock className="w-3 h-3 text-cyan-400" />
                            Validade do Override
                          </span>
                          <span className="text-[9px] text-cyan-300 font-mono">
                            {overrideTtl === "1h" ? "1 hora" : overrideTtl === "4h" ? "4 horas" : overrideTtl === "single_trade" ? "1 trade" : "Indefinido"}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverrideTtl("1h");
                              if (currentOverride) handleSetOverride(currentOverride, "1h");
                            }}
                            className={`px-1 py-1 rounded text-[9px] font-semibold border transition-all cursor-pointer ${overrideTtl === "1h"
                                ? "border-cyan-400 bg-cyan-500/20 text-cyan-300 shadow-sm"
                                : "border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10"
                              }`}
                            title="Expira em 1 hora e volta automaticamente para o Auto-Screener"
                          >
                            ⏱️ 1h
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverrideTtl("4h");
                              if (currentOverride) handleSetOverride(currentOverride, "4h");
                            }}
                            className={`px-1 py-1 rounded text-[9px] font-semibold border transition-all cursor-pointer ${overrideTtl === "4h"
                                ? "border-cyan-400 bg-cyan-500/20 text-cyan-300 shadow-sm"
                                : "border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10"
                              }`}
                            title="Expira em 4 horas e volta automaticamente para o Auto-Screener"
                          >
                            ⏱️ 4h
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverrideTtl("single_trade");
                              if (currentOverride) handleSetOverride(currentOverride, "single_trade");
                            }}
                            className={`px-1 py-1 rounded text-[9px] font-semibold border transition-all cursor-pointer ${overrideTtl === "single_trade"
                                ? "border-amber-400 bg-amber-500/20 text-amber-300 shadow-sm"
                                : "border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10"
                              }`}
                            title="Volta sozinho ao Auto-Screener após fechar a posição deste trade"
                          >
                            🎯 1 Trade
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverrideTtl("indefinite");
                              if (currentOverride) handleSetOverride(currentOverride, "indefinite");
                            }}
                            className={`px-1 py-1 rounded text-[9px] font-semibold border transition-all cursor-pointer ${overrideTtl === "indefinite"
                                ? "border-slate-400 bg-slate-500/20 text-slate-200 shadow-sm"
                                : "border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10"
                              }`}
                            title="Fixado até cancelamento manual"
                          >
                            ♾️ Manual
                          </button>
                        </div>
                      </div>

                      <DropdownMenuSeparator className="bg-white/10 my-1" />

                      <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                        <span>📌 Fixar Par Manual</span>
                      </div>

                      {/* Input de Busca/Par Customizado */}
                      <div className="px-2 py-1">
                        <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-md px-2 py-0.5">
                          <input
                            type="text"
                            placeholder="Digitar par (ex: INJ, TIA)..."
                            value={customSearch}
                            onChange={(e) => setCustomSearch(e.target.value.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && customSearch.trim()) {
                                handleSetOverride(customSearch);
                                setCustomSearch("");
                              }
                            }}
                            className="w-full bg-transparent text-[11px] text-slate-200 placeholder:text-muted-foreground outline-none uppercase font-mono"
                          />
                          {customSearch.trim() && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                handleSetOverride(customSearch);
                                setCustomSearch("");
                              }}
                              className="h-5 px-1.5 text-[10px] text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/20"
                            >
                              Fixar
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Lista de Pares Rápidos */}
                      <div className="mt-1 flex flex-col gap-0.5">
                        {OVERRIDE_PAIRS.filter((p) =>
                          !customSearch || p.symbol.includes(customSearch) || p.name.toUpperCase().includes(customSearch)
                        ).map((item) => {
                          const isSelected = currentOverride === item.symbol;
                          const itemTicker = useCryptoStore.getState().tickers[item.symbol];
                          const change24h = itemTicker?.priceChangePercent;

                          return (
                            <DropdownMenuItem
                              key={item.symbol}
                              onClick={() => handleSetOverride(item.symbol)}
                              className={`px-2 py-1 rounded-lg flex items-center justify-between cursor-pointer transition-colors ${isSelected ? "bg-cyan-500/20 text-cyan-300 font-semibold border border-cyan-500/40" : "hover:bg-white/5 text-slate-300"
                                }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px] font-semibold">{item.symbol.replace("USDT", "")}</span>
                                <span className="text-[9px] text-muted-foreground">· {item.tag}</span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px]">
                                {typeof change24h === "number" && (
                                  <span className={`font-mono text-[9px] ${change24h >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                    {change24h >= 0 ? "+" : ""}{change24h.toFixed(1)}%
                                  </span>
                                )}
                                {isSelected ? (
                                  <Check className="w-3 h-3 text-cyan-400" />
                                ) : (
                                  <Pin className="w-2.5 h-2.5 text-muted-foreground/60 opacity-0 group-hover:opacity-100" />
                                )}
                              </div>
                            </DropdownMenuItem>
                          );
                        })}
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* Botão rápido para remover override e voltar ao Auto-Screener */}
                  {currentOverride && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSetOverride("AUTO");
                      }}
                      className="h-5 px-1 rounded border border-white/10 text-muted-foreground hover:text-orange-400 hover:border-orange-500/40 hover:bg-orange-500/10 transition-colors flex items-center justify-center cursor-pointer"
                      title="Remover fixação e restaurar modo dinâmico Auto-Screener"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Strategy Badge */}
              <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-border/60 bg-secondary/20 flex items-center gap-1">
                {getStrategyIcon(bot.strategy)}
                {strategyName(bot.strategy)}
              </Badge>

              {/* AI Engine Badge */}
              {bot.aiEngine && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-purple-500/30 text-purple-300 bg-purple-500/10 flex items-center gap-1">
                  <Sparkles className="w-2.5 h-2.5 text-purple-400" />
                  {bot.aiEngine}
                </Badge>
              )}

              {/* Selected / Linked Bot Badge */}
              {isSelected && (
                <Badge variant="outline" className="text-[10px] font-bold px-1.5 py-0 border-emerald-500/60 bg-emerald-500/20 text-emerald-300 flex items-center gap-1 shadow-sm">
                  <Sparkles className="w-2.5 h-2.5 text-emerald-300 animate-pulse" />
                  Vinculado
                </Badge>
              )}

              {/* Allocation Amount */}
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 bg-secondary/50 text-muted-foreground" title="Compounding Half-Kelly ativo: escala posições dinamicamente conforme os lucros crescem">
                ${bot.allocationAmount} USDT · Compounding
              </Badge>

              {/* Stop After Profit Mode Badge */}
              {bot.stopAfterProfit && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-emerald-500/40 text-emerald-400 bg-emerald-500/10 flex items-center gap-1" title="Pausará automaticamente após obter lucro">
                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                  Operação Única
                </Badge>
              )}

              {/* Break-Even Protection Badge */}
              {(bot.autoBreakEven ?? true) && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-amber-500/40 text-amber-400 bg-amber-500/10 flex items-center gap-1" title="Break-Even Automático ativo: move stop para risco zero ao valorizar">
                  <ShieldCheck className="w-2.5 h-2.5 text-amber-400" />
                  Break-Even
                </Badge>
              )}

              {/* Trailing Take-Profit Badge */}
              {(bot.trailingTakeProfit ?? true) && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-emerald-500/40 text-emerald-400 bg-emerald-500/10 flex items-center gap-1" title="Trailing Take-Profit ativo: deixa o lucro correr além da meta fixa">
                  <Rocket className="w-2.5 h-2.5 text-emerald-400" />
                  Trailing TP
                </Badge>
              )}

              {/* Smart DCA Badge */}
              {Boolean(bot.useSmartDca) && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-cyan-500/40 text-cyan-400 bg-cyan-500/10 flex items-center gap-1" title="DCA Inteligente ativo: reentrada estratégica em suporte se houver recuo">
                  <TrendingUp className="w-2.5 h-2.5 text-cyan-400" />
                  DCA Suporte
                </Badge>
              )}

              {/* Order Book & Spread Filter Badge */}
              {(bot.useOrderBookFilter ?? true) && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-blue-500/40 text-blue-400 bg-blue-500/10 flex items-center gap-1" title="Filtro de Livro e Spread ativo: barra compras com spread largo ou book desfavorável">
                  <BookOpen className="w-2.5 h-2.5 text-blue-400" />
                  Livro & Spread
                </Badge>
              )}

              {/* Time-Stop Badge */}
              {((bot.timeStopMinutes ?? 60) > 0) && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-orange-500/40 text-orange-400 bg-orange-500/10 flex items-center gap-1" title={`Time-Stop: ${bot.timeStopMinutes ?? 60}m base + 15m tolerância a prejuízo zero`}>
                  <Clock className="w-2.5 h-2.5 text-orange-400" />
                  Time-Stop {bot.timeStopMinutes ?? 60}m
                </Badge>
              )}

              {/* Trava de Perda Consecutiva Desativada */}
              {bot.disableConsecutiveLossBrake && (
                <Badge variant="outline" className="text-[10px] font-medium px-1.5 py-0 border-amber-500/40 text-amber-300 bg-amber-500/10 flex items-center gap-1" title="Trava de perdas consecutivas desativada pelo usuário neste robô">
                  <ShieldAlert className="w-2.5 h-2.5 text-amber-400" />
                  Sem Trava Perda
                </Badge>
              )}

              {/* Position Mode Badge */}
              {hasPosition && (
                <Badge
                  variant="outline"
                  className={`text-[9px] px-1.5 py-0 font-bold ${bot.position?.mode === "live"
                      ? "border-emerald-500/50 text-emerald-400 bg-emerald-500/10"
                      : "border-cyan-500/50 text-cyan-400 bg-cyan-500/10"
                    }`}
                >
                  {bot.position?.mode === "live" ? "REAL (BINANCE)" : "SIMULADO"}
                </Badge>
              )}
            </div>
          </div>

          {/* Quick Action Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <Button
              size="icon"
              variant={bot.active ? "outline" : "default"}
              className={`h-8 w-8 rounded-lg cursor-pointer ${bot.active
                  ? "border-amber-500/30 text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
                  : "bg-crypto-green hover:bg-crypto-green/90 text-white"
                }`}
              onClick={() => {
                if (bot.active && hasPosition) {
                  setPauseDialogOpen(true);
                } else {
                  toggleBotActive(bot.id);
                }
              }}
              title={bot.active ? "Pausar este bot" : "Iniciar este bot"}
            >
              {bot.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            </Button>

            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-secondary/50 cursor-pointer"
              onClick={() => onEdit(bot)}
              title="Configurar Parâmetros de Lucro"
            >
              <Settings className="w-3.5 h-3.5" />
            </Button>

            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-amber-400 hover:bg-amber-400/10 cursor-pointer"
              onClick={() => {
                if (confirm(`Deseja zerar as métricas do ${bot.name}?`)) {
                  resetBotStats(bot.id);
                  toast({
                    title: "Métricas Zeradas",
                    description: `As métricas do ${bot.name} foram reiniciadas com sucesso.`,
                  });
                }
              }}
              title="Zerar métricas deste robô"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>

            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-crypto-red hover:bg-crypto-red/10 cursor-pointer"
              onClick={() => {
                if (hasPosition) {
                  if (confirm(`⚠️ ATENÇÃO: O robô ${bot.name} possui posição aberta de ${bot.position?.symbol.replace("USDT", "")}/USDT em carteira!\n\nDeseja remover o robô mantendo o ativo na carteira? (Caso queira liquidar antes, feche a posição pelo botão 'Fechar Posição' ou pause o robô para liquidar a mercado).`)) {
                    removeBot(bot.id);
                  }
                } else if (confirm(`Deseja remover o ${bot.name}?`)) {
                  removeBot(bot.id);
                }
              }}
              title="Excluir Bot"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* Live Position Box or Idle Scanner Box */}
        <BotCardBody bot={bot} hasPosition={hasPosition} activeSymbol={activeSymbol} currentPrice={currentPrice} entryPrice={entryPrice} gainPercent={gainPercent} unrealizedPnlUsdt={unrealizedPnlUsdt} effectiveTakeProfit={effectiveTakeProfit} tpProgress={tpProgress} handleTakeProfitNow={handleTakeProfitNow} isClosing={isClosing} isOpening={isOpening} toggleBotActive={toggleBotActive} resetConsecutiveLossBrake={resetConsecutiveLossBrake} isProfit={isProfit} ticker={ticker} updateBot={updateBot} handleTakeProfitAndStop={handleTakeProfitAndStop} handleOpenPositionNow={handleOpenPositionNow} toast={toast} />

        <BotCardFooter bot={bot} pauseDialogOpen={pauseDialogOpen} setPauseDialogOpen={setPauseDialogOpen} toggleBotActive={toggleBotActive} manualCloseBotPosition={manualCloseBotPosition} setActiveExecutionReport={setActiveExecutionReport} toast={toast} currentPrice={currentPrice} activeSymbol={activeSymbol} />
      </CardContent>
    </Card>
  );
});
