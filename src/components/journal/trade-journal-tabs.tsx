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

import { VirtualPostTradeRow, VIRTUAL_VIEWPORT_HEIGHT, type QuickFilterChip } from "./trade-journal-viewports";

export function TradeJournalTableSection(props: any) {
  const {
    searchTerm, setSearchTerm, filterSource, setFilterSource,
    quickFilter, setQuickFilter, filteredRecords, handleExportCsv,
    selectedIndex, setSelectedIndex, selectedRecord, setSelectedRecord,
    virtualScrollRef, visibleSlice, totalVirtualHeight, offsetY,
    handleTableScroll, handleOpenCopilotForRecord, setTableScrollTop, hasActiveFilters, handleResetFilters, setShowCoTPromptDrawer, virtualWindow, handleSelectRow, handleAuditRow, selectedRow, setSelectedRow, searchSymbol, setSearchSymbol, filterMode, setFilterMode, filterOutcome, setFilterOutcome, handleExportJson, quickChip, setQuickChip, triggerQuantCopilotInstantAudit, tableViewportRef, handleTableKeyDown,
  } = props;
  return (
    <>
            {/* Barra de Filtros, Quick Filter Chips e Exportação (4/8pt Grid: p-4=16px, gap-3=12px, h-8=32px) */}
            <div className="space-y-3 bg-[#131b2a] border border-[#1f2937] p-4 rounded-xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Filtrar trades por símbolo do ativo"
                    placeholder="Filtrar por par (ex: BTC, SOL)..."
                    value={searchSymbol}
                    onChange={(e) => setSearchSymbol(e.target.value)}
                    className="h-8 bg-[#0b0e14] border border-[#2d3748] rounded-lg px-3 text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:border-emerald-500 w-48 font-mono transition-all"
                  />

                  <select
                    aria-label="Filtrar por modo de execução"
                    value={filterMode}
                    onChange={(e: any) => setFilterMode(e.target.value)}
                    className="h-8 bg-[#0b0e14] border border-[#2d3748] rounded-lg px-3 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="all">Todos os Modos</option>
                    <option value="live">⚡ Live (Real)</option>
                    <option value="paper">📝 Paper (Simulado)</option>
                  </select>

                  <select
                    aria-label="Filtrar por resultado financeiro"
                    value={filterOutcome}
                    onChange={(e: any) => setFilterOutcome(e.target.value)}
                    className="h-8 bg-[#0b0e14] border border-[#2d3748] rounded-lg px-3 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="all">Todos os Resultados</option>
                    <option value="win">🟢 Apenas Lucros (Wins)</option>
                    <option value="loss">🔴 Apenas Prejuízos (Losses)</option>
                  </select>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="h-8 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 active:scale-95"
                    >
                      Limpar Filtros
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={filteredRecords.length === 0}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1a2234] border border-[#2d3748] text-xs font-medium text-slate-200 hover:text-white hover:bg-[#222d42] disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:scale-[0.98]"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400" />
                    Exportar CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    disabled={filteredRecords.length === 0}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1a2234] border border-[#2d3748] text-xs font-medium text-slate-200 hover:text-white hover:bg-[#222d42] disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 active:scale-[0.98]"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-400" />
                    Exportar JSON
                  </button>
                </div>
              </div>

              {/* Quick Filter Chips em 1 Clique */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1f2937]/80">
                <span className="text-xs text-slate-300 font-semibold mr-1">Filtro Rápido:</span>
                {(
                  [
                    { id: "ALL", label: "Todos" },
                    { id: "DIRECT_AI", label: "⚡ Direct AI Trade" },
                    { id: "LIVE_FLEET", label: "🤖 Frota ao Vivo" },
                    { id: "TAKE_PROFIT", label: "🎯 Take-Profit (TP1/TP2)" },
                    { id: "STOP_LOSS", label: "🛡️ Stop-Loss" },
                    { id: "HIGH_EFF_MFE", label: "🔥 Captura MFE ≥ 70%" },
                  ] as Array<{ id: QuickFilterChip; label: string }>
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={quickChip === chip.id}
                    onClick={() => setQuickChip(chip.id)}
                    className={`h-7 px-3 rounded-md text-xs font-mono transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:scale-95 ${
                      quickChip === chip.id
                        ? "bg-emerald-600 text-white font-semibold shadow-sm"
                        : "bg-[#0b0e14] text-slate-300 hover:text-white hover:border-slate-600 border border-[#2d3748]"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Barra de Inspeção de Execução Individual + Navegação Vim/Trading Desk (J/K + Enter) */}
            {selectedRecord && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#0e1523] border border-cyan-500/30 text-xs font-mono tabular-nums">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 font-bold">
                    INSPEÇÃO ATIVA
                  </span>
                  <span className="font-bold text-white">
                    {selectedRecord.symbol} ({selectedRecord.side.toUpperCase()})
                  </span>
                  <span className="text-slate-300 font-sans">
                    Robô: <strong className="text-white">{selectedRecord.botName}</strong>
                  </span>
                  <span
                    className={
                      selectedRecord.netPnl >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"
                    }
                  >
                    PnL: {selectedRecord.netPnl >= 0 ? "+" : ""}${selectedRecord.netPnl.toFixed(2)} (
                    {selectedRecord.netGainPercent >= 0 ? "+" : ""}
                    {selectedRecord.netGainPercent.toFixed(2)}%)
                  </span>
                  <span className="text-slate-300">
                    MAE/MFE:{" "}
                    <strong className="text-rose-400">{selectedRecord.maePercent.toFixed(2)}%</strong> /{" "}
                    <strong className="text-emerald-400">+{selectedRecord.mfePercent.toFixed(2)}%</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-300 font-sans hidden sm:inline">
                    Teclado: <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-cyan-300 font-mono">J</kbd>/
                    <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-cyan-300 font-mono">K</kbd> navegar •{" "}
                    <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-cyan-300 font-mono">Enter</kbd> Prompt CoT
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerQuantCopilotInstantAudit()}
                    className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 font-sans font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 active:scale-95"
                  >
                    <Zap className="w-3.5 h-3.5 text-cyan-400" />
                    Abrir Modal Copiloto &amp; Dry-Run
                  </button>
                </div>
              </div>
            )}

            {/* Tabela Virtualizada O(1) Pós-Trade com Barra Bipartida MAE vs MFE e Navegação J/K */}
            <div
              ref={tableViewportRef}
              tabIndex={0}
              onKeyDown={handleTableKeyDown}
              onScroll={(e) => setTableScrollTop(e.currentTarget.scrollTop)}
              style={{
                maxHeight: `${VIRTUAL_VIEWPORT_HEIGHT}px`,
                contain: "layout paint",
              }}
              aria-label="Tabela de histórico pós-trade virtualizada (use J/K ou setas para navegar e Enter para auditar com Copiloto Quant)"
              className="overflow-auto rounded-xl border border-[#1f2937] bg-[#111827] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#141d2e] shadow-sm">
                  <tr className="border-b border-[#1f2937] text-slate-200 text-xs font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Ativo / Robô</th>
                    <th className="py-3 px-3">Modo</th>
                    <th className="py-3 px-3">Preço Entrada / Saída</th>
                    <th className="py-3 px-3">Duração</th>
                    <th className="py-3 px-3 text-right">Net PnL</th>
                    <th className="py-3 px-3 text-center">Excursão Bipartida (MAE vs MFE)</th>
                    <th className="py-3 px-3 text-center">Captura MFE</th>
                    <th className="py-3 px-3 text-right">Fricção (Taxas)</th>
                    <th className="py-3 px-4">Motivo Saída</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f2937]/50 font-mono tabular-nums">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 px-6 text-center font-sans">
                        <div className="max-w-md mx-auto flex flex-col items-center justify-center gap-3">
                          <div className="p-3 rounded-full bg-slate-800/90 border border-slate-700 text-cyan-400">
                            <Sliders className="w-6 h-6" />
                          </div>
                          <div className="space-y-1">
                            <h4 className="text-sm font-bold text-white">
                              Nenhum registro de trade encontrado
                            </h4>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {hasActiveFilters
                                ? "Os filtros selecionados não retornaram execuções. Limpe os filtros ativos para visualizar todo o histórico pós-trade."
                                : "Ainda não há operações encerradas na sessão atual. Assim que o Direct AI Trade ou a Frota ao Vivo realizar TP1/TP2 ou fechamento total, o registro aparecerá instantaneamente."}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            {hasActiveFilters && (
                              <button
                                type="button"
                                onClick={handleResetFilters}
                                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:scale-95"
                              >
                                Resetar Filtros Ativos
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowCoTPromptDrawer(true)}
                              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 active:scale-95"
                            >
                              <Brain className="w-3.5 h-3.5" />
                              Inspecionar Copiloto Quant (Alt+J)
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <>
                      {virtualWindow.topPaddingHeight > 0 && (
                        <tr aria-hidden="true" style={{ height: `${virtualWindow.topPaddingHeight}px` }}>
                          <td colSpan={9} />
                        </tr>
                      )}
                      {virtualWindow.visibleRows.map((r) => (
                        <VirtualPostTradeRow
                          key={r.id}
                          record={r}
                          isSelected={selectedRecord?.id === r.id}
                          onSelect={handleSelectRow}
                          onAuditRow={handleAuditRow}
                        />
                      ))}
                      {virtualWindow.bottomPaddingHeight > 0 && (
                        <tr
                          aria-hidden="true"
                          style={{ height: `${virtualWindow.bottomPaddingHeight}px` }}
                        >
                          <td colSpan={9} />
                        </tr>
                      )}
                    </>
                  )}
                </tbody>
              </table>
            </div>
    </>
  );
}

export function TradeJournalSecondaryTabs(props: any) {
  const {
    activeTab, orderFlowAlerts, clearOrderFlowAlerts, anomalies, setAnomalies,
    telegramConfig, setTelegramConfig, telegramTestResult, isTestingTelegram, handleSaveTelegramConfig,
    tgNotifyTrade, setTgNotifyTrade, tgNotifyError, setTgNotifyError,
    tgNotifySummary, setTgNotifySummary, tgTesting, tgTestResult,
    handleSaveTelegram, handleTestTelegram,
  } = props;
  return (
    <>
        {/* ABA 2: SCANNER DE ORDER FLOW E ANOMALIAS */}
        {activeTab === "orderflow" && (
          <div className="space-y-6">
            <div className="bg-[#131b2a] border border-[#1f2937] p-5 rounded-xl">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-purple-400" />
                    Detector de Anomalias de Volume (RVOL) & Absorção L2
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Monitoramento contínuo de picos superiores a +3σ e desbalanceamento de livro &gt; 70/30 sustentado
                  </p>
                </div>
                <button
                  onClick={() => {
                    orderFlowAnomalyScanner.clearAlerts();
                    setAnomalies([]);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#1a2234] border border-[#2d3748] text-xs font-medium text-slate-300 hover:text-white hover:bg-[#222d42] transition-colors"
                >
                  Limpar Alertas
                </button>
              </div>

              {/* Lista de Alertas Ativos */}
              <div className="mt-4 space-y-3">
                {anomalies.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2 bg-[#090d16] rounded-xl border border-[#1a2333]">
                    <CheckCircle2 className="w-6 h-6 text-emerald-500/60" />
                    <span>Nenhuma anomalia de fluxo ou volume anômalo registrada no momento.</span>
                    <span className="text-[11px] text-slate-600">
                      O motor L2 está analisando ativamente os books e velas de 1m.
                    </span>
                  </div>
                ) : (
                  anomalies.map((a) => {
                    const isVolume = a.type === "VOLUME_SPIKE_3SIGMA";
                    const isBuyImbalance = a.type === "BOOK_IMBALANCE_BUY_DOMINANCE";
                    return (
                      <div
                        key={a.id}
                        className={`p-4 rounded-xl border flex items-start justify-between gap-4 transition-all ${
                          a.severity === "CRITICAL"
                            ? "bg-rose-950/20 border-rose-500/40"
                            : isVolume
                            ? "bg-purple-950/20 border-purple-500/40"
                            : "bg-blue-950/20 border-blue-500/40"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`p-2 rounded-lg mt-0.5 ${
                              isVolume
                                ? "bg-purple-500/20 text-purple-400"
                                : isBuyImbalance
                                ? "bg-emerald-500/20 text-emerald-400"
                                : "bg-rose-500/20 text-rose-400"
                            }`}
                          >
                            {isVolume ? <Flame className="w-4 h-4" /> : <Activity className="w-4 h-4" />}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-white text-sm">{a.symbol}</span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                                  a.severity === "CRITICAL"
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-amber-500/20 text-amber-300"
                                }`}
                              >
                                {a.severity}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                {new Date(a.timestamp).toLocaleTimeString()}
                              </span>
                            </div>
                            <p className="text-xs text-slate-300 mt-1">{a.message}</p>
                            {a.metrics.imbalanceRatio !== undefined && (
                              <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-400 font-mono">
                                <span>
                                  Liquidez Compradora: ${a.metrics.bidLiquidityUsd?.toLocaleString()} USDT
                                </span>
                                <span>
                                  Liquidez Vendedora: ${a.metrics.askLiquidityUsd?.toLocaleString()} USDT
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* ABA 3: INTEGRAÇÃO E ALERTAS VIA TELEGRAM BOT */}
        {activeTab === "telegram" && (
          <div className="space-y-6 max-w-3xl">
            <div className="bg-[#131b2a] border border-[#1f2937] p-6 rounded-xl space-y-6">
              <div className="flex items-center justify-between border-b border-[#1f2937] pb-4">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Send className="w-5 h-5 text-blue-400" />
                    Notificações e Comandos Remotos Telegram
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Receba execuções, TP/SL, Kill Switch e controle os robôs via comandos `/status`, `/pause`, `/resume`, `/kill`.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Ativar Bot:</span>
                  <input
                    type="checkbox"
                    checked={telegramConfig.enabled}
                    onChange={(e) =>
                      setTelegramConfig({ ...telegramConfig, enabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                  />
                </div>
              </div>

              {/* Formulário de Configuração */}
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block mb-1.5">
                    Telegram Bot Token (via @BotFather)
                  </label>
                  <input
                    type="password"
                    placeholder="Ex: 123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ..."
                    value={telegramConfig.botToken}
                    onChange={(e) =>
                      setTelegramConfig({ ...telegramConfig, botToken: e.target.value })
                    }
                    className="w-full bg-[#0b0e14] border border-[#2d3748] rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block mb-1.5">
                    Chat ID / ID do Operador (via @userinfobot)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 987654321 ou -100123456789"
                    value={telegramConfig.chatId}
                    onChange={(e) =>
                      setTelegramConfig({ ...telegramConfig, chatId: e.target.value })
                    }
                    className="w-full bg-[#0b0e14] border border-[#2d3748] rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Comandos remotos são estritamente autorizados apenas a partir deste Chat ID (Whitelisting).
                  </p>
                </div>

                {/* Seletores de Notificações */}
                <div className="pt-2 border-t border-[#1f2937] space-y-2.5">
                  <span className="text-xs font-semibold text-slate-300 block mb-2">
                    Eventos Habilitados para Despacho:
                  </span>
                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telegramConfig.notifyOnOrder}
                      onChange={(e) =>
                        setTelegramConfig({ ...telegramConfig, notifyOnOrder: e.target.checked })
                      }
                      className="w-3.5 h-3.5 accent-emerald-500 rounded"
                    />
                    <span>Execução de Novas Ordens de Compra/Venda com parâmetros de risco</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telegramConfig.notifyOnTpSl}
                      onChange={(e) =>
                        setTelegramConfig({ ...telegramConfig, notifyOnTpSl: e.target.checked })
                      }
                      className="w-3.5 h-3.5 accent-emerald-500 rounded"
                    />
                    <span>Take-Profit e Stop-Loss atingidos com resultado em USD, %, MAE e MFE</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telegramConfig.notifyOnKillSwitch}
                      onChange={(e) =>
                        setTelegramConfig({
                          ...telegramConfig,
                          notifyOnKillSwitch: e.target.checked,
                        })
                      }
                      className="w-3.5 h-3.5 accent-emerald-500 rounded"
                    />
                    <span>Acionamento de Circuit Breakers e Travas de Emergência</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telegramConfig.notifyDailyDigest}
                      onChange={(e) =>
                        setTelegramConfig({
                          ...telegramConfig,
                          notifyDailyDigest: e.target.checked,
                        })
                      }
                      className="w-3.5 h-3.5 accent-emerald-500 rounded"
                    />
                    <span>Relatório Consolidado Diário (Daily Digest à meia-noite UTC)</span>
                  </label>
                </div>

                {/* Feedback do Teste */}
                {telegramTestResult && (
                  <div
                    className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                      telegramTestResult.success
                        ? "bg-emerald-950/20 border-emerald-500/40 text-emerald-300"
                        : "bg-rose-950/20 border-rose-500/40 text-rose-300"
                    }`}
                  >
                    {telegramTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                    )}
                    <span>{telegramTestResult.message}</span>
                  </div>
                )}

                {/* Botões de Ação */}
                <div className="flex items-center gap-3 pt-3">
                  <button
                    onClick={handleTestTelegram}
                    disabled={isTestingTelegram || !telegramConfig.botToken}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white transition-all shadow-md"
                  >
                    {isTestingTelegram ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Testar Notificação Agora
                  </button>

                  <button
                    onClick={handleSaveTelegramConfig}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-all shadow-md"
                  >
                    Salvar Configurações
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </>
  );
}
