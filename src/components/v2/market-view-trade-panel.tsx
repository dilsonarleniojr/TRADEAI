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


export function MarketViewTradePanel(props: any) {
  const {
    tradeError, isSubmittingTrade, isOrderBlockedByFeed, tradeSide, setTradeSide, tradeType, setTradeType, baseAsset, aiSignal, signalError, price, showAdvanced, setShowAdvanced, isFeedUnhealthy, isFeedDisconnected, feedAgeMs, tradeAmount, setTradeAmount, handleShortcutAmount, setTradeError, triggerPriceInput, setTriggerPriceInput, fetchQuickSignal, signalLoading, setIsSellMax, heldQty, orderType, setOrderType,
    limitPriceStr, setLimitPriceStr, stopLossStr, setStopLossStr,
    takeProfitStr, setTakeProfitStr, advancedOpen, setAdvancedOpen,
    availableBalance, quoteAsset, currentPrice, selectedSymbol,
    isSubmitting, handleSubmitOrder, applyQuickAmount,
    aiSuggestion, applyAiSuggestion, tradingMode, selectedExchange,
  } = props;
  return (

          <div className="lg:col-span-4 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] p-6 sm:p-7 shadow-xs space-y-5">
            <div className="flex items-center justify-between pb-1">
              <h3 className="font-bold text-[18px] text-foreground dark:text-white">
                Negociar {baseAsset}
              </h3>
              <span className="px-2.5 py-0.5 rounded-full bg-secondary dark:bg-white/10 text-[12px] text-muted-foreground dark:text-muted-foreground font-medium">
                {tradingMode === "paper" ? "Simulado" : "Real"}
              </span>
            </div>

            {/* Segmentado Comprar / Vender */}
            <div className="p-1 bg-secondary dark:bg-secondary rounded-full grid grid-cols-2">
              <button
                onClick={() => {
                  setTradeSide("buy");
                  setTradeError(null);
                  setIsSellMax(false);
                }}
                className={`py-2 rounded-full text-[14px] font-semibold transition-all cursor-pointer ${tradeSide === "buy"
                  ? "bg-[#22C55E] text-white shadow-xs"
                  : "text-muted-foreground dark:text-muted-foreground"
                  }`}
              >
                Comprar
              </button>
              <button
                onClick={() => {
                  setTradeSide("sell");
                  setTradeError(null);
                  setIsSellMax(false);
                }}
                className={`py-2 rounded-full text-[14px] font-semibold transition-all cursor-pointer ${tradeSide === "sell"
                  ? "bg-[#EF4444] text-white shadow-xs"
                  : "text-muted-foreground dark:text-muted-foreground"
                  }`}
              >
                Vender
              </button>
            </div>

            {/* Disponível */}
            <div className="flex justify-between text-[13px]">
              <span className="text-muted-foreground dark:text-muted-foreground">Disponível</span>
              <span className="font-bold text-foreground dark:text-white tabular-nums">
                {tradeSide === "buy"
                  ? quoteAsset === "USDT"
                    ? `${formatCurrency(availableBalance)} USDT`
                    : `${availableBalance.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${quoteAsset}`
                  : `${heldQty > 0 ? heldQty.toFixed(6).replace(/\.?0+$/, "") : "0"} ${baseAsset}`}
              </span>
            </div>

            {/* Campo de Valor com Quote Asset */}
            <div className="space-y-1.5">
              <label className="text-[12px] text-muted-foreground dark:text-muted-foreground">
                {tradeSide === "buy" ? "Valor da compra" : "Valor da venda"}
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={tradeAmount}
                  onChange={(e) => {
                    setIsSellMax(false);
                    setTradeError(null);
                    setTradeAmount(e.target.value);
                  }}
                  className="w-full h-12 px-4 pr-14 rounded-[14px] border border-border dark:border-white/20 bg-transparent text-[16px] font-bold font-sans text-foreground dark:text-white focus:outline-none focus:border-[#1F5FD6]"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground font-semibold">
                  {quoteAsset}
                </span>
              </div>
              {price && parseAmountInput(tradeAmount) > 0 && (
                <p className="text-[11px] text-muted-foreground dark:text-muted-foreground tabular-nums">
                  ≈ {(parseAmountInput(tradeAmount) / price).toFixed(6).replace(/\.?0+$/, "")} {baseAsset} a{" "}
                  {formatCurrency(price)}
                </p>
              )}
            </div>

            {/* Pílulas de Atalho */}
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: "US$ 25", action: () => handleShortcutAmount(25) },
                { label: "US$ 50", action: () => handleShortcutAmount(50) },
                { label: "50%", action: () => handleShortcutAmount(0.5) },
                { label: "Tudo", action: () => handleShortcutAmount("all") },
              ].map((btn, idx) => (
                <button
                  key={idx}
                  onClick={btn.action}
                  className="py-1.5 rounded-full bg-secondary dark:bg-white/10 hover:bg-secondary text-[12px] font-semibold text-foreground dark:text-white transition-colors cursor-pointer"
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {/* Segmentado Agora / Programada */}
            <div className="p-1 bg-secondary dark:bg-secondary rounded-full grid grid-cols-2 text-[13px]">
              <button
                onClick={() => {
                  setTradeType("agora");
                  setTradeError(null);
                }}
                className={`py-1.5 rounded-full font-medium transition-all cursor-pointer ${tradeType === "agora"
                  ? "bg-white dark:bg-card text-foreground dark:text-white font-semibold shadow-xs"
                  : "text-muted-foreground dark:text-muted-foreground"
                  }`}
              >
                Agora
              </button>
              <button
                onClick={() => {
                  setTradeType("programada");
                  setTradeError(null);
                  if (!triggerPriceInput && price) {
                    setTriggerPriceInput(String(price).replace(".", ","));
                  }
                }}
                className={`py-1.5 rounded-full font-medium transition-all cursor-pointer ${tradeType === "programada"
                  ? "bg-white dark:bg-card text-foreground dark:text-white font-semibold shadow-xs"
                  : "text-muted-foreground dark:text-muted-foreground"
                  }`}
              >
                Programada
              </button>
            </div>

            {tradeType === "programada" && (
              <div className="space-y-1.5">
                <label className="text-[12px] text-muted-foreground dark:text-muted-foreground">
                  Preço gatilho ({quoteAsset})
                </label>
                <input
                  type="text"
                  value={triggerPriceInput}
                  onChange={(e) => setTriggerPriceInput(e.target.value)}
                  placeholder={price ? String(price).replace(".", ",") : "0,00"}
                  className="w-full h-11 px-4 rounded-[14px] border border-border dark:border-white/20 bg-transparent text-[15px] font-bold font-sans text-foreground dark:text-white focus:outline-none focus:border-[#1F5FD6]"
                />
              </div>
            )}

            {/* Sugestão de Stop e Alvo da IA */}
            <div className="pt-1 text-[13px] space-y-1.5 rounded-[14px] border border-border dark:border-white/10 bg-secondary/50 dark:bg-white/[0.03] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground dark:text-white">
                  Stop e alvo sugeridos pela IA
                </span>
                <button
                  type="button"
                  onClick={() => void fetchQuickSignal()}
                  disabled={signalLoading || !price}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E7EEFC] dark:bg-[#1F5FD6]/20 text-[#3B82F6] dark:text-cyan-300 text-[11px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {signalLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{signalLoading ? "Calculando..." : aiSignal ? "Recalcular IA" : "Calcular com IA"}</span>
                </button>
              </div>
              {aiSignal && aiSignal.stop_loss && aiSignal.take_profit ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground dark:text-muted-foreground tabular-nums">
                  <span>
                    Stop <strong className="text-foreground dark:text-white">{formatPrice(aiSignal.stop_loss)}</strong> · Alvo{" "}
                    <strong className="text-foreground dark:text-white">{formatPrice(aiSignal.take_profit)}</strong> {quoteAsset}
                  </span>
                  {aiSignal.signal && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E7EEFC] dark:bg-white/10 text-[#3B82F6] dark:text-cyan-300">
                      {aiSignal.signal}
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-[12px] text-muted-foreground dark:text-muted-foreground">
                  {signalError
                    ? signalError
                    : price
                      ? "Clique em \"Calcular com IA\" para preencher Stop e Alvo deste par."
                      : "Aguardando cotação ao vivo..."}
                </p>
              )}
            </div>

            {/* Opções Avançadas */}
            <div className="space-y-2">
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="text-[13px] font-semibold text-[#3B82F6] hover:underline cursor-pointer"
              >
                Opções avançadas: alavancagem, margem, tempo limite
              </button>
              {showAdvanced && (
                <div className="p-3 rounded-[14px] bg-secondary dark:bg-white/5 text-[12px] text-muted-foreground dark:text-muted-foreground space-y-1">
                  <div className="flex justify-between">
                    <span>Execução</span>
                    <span className="font-semibold text-foreground dark:text-white">Spot 1x (Anti-Liquidação)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Mínimo Binance Spot</span>
                    <span className="font-semibold text-foreground dark:text-white">US$ 5,00</span>
                  </div>
                </div>
              )}
            </div>

            {isFeedUnhealthy && (
              <div className="p-3 rounded-[12px] bg-[#FFF4DC] dark:bg-amber-950/40 border border-[#FFE7A8] dark:border-amber-500/40 text-[#6B4300] dark:text-amber-300 text-[12px] font-medium">
                {isFeedDisconnected
                  ? "Feed desconectado da Binance. Envio de ordens bloqueado até restabelecer o stream."
                  : `Dados de mercado obsoletos há ${Math.floor(feedAgeMs / 1000)} s (>10 s). Envio de ordens bloqueado até normalizar.`}
              </div>
            )}

            {tradeError && (
              <div className="p-3 rounded-[12px] bg-[#FDF4F3] border border-[#F1C9C5] text-[#EF4444] text-[12px] font-medium">
                {tradeError}
              </div>
            )}

            {/* Botão de Ação Grande */}
            <button
              onClick={handleSubmitOrder}
              disabled={isSubmittingTrade || isOrderBlockedByFeed}
              className={`w-full py-3 rounded-full text-white text-[15px] font-bold transition-colors cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${tradeSide === "buy"
                ? "bg-[#22C55E] hover:bg-[#097758]"
                : "bg-[#EF4444] hover:bg-[#911a10]"
                }`}
            >
              {isSubmittingTrade && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {tradeType === "programada"
                  ? `Programar ${tradeSide === "buy" ? "compra" : "venda"} de ${baseAsset}`
                  : `${tradeSide === "buy" ? "Comprar" : "Vender"} ${baseAsset}`}
              </span>
            </button>
          </div>
  );
}
