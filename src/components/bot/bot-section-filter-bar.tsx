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


export function BotSectionFilterBar(props: {
  botFilter: "all" | "active" | "in_position" | "stopped";
  setBotFilter: (f: "all" | "active" | "in_position" | "stopped") => void;
  botsCount: number;
  activeBotsCount: number;
  inPositionCount: number;
  stoppedBotsCount: number;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  viewMode: "compact" | "full";
  handleToggleViewMode: (m: "compact" | "full") => void;
  protectionSettings: any;
  updateProtectionSettings: (p: any) => void;
  toast: (o: any) => void;
}) {
  const {
    botFilter, setBotFilter, botsCount, activeBotsCount, inPositionCount, stoppedBotsCount,
    searchQuery, setSearchQuery, viewMode, handleToggleViewMode,
    protectionSettings, updateProtectionSettings, toast,
  } = props;
  return (
    <>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 bg-secondary/30 p-1 rounded-xl border border-border/40">
            <Button
              size="sm"
              variant={botFilter === "all" ? "default" : "ghost"}
              onClick={() => setBotFilter("all")}
              className={`h-7 px-3 text-xs cursor-pointer ${
                botFilter === "all" ? "bg-crypto-cyan text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Todos ({botsCount})
            </Button>
            <Button
              size="sm"
              variant={botFilter === "active" ? "default" : "ghost"}
              onClick={() => setBotFilter("active")}
              className={`h-7 px-3 text-xs cursor-pointer ${
                botFilter === "active" ? "bg-crypto-green text-white font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Ativos ({activeBotsCount})
            </Button>
            <Button
              size="sm"
              variant={botFilter === "in_position" ? "default" : "ghost"}
              onClick={() => setBotFilter("in_position")}
              className={`h-7 px-3 text-xs cursor-pointer ${
                botFilter === "in_position" ? "bg-crypto-gold text-slate-900 font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Em Operação ({inPositionCount})
            </Button>
            <Button
              size="sm"
              variant={botFilter === "stopped" ? "default" : "ghost"}
              onClick={() => setBotFilter("stopped")}
              className={`h-7 px-3 text-xs cursor-pointer ${
                botFilter === "stopped" ? "bg-secondary text-foreground font-bold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Pausados ({botsCount - activeBotsCount})
            </Button>
          </div>

          {/* Seletor Dinâmico de Posições / Robôs Simultâneos Decidido pelo Usuário */}
          <div className="flex items-center gap-2 bg-secondary/35 px-2.5 py-1 rounded-xl border border-border/40 text-xs shadow-sm">
            <Layers className="w-3.5 h-3.5 text-crypto-cyan shrink-0" />
            <span className="text-muted-foreground font-semibold text-[11px] whitespace-nowrap">
              Execução Simultânea:
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-6 w-6 p-0 text-xs font-bold hover:bg-secondary text-foreground cursor-pointer"
                onClick={() => {
                  const current = protectionSettings?.maxSimultaneousPositions || 5;
                  const nextVal = Math.max(1, current - 1);
                  updateProtectionSettings({ maxSimultaneousPositions: nextVal });
                  toast({
                    title: "Teto de Execução Atualizado",
                    description: `Máximo de ${nextVal} robôs em operação simultânea.`,
                  });
                }}
                disabled={(protectionSettings?.maxSimultaneousPositions || 5) <= 1}
                title="Diminuir teto de posições simultâneas"
              >
                -
              </Button>
              <Badge variant="outline" className="h-6 px-2 text-xs font-mono font-bold border-crypto-cyan/40 bg-crypto-cyan/10 text-crypto-cyan">
                {protectionSettings?.maxSimultaneousPositions || 5}
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 w-6 p-0 text-xs font-bold hover:bg-secondary text-foreground cursor-pointer"
                onClick={() => {
                  const current = protectionSettings?.maxSimultaneousPositions || 5;
                  const nextVal = Math.min(Math.max(20, botsCount), current + 1);
                  updateProtectionSettings({ maxSimultaneousPositions: nextVal });
                  toast({
                    title: "Teto de Execução Atualizado",
                    description: `Máximo de ${nextVal} robôs em operação simultânea.`,
                  });
                }}
                title="Aumentar teto de posições simultâneas"
              >
                +
              </Button>
            </div>
            <span className="text-[10px] text-muted-foreground hidden lg:inline">vagas</span>
          </div>

          {/* Alternador de Modo de Densidade (Modo Flexível Institucional) */}
          <div className="flex items-center gap-1 bg-secondary/35 p-1 rounded-xl border border-border/40 text-xs shadow-sm">
            <Button
              size="sm"
              variant={viewMode === "compact" ? "default" : "ghost"}
              className={`h-7 px-2.5 text-xs font-semibold cursor-pointer gap-1.5 transition-all ${
                viewMode === "compact"
                  ? "bg-crypto-cyan text-white shadow-sm font-bold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => handleToggleViewMode("compact")}
              title="Visão Compacta Institucional: tabela/linhas de alta densidade sem cortes de tela"
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span className="text-[11px]">Compacto</span>
            </Button>
            <Button
              size="sm"
              variant={viewMode === "full" ? "default" : "ghost"}
              className={`h-7 px-2.5 text-xs font-semibold cursor-pointer gap-1.5 transition-all ${
                viewMode === "full"
                  ? "bg-crypto-cyan text-white shadow-sm font-bold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => handleToggleViewMode("full")}
              title="Visão Analítica Completa: cards detalhados com gráficos e ordens parciais"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="text-[11px]">Analítico</span>
            </Button>
          </div>

          {/* Busca Rápida de Robôs e Pares */}
          <div className="flex items-center gap-1.5 bg-secondary/35 px-2.5 py-1 rounded-xl border border-border/40 text-xs shadow-sm focus-within:border-crypto-cyan/60 focus-within:ring-1 focus-within:ring-crypto-cyan/30 transition-all">
            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              type="text"
              placeholder="Buscar robô/par/estratégia..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none outline-none text-xs w-28 sm:w-36 placeholder:text-muted-foreground/60 text-foreground"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
                title="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <span className="text-xs text-muted-foreground hidden 2xl:inline">
            ⚡ Robôs operando em tempo real na Binance / Simulado
          </span>
        </div>
    </>
  );
}
