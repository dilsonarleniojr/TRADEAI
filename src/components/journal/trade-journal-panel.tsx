"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  tradeJournalEngine,
  type TradeJournalRecord,
  type PerformanceMetrics,
  type JournalFilterOptions,
  type BotExecutionEventPayload,
  type JournalPersistenceStats,
  type LongHorizonWindow,
  type ColdTierCompactionReport,
} from "@/lib/journal/trade-journal-engine";
import { lttbDownsample } from "@/lib/performance/lttb";
import {
  telegramNotificationService,
  type TelegramConfig,
} from "@/lib/telegram/telegram-service";
import {
  orderFlowAnomalyScanner,
  type AnomalyAlert,
} from "@/lib/order-flow/anomaly-scanner";
import {
  buildPostTradeCoTPrompt,
  calculateBipartiteExcursionWidths,
  calculateMfeCaptureEfficiency,
  computeUnderwaterDrawdownSeries,
  type UnderwaterPoint,
} from "@/lib/journal/post-trade-copilot-prompt";
import { useCryptoStore } from "@/lib/store";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Flame,
  LineChart,
  RefreshCw,
  Send,
  ShieldAlert,
  Sliders,
  TrendingDown,
  TrendingUp,
  XCircle,
  Zap,
} from "lucide-react";

import { TradeJournalTableSection, TradeJournalSecondaryTabs } from "./trade-journal-tabs";
import { QuickFilterChip, VIRTUAL_ROW_HEIGHT, VIRTUAL_OVERSCAN, VIRTUAL_VIEWPORT_HEIGHT, DualLayerEquityCurveViewport, VirtualPostTradeRow } from "./trade-journal-viewports";
export * from "./trade-journal-viewports";
export function TradeJournalPanel() {
  const [records, setRecords] = useState<TradeJournalRecord[]>([]);
  const [metrics, setMetrics] = useState<PerformanceMetrics>(() =>
    tradeJournalEngine.calculateMetrics([])
  );
  const [filterMode, setFilterMode] = useState<"all" | "live" | "paper">("all");
  const [filterOutcome, setFilterOutcome] = useState<"all" | "win" | "loss">("all");
  const [searchSymbol, setSearchSymbol] = useState<string>("");
  const [quickChip, setQuickChip] = useState<QuickFilterChip>("ALL");
  const [horizonWindow, setHorizonWindow] = useState<LongHorizonWindow>("LIVE");
  const [showUnderwaterDrawdown, setShowUnderwaterDrawdown] = useState<boolean>(true);
  const [showCoTPromptDrawer, setShowCoTPromptDrawer] = useState<boolean>(false);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [tableScrollTop, setTableScrollTop] = useState<number>(0);
  const tableViewportRef = useRef<HTMLDivElement | null>(null);
  const [isCompacting, setIsCompacting] = useState<boolean>(false);
  const triggerQuantCopilotInstantAudit = useCryptoStore(
    (s) => s.triggerQuantCopilotInstantAudit
  );
  const [compactionReport, setCompactionReport] = useState<ColdTierCompactionReport | null>(() =>
    tradeJournalEngine.getLastCompactionReport()
  );
  const [activeTab, setActiveTab] = useState<"journal" | "telegram" | "orderflow">("journal");

  // Estado do Telegram
  const [telegramConfig, setTelegramConfig] = useState<TelegramConfig>(() =>
    telegramNotificationService.getConfig()
  );
  const [isTestingTelegram, setIsTestingTelegram] = useState(false);
  const [telegramTestResult, setTelegramTestResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  // Estado de Anomalias de Order Flow
  const [anomalies, setAnomalies] = useState<AnomalyAlert[]>([]);
  const [lastLiveExecution, setLastLiveExecution] = useState<{
    record: TradeJournalRecord;
    event: BotExecutionEventPayload;
  } | null>(null);
  const [persistenceStats, setPersistenceStats] = useState<JournalPersistenceStats>(() =>
    tradeJournalEngine.getPersistenceStats()
  );

  // V-Sync Frame Coalescer (requestAnimationFrame) para suprimir cascatas de re-render em rajadas de alta frequência
  const rafFrameIdRef = useRef<number | null>(null);
  const pendingRecordsRef = useRef<TradeJournalRecord[] | null>(null);
  const pendingLiveExecRef = useRef<{
    record: TradeJournalRecord;
    event: BotExecutionEventPayload;
  } | null>(null);
  const pendingPersistenceRef = useRef<JournalPersistenceStats | null>(null);

  useEffect(() => {
    const scheduleVsyncCommit = () => {
      if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
        if (pendingRecordsRef.current) {
          setRecords(pendingRecordsRef.current);
          pendingRecordsRef.current = null;
        }
        if (pendingLiveExecRef.current) {
          setLastLiveExecution(pendingLiveExecRef.current);
          pendingLiveExecRef.current = null;
        }
        if (pendingPersistenceRef.current) {
          setPersistenceStats(pendingPersistenceRef.current);
          pendingPersistenceRef.current = null;
        }
        return;
      }
      if (rafFrameIdRef.current !== null) return;
      rafFrameIdRef.current = window.requestAnimationFrame(() => {
        rafFrameIdRef.current = null;
        if (pendingRecordsRef.current) {
          setRecords(pendingRecordsRef.current);
          pendingRecordsRef.current = null;
        }
        if (pendingLiveExecRef.current) {
          setLastLiveExecution(pendingLiveExecRef.current);
          pendingLiveExecRef.current = null;
        }
        if (pendingPersistenceRef.current) {
          setPersistenceStats(pendingPersistenceRef.current);
          pendingPersistenceRef.current = null;
        }
      });
    };

    const unsubJournal = tradeJournalEngine.subscribe((updatedList) => {
      pendingRecordsRef.current = updatedList;
      scheduleVsyncCommit();
    });

    const unsubExecutionBus = tradeJournalEngine.subscribeExecutionEvents((rec, evt) => {
      pendingLiveExecRef.current = { record: rec, event: evt };
      scheduleVsyncCommit();
    });

    const unsubPersistence = tradeJournalEngine.subscribePersistenceStats((stats) => {
      pendingPersistenceRef.current = stats;
      scheduleVsyncCommit();
    });

    const unsubAnomalies = orderFlowAnomalyScanner.subscribe(() => {
      setAnomalies(orderFlowAnomalyScanner.getRecentAlerts(20));
    });
    setAnomalies(orderFlowAnomalyScanner.getRecentAlerts(20));

    return () => {
      if (
        rafFrameIdRef.current !== null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(rafFrameIdRef.current);
      }
      unsubJournal();
      unsubExecutionBus();
      unsubPersistence();
      unsubAnomalies();
    };
  }, []);

  // Filtragem dinâmica + Quick Filter Chips em 1 clique
  const filteredRecords = useMemo(() => {
    const filters: JournalFilterOptions = {
      mode: filterMode,
      outcome: filterOutcome,
      symbol: searchSymbol.trim() ? searchSymbol.trim() : undefined,
    };
    const base = tradeJournalEngine.getFilteredRecords(filters);
    if (quickChip === "ALL") return base;

    return base.filter((r) => {
      const botLower = r.botName.toLowerCase();
      const reasonUpper = r.exitReason.toUpperCase();
      if (quickChip === "DIRECT_AI") {
        return botLower.includes("direct") || r.botId.includes("direct");
      }
      if (quickChip === "LIVE_FLEET") {
        return !botLower.includes("direct") && !r.botId.includes("direct");
      }
      if (quickChip === "TAKE_PROFIT") {
        return reasonUpper.includes("TP") || reasonUpper.includes("TAKE") || reasonUpper.includes("ALVO");
      }
      if (quickChip === "STOP_LOSS") {
        return reasonUpper.includes("SL") || reasonUpper.includes("STOP");
      }
      if (quickChip === "HIGH_EFF_MFE") {
        return calculateMfeCaptureEfficiency(r.netGainPercent, r.mfePercent) >= 70;
      }
      return true;
    });
  }, [records, filterMode, filterOutcome, searchSymbol, quickChip]);

  const selectedRecord = useMemo(
    () =>
      filteredRecords.find((r) => r.id === selectedRecordId) ??
      filteredRecords[0] ??
      null,
    [filteredRecords, selectedRecordId]
  );

  const handleSelectRow = useCallback((id: string) => {
    setSelectedRecordId(id);
  }, []);

  const handleAuditRow = useCallback((id: string) => {
    setSelectedRecordId(id);
    setShowCoTPromptDrawer(true);
  }, []);

  // Janela Virtual O(1) para a Tabela Pós-Trade (Zero-DOM Windowing para > 50.000 trades)
  const virtualWindow = useMemo(() => {
    const totalCount = filteredRecords.length;
    if (totalCount === 0) {
      return {
        startIndex: 0,
        endIndex: 0,
        visibleRows: [] as TradeJournalRecord[],
        topPaddingHeight: 0,
        bottomPaddingHeight: 0,
      };
    }
    const visibleCount = Math.ceil(VIRTUAL_VIEWPORT_HEIGHT / VIRTUAL_ROW_HEIGHT);
    const rawStart = Math.floor(tableScrollTop / VIRTUAL_ROW_HEIGHT);
    const startIndex = Math.max(0, rawStart - VIRTUAL_OVERSCAN);
    const endIndex = Math.min(totalCount, rawStart + visibleCount + VIRTUAL_OVERSCAN);

    return {
      startIndex,
      endIndex,
      visibleRows: filteredRecords.slice(startIndex, endIndex),
      topPaddingHeight: startIndex * VIRTUAL_ROW_HEIGHT,
      bottomPaddingHeight: Math.max(0, (totalCount - endIndex) * VIRTUAL_ROW_HEIGHT),
    };
  }, [filteredRecords, tableScrollTop]);

  // Navegação por Teclado Estilo Vim/Trading Desk (J/K ou Setas + Enter/Escape) com Auto-Scroll Virtual
  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredRecords.length === 0) return;
    const currentIndex = filteredRecords.findIndex((r) => r.id === selectedRecord?.id);
    if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx =
        currentIndex < 0 ? 0 : Math.min(filteredRecords.length - 1, currentIndex + 1);
      setSelectedRecordId(filteredRecords[nextIdx].id);
      if (tableViewportRef.current) {
        const rowBottom = (nextIdx + 1) * VIRTUAL_ROW_HEIGHT;
        const viewBottom =
          tableViewportRef.current.scrollTop + tableViewportRef.current.clientHeight;
        if (rowBottom > viewBottom) {
          tableViewportRef.current.scrollTop =
            rowBottom - tableViewportRef.current.clientHeight + VIRTUAL_ROW_HEIGHT;
        }
      }
    } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = currentIndex <= 0 ? 0 : currentIndex - 1;
      setSelectedRecordId(filteredRecords[prevIdx].id);
      if (tableViewportRef.current) {
        const rowTop = prevIdx * VIRTUAL_ROW_HEIGHT;
        if (rowTop < tableViewportRef.current.scrollTop) {
          tableViewportRef.current.scrollTop = Math.max(0, rowTop - VIRTUAL_ROW_HEIGHT);
        }
      }
    } else if (e.key === "Enter" && selectedRecord) {
      e.preventDefault();
      setShowCoTPromptDrawer(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSelectedRecordId(null);
    }
  };

  // Prompt Chain-of-Thought Institucional & Diagnóstico Clear-Box reativo ao trade selecionado
  const copilotBundle = useMemo(
    () =>
      buildPostTradeCoTPrompt({
        metrics,
        horizonWindow,
        anomalies,
        lastRecord: selectedRecord,
      }),
    [metrics, horizonWindow, anomalies, selectedRecord]
  );

  const handleCopyCoTPrompt = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(copilotBundle.promptText).catch(() => {});
    }
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  // Recálculo de métricas com base no filtro ou na tabela Daily Rollup O(1) para janelas 30D/90D/1Y/ALL
  useEffect(() => {
    if (horizonWindow === "LIVE") {
      const calculated = tradeJournalEngine.calculateMetrics(filteredRecords, 1000);
      setMetrics(calculated);
    } else {
      const rollupMetrics = tradeJournalEngine.getLongHorizonMetricsO1(
        horizonWindow,
        filterMode,
        1000
      );
      setMetrics(rollupMetrics);
    }
  }, [filteredRecords, horizonWindow, filterMode]);

  const hasActiveFilters =
    filterMode !== "all" ||
    filterOutcome !== "all" ||
    searchSymbol.trim().length > 0 ||
    quickChip !== "ALL";

  const handleResetFilters = () => {
    setFilterMode("all");
    setFilterOutcome("all");
    setSearchSymbol("");
    setQuickChip("ALL");
  };

  const handleRunColdTierCompaction = async () => {
    if (isCompacting) return;
    setIsCompacting(true);
    try {
      const report = tradeJournalEngine.runColdTierCompaction(records, 10000, {
        includeColumnarArchive: true,
      });
      setCompactionReport(report);
      await fetch("/api/journal/rollup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialCapital: 10000 }),
      });
    } catch {
      // Ignora falha de rede se offline
    } finally {
      setIsCompacting(false);
    }
  };

  // Ações de Exportação
  const handleExportCsv = () => {
    const csvContent = tradeJournalEngine.exportToCsv(filteredRecords);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `tradeai_journal_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportJson = () => {
    const jsonContent = tradeJournalEngine.exportToJson(filteredRecords);
    const blob = new Blob([jsonContent], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `tradeai_journal_${Date.now()}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Teste de conexão Telegram
  const handleTestTelegram = async () => {
    setIsTestingTelegram(true);
    setTelegramTestResult(null);
    try {
      const res = await telegramNotificationService.testConnection(
        telegramConfig.botToken,
        telegramConfig.chatId
      );
      setTelegramTestResult(res);
      if (res.success) {
        telegramNotificationService.updateConfig(telegramConfig);
      }
    } finally {
      setIsTestingTelegram(false);
    }
  };

  const handleSaveTelegramConfig = () => {
    telegramNotificationService.updateConfig(telegramConfig);
    setTelegramTestResult({
      success: true,
      message: "Configurações do Telegram salvas e ativas com sucesso!",
    });
  };

  return (
    <div className="w-full bg-[#0b0e14] border border-[#1f2937] rounded-xl overflow-hidden shadow-2xl text-slate-200">
      {/* Header com Abas de Navegação e CTA Primário (4/8pt Grid: px-6=24px, py-4=16px, gap-4=16px) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2937] bg-[#111827]/90 px-6 py-4 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <LineChart className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white flex items-center gap-2">
              Trade Journal &amp; Performance Engine
              <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-300 font-mono">
                v2.6 Institutional
              </span>
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Análise Pós-Trade, Rastreamento MAE/MFE, Desbalanceamento L2 e Notificações Remotas
            </p>
          </div>
        </div>

        {/* Cluster de Ação Primária (CTA) + Abas de Navegação */}
        <div className="flex flex-wrap items-center gap-3">
          {/* CTA Primário: Auditoria Copiloto Quant Pós-Trade (Destaque de Hierarquia Visual) */}
          <button
            type="button"
            onClick={() => setShowCoTPromptDrawer((prev) => !prev)}
            aria-expanded={showCoTPromptDrawer}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-bold tracking-wide transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 active:scale-[0.98] ${
              showCoTPromptDrawer
                ? "bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/25 border border-cyan-300"
                : "bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-slate-950 shadow-md shadow-cyan-500/20"
            }`}
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span>{showCoTPromptDrawer ? "Ocultar Copiloto Quant" : "Auditar com Copiloto Quant"}</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-950/25 text-slate-950 font-mono text-xs font-extrabold">
              Alt+J
            </kbd>
          </button>

          {/* Abas Secundárias (Segmented Control 8pt Grid) */}
          <div
            role="tablist"
            aria-label="Seções do Trade Journal"
            className="flex items-center gap-1 bg-[#141c2b] p-1 rounded-lg border border-[#2d3748]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "journal"}
              onClick={() => setActiveTab("journal")}
              className={`h-8 px-3 rounded-md text-xs font-semibold transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:scale-[0.98] ${
                activeTab === "journal"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-slate-800/60"
              }`}
            >
              Diário de Trades
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "orderflow"}
              onClick={() => setActiveTab("orderflow")}
              className={`h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 active:scale-[0.98] ${
                activeTab === "orderflow"
                  ? "bg-purple-600 text-white shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-slate-800/60"
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              Order Flow &amp; RVOL
              {anomalies.length > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "telegram"}
              onClick={() => setActiveTab("telegram")}
              className={`h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-[0.98] ${
                activeTab === "telegram"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-slate-800/60"
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              Telegram Bot
              {telegramConfig.enabled && (
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Conteúdo Principal (p-6 = 24px) */}
      <div className="p-6">
        {/* ABA 1: DIÁRIO DE TRADES */}
        {activeTab === "journal" && (
          <div className="space-y-6">
            {/* Grade de KPIs Institucionais (Escala 4/8pt: gap-4=16px, p-4=16px, tipografia WCAG AA) */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider block font-semibold">
                  Net PnL Líquido
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span
                    className={`text-xl font-bold font-mono ${
                      metrics.totalNetPnl >= 0 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {metrics.totalNetPnl >= 0 ? "+" : ""}${metrics.totalNetPnl.toFixed(2)}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">USD</span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  Taxas: -${metrics.totalFees.toFixed(2)} USD
                </span>
              </div>

              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider block font-semibold">
                  Taxa de Acerto
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl font-bold font-mono text-white">
                    {metrics.winRate.toFixed(1)}%
                  </span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  {metrics.winTrades}W / {metrics.lossTrades}L ({metrics.totalTrades} trades)
                </span>
              </div>

              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider block font-semibold">
                  Profit Factor
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span
                    className={`text-xl font-bold font-mono ${
                      metrics.profitFactor >= 1.5
                        ? "text-emerald-400"
                        : metrics.profitFactor >= 1.0
                        ? "text-amber-400"
                        : "text-rose-400"
                    }`}
                  >
                    {metrics.profitFactor.toFixed(2)}
                  </span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  Payoff Ratio: {metrics.payoffRatio.toFixed(2)}x
                </span>
              </div>

              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider flex items-center justify-between font-semibold">
                  <span>MAE Médio</span>
                  <span className="text-xs text-rose-300 font-normal lowercase">risco</span>
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl font-bold font-mono text-rose-400">
                    {metrics.avgMaePercent.toFixed(2)}%
                  </span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  Drawdown máx: {metrics.maxDrawdownPercent.toFixed(1)}%
                </span>
              </div>

              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider flex items-center justify-between font-semibold">
                  <span>MFE Médio</span>
                  <span className="text-xs text-emerald-300 font-normal lowercase">pico</span>
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl font-bold font-mono text-emerald-400">
                    +{metrics.avgMfePercent.toFixed(2)}%
                  </span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  Duração média: {metrics.avgDurationMinutes.toFixed(1)}m
                </span>
              </div>

              <div className="bg-[#131b2a] border border-[#1f2937] hover:border-slate-700 p-4 rounded-xl transition-colors">
                <span className="text-xs text-slate-300 uppercase tracking-wider block font-semibold">
                  Índice de Sharpe
                </span>
                <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl font-bold font-mono text-cyan-400">
                    {metrics.sharpeRatio.toFixed(2)}
                  </span>
                </div>
                <span className="text-xs text-slate-300 mt-1.5 block font-mono tabular-nums">
                  Sortino: {metrics.sortinoRatio.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Curva de Patrimônio (Equity Curve) em SVG de Alta Resolução */}
            <div className="bg-[#131b2a] border border-[#1f2937] p-6 rounded-xl space-y-4">
              {/* Linha 1 de Hierarquia: Título + Controles Interativos de Visualização */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <h3 className="text-base font-bold text-white leading-tight">
                      Curva de Patrimônio Acumulado &amp; Underwater Drawdown
                    </h3>
                    <p className="text-xs text-slate-300 font-mono tabular-nums mt-0.5">
                      Base Inicial: $1,000.00 USD ({metrics.equityCurve.length} pontos amostrados)
                    </p>
                  </div>
                </div>

                {/* Controles de Janela Temporal e Camadas (Escala 8pt: h-8 = 32px) */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Seletor de Janela Temporal (Tick-by-Tick vs Daily Rollup O(1) para >50.000 trades) */}
                  <div
                    role="group"
                    aria-label="Janela temporal da curva de patrimônio"
                    className="flex items-center gap-1 bg-[#0b0e14] p-1 rounded-lg border border-[#1f2937]"
                  >
                    {(["LIVE", "30D", "90D", "1Y", "ALL"] as LongHorizonWindow[]).map((win) => (
                      <button
                        key={win}
                        type="button"
                        onClick={() => setHorizonWindow(win)}
                        className={`h-7 px-2.5 rounded-md text-xs font-mono transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:scale-95 ${
                          horizonWindow === win
                            ? "bg-emerald-600 text-white font-bold shadow-sm"
                            : "text-slate-300 hover:text-white hover:bg-slate-800/60"
                        }`}
                      >
                        {win === "LIVE" ? "TICKS" : `${win} O(1)`}
                      </button>
                    ))}
                  </div>

                  {/* Toggle Underwater Drawdown Layer */}
                  <button
                    type="button"
                    aria-pressed={showUnderwaterDrawdown}
                    onClick={() => setShowUnderwaterDrawdown((prev) => !prev)}
                    className={`h-8 px-3 rounded-lg text-xs font-mono border transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 active:scale-[0.98] ${
                      showUnderwaterDrawdown
                        ? "bg-rose-500/15 border-rose-500/40 text-rose-200 font-semibold"
                        : "bg-[#0b0e14] border-[#1f2937] text-slate-300 hover:text-white"
                    }`}
                  >
                    Underwater DD: {showUnderwaterDrawdown ? "ON" : "OFF"}
                  </button>

                  {/* Botão de Compactação Colunar TJC1 com Estado de Loading Explícito */}
                  <button
                    type="button"
                    onClick={handleRunColdTierCompaction}
                    disabled={isCompacting}
                    aria-busy={isCompacting}
                    title="Executar Compactação Colunar TJC1 e Agregação Diária Imutável UTC (Daily Rollup)"
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0b0e14] hover:bg-cyan-950/50 border border-cyan-500/30 text-cyan-300 text-xs font-mono transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 active:scale-[0.98]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isCompacting ? "animate-spin text-cyan-400" : ""}`} />
                    <span>
                      {isCompacting ? "Compactando TJC1..." : "Rollup O(1)"}
                      {compactionReport && compactionReport.compressionRatio > 1 && !isCompacting
                        ? ` (${compactionReport.compressionRatio}x • ${compactionReport.totalRollupDays}d)`
                        : ""}
                    </span>
                  </button>
                </div>
              </div>

              {/* Linha 2 de Hierarquia: Barra de Telemetria de Infraestrutura (Separada das Ações) */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1f2937]/70">
                <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-mono">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Stream Real-Time (BroadcastChannel + CustomEvent)
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-purple-500/10 border border-purple-500/25 text-purple-200 font-mono tabular-nums">
                  Worker IDB + SQLite WAL • Batch {persistenceStats.debounceMs}ms (
                  {persistenceStats.totalRecordsPersisted} salvos
                  {persistenceStats.lastFlushDurationMs > 0
                    ? ` • ${persistenceStats.lastFlushDurationMs}ms`
                    : ""}
                  )
                </span>
                {lastLiveExecution && (
                  <span className="text-xs text-amber-200 bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 rounded-md font-mono tabular-nums">
                    ⚡ {lastLiveExecution.event.source === "DIRECT_AI_TRADE" ? "Direct AI" : "Live Fleet"} •{" "}
                    {lastLiveExecution.record.symbol} ({lastLiveExecution.event.triggerType || lastLiveExecution.record.exitReason}){" "}
                    {lastLiveExecution.record.netPnl >= 0 ? "+" : ""}${lastLiveExecution.record.netPnl.toFixed(2)}
                  </span>
                )}
                {metrics.equityCurve.length > 200 && (
                  <span className="text-xs text-cyan-200 bg-cyan-950/60 border border-cyan-800/60 px-2.5 py-1 rounded-md font-mono tabular-nums">
                    LTTB Ativo (60 pts / {metrics.equityCurve.length} trades)
                  </span>
                )}
              </div>

              {/* Viewport SVG Dual-Layer Isolado (React.memo + contain: layout paint) */}
              <DualLayerEquityCurveViewport
                equityCurve={metrics.equityCurve}
                showUnderwaterDrawdown={showUnderwaterDrawdown}
              />

              {/* Gaveta/Card do Copiloto Quant Pós-Trade & Prompt Chain-of-Thought Estruturado */}
              {showCoTPromptDrawer && (
                <div className="mt-4 p-4 rounded-xl bg-[#0b0e14] border border-cyan-500/30 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Brain className="w-4 h-4 text-cyan-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                        Copiloto Quant Pós-Trade • Diagnóstico Clear-Box &amp; Prompt CoT
                      </h4>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                          copilotBundle.riskStatus === "CRITICO"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            : copilotBundle.riskStatus === "ATENCAO"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                        }`}
                      >
                        Status: {copilotBundle.riskStatus} • Eficiência MFE:{" "}
                        {copilotBundle.mfeCaptureEfficiencyPercent.toFixed(1)}%
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyCoTPrompt}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-mono transition-colors cursor-pointer"
                    >
                      {copiedPrompt ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          Prompt Copiado!
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar Prompt Institucional CoT
                        </>
                      )}
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-1">
                    <div className="font-semibold text-emerald-300">
                      {copilotBundle.clearBoxHeadline}
                    </div>
                    <p className="text-slate-300">{copilotBundle.clearBoxRecommendation}</p>
                  </div>

                  <pre className="p-3 rounded-lg bg-[#070a10] border border-[#1f2937] text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-52 leading-relaxed">
                    {copilotBundle.promptText}
                  </pre>
                </div>
              )}
            </div>

          <TradeJournalTableSection {...{ handleExportCsv, setTableScrollTop, hasActiveFilters, handleResetFilters, setShowCoTPromptDrawer, virtualWindow, handleSelectRow, handleAuditRow, searchSymbol, setSearchSymbol, filterMode, setFilterMode, filterOutcome, setFilterOutcome, handleExportJson, quickChip, setQuickChip, triggerQuantCopilotInstantAudit, tableViewportRef, handleTableKeyDown }} />
          </div>
        )}

        <TradeJournalSecondaryTabs {...{ activeTab, anomalies, setAnomalies, telegramConfig, setTelegramConfig, telegramTestResult, isTestingTelegram, handleSaveTelegramConfig, handleTestTelegram }} />
      </div>
    </div>
  );
}
