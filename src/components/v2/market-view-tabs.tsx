"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useCryptoStore } from "@/lib/store";
import { useDataProvider } from "@/lib/data-provider";
import { AppSwitch } from "./atoms";
import { formatCurrency, formatPercent, formatPrice } from "@/lib/format";
import { validateQuickTradeExecution, stripQuoteAsset } from "@/components/chart/quick-trade-guard";
import { splitSymbolPair } from "@/lib/binance-spot-sync";
import { ChartSection } from "@/components/chart/chart-section";
import { OrderBook } from "@/components/chart/order-book";
import { ChatSection } from "@/components/ai/chat-section";
import { TradeHubSection } from "@/components/trade-hub";
import { useToast } from "@/hooks/use-toast";
import { useTradeAINativeBridge } from "@/hooks/use-tradeai-native-bridge";
import { useTradeRecoveryOnRestore } from "@/hooks/use-trade-recovery-on-restore";
import { useUnifiedPortfolioMetrics } from "@/hooks/use-unified-portfolio-metrics";
import { getGlobalWorkerManager } from "@/hooks/use-binance-stream";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Loader2, RefreshCw, Bot, Sparkles } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

function parseAmountInput(raw: string): number {
  const cleaned = (raw || "").trim().replace(/\s+/g, "");
  if (!cleaned) return 0;
  // Se contém "." e ",", trata "." como separador de milhar e "," como decimal (pt-BR)
  if (cleaned.includes(".") && cleaned.includes(",")) {
    return parseFloat(cleaned.replace(/\./g, "").replace(",", ".")) || 0;
  }
  if (cleaned.includes(",")) {
    return parseFloat(cleaned.replace(",", ".")) || 0;
  }
  return parseFloat(cleaned) || 0;
}

interface MarketIdea {
  symbol: string;
  name: string;
  type: "LONG" | "SHORT";
  entryPrice: number;
  tp1: number;
  tp2: number;
  stopLoss: number;
  riskReward: number;
  winProbability: number;
  technicalReason: string;
  fundamentalReason?: string;
  timeframe: string;
  horizonLabel?: string;
  holdingPeriod?: string;
  strategyType?: string;
  sector?: string;
}

interface QuickSignal {
  signal: "BUY" | "SELL" | "HOLD";
  confidence_score: number;
  key_driver: string;
  risk_warning?: string;
  stop_loss?: number;
  take_profit?: number;
  risk_reward_ratio?: number;
  agent_error?: boolean;
  error_reason?: string;
}

interface QuickChatMsg {
  role: "user" | "assistant";
  content: string;
}

const TEMA_CATEGORY_MAP: Record<string, string> = {
  "Em alta": "gainers",
  "Reversão": "reversal",
  "DePIN": "depin",
  "Ativos do mundo real": "rwa",
  "IA e dados": "ai",
  "DeFi": "defi",
  "Layer 1": "layer1",
  "Memes": "memes",
  "Volatilidade": "volatility",
};


export function MarketViewSecondaryTabs(props: any) {
  const {
    activeTab, setActiveTab, selectedSymbol, selectedExchange, tradingMode,
    tickers, currentTicker, bots, toast, setActiveSection, setSelectedSymbol,
    // Studio Quant / News / Signals
    studioSubTab, setStudioSubTab, ideas, ideasLoading, fetchIdeas,
    news, newsLoading, selectedTema, setSelectedTema,
    quickMessages, quickInput, setQuickInput, quickLoading, handleQuickChat,
    signals, signalsLoading, fetchSignals, handleExecuteSignal,
    pendingLiveConfirm, setPendingLiveConfirm, executeTradeRequest, fetchQuickSignal, ticker, signalLoading, targetSymbol, aiSignal, signalError, chatHistory, chatLoading, chatError, setOpenAiSettingsModal, sendAssistantMessage, chatMessage, setChatMessage, runMarketAnalysis, temaFilter, hideActivePairs, setHideActivePairs, avoidCorrelated, setAvoidCorrelated, setTradePrefill, addBot, ideasError, monitoredCoinsCount, setPrazoFilter, prazoFilter, setTemaFilter,
  } = props;
  return (
    <>
      {activeTab === "livro" && (
        <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs max-w-2xl mx-auto">
          <OrderBook />
        </div>
      )}

      {/* 4. ABA: IDEIAS DA IA (Artboard 07_mercado_ideias_ia.png) */}
      {activeTab === "ideias" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Coluna Esquerda: Ideias de Trade e Filtros */}
          <div className="lg:col-span-8 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 sm:p-7 shadow-xs space-y-6">
            <div>
              <h2 className="font-bold text-[18px] text-foreground dark:text-white">
                Ideias de trade
              </h2>
              <p className="text-[13px] text-muted-foreground dark:text-muted-foreground pt-1">
                A IA analisa {monitoredCoinsCount > 0 ? monitoredCoinsCount : "centenas de"} moedas com dados {selectedExchange === "okx" ? "da OKX (USDC)" : "da Binance"} e sugere entradas e saídas. Escolha o prazo e o tema para estreitar a busca.
              </p>
            </div>

            {/* Prazo */}
            <div className="space-y-2">
              <span className="text-[12px] text-muted-foreground dark:text-muted-foreground font-medium block">
                Prazo
              </span>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "all", label: "Todos" },
                  { id: "fast", label: "Curto prazo (day e scalp)" },
                  { id: "long", label: "Médio e longo prazo (swing)" },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      const next = p.id as "all" | "fast" | "long";
                      setPrazoFilter(next);
                      if (ideas.length > 0) runMarketAnalysis({ prazo: next });
                    }}
                    className={`px-4 py-1.5 rounded-full text-[13px] font-medium transition-all cursor-pointer ${prazoFilter === p.id
                      ? "bg-[#3B82F6] text-white font-semibold"
                      : "bg-secondary dark:bg-white/10 text-muted-foreground hover:text-foreground"
                      }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tema */}
            <div className="space-y-2">
              <span className="text-[12px] text-muted-foreground dark:text-muted-foreground font-medium block">
                Tema
              </span>
              <div className="flex flex-wrap gap-2">
                {[
                  "Em alta", "Reversão", "DePIN", "Ativos do mundo real", "IA e dados",
                  "DeFi", "Layer 1", "Memes", "Volatilidade",
                ].map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setTemaFilter(t);
                      if (ideas.length > 0) runMarketAnalysis({ tema: t });
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-all cursor-pointer ${temaFilter === t
                      ? "bg-[#3B82F6] text-white font-semibold"
                      : "bg-secondary dark:bg-white/10 text-muted-foreground hover:text-foreground"
                      }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Switches de Risco */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between py-1">
                <span className="text-[14px] text-foreground dark:text-white font-medium">
                  Ocultar pares que já têm robô ativo
                </span>
                <AppSwitch
                  checked={hideActivePairs}
                  onCheckedChange={(checked) => {
                    setHideActivePairs(checked);
                    if (ideas.length > 0) runMarketAnalysis({ hideActive: checked });
                  }}
                />
              </div>

              <div className="flex items-center justify-between py-1">
                <div>
                  <span className="text-[14px] text-foreground dark:text-white font-medium block">
                    Evitar ativos muito ligados ao BTC e ao ETH
                  </span>
                  <span className="text-[12px] text-muted-foreground dark:text-muted-foreground">
                    Protege a carteira contra risco concentrado.
                  </span>
                </div>
                <AppSwitch
                  checked={avoidCorrelated}
                  onCheckedChange={(checked) => {
                    setAvoidCorrelated(checked);
                    if (ideas.length > 0) runMarketAnalysis({ decorrelate: checked });
                  }}
                />
              </div>
            </div>

            {/* Resultados ou Estado Vazio com Botão Analisar Mercado */}
            {ideasLoading ? (
              <div className="bg-secondary/50 dark:bg-white/5 border border-border dark:border-white/10 rounded-[12px] p-6 flex items-center gap-3 text-[14px] text-muted-foreground dark:text-muted-foreground">
                <Loader2 className="w-5 h-5 animate-spin text-foreground dark:text-white shrink-0" />
                <span>
                  Analisando mercado em tempo real na {selectedExchange === "okx" ? "OKX Spot" : "Binance Spot"}...
                </span>
              </div>
            ) : (ideas || []).length > 0 ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[13px] font-semibold text-foreground dark:text-white">
                    {ideas.length} oportunidades encontradas ({temaFilter})
                  </span>
                  <button
                    onClick={() => runMarketAnalysis()}
                    disabled={ideasLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-border dark:border-white/20 text-[13px] font-semibold text-foreground dark:text-white hover:bg-secondary dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Analisar novamente
                  </button>
                </div>

                {ideas.map((idea) => {
                  const isLong = idea.type !== "SHORT";
                  return (
                    <div
                      key={idea.symbol}
                      className="bg-secondary/50 dark:bg-white/5 border border-border dark:border-white/10 rounded-[12px] p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="font-bold text-[16px] text-foreground dark:text-white font-mono">
                            {idea.symbol}
                          </span>
                          <span className="text-[13px] text-muted-foreground dark:text-muted-foreground">
                            {idea.name}
                          </span>
                          {idea.sector && (
                            <span className="px-2.5 py-0.5 rounded-full bg-secondary dark:bg-white/10 text-[11px] font-medium text-muted-foreground dark:text-muted-foreground">
                              {idea.sector}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[12px] font-semibold">
                          <span
                            className={`px-2.5 py-0.5 rounded-full ${isLong
                              ? "bg-[#E6F7F1] text-[#22C55E]"
                              : "bg-[#FDF4F3] text-[#EF4444]"
                              }`}
                          >
                            {isLong ? "COMPRA" : "VENDA"}
                          </span>
                          <span className="text-muted-foreground dark:text-muted-foreground tabular-nums">
                            Prob. {idea.winProbability}% · R:R {idea.riskReward}:1
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-[13px]">
                        <div>
                          <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Entrada</span>
                          <span className="font-semibold text-foreground dark:text-white tabular-nums">
                            {formatCurrency(idea.entryPrice)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Stop Loss</span>
                          <span className="font-semibold text-[#EF4444] tabular-nums">
                            {formatCurrency(idea.stopLoss)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Alvo 1</span>
                          <span className="font-semibold text-[#22C55E] tabular-nums">
                            {formatCurrency(idea.tp1)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-muted-foreground dark:text-muted-foreground block">Alvo 2</span>
                          <span className="font-semibold text-[#22C55E] tabular-nums">
                            {formatCurrency(idea.tp2)}
                          </span>
                        </div>
                      </div>

                      <p className="text-[13px] text-muted-foreground dark:text-muted-foreground leading-relaxed">
                        {idea.technicalReason}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          onClick={() => {
                            setSelectedSymbol(idea.symbol);
                            setActiveTab("grafico");
                            setActiveSection("chart");
                          }}
                          className="px-4 py-1.5 rounded-full bg-[#3B82F6] dark:bg-white text-white dark:text-foreground text-[12px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                        >
                          Ver no gráfico
                        </button>
                        <button
                          onClick={() => {
                            setSelectedSymbol(idea.symbol);
                            setTradePrefill({
                              symbol: idea.symbol,
                              side: isLong ? "BUY" : "SELL",
                              entryPrice: idea.entryPrice,
                              stopLoss: idea.stopLoss,
                              takeProfit: idea.tp1,
                              reason: idea.technicalReason,
                            });
                            setActiveTab("grafico");
                            setActiveSection("chart");
                          }}
                          className="px-4 py-1.5 rounded-full border border-border dark:border-white/20 text-foreground dark:text-white text-[12px] font-semibold hover:bg-secondary dark:hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          Carregar setup
                        </button>
                        <button
                          onClick={() => {
                            const tpPct =
                              idea.entryPrice > 0 && idea.tp1 > 0
                                ? Math.max(1.2, Math.abs(((idea.tp1 - idea.entryPrice) / idea.entryPrice) * 100))
                                : 3.5;
                            const slPct =
                              idea.entryPrice > 0 && idea.stopLoss > 0
                                ? Math.min(2.0, Math.max(0.8, Math.abs(((idea.entryPrice - idea.stopLoss) / idea.entryPrice) * 100)))
                                : 1.8;
                            addBot({
                              name: `IA ${stripQuoteAsset(idea.symbol)}`,
                              symbol: idea.symbol,
                              strategy: "AI",
                              takeProfit: Number(tpPct.toFixed(2)),
                              stopLoss: Number(slPct.toFixed(2)),
                              allocationAmount: 25,
                              active: false,
                            });
                            toast({
                              title: `Robô criado para ${idea.symbol}`,
                              description: `Adicionado à aba Robôs (pausado, TP +${tpPct.toFixed(1)}% / SL -${slPct.toFixed(1)}%).`,
                            });
                          }}
                          className="px-4 py-1.5 rounded-full border border-border dark:border-white/20 text-foreground dark:text-white text-[12px] font-semibold hover:bg-secondary dark:hover:bg-white/10 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Bot className="w-3.5 h-3.5 text-[#3B82F6]" />
                          <span>Criar robô</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="bg-secondary/50 dark:bg-white/5 border border-border dark:border-white/10 rounded-[12px] p-6 space-y-3">
                <h4 className="font-bold text-[15px] text-foreground dark:text-white">
                  {ideasError ? "Não foi possível gerar ideias" : "Nenhuma ideia ainda"}
                </h4>
                <p className="text-[13px] text-muted-foreground dark:text-muted-foreground">
                  {ideasError ||
                    "Rode a análise para ver as sugestões. O resultado aparece aqui em poucos segundos."}
                </p>
                <button
                  onClick={() => runMarketAnalysis()}
                  className="px-5 py-2.5 rounded-full bg-[#3B82F6] hover:bg-[#2563EB] text-white font-semibold text-[14px] transition-colors cursor-pointer"
                >
                  Analisar mercado
                </button>
              </div>
            )}
          </div>

          {/* Coluna Direita: Assistente IA */}
          <div className="lg:col-span-4 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] sm:rounded-[12px] p-4 sm:p-7 shadow-xs space-y-3 sm:space-y-4">
            <div>
              <h3 className="font-bold text-[18px] text-foreground dark:text-white">
                Assistente
              </h3>
              <p className="text-[12px] text-muted-foreground dark:text-muted-foreground">
                Pergunte sobre {targetSymbol} e o mercado
              </p>
            </div>

            {/* Mensagem de Boas-Vindas ou Histórico do Chat */}
            {chatHistory.length === 0 ? (
              <div className="p-4 rounded-[16px] bg-secondary dark:bg-white/5 text-[13px] text-muted-foreground dark:text-muted-foreground leading-relaxed">
                Olá! Eu explico indicadores, sugiro estratégias e analiso tendências. Respostas são informativas e não são recomendação financeira.
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1">
                {chatHistory.map((m, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-[14px] text-[13px] leading-relaxed whitespace-pre-wrap ${m.role === "user"
                      ? "bg-[#3B82F6] text-white ml-4"
                      : "bg-secondary dark:bg-white/5 text-foreground dark:text-[#e2e8f0] mr-2"
                      }`}
                  >
                    {m.content}
                  </div>
                ))}
                {chatLoading && (
                  <div className="p-3 rounded-[14px] bg-secondary dark:bg-white/5 text-[12px] text-muted-foreground flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Consultando IA...</span>
                  </div>
                )}
              </div>
            )}

            {chatError && (
              <div className="p-3 rounded-[12px] bg-[#FDF4F3] border border-[#F1C9C5] text-[#EF4444] text-[12px] space-y-1">
                <span>{chatError}</span>
                <button
                  onClick={() => setOpenAiSettingsModal(true)}
                  className="font-semibold underline block cursor-pointer"
                >
                  Configurar motor de IA
                </button>
              </div>
            )}

            {/* 4 Perguntas Sugeridas */}
            <div className="space-y-2">
              {[
                `Analisar a tendência de ${targetSymbol}`,
                "Qual a melhor estratégia para iniciantes?",
                "Explique o que é stop loss",
                "Como está o mercado hoje?",
              ].map((q, idx) => (
                <button
                  key={idx}
                  disabled={chatLoading}
                  onClick={() => sendAssistantMessage(q)}
                  className="w-full text-left p-3 rounded-[12px] border border-border dark:border-white/10 hover:border-[#3B82F6] text-[13px] text-foreground dark:text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Campo de Mensagem com Botão Enviar */}
            <div className="relative pt-2">
              <input
                type="text"
                placeholder="Pergunte sobre o mercado"
                value={chatMessage}
                onChange={(e) => setChatMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    sendAssistantMessage();
                  }
                }}
                className="w-full h-11 px-4 pr-20 rounded-full border border-border dark:border-white/10 text-[13px] focus:outline-none focus:border-[#3B82F6]"
              />
              <button
                onClick={() => sendAssistantMessage()}
                disabled={chatLoading || !chatMessage.trim()}
                className="absolute right-1 top-3 px-4 py-1.5 rounded-full bg-[#3B82F6] text-white text-[12px] font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer"
              >
                {chatLoading ? "..." : "Enviar"}
              </button>
            </div>

            {/* Painel Real de Sinal de IA do Ativo */}
            {signalLoading ? (
              <div className="p-3.5 rounded-[14px] bg-secondary dark:bg-white/5 text-muted-foreground dark:text-muted-foreground text-[12px] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Analisando sinal de IA para {targetSymbol}...</span>
              </div>
            ) : aiSignal && !aiSignal.agent_error ? (
              <div className="p-3.5 rounded-[14px] bg-secondary/50 dark:bg-white/5 border border-border dark:border-white/10 text-[12px] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground dark:text-white">
                    Sinal IA ({targetSymbol}):{" "}
                    <span
                      className={
                        aiSignal.signal === "BUY"
                          ? "text-[#22C55E]"
                          : aiSignal.signal === "SELL"
                            ? "text-[#EF4444]"
                            : "text-muted-foreground"
                      }
                    >
                      {aiSignal.signal === "BUY"
                        ? "COMPRA"
                        : aiSignal.signal === "SELL"
                          ? "VENDA"
                          : "AGUARDAR"}
                    </span>
                  </span>
                  <span className="text-muted-foreground dark:text-muted-foreground tabular-nums">
                    {aiSignal.confidence_score}%
                  </span>
                </div>
                <p className="text-muted-foreground dark:text-muted-foreground leading-snug">
                  {aiSignal.key_driver}
                </p>
                <button
                  onClick={fetchQuickSignal}
                  className="font-semibold text-[#3B82F6] underline block cursor-pointer"
                >
                  Atualizar sinal
                </button>
              </div>
            ) : (
              <div className="p-3.5 rounded-[14px] bg-[#FFF4DC] border border-[#FFE7A8] text-[#6B4300] text-[12px] space-y-1">
                <span>
                  {signalError ||
                    aiSignal?.error_reason ||
                    (ticker?.price
                      ? `Clique para consultar o sinal de IA para ${targetSymbol}.`
                      : `Sinal de IA aguardando cotação de ${targetSymbol}.`)}
                </span>
                <button
                  onClick={fetchQuickSignal}
                  className="font-semibold underline block hover:opacity-80 cursor-pointer"
                >
                  Tentar novamente
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. ABA: ASSISTENTE DIRETO */}
      {activeTab === "assistente" && (
        <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs max-w-3xl mx-auto">
          <ChatSection />
        </div>
      )}

      {/* 6. ABA: MAIS FERRAMENTAS */}
      {activeTab === "mais" && (
        <div className="bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 shadow-xs">
          <TradeHubSection />
        </div>
      )}

      {/* Confirmação Explícita em Modo Real */}
      <AlertDialog
        open={!!pendingLiveConfirm}
        onOpenChange={(open) => !open && setPendingLiveConfirm(null)}
      >
        <AlertDialogContent className="rounded-[12px] max-w-md p-6 bg-white dark:bg-card border border-[#F1C9C5] font-sans">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-sans font-semibold tracking-tight text-2xl text-foreground dark:text-white">
              Confirmar ordem na Binance (Real)
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground pt-2 space-y-3" asChild>
              <div>
                {pendingLiveConfirm && (() => {
                  const bidPrice = (ticker as any)?.bidPrice as number | undefined;
                  const askPrice = (ticker as any)?.askPrice as number | undefined;
                  const hasQuoteSpread = typeof bidPrice === "number" && typeof askPrice === "number" && bidPrice > 0 && askPrice > 0;
                  const spreadAbs = hasQuoteSpread ? Math.max(0, askPrice - bidPrice) : 0;
                  const spreadPct =
                    typeof (ticker as any)?.spreadBps === "number" && (ticker as any).spreadBps > 0
                      ? (ticker as any).spreadBps / 100
                      : hasQuoteSpread
                        ? (spreadAbs / ((bidPrice + askPrice) / 2)) * 100
                        : 0;
                  const estimatedSlippagePct = spreadPct > 0 ? Math.max(0.02, spreadPct * 0.5) : 0.05;
                  const estimatedFeeUsd = pendingLiveConfirm.total * 0.001;
                  const highSpread = spreadPct > 0.35;
                  return (
                    <>
                      <p>
                        Você está prestes a enviar uma ordem{" "}
                        <strong>{pendingLiveConfirm.side === "BUY" ? "COMPRA" : "VENDA"}</strong> Spot de{" "}
                        <strong>
                          {pendingLiveConfirm.quantity.toFixed(6).replace(/\.?0+$/, "")}{" "}
                          {stripQuoteAsset(pendingLiveConfirm.symbol)}
                        </strong>{" "}
                        ({pendingLiveConfirm.symbol}) no valor estimado de{" "}
                        <strong>{formatCurrency(pendingLiveConfirm.total)}</strong> a mercado (≈ US${" "}
                        {formatPrice(pendingLiveConfirm.price)}).
                      </p>
                      <div className="p-3 rounded-xl bg-secondary dark:bg-white/5 text-xs space-y-1.5 tabular-nums">
                        <div className="flex justify-between">
                          <span>Spread atual</span>
                          <span className={highSpread ? "font-bold text-[#EF4444]" : "font-semibold text-foreground dark:text-white"}>
                            {spreadPct > 0
                              ? `${hasQuoteSpread ? `$${formatPrice(spreadAbs)} · ` : ""}${spreadPct.toFixed(3)}%`
                              : "Indisponível (aguardando bookTicker)"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Slippage estimado (MARKET)</span>
                          <span className="font-semibold text-foreground dark:text-white">
                            ~{estimatedSlippagePct.toFixed(3)}% ({formatCurrency((pendingLiveConfirm.total * estimatedSlippagePct) / 100)})
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Taxa estimada (Taker 0,10% padrão)</span>
                          <span className="font-semibold text-foreground dark:text-white">
                            {formatCurrency(estimatedFeeUsd)}
                          </span>
                        </div>
                      </div>
                      {highSpread && (
                        <div className="p-2.5 rounded-xl bg-[#FDF4F3] border border-[#F1C9C5] text-[#EF4444] text-xs font-semibold">
                          Alerta: Spread acima de 0,35% ({spreadPct.toFixed(2)}%). Risco elevado de slippage na execução a mercado.
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="pt-4">
            <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingLiveConfirm) {
                  const order = pendingLiveConfirm;
                  setPendingLiveConfirm(null);
                  void executeTradeRequest(order);
                }
              }}
              className="rounded-full bg-[#3B82F6] text-white font-semibold hover:opacity-90"
            >
              Confirmar e enviar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
