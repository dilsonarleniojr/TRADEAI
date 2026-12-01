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

import { MarketViewSecondaryTabs } from "./market-view-tabs";
export function MarketView() {
  const { syncBinanceCoins } = useDataProvider();
  const { toast } = useToast();
  const {
    selectedSymbol,
    selectedExchange,
    ticker,
    monitoredCoinsCount,
    connectionStatus,
    lastMarketUpdate,
    portfolio,
    bots,
    tradingMode,
    activeSection,
    tradePrefill,
    setSelectedSymbol,
    setActiveSection,
    setTradePrefill,
    setOpenAiSettingsModal,
    setAiSignals,
    addTrade,
    setAccount,
    addScheduledOrder,
    addBot,
  } = useCryptoStore(
    useShallow((s) => {
      const sym = (s.selectedSymbol || "BTCUSDT").toUpperCase();
      return {
        selectedSymbol: s.selectedSymbol,
        selectedExchange: s.selectedExchange,
        ticker: s.tickers[sym],
        monitoredCoinsCount: Object.keys(s.tickers).length,
        connectionStatus: s.connectionStatus,
        lastMarketUpdate: s.lastMarketUpdate,
        portfolio: s.portfolio,
        bots: s.bots,
        tradingMode: s.tradingMode,
        activeSection: s.activeSection,
        tradePrefill: s.tradePrefill,
        setSelectedSymbol: s.setSelectedSymbol, pendingLiveConfirm, setPendingLiveConfirm, executeTradeRequest,
        setActiveSection: s.setActiveSection,
        setTradePrefill: s.setTradePrefill,
        setOpenAiSettingsModal: s.setOpenAiSettingsModal,
        setAiSignals: s.setAiSignals,
        addTrade: s.addTrade,
        setAccount: s.setAccount,
        addScheduledOrder: s.addScheduledOrder,
        addBot: s.addBot,
      };
    })
  );

  const [activeTab, setActiveTab] = useState<"grafico" | "livro" | "ideias" | "assistente" | "mais">(
    activeSection === "ai" ? "ideias" : activeSection === "trade-hub" ? "mais" : "grafico"
  );
  const [tradeSide, setTradeSide] = useState<"buy" | "sell">("buy");
  const [tradeAmount, setTradeAmount] = useState<string>("0,00");
  const [tradeType, setTradeType] = useState<"agora" | "programada">("agora");
  const [triggerPriceInput, setTriggerPriceInput] = useState<string>("");
  const [isSellMax, setIsSellMax] = useState<boolean>(false);
  const [isSubmittingTrade, setIsSubmittingTrade] = useState<boolean>(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [pendingLiveConfirm, setPendingLiveConfirm] = useState<{
    symbol: string;
    side: "BUY" | "SELL";
    quantity: number;
    price: number;
    total: number;
    sellAll: boolean;
  } | null>(null);
  const [selectedInterval, setSelectedInterval] = useState<string>("1h");
  const [activeIndicators, setActiveIndicators] = useState<string[]>(["media20", "media50"]);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [feedNowMs, setFeedNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setFeedNowMs(Date.now()), 2500);
    return () => clearInterval(id);
  }, []);

  const isFeedDisconnected = connectionStatus === "disconnected";
  const feedAgeMs = lastMarketUpdate > 0 ? Math.max(0, feedNowMs - lastMarketUpdate) : 0;
  const isFeedStale = lastMarketUpdate > 0 && feedAgeMs > 10_000;
  const isFeedUnhealthy = isFeedDisconnected || isFeedStale;
  const isOrderBlockedByFeed = isFeedUnhealthy;
  const submittingOrderRef = useRef<boolean>(false);

  const hasBlockingModal = Boolean(pendingLiveConfirm);

  useTradeAINativeBridge({
    tradingMode,
    activeSymbol: (selectedSymbol || "BTCUSDT").toUpperCase(),
    hasBlockingModal,
    isFeedStale: isFeedUnhealthy,
    lastUpdateAgeMs: lastMarketUpdate > 0 ? feedAgeMs : 999_999,
    onDismissModal: () => {
      setPendingLiveConfirm(null);
    },
    heartbeatIntervalMs: 2000,
    staleThresholdMs: 10_000,
  });

  const handleReconnectStream = useCallback(
    (sym: string) => {
      getGlobalWorkerManager()?.subscribe([sym]);
      void syncBinanceCoins();
    },
    [syncBinanceCoins]
  );

  const handleRefreshOrdersAndBalances = useCallback(
    async (signal: AbortSignal) => {
      const res = await fetch(`/api/account?mode=${tradingMode}`, {
        cache: "no-store",
        signal,
      });
      if (!res.ok) return;
      const json = await res.json().catch(() => null);
      if (json?.success && json?.data) {
        setAccount(json.data);
      }
    },
    [tradingMode, setAccount]
  );

  useTradeRecoveryOnRestore({
    selectedSymbol: (selectedSymbol || "BTCUSDT").toUpperCase(),
    isStreamConnected: !isFeedUnhealthy,
    reconnectStream: handleReconnectStream,
    refreshOpenOrdersAndBalances: handleRefreshOrdersAndBalances,
  });

  // Ideias da IA - filtros e estado real
  const [prazoFilter, setPrazoFilter] = useState<"all" | "fast" | "long">("all");
  const [temaFilter, setTemaFilter] = useState<string>("Em alta");
  const [hideActivePairs, setHideActivePairs] = useState<boolean>(false);
  const [avoidCorrelated, setAvoidCorrelated] = useState<boolean>(true);
  const [ideas, setIdeas] = useState<MarketIdea[]>([]);
  const [ideasLoading, setIdeasLoading] = useState<boolean>(false);
  const [ideasError, setIdeasError] = useState<string | null>(null);

  // Sinal de IA & Assistente lateral reais
  const [aiSignal, setAiSignal] = useState<QuickSignal | null>(null);
  const [signalLoading, setSignalLoading] = useState<boolean>(false);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [chatMessage, setChatMessage] = useState<string>("");
  const [chatHistory, setChatHistory] = useState<QuickChatMsg[]>([]);
  const [chatLoading, setChatLoading] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatSessionIdRef = useRef(`v2-assist-${Date.now()}`);

  useEffect(() => {
    if (activeSection === "ai") {
      setActiveTab("ideias");
    } else if (activeSection === "trade-hub") {
      setActiveTab("mais");
    }
  }, [activeSection]);

  const targetSymbol = (selectedSymbol || "BTCUSDT").toUpperCase();
  const { base: baseAsset, quote: quoteAsset } = splitSymbolPair(targetSymbol);
  const price = ticker?.price;
  const unifiedMetrics = useUnifiedPortfolioMetrics();
  const availableBalance = useMemo(() => {
    if (quoteAsset === "USDT") return unifiedMetrics.cashBalance;
    const quotePos = (portfolio?.positions || []).find((p) => {
      const s = (p.symbol || "").toUpperCase();
      return (
        s === quoteAsset ||
        (quoteAsset === "BRL" && s === "USDTBRL") ||
        stripQuoteAsset(s) === quoteAsset
      );
    });
    return quotePos?.quantity ?? 0;
  }, [quoteAsset, unifiedMetrics.cashBalance, portfolio?.positions]);
  const heldPosition = useMemo(
    () =>
      (portfolio?.positions || []).find(
        (p) => p.symbol?.toUpperCase() === targetSymbol || stripQuoteAsset(p.symbol) === baseAsset
      ),
    [portfolio?.positions, targetSymbol, baseAsset]
  );
  const heldQty = baseAsset === "USDT" ? unifiedMetrics.cashBalance : (heldPosition?.quantity ?? 0);

  // Limpa níveis de IA e feedback de ordem ao trocar de par (evita mostrar Stop/Alvo do BTC em outro ativo)
  useEffect(() => {
    setAiSignal(null);
    setSignalError(null);
    setTradeError(null);
    setTriggerPriceInput("");
    setIsSellMax(false);
  }, [targetSymbol]);

  // Sincroniza lado e níveis quando um setup é carregado de "Ideias da IA"
  useEffect(() => {
    if (tradePrefill && tradePrefill.symbol?.toUpperCase() === targetSymbol) {
      setTradeSide(tradePrefill.side === "SELL" ? "sell" : "buy");
      if (tradePrefill.stopLoss && tradePrefill.takeProfit) {
        setAiSignal({
          signal: tradePrefill.side === "SELL" ? "SELL" : "BUY",
          confidence_score: 80,
          key_driver: tradePrefill.reason || "Setup carregado de Ideias da IA",
          stop_loss: tradePrefill.stopLoss,
          take_profit: tradePrefill.takeProfit,
        });
      }
    }
  }, [tradePrefill, targetSymbol]);

  const activeBotSymbols = useMemo(
    () =>
      Array.from(
        new Set(
          bots
            .filter((b) => b.active)
            .map((b) => (b.symbol || "").toUpperCase().trim())
            .filter(Boolean)
        )
      ),
    [bots]
  );

  const runMarketAnalysis = async (opts?: {
    prazo?: "all" | "fast" | "long";
    tema?: string;
    hideActive?: boolean;
    decorrelate?: boolean;
  }) => {
    const prazo = opts?.prazo ?? prazoFilter;
    const tema = opts?.tema ?? temaFilter;
    const hideActive = opts?.hideActive ?? hideActivePairs;
    const decorrelate = opts?.decorrelate ?? avoidCorrelated;

    setIdeasLoading(true);
    setIdeasError(null);
    try {
      const res = await fetch("/api/ai/trade-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: "trade_ideas",
          params: {
            exchange: selectedExchange,
            category: TEMA_CATEGORY_MAP[tema] || "all",
            horizon: prazo,
            excludeSymbols: hideActive ? activeBotSymbols : [],
            decorrelateRisk: decorrelate,
            nonce: Date.now(),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Não foi possível gerar ideias de mercado agora.");
      }
      const received: MarketIdea[] = Array.isArray(json.data) ? json.data : [];
      setIdeas(received);
      if (received.length === 0) {
        setIdeasError("Nenhuma oportunidade atendeu aos filtros escolhidos no momento.");
      } else {
        const mappedIdeas = received.map((idea) => ({
          id: `idea-${idea.symbol}-${Date.now()}`,
          symbol: idea.symbol,
          action: (idea.type === "SHORT" ? "SELL" : "BUY") as "BUY" | "SELL",
          confidence: Math.min(1, (idea.winProbability || 70) / 100),
          priceAtSignal: idea.entryPrice,
          targetPrice: idea.tp1,
          takeProfit: idea.tp1,
          stopLoss: idea.stopLoss,
          reasoning: idea.technicalReason,
          createdAt: new Date().toISOString(),
        }));
        const ideaSymbols = new Set(mappedIdeas.map((m) => m.symbol));
        const currentSignals = useCryptoStore.getState().aiSignals || [];
        setAiSignals([
          ...mappedIdeas,
          ...currentSignals.filter((s) => !ideaSymbols.has(s.symbol)),
        ]);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao analisar o mercado.";
      setIdeasError(msg);
    } finally {
      setIdeasLoading(false);
    }
  };

  const fetchQuickSignal = async () => {
    const t = ticker;
    if (!t || !(t.price > 0)) {
      await syncBinanceCoins();
      setSignalError(`Ainda sem cotação ao vivo para ${targetSymbol}.`);
      return;
    }

    setSignalLoading(true);
    setSignalError(null);
    try {
      const res = await fetch("/api/ai/signal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: targetSymbol,
          price: t.price,
          priceChange24h: t.priceChangePercent,
          volume: t.volume,
          quoteVolume: t.quoteVolume,
          high24h: t.high,
          low24h: t.low,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.signal) {
        throw new Error(json.error || "Falha ao consultar sinal de IA.");
      }
      setAiSignal(json.signal);
      if (!json.signal.agent_error) {
        const raw = json.signal;
        const rawConf = typeof raw.confidence === "number" ? raw.confidence : (raw.confidence_score ?? 0) / 100;
        const currentSignals = useCryptoStore.getState().aiSignals || [];
        setAiSignals([
          {
            id: `ai-market-${targetSymbol}-${Date.now()}`,
            symbol: targetSymbol,
            action: raw.action || raw.signal || "HOLD",
            confidence: rawConf > 1 ? rawConf / 100 : rawConf,
            reasoning: raw.reasoning || raw.key_driver || "Análise de IA",
            priceAtSignal: t.price,
            stopLoss: Number(raw.stopLoss ?? raw.stop_loss ?? 0),
            takeProfit: Number(raw.takeProfit ?? raw.take_profit ?? 0),
            createdAt: new Date().toISOString(),
          },
          ...currentSignals.filter((s) => s.symbol !== targetSymbol),
        ]);
      }
    } catch (err: unknown) {
      setSignalError(err instanceof Error ? err.message : "Erro ao gerar sinal de IA.");
    } finally {
      setSignalLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "ideias" && !aiSignal && !signalLoading && ticker && ticker.price > 0) {
      fetchQuickSignal();
    }
  }, [activeTab, targetSymbol, ticker?.price]);

  const sendAssistantMessage = async (textOverride?: string) => {
    const prompt = (textOverride ?? chatMessage).trim();
    if (!prompt || chatLoading) return;

    if (!textOverride) setChatMessage("");
    setChatError(null);
    setChatHistory((prev) => [...prev, { role: "user", content: prompt }]);
    setChatLoading(true);
    try {
      const contextPrefix = ticker?.price
        ? `[Contexto atual: ${targetSymbol} a ${formatCurrency(ticker.price)}, 24h ${formatPercent(ticker.priceChangePercent)}] `
        : "";
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: chatSessionIdRef.current,
          message: `${contextPrefix}${prompt}`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.details || json.error || "Não foi possível responder agora.");
      }
      setChatHistory((prev) => [...prev, { role: "assistant", content: json.response }]);
    } catch (err: unknown) {
      setChatError(err instanceof Error ? err.message : "Erro ao consultar o assistente de IA.");
    } finally {
      setChatLoading(false);
    }
  };

  const toggleIndicator = (id: string) => {
    setActiveIndicators((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const handleShortcutAmount = (pctOrVal: number | "all") => {
    setTradeError(null);
    const maxSellUsdt = heldQty * (price || 0);
    if (tradeSide === "sell") {
      if (pctOrVal === "all") {
        setIsSellMax(true);
        setTradeAmount(maxSellUsdt.toFixed(2).replace(".", ","));
      } else if (pctOrVal === 0.5) {
        setIsSellMax(false);
        setTradeAmount((maxSellUsdt * 0.5).toFixed(2).replace(".", ","));
      } else {
        setIsSellMax(false);
        setTradeAmount(pctOrVal.toFixed(2).replace(".", ","));
      }
      return;
    }

    setIsSellMax(false);
    if (pctOrVal === "all") {
      setTradeAmount(availableBalance.toFixed(2).replace(".", ","));
    } else if (pctOrVal === 0.5) {
      setTradeAmount((availableBalance * 0.5).toFixed(2).replace(".", ","));
    } else {
      setTradeAmount(pctOrVal.toFixed(2).replace(".", ","));
    }
  };

  const executeTradeRequest = async (order: {
    symbol: string;
    side: "BUY" | "SELL";
    quantity: number;
    price: number;
    total: number;
    sellAll: boolean;
  }) => {
    if (submittingOrderRef.current) return;
    submittingOrderRef.current = true;
    setIsSubmittingTrade(true);
    setTradeError(null);
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: order.symbol,
          side: order.side,
          price: order.price,
          quantity: order.quantity,
          total: order.total,
          strategy: tradePrefill?.source || "Manual V2",
          mode: tradingMode,
          exchange: selectedExchange,
          pnl: 0,
          sellAll: order.sellAll,
          marginMode: "SPOT",
          leverage: 1,
          horizon: "MEDIO_LONGO",
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        throw new Error(result.error || "Sessão expirada ou não autenticada. Faça login para continuar.");
      }
      if (!res.ok || !result.success) {
        throw new Error(result.details || result.error || "Não foi possível executar a ordem.");
      }

      addTrade({
        id: result.data.id,
        symbol: result.data.symbol,
        side: result.data.side,
        price: result.data.price,
        quantity: result.data.quantity,
        total: result.data.total,
        strategy: result.data.strategy || "Manual V2",
        mode: result.data.mode || tradingMode,
        pnl: result.data.pnl || 0,
        timestamp: result.data.timestamp || new Date().toISOString(),
      });
      if (result.account) {
        setAccount(result.account);
      }

      setTradeAmount("0,00");
      setIsSellMax(false);
      toast({
        title: `${order.side === "BUY" ? "Compra" : "Venda"} executada (${tradingMode === "live" ? "Real" : "Simulado"})`,
        description: `${order.quantity.toFixed(6).replace(/\.?0+$/, "")} ${stripQuoteAsset(order.symbol)} @ US$ ${formatPrice(order.price)} — Total: ${formatCurrency(order.total)}`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao enviar ordem.";
      setTradeError(msg);
      toast({
        title: "Falha ao executar ordem",
        description: msg,
        variant: "destructive",
      });
    } finally {
      submittingOrderRef.current = false;
      setIsSubmittingTrade(false);
    }
  };

  const handleSubmitOrder = () => {
    if (isSubmittingTrade || submittingOrderRef.current || isOrderBlockedByFeed) return;
    setTradeError(null);

    const currentPrice = price || 0;
    if (!(currentPrice > 0)) {
      const msg = `Aguardando cotação em tempo real de ${targetSymbol}.`;
      setTradeError(msg);
      toast({ title: "Preço indisponível", description: msg, variant: "destructive" });
      return;
    }

    const amountUsdt = parseAmountInput(tradeAmount);
    const side: "BUY" | "SELL" = tradeSide === "buy" ? "BUY" : "SELL";
    const qty =
      side === "SELL" && isSellMax && heldQty > 0
        ? heldQty
        : amountUsdt > 0
          ? amountUsdt / currentPrice
          : 0;

    const guard = validateQuickTradeExecution({
      isSubmitting: isSubmittingTrade,
      quantity: qty,
      currentPrice,
      tradingMode,
    });

    if (!guard.canExecute) {
      const reason = guard.reason || "Parâmetros inválidos para a ordem.";
      setTradeError(reason);
      toast({ title: "Ordem não enviada", description: reason, variant: "destructive" });
      return;
    }

    if (side === "BUY" && guard.totalUsdt > availableBalance && tradingMode === "paper") {
      const reason = "Saldo USDT insuficiente no modo simulado.";
      setTradeError(reason);
      toast({ title: "Saldo insuficiente", description: reason, variant: "destructive" });
      return;
    }

    if (side === "SELL" && tradingMode === "paper" && heldQty <= 0) {
      const reason = `Você não possui posição simulada de ${baseAsset} para vender.`;
      setTradeError(reason);
      toast({ title: "Sem posição para vender", description: reason, variant: "destructive" });
      return;
    }

    if (tradeType === "programada") {
      const triggerPrice = parseAmountInput(triggerPriceInput) || currentPrice;
      if (!(triggerPrice > 0)) {
        const reason = "Informe um preço gatilho válido para a ordem programada.";
        setTradeError(reason);
        return;
      }
      addScheduledOrder({
        id: `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: targetSymbol,
        side,
        triggerPrice,
        quantity: qty,
        direction: side === "BUY" ? (triggerPrice <= currentPrice ? "below" : "above") : (triggerPrice >= currentPrice ? "above" : "below"),
        isTriggered: false,
        createdAt: new Date().toISOString(),
        marginMode: "SPOT",
        leverage: 1,
        horizon: "MEDIO_LONGO",
      });
      setTradeAmount("0,00");
      setTriggerPriceInput("");
      setIsSellMax(false);
      toast({
        title: "Ordem programada registrada",
        description: `${side === "BUY" ? "Compra" : "Venda"} de ${baseAsset} @ gatilho US$ ${formatPrice(triggerPrice)} (${formatCurrency(guard.totalUsdt)}).`,
      });
      return;
    }

    const sellAll = side === "SELL" && (isSellMax || (heldQty > 0 && qty >= heldQty * 0.99));
    const orderPayload = {
      symbol: targetSymbol,
      side,
      quantity: qty,
      price: currentPrice,
      total: guard.totalUsdt,
      sellAll,
    };

    if (tradingMode === "live") {
      setPendingLiveConfirm(orderPayload);
      return;
    }

    void executeTradeRequest(orderPayload);
  };

  return (
    <div className="space-y-6 sm:space-y-8 animate-fadeIn font-sans">
      {/* 1. CABEÇALHO DO MERCADO COM SEGMENTED CONTROL */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-sans font-semibold tracking-tight text-[40px] sm:text-[48px] text-foreground dark:text-white leading-tight">
            Mercado
          </h1>
        </div>

        {/* Abas da Área de Mercado */}
        <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 bg-secondary dark:bg-secondary rounded-full border border-border dark:border-white/10 text-[12px] sm:text-[14px] shrink-0">
          {[
            { id: "grafico", label: "Gráfico" },
            { id: "livro", label: "Livro de ofertas" },
            { id: "ideias", label: "Ideias da IA" },
            { id: "assistente", label: "Assistente" },
            { id: "mais", label: "Mais ferramentas" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 sm:px-4 py-1.5 rounded-full transition-all cursor-pointer ${activeTab === tab.id
                ? "bg-white dark:bg-card text-foreground dark:text-white font-semibold shadow-xs"
                : "text-muted-foreground dark:text-muted-foreground hover:text-foreground"
                }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 2. ABA: GRÁFICO (Artboard 04_mercado.png) */}
      {activeTab === "grafico" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Coluna Esquerda: Terminal Gráfico */}
          <div className="lg:col-span-8 bg-white dark:bg-card border border-border dark:border-white/10 rounded-[12px] sm:rounded-[12px] p-4 sm:p-7 shadow-xs space-y-3 sm:space-y-4">
            {/* Linha 1: Par + Cotação em Serifa */}
            <div className="flex items-center space-x-3">
              <span className="px-3 py-1 rounded-full bg-secondary dark:bg-white/10 text-foreground dark:text-white font-bold text-[13px] font-mono">
                {selectedSymbol || "BTC/USDT"}
              </span>
              <span className="font-sans font-semibold tracking-tight text-[28px] sm:text-[34px] text-foreground dark:text-white font-normal">
                {price ? formatCurrency(price) : "Aguardando preço"}
              </span>
            </div>

            {/* Linha 2: Intervalos */}
            <div className="flex items-center space-x-1 sm:space-x-1.5 text-[11px] sm:text-[12px] font-medium text-muted-foreground dark:text-muted-foreground pt-1 overflow-x-auto no-scrollbar py-0.5">
              {[
                { value: "1m", label: "1m" },
                { value: "5m", label: "5m" },
                { value: "15m", label: "15m" },
                { value: "1h", label: "1h" },
                { value: "4h", label: "4h" },
                { value: "1d", label: "1D" },
                { value: "1w", label: "1W" },
                { value: "1M", label: "1M" },
              ].map((interval) => (
                <button
                  key={interval.value}
                  onClick={() => setSelectedInterval(interval.value)}
                  className={`px-2.5 py-1 rounded-full transition-colors ${selectedInterval === interval.value
                    ? "bg-[#3B82F6] text-white font-semibold"
                    : "hover:bg-secondary dark:hover:bg-white/10 text-muted-foreground"
                    }`}
                >
                  {interval.label}
                </button>
              ))}
            </div>

            {/* Container do Gráfico Real (barra de indicadores integrada) */}
            <div className="pt-1">
              <ChartSection
                selectedInterval={selectedInterval}
                onIntervalChange={setSelectedInterval}
                activeIndicators={activeIndicators}
                onToggleIndicator={toggleIndicator}
              />
            </div>
          </div>

          {/* Coluna Direita: Painel Negociar Ativo */}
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
        </div>
      )}

      {/* 3. ABA: LIVRO DE OFERTAS */}
      <MarketViewSecondaryTabs {...{ activeTab, setActiveTab, selectedSymbol, selectedExchange, tradingMode, bots, toast, setActiveSection, setSelectedSymbol, pendingLiveConfirm, setPendingLiveConfirm, executeTradeRequest, fetchQuickSignal, ticker, signalLoading, targetSymbol, aiSignal, signalError, chatHistory, chatLoading, chatError, setOpenAiSettingsModal, sendAssistantMessage, chatMessage, setChatMessage, runMarketAnalysis, temaFilter, hideActivePairs, setHideActivePairs, avoidCorrelated, setAvoidCorrelated, setTradePrefill, addBot, ideasError, monitoredCoinsCount, setPrazoFilter, prazoFilter, setTemaFilter }} />
    </div>
  );
}
