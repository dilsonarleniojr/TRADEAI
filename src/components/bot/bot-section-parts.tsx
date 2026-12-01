"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useCryptoStore, type TradeData, type KlineData, type BotInstance } from "@/lib/store";
import { DEFAULT_BOTS } from "@/lib/store/botSlice";
import { formatPrice, formatCurrency, formatPercent } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BotCard } from "./bot-card";
import { CompactBotRow } from "./compact-bot-row";
import { BotDialog } from "./bot-dialog";
import { AIBotRecommendationsDialog } from "./ai-bot-recommendations-dialog";
import { BinanceProfitableBotsDialog } from "./binance-profitable-bots-dialog";
import { BotExecutionReportDialog } from "./bot-execution-report-dialog";
import { ProtectionSettingsDialog } from "./protection-settings-dialog";
import { NotificationSettingsDialog } from "./notification-settings-dialog";
import { OrphanOrdersDialog } from "./orphan-orders-dialog";
import { BotBacktestDialog } from "./bot-backtest-dialog";
import { BotRiskCockpit } from "./bot-risk-cockpit";
import { BotCockpit } from "./bot-cockpit";
import { ExchangeConnection } from "./exchange-connection";
import { EnginePanel } from "./engine-panel";
import { BotReadinessBar } from "./bot-readiness";
import { BotActivityLog } from "./bot-activity-log";
import { BotPortfolio } from "./bot-portfolio";
import { BotPerformanceChart } from "./bot-performance-chart";
import { RealtimeNetPnlPanel } from "./realtime-net-pnl-panel";
import { BotPnLRegistry } from "./bot-pnl-registry";
import {
  Play,
  Pause,
  Bot,
  Zap,
  TrendingUp,
  TrendingDown,
  DollarSign,
  BarChart3,
  FileText,
  Clock,
  Brain,
  Sparkles,
  Activity,
  Plus,
  SlidersHorizontal,
  Wallet,
  Layers,
  Flame,
  CheckCircle2,
  Trash2,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Scale,
  Award,
  Trophy,
  Gauge,
  Receipt,
  Bell,
  FlaskConical,
  LayoutGrid,
  LayoutList,
  Search,
  X,
  MoreHorizontal,
} from "lucide-react";
import { calculateRiskMetrics } from "@/lib/bot/risk-metrics";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@/hooks/use-toast";
import { useShallow } from "zustand/react/shallow";
import { useBackgroundSettings, MIN_BACKGROUND_MINUTES, MAX_BACKGROUND_MINUTES } from "@/lib/bot/background-settings";
import { syncCustodyPositionsWithBots } from "@/lib/bot/multi-bot-engine";

interface TradeReport {
  totalTrades: number;
  buyTrades: number;
  sellTrades: number;
  totalPnl: number;
  winTrades: number;
  lossTrades: number;
  winRate: number;
  avgPnlPerTrade: number;
  bestTrade: number;
  worstTrade: number;
  duration: string;
}


export function BotSectionQuantStrip({ riskMetrics }: { riskMetrics: ReturnType<typeof calculateRiskMetrics> }) {
  return (
        <div className="pt-2 border-t border-white/5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-purple-400" />
              Métricas de Risco Quantitativo & Alpha
            </span>
            <Badge variant="outline" className="text-[10px] font-mono border-purple-500/30 text-purple-300 bg-purple-500/10">
              Half-Kelly Compounding Ativo
            </Badge>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {/* Sharpe Ratio */}
            <div className="bg-secondary/20 rounded-lg p-2.5 border border-border/20">
              <span className="text-[9px] text-muted-foreground uppercase block font-semibold">Sharpe Anualizado</span>
              <div className="text-sm font-extrabold text-foreground flex items-center gap-1">
                <span className={riskMetrics.sharpeRatio >= 1.5 ? "text-emerald-400" : "text-foreground"}>
                  {riskMetrics.closedTradesCount >= 2 ? riskMetrics.sharpeRatio.toFixed(2) : "Calculando..."}
                </span>
                {riskMetrics.sharpeRatio >= 2.0 && <span className="text-[10px] text-emerald-400">★</span>}
              </div>
              <span className="text-[9px] text-muted-foreground/80">Retorno / Volatilidade</span>
            </div>

            {/* Sortino Ratio */}
            <div className="bg-secondary/20 rounded-lg p-2.5 border border-border/20">
              <span className="text-[9px] text-muted-foreground uppercase block font-semibold">Sortino Ratio</span>
              <div className="text-sm font-extrabold text-foreground">
                <span className={riskMetrics.sortinoRatio >= 2.0 ? "text-emerald-400" : "text-foreground"}>
                  {riskMetrics.closedTradesCount >= 2 ? riskMetrics.sortinoRatio.toFixed(2) : "Calculando..."}
                </span>
              </div>
              <span className="text-[9px] text-muted-foreground/80">Alpha sem queda</span>
            </div>

            {/* Fator de Lucro */}
            <div className="bg-secondary/20 rounded-lg p-2.5 border border-border/20">
              <span className="text-[9px] text-muted-foreground uppercase block font-semibold">Fator de Lucro</span>
              <div className="text-sm font-extrabold text-foreground">
                <span className={riskMetrics.profitFactor >= 1.75 ? "text-emerald-400" : "text-foreground"}>
                  {riskMetrics.closedTradesCount >= 1 ? `${riskMetrics.profitFactor.toFixed(2)}x` : "—"}
                </span>
              </div>
              <span className="text-[9px] text-muted-foreground/80">Ganhos / Perdas</span>
            </div>

            {/* Expectancy */}
            <div className="bg-secondary/20 rounded-lg p-2.5 border border-border/20">
              <span className="text-[9px] text-muted-foreground uppercase block font-semibold">Expectativa</span>
              <div className="text-sm font-extrabold text-foreground">
                <span className={riskMetrics.expectancy >= 0 ? "text-emerald-400" : "text-red-400"}>
                  {riskMetrics.closedTradesCount >= 1 ? formatCurrency(riskMetrics.expectancy, { showSign: true }) : "—"}
                </span>
              </div>
              <span className="text-[9px] text-muted-foreground/80">Lucro esperado / trade</span>
            </div>

            {/* Queda Máxima */}
            <div className="bg-secondary/20 rounded-lg p-2.5 border border-border/20 col-span-2 sm:col-span-1">
              <span className="text-[9px] text-muted-foreground uppercase block font-semibold">Queda Máxima</span>
              <div className="text-sm font-extrabold text-amber-400">
                {riskMetrics.closedTradesCount >= 1 ? formatPercent(-Math.abs(riskMetrics.maxDrawdownPercent)) : "—"}
              </div>
              <span className="text-[9px] text-muted-foreground/80">Pico a vale</span>
            </div>
        </div>
          </div>
  );
}

export function BotSectionSecondaryTabs() {
  return (
    <>
        <TabsContent value="registry">
          <BotPnLRegistry />
        </TabsContent>

        <TabsContent value="realtime-pnl">
          <RealtimeNetPnlPanel />
        </TabsContent>

        <TabsContent value="engines">
          <EnginePanel />
        </TabsContent>

        <TabsContent value="logs">
          <BotActivityLog />
        </TabsContent>

        <TabsContent value="portfolio">
          <BotPortfolio />
        </TabsContent>

        <TabsContent value="performance">
          <BotPerformanceChart />
        </TabsContent>

        <TabsContent value="config">
          <ExchangeConnection />
        </TabsContent>
    </>
  );
}
