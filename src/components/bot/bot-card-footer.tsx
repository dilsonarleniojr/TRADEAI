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


export function BotCardFooter(props: {
  bot: BotInstance;
  pauseDialogOpen: boolean;
  setPauseDialogOpen: (v: boolean) => void;
  toggleBotActive: (id: string, active?: boolean) => void;
  manualCloseBotPosition: (id: string, opts?: any) => Promise<void>;
  setActiveExecutionReport: (r: any) => void;
  toast: (t: any) => void;
  currentPrice: number;
  activeSymbol: string;
}) {
  const {
    bot, pauseDialogOpen, setPauseDialogOpen,
    toggleBotActive, manualCloseBotPosition, setActiveExecutionReport, toast,
    currentPrice, activeSymbol,
  } = props;
  return (
    <>
        {/* Profit & Risk Rules Badges */}
        <div className="grid grid-cols-4 gap-1.5 text-center text-[10px]">
          <div className="bg-secondary/25 p-1.5 rounded-lg border border-border/20">
            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider">Take Profit</span>
            <span className="font-bold text-crypto-green">+{bot.takeProfit}%</span>
          </div>

          <div className="bg-secondary/25 p-1.5 rounded-lg border border-border/20">
            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider">Stop Loss</span>
            <span className="font-bold text-crypto-red">-{bot.stopLoss}%</span>
          </div>

          <div className="bg-secondary/25 p-1.5 rounded-lg border border-border/20">
            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider">Trailing</span>
            <span className="font-bold text-crypto-cyan">{bot.trailingStop ? `${bot.trailingStopDistance}%` : "Off"}</span>
          </div>

          <div className="bg-secondary/25 p-1.5 rounded-lg border border-border/20">
            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider">Break-Even</span>
            <span className="font-bold text-amber-400">{(bot.autoBreakEven ?? true) ? `+${bot.breakEvenTrigger ?? 1.2}%` : "Off"}</span>
          </div>
        </div>

        {/* Operação Única Indicator */}
        {bot.stopAfterProfit && (
          <div className="flex items-center justify-between text-[10px] bg-emerald-500/10 border border-emerald-500/25 px-2 py-1 rounded-lg text-emerald-300">
            <span className="flex items-center gap-1 font-semibold">
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              Operação Única
            </span>
            <span className="text-[9px] opacity-85">Pausará o robô logo após vender com lucro</span>
          </div>
        )}

        {/* Banner de Operação Finalizada e Relatório Pronto */}
        {bot.lastReport && (
          <div className="flex items-center justify-between text-[11px] bg-crypto-cyan/15 border border-crypto-cyan/40 px-2.5 py-1.5 rounded-lg text-crypto-cyan shadow-[0_0_12px_rgba(0,240,255,0.1)]">
            <span className="flex items-center gap-1.5 font-bold truncate">
              <FileText className="w-3.5 h-3.5 text-crypto-cyan shrink-0" />
              Relatório Pronto ({bot.lastReport.netPnl >= 0 ? "+" : ""}${bot.lastReport.netPnl.toFixed(2)} USDT)
            </span>
            <Button
              size="sm"
              variant="default"
              onClick={() => setActiveExecutionReport(bot.lastReport!)}
              className="h-6 px-2 text-[10px] bg-crypto-cyan text-black hover:bg-crypto-cyan/90 font-bold shrink-0 cursor-pointer shadow-sm"
            >
              Ver Relatório
            </Button>
          </div>
        )}

        {/* Stats Footer: Realized PnL & Win Rate */}
        <div className="flex items-center justify-between pt-1 border-t border-border/30 text-[11px]">
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Lucro Realizado:</span>
            <span className={`font-bold ${(bot.stats?.realizedPnl ?? 0) >= 0 ? "text-crypto-green" : "text-crypto-red"}`}>
              {formatCurrency(bot.stats?.realizedPnl, { showSign: true })}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Acerto:</span>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-crypto-green/30 text-crypto-green bg-crypto-green/10 font-bold">
              {(bot.stats?.totalTrades ?? 0) > 0 ? `${(bot.stats?.winRate ?? 0).toFixed(0)}%` : "—"} ({bot.stats?.winTrades ?? 0}V/{bot.stats?.lossTrades ?? 0}D)
            </Badge>
          </div>
        </div>

        {/* Modal de confirmação ao desligar robô com posição aberta */}
        <PauseBotDialog
          open={pauseDialogOpen}
          onOpenChange={setPauseDialogOpen}
          bot={bot}
          onConfirmKeep={() => {
            toggleBotActive(bot.id, false);
            toast({
              title: `${bot.name} Pausado`,
              description: `Robô desligado. A posição de ${(bot.position?.symbol || bot.symbol).replace("USDT", "")} foi mantida intacta em sua carteira.`,
            });
          }}
          onConfirmLiquidate={async () => {
            await manualCloseBotPosition(bot.id, {
              stopBotAfterClose: true,
              onToast: (t) => toast(t),
            });
          }}
        />
    </>
  );
}
