"use client";
import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { formatPrice } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { 
  TrendingUp, 
  TrendingDown, 
  Zap, 
  ShoppingCart, 
  Target, 
  RefreshCw, 
  Trash2, 
  Clock, 
  Wallet, 
  DollarSign,
  Shield,
  ShieldCheck,
  Lock,
  Timer,
  Scale,
  AlertTriangle,
  Layers,
  Loader2
} from "lucide-react";
import {
  validateQuickTradeExecution,
  stripQuoteAsset,
  formatQuantityByPrice,
} from "./quick-trade-guard";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useShallow } from "zustand/react/shallow";
import { QuickTradeSetupAndMargin } from "./quick-trade-margin";
import { QuickTradeTabs } from "./quick-trade-tabs";
export function QuickTrade() {
  const { 
    selectedSymbol, 
    ticker, 
    tradingMode, 
    portfolio, 
    scheduledOrders,
    addScheduledOrder,
    removeScheduledOrder,
    triggerScheduledOrder,
    tradePrefill,
    clearTradePrefill,
  } = useCryptoStore(
    useShallow((s) => {
      const sym = s.selectedSymbol || "BTCUSDT";
      return {
        selectedSymbol: sym,
        ticker: s.tickers[sym],
        tradingMode: s.tradingMode,
        portfolio: s.portfolio,
        scheduledOrders: s.scheduledOrders,
        addScheduledOrder: s.addScheduledOrder,
        removeScheduledOrder: s.removeScheduledOrder,
        triggerScheduledOrder: s.triggerScheduledOrder,
        tradePrefill: s.tradePrefill,
        clearTradePrefill: s.clearTradePrefill,
      };
    })
  );
  const [tradeSide, setTradeSide] = useState<"BUY" | "SELL">("BUY");
  const [quantity, setQuantity] = useState("");
  const [usdtAmount, setUsdtAmount] = useState("");
  const [isMaxSell, setIsMaxSell] = useState(false);
  const [lastTrade, setLastTrade] = useState<{ side: "BUY" | "SELL"; qty: number; price: number } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sltpData, setSltpData] = useState<{ stopLoss: number; takeProfit: number; riskRewardRatio: number; recommendation: string } | null>(null);
  const [sltpLoading, setSltpLoading] = useState(false);
  const { toast } = useToast();
  // Locks síncronos em O(1) para impedir race conditions antes do re-render do React
  const submittingRef = useRef(false);
  const triggeredIdsRef = useRef<Set<string>>(new Set());
  const lastTradeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sltpAbortRef = useRef<AbortController | null>(null);
  // Gerenciador de Margem e Alavancagem Proporcional ao Horizonte
  const [marginMode, setMarginMode] = useState<"SPOT" | "ISOLATED" | "CROSS">("SPOT");
  const [leverage, setLeverage] = useState<number>(1);
  const [timeStopHours, setTimeStopHours] = useState<number>(0);
  const [timeStopActive, setTimeStopActive] = useState<boolean>(false);
  // Scheduled orders state
  const [scheduledSide, setScheduledSide] = useState<"BUY" | "SELL">("BUY");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [scheduledQty, setScheduledQty] = useState("");
  const [scheduledUsdt, setScheduledUsdt] = useState("");
  const [scheduledIsMaxSell, setScheduledIsMaxSell] = useState(false);
  const currentPrice = ticker?.price ?? 0;
  const isPositive = (ticker?.priceChangePercent ?? 0) >= 0;
  const cleanSym = useMemo(() => stripQuoteAsset(selectedSymbol), [selectedSymbol]);
  // Memoiza a busca da posição na carteira para evitar .find() em cada render
  const currentPosition = useMemo(
    () =>
      portfolio.positions?.find(
        (p) => p.symbol === selectedSymbol || p.symbol === cleanSym || p.symbol === `${cleanSym}USDT`
      ),
    [portfolio.positions, selectedSymbol, cleanSym]
  );
  const availableHoldingQty = useMemo(
    () => currentPosition?.quantity ?? 0,
    [currentPosition?.quantity]
  );
  const availableHoldingValueUsd = availableHoldingQty * currentPrice;
  const availableCashUsdt = portfolio.cashBalance ?? 0;
  // Filtra agendamentos ativos uma única vez por mudança de lista/símbolo
  const activeScheduledOrders = useMemo(
    () => scheduledOrders.filter((o) => !o.isTriggered && o.symbol === selectedSymbol),
    [scheduledOrders, selectedSymbol]
  );
  // Cleanup de timers e AbortController ao desmontar
  useEffect(() => {
    return () => {
      if (lastTradeTimerRef.current) clearTimeout(lastTradeTimerRef.current);
      if (sltpAbortRef.current) sltpAbortRef.current.abort();
    };
  }, []);
  // Reset inputs when symbol changes (exceto se houver tradePrefill para este símbolo)
  useEffect(() => {
    if (tradePrefill && (tradePrefill.symbol === selectedSymbol || stripQuoteAsset(tradePrefill.symbol) === cleanSym)) {
      return;
    }
    setQuantity("");
    setUsdtAmount("");
    setIsMaxSell(false);
    setScheduledQty("");
    setScheduledUsdt("");
    setScheduledIsMaxSell(false);
  }, [selectedSymbol, tradePrefill, cleanSym]);
  const appliedPrefillRef = useRef<any>(null);
  // Pre-fill inputs when tradePrefill is set
  useEffect(() => {
    if (!tradePrefill) {
      appliedPrefillRef.current = null;
      return;
    }
    const matches = tradePrefill.symbol === selectedSymbol || stripQuoteAsset(tradePrefill.symbol) === cleanSym;
    if (!matches) return;
    if (appliedPrefillRef.current === tradePrefill) {
      return;
    }
    appliedPrefillRef.current = tradePrefill;
    setTradeSide(tradePrefill.side);
    const isFast = tradePrefill.horizon === "RAPIDO";
    if (isFast) {
      setMarginMode(tradePrefill.marginMode || "ISOLATED");
      setLeverage(tradePrefill.suggestedLeverage || 2);
      setTimeStopHours(tradePrefill.timeStopHours || 4);
      setTimeStopActive(tradePrefill.timeStopEnabled ?? true);
    } else {
      setMarginMode("SPOT");
      setLeverage(1);
      setTimeStopHours(0);
      setTimeStopActive(false);
    }
    if (tradePrefill.stopLoss || tradePrefill.takeProfit || tradePrefill.tp1) {
      setSltpData({
        stopLoss: tradePrefill.stopLoss || 0,
        takeProfit: tradePrefill.takeProfit || tradePrefill.tp1 || 0,
        riskRewardRatio: tradePrefill.riskReward || 2.5,
        recommendation: tradePrefill.reason || `Setup ${tradePrefill.side} do Estúdio Quant & IA`,
      });
    }
    const effPrice = currentPrice > 0 ? currentPrice : (tradePrefill.entryPrice || 0);
    if (effPrice > 0) {
      if (tradePrefill.side === "BUY") {
        let cash = 25;
        if (availableCashUsdt > 10) {
          if (tradePrefill.riskAllocationPercent) {
            const alloc = (availableCashUsdt * tradePrefill.riskAllocationPercent) / 100;
            cash = Math.max(10, Math.min(alloc, 500));
          } else {
            cash = Math.min(availableCashUsdt * 0.25, 250);
          }
        }
        setUsdtAmount(cash.toFixed(2));
        setQuantity(formatQuantityByPrice(cash / effPrice, effPrice));
      } else {
        if (availableHoldingQty > 0) {
          setQuantity(availableHoldingQty.toString());
          setUsdtAmount((availableHoldingQty * effPrice).toFixed(2));
        } else {
          const defaultUsd = 25;
          setUsdtAmount(defaultUsd.toFixed(2));
          setQuantity(formatQuantityByPrice(defaultUsd / effPrice, effPrice));
        }
      }
    }
    if (tradePrefill.entryPrice) {
      setTriggerPrice(tradePrefill.entryPrice.toString());
    }
  }, [tradePrefill, selectedSymbol, currentPrice, availableCashUsdt, availableHoldingQty, cleanSym]);
  const handleUsdtChange = useCallback((val: string) => {
    setUsdtAmount(val);
    setIsMaxSell(false);
    const parsed = parseFloat(val);
    if (Number.isFinite(parsed) && parsed > 0 && currentPrice > 0) {
      setQuantity(formatQuantityByPrice(parsed / currentPrice, currentPrice));
    } else if (!val) {
      setQuantity("");
    }
  }, [currentPrice]);
  const handleQuantityChange = useCallback((val: string) => {
    setQuantity(val);
    setIsMaxSell(false);
    const parsed = parseFloat(val);
    if (Number.isFinite(parsed) && parsed > 0 && currentPrice > 0) {
      setUsdtAmount((parsed * currentPrice).toFixed(2));
    } else if (!val) {
      setUsdtAmount("");
    }
  }, [currentPrice]);
  const applyBuyCashPct = useCallback((pct: number) => {
    if (availableCashUsdt <= 0 || currentPrice <= 0) {
      toast({
        title: "Sem saldo em caixa",
        description: "Você não possui saldo USDT disponível para compras.",
        variant: "destructive",
      });
      return;
    }
    const targetUsdt = availableCashUsdt * pct;
    setUsdtAmount(targetUsdt.toFixed(2));
    setQuantity(formatQuantityByPrice(targetUsdt / currentPrice, currentPrice));
    setIsMaxSell(false);
  }, [availableCashUsdt, currentPrice, toast]);
  const applyBuyUsdtFixed = useCallback((amount: number) => {
    if (currentPrice <= 0) return;
    setUsdtAmount(amount.toString());
    setQuantity(formatQuantityByPrice(amount / currentPrice, currentPrice));
    setIsMaxSell(false);
  }, [currentPrice]);

  const applySellHoldingPct = useCallback((pct: number) => {
    if (availableHoldingQty <= 0) {
      toast({
        title: "Sem saldo em carteira",
        description: `Você não possui saldo de ${cleanSym} disponível no portfólio para vender.`,
        variant: "destructive",
      });
      return;
    }
    const isAll = pct >= 0.999;
    setIsMaxSell(isAll);
    if (isAll) {
      setQuantity(availableHoldingQty.toString());
      setUsdtAmount((availableHoldingQty * currentPrice).toFixed(2));
    } else {
      const targetQty = availableHoldingQty * pct;
      setQuantity(formatQuantityByPrice(targetQty, currentPrice));
      setUsdtAmount((targetQty * currentPrice).toFixed(2));
    }
  }, [availableHoldingQty, cleanSym, currentPrice, toast]);

  const handleScheduledUsdtChange = useCallback((val: string) => {
    setScheduledUsdt(val);
    setScheduledIsMaxSell(false);
    const parsed = parseFloat(val);
    const refPrice = parseFloat(triggerPrice) || currentPrice;
    if (Number.isFinite(parsed) && parsed > 0 && refPrice > 0) {
      setScheduledQty(formatQuantityByPrice(parsed / refPrice, refPrice));
    } else if (!val) {
      setScheduledQty("");
    }
  }, [triggerPrice, currentPrice]);

  const handleScheduledQtyChange = useCallback((val: string) => {
    setScheduledQty(val);
    setScheduledIsMaxSell(false);
    const parsed = parseFloat(val);
    const refPrice = parseFloat(triggerPrice) || currentPrice;
    if (Number.isFinite(parsed) && parsed > 0 && refPrice > 0) {
      setScheduledUsdt((parsed * refPrice).toFixed(2));
    } else if (!val) {
      setScheduledUsdt("");
    }
  }, [triggerPrice, currentPrice]);

  const applyScheduledBuyPct = useCallback((pct: number) => {
    const refPrice = parseFloat(triggerPrice) || currentPrice;
    if (availableCashUsdt <= 0 || refPrice <= 0) return;
    const targetUsdt = availableCashUsdt * pct;
    setScheduledUsdt(targetUsdt.toFixed(2));
    setScheduledQty(formatQuantityByPrice(targetUsdt / refPrice, refPrice));
    setScheduledIsMaxSell(false);
  }, [triggerPrice, currentPrice, availableCashUsdt]);

  const applyScheduledSellPct = useCallback((pct: number) => {
    const refPrice = parseFloat(triggerPrice) || currentPrice;
    if (availableHoldingQty <= 0) {
      toast({
        title: "Sem saldo em carteira",
        description: `Você não possui saldo de ${cleanSym} disponível no portfólio.`,
        variant: "destructive",
      });
      return;
    }
    const isAll = pct >= 0.999;
    setScheduledIsMaxSell(isAll);
    if (isAll) {
      setScheduledQty(availableHoldingQty.toString());
      setScheduledUsdt((availableHoldingQty * refPrice).toFixed(2));
    } else {
      const targetQty = availableHoldingQty * pct;
      setScheduledQty(formatQuantityByPrice(targetQty, refPrice));
      setScheduledUsdt((targetQty * refPrice).toFixed(2));
    }
  }, [triggerPrice, currentPrice, availableHoldingQty, cleanSym, toast]);

  // Scheduled trigger validation hook com guarda em Set O(1) contra disparos duplicados
  useEffect(() => {
    if (activeScheduledOrders.length === 0 || currentPrice <= 0) return;

    for (const order of activeScheduledOrders) {
      if (triggeredIdsRef.current.has(order.id)) continue;

      const isTriggered =
        (order.direction === "above" && currentPrice >= order.triggerPrice) ||
        (order.direction === "below" && currentPrice <= order.triggerPrice);

      if (!isTriggered) continue;

      triggeredIdsRef.current.add(order.id);
      triggerScheduledOrder(order.id);

      const total = order.quantity * currentPrice;
      const orderCleanSym = stripQuoteAsset(order.symbol || selectedSymbol);

      void (async () => {
        try {
          const res = await fetch("/api/trades", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbol: order.symbol,
              side: order.side,
              price: currentPrice,
              quantity: order.quantity,
              total,
              strategy: "Trigger Programado",
              mode: tradingMode,
              pnl: 0,
            }),
          });

          const result = await res.json();
          if (result.success) {
            const store = useCryptoStore.getState();
            store.addTrade({
              id: result.data.id,
              symbol: result.data.symbol,
              side: result.data.side,
              price: result.data.price,
              quantity: result.data.quantity,
              total: result.data.total,
              strategy: result.data.strategy || "Trigger Programado",
              mode: result.data.mode || tradingMode,
              pnl: result.data.pnl || 0,
              timestamp: result.data.timestamp || new Date().toISOString(),
            });

            if (result.account) {
              store.setAccount(result.account);
            }

            toast({
              title: "⏰ Compra/Venda Programada Executada",
              description: `${order.side === "BUY" ? "🟢 Compra" : "🔴 Venda"} programada de ${order.quantity} ${orderCleanSym} disparada @ $${formatPrice(currentPrice)}`,
            });

            try {
              const { telemetry } = await import("@/lib/telemetry");
              telemetry.emit("trade", {
                tradeId: result.data.id,
                symbol: order.symbol,
                side: order.side,
                price: currentPrice,
                quantity: order.quantity,
                total,
                cashBalance: result.account?.cashBalance,
                assetQuantity: result.account?.assetQuantity,
              });
            } catch {}
          } else {
            toast({
              title: "Falha na Ordem Programada",
              description: result.error || "Erro ao executar ordem programada",
              variant: "destructive",
            });
          }
        } catch (err: any) {
          console.error("[ScheduledOrder] Trigger failed:", err.message);
        }
      })();
    }
  }, [activeScheduledOrders, currentPrice, selectedSymbol, triggerScheduledOrder, tradingMode, toast]);

  const handleScheduleOrder = useCallback((side: "BUY" | "SELL") => {
    if (submittingRef.current || isSubmitting) return;
    const trigger = parseFloat(triggerPrice);
    const qty = parseFloat(scheduledQty);
    if (!trigger || trigger <= 0 || !qty || qty <= 0 || currentPrice <= 0) return;

    const direction = trigger > currentPrice ? "above" : "below";
    const horizon = tradePrefill?.horizon || (marginMode === "SPOT" ? "MEDIO_LONGO" : "RAPIDO");

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      addScheduledOrder({
        id: `sched_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
        symbol: selectedSymbol,
        side,
        triggerPrice: trigger,
        quantity: qty,
        direction,
        isTriggered: false,
        createdAt: new Date().toISOString(),
        marginMode,
        leverage,
        timeStopHours: timeStopActive ? timeStopHours : 0,
        horizon,
      });

      setTriggerPrice("");
      setScheduledQty("");
      setScheduledUsdt("");
      setScheduledIsMaxSell(false);

      toast({
        title: "Ordem Programada Salva",
        description: `${side === "BUY" ? "Compra" : "Venda"} programada de ${qty} ${cleanSym} salva @ gatilho $${formatPrice(trigger)} [${marginMode} ${leverage}x${timeStopActive ? ` | Time-Stop: ${timeStopHours}h` : ""}]`,
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [isSubmitting, triggerPrice, scheduledQty, currentPrice, selectedSymbol, cleanSym, addScheduledOrder, toast, marginMode, leverage, timeStopActive, timeStopHours, tradePrefill]);

  const handleTrade = useCallback(async (side: "BUY" | "SELL") => {
    if (submittingRef.current || isSubmitting) return;

    const qty = parseFloat(quantity);
    const guard = validateQuickTradeExecution({
      isSubmitting: false,
      quantity: qty,
      currentPrice,
      tradingMode,
    });

    if (!guard.canExecute) {
      if (guard.reason) {
        toast({
          title: "Não foi possível enviar a ordem",
          description: guard.reason,
          variant: "destructive",
        });
      }
      return;
    }

    const total = guard.totalUsdt;
    const isSellAll = side === "SELL" && (isMaxSell || qty >= (availableHoldingQty > 0 ? availableHoldingQty * 0.99 : 0));
    const horizon = tradePrefill?.horizon || (marginMode === "SPOT" ? "MEDIO_LONGO" : "RAPIDO");

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          symbol: selectedSymbol,
          side,
          price: currentPrice,
          quantity: qty,
          total,
          strategy: tradePrefill?.source || "Manual",
          mode: tradingMode,
          pnl: 0,
          sellAll: isSellAll,
          marginMode,
          leverage,
          timeStopHours: timeStopActive ? timeStopHours : 0,
          horizon,
        }),
      });

      const result = await res.json();
      if (result.success) {
        const store = useCryptoStore.getState();

        store.addTrade({
          id: result.data.id,
          symbol: result.data.symbol,
          side: result.data.side,
          price: result.data.price,
          quantity: result.data.quantity,
          total: result.data.total,
          strategy: result.data.strategy || (tradePrefill?.source || "Manual"),
          mode: result.data.mode || tradingMode,
          pnl: result.data.pnl || 0,
          timestamp: result.data.timestamp || new Date().toISOString(),
        });

        if (result.account) {
          store.setAccount(result.account);
        }

        setLastTrade({ side, qty, price: currentPrice });
        setQuantity("");
        setUsdtAmount("");
        setIsMaxSell(false);

        const horizonTag = marginMode === "SPOT" ? "Spot 1x (Anti-Wicking)" : `Margem Isolada ${leverage}x`;
        toast({
          title: `${side === "BUY" ? "🟢 Compra" : "🔴 Venda"} Executada [${horizonTag}]`,
          description: `${qty} ${cleanSym} @ $${formatPrice(currentPrice)} — Total: $${formatPrice(total)}${timeStopActive ? ` | Time-Stop: ${timeStopHours}h` : ""}`,
        });

        try {
          const { telemetry } = await import("@/lib/telemetry");
          telemetry.emit("trade", {
            tradeId: result.data.id,
            symbol: selectedSymbol,
            side,
            price: currentPrice,
            quantity: qty,
            total,
            cashBalance: result.account?.cashBalance,
            assetQuantity: result.account?.assetQuantity,
          });
        } catch {}

        if (lastTradeTimerRef.current) clearTimeout(lastTradeTimerRef.current);
        lastTradeTimerRef.current = setTimeout(() => setLastTrade(null), 3000);
      } else {
        toast({
          title: "Erro na execução",
          description: result.error || "Falha ao executar trade",
          variant: "destructive",
        });
      }
    } catch (err: any) {
      console.error("[QuickTrade] Failed to execute trade:", err.message);
      toast({
        title: "Erro de conexão",
        description: "Falha ao comunicar com o servidor. Tente novamente.",
        variant: "destructive",
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [isSubmitting, quantity, currentPrice, selectedSymbol, cleanSym, tradingMode, toast, isMaxSell, availableHoldingQty, marginMode, leverage, timeStopActive, timeStopHours, tradePrefill]);

  // Fetch AI SL/TP suggestions com AbortController contra race conditions
  const fetchSLTP = useCallback(async () => {
    const currentTicker = useCryptoStore.getState().tickers[selectedSymbol];
    if (!currentTicker || currentTicker.price <= 0) return;

    if (sltpAbortRef.current) {
      sltpAbortRef.current.abort();
    }
    const controller = new AbortController();
    sltpAbortRef.current = controller;

    setSltpLoading(true);
    try {
      const res = await fetch("/api/ai/sltp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          symbol: selectedSymbol,
          price: currentTicker.price,
          high24h: currentTicker.high,
          low24h: currentTicker.low,
          volume: currentTicker.quoteVolume,
          priceChange24h: currentTicker.priceChangePercent,
        }),
      });
      if (res.ok && !controller.signal.aborted) {
        const result = await res.json();
        if (result.success && result.data) {
          setSltpData(result.data);
        }
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        // Silently ignore network errors on background AI suggestion
      }
    } finally {
      if (!controller.signal.aborted) {
        setSltpLoading(false);
      }
    }
  }, [selectedSymbol]);

  useEffect(() => {
    fetchSLTP();
  }, [fetchSLTP]);

  return (
    <Card className="bg-card border border-border/50 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-crypto-cyan" />
          Trade Rápido
          <Badge variant="outline" className="text-[10px] border-border ml-auto">
            {tradingMode === "paper" ? "Simulado" : "Real"}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Current Price Display */}
        <div className="bg-secondary/30 rounded-lg p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Preço Atual</span>
            <div className="flex items-center gap-1">
              {isPositive ? (
                <TrendingUp className="w-3 h-3 text-crypto-green" />
              ) : (
                <TrendingDown className="w-3 h-3 text-crypto-red" />
              )}
              <span className="text-lg font-bold font-mono tabular-nums number-animate">
                ${formatPrice(currentPrice)}
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between mt-1">
            <span className="text-[10px] text-muted-foreground">{selectedSymbol}</span>
            <span className={cn(
              "text-xs font-mono tabular-nums font-medium",
              isPositive ? "text-crypto-green" : "text-crypto-red"
            )}>
              {ticker ? `${isPositive ? "+" : ""}${ticker.priceChangePercent.toFixed(2)}%` : ""}
            </span>
          </div>
        </div>

        <QuickTradeSetupAndMargin {...{ tradePrefill, marginMode, setMarginMode, leverage, setLeverage, timeStopActive, setTimeStopActive, timeStopHours, setTimeStopHours, usdtAmount, cleanSym, clearTradePrefill, currentPrice, selectedSymbol, formatPrice, toast }} />
        <Tabs defaultValue="instant" className="w-full">
          <TabsList className="bg-background/80 border border-border/40 grid grid-cols-2 w-full mb-3 h-8 p-[2px]">
            <TabsTrigger value="instant" className="text-[11px] font-semibold py-1">Instantâneo</TabsTrigger>
            <TabsTrigger value="scheduled" className="text-[11px] font-semibold py-1 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Programado
            </TabsTrigger>
          </TabsList>

          <QuickTradeTabs {...{ usdtAmount, setUsdtAmount, availableHoldingValueUsd, currentPrice, selectedSymbol, tradingMode, formatPrice, toast, activeScheduledOrders, scheduledQty, handleScheduledQtyChange, scheduledUsdt, handleScheduledUsdtChange, handleScheduleOrder, isSubmitting, triggerPrice, scheduledIsMaxSell, removeScheduledOrder, setTriggerPrice, scheduledSide, setScheduledSide, availableCashUsdt, cleanSym, applyScheduledBuyPct, availableHoldingQty, applyScheduledSellPct, isMaxSell, quantity, handleQuantityChange, applySellHoldingPct, handleUsdtChange, handleTrade, setScheduledIsMaxSell, tradeSide, setTradeSide, setIsMaxSell, applyBuyUsdtFixed, applyBuyCashPct }} />
        </Tabs>

        {/* Last Trade Notification */}
        <AnimatePresence>
          {lastTrade && (
            <motion.div
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              className={cn(
                "flex items-center gap-2 p-2.5 rounded-lg border",
                lastTrade.side === "BUY"
                  ? "bg-crypto-green/10 border-crypto-green/30"
                  : "bg-crypto-red/10 border-crypto-red/30"
              )}
            >
              <Zap className={cn(
                "w-3.5 h-3.5",
                lastTrade.side === "BUY" ? "text-crypto-green" : "text-crypto-red"
              )} />
              <span className="text-xs font-medium font-mono tabular-nums">
                {lastTrade.side} {lastTrade.qty} {cleanSym} @ ${formatPrice(lastTrade.price)}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* AI SL/TP Suggestion */}
        <div className="bg-secondary/20 rounded-lg p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Target className="w-3 h-3 text-crypto-cyan" />
              SL/TP sugerido pela IA
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Atualizar SL e TP sugeridos pela IA"
              className="h-5 w-5 p-0 text-muted-foreground hover:text-crypto-cyan"
              onClick={fetchSLTP}
              disabled={sltpLoading}
            >
              <RefreshCw className={cn("w-2.5 h-2.5", sltpLoading && "animate-spin")} />
            </Button>
          </div>
          {sltpData ? (
            <>
              <div className="flex items-center justify-between text-[10px]">
                <button
                  type="button"
                  onClick={() => setTriggerPrice(sltpData.stopLoss.toString())}
                  className="text-crypto-red hover:underline flex items-center gap-0.5 cursor-pointer font-semibold"
                  title="Preencher Stop Loss no Gatilho"
                >
                  🛑 SL: ${formatPrice(sltpData.stopLoss)}
                </button>
                <button
                  type="button"
                  onClick={() => setTriggerPrice(sltpData.takeProfit.toString())}
                  className="text-crypto-green hover:underline flex items-center gap-0.5 cursor-pointer font-semibold"
                  title="Preencher Take Profit no Gatilho"
                >
                  ✅ TP: ${formatPrice(sltpData.takeProfit)}
                </button>
              </div>
              <div className="flex items-center justify-between text-[10px]">
                <span className={cn(
                  "font-mono font-bold",
                  sltpData.recommendation === "COMPRA" ? "text-crypto-green" : sltpData.recommendation === "VENDA" ? "text-crypto-red" : "text-amber-400"
                )}>
                  {sltpData.recommendation}
                </span>
                <span className="text-muted-foreground font-mono">
                  R:R 1:{sltpData.riskRewardRatio.toFixed(1)}
                </span>
              </div>
            </>
          ) : sltpLoading ? (
            <div className="flex items-center justify-center py-1">
              <RefreshCw className="w-3 h-3 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <span className="text-[9px] text-muted-foreground">Carregando...</span>
          )}
        </div>

        {/* Portfolio Summary */}
        <div className="bg-secondary/20 rounded-lg p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Caixa Disponível</span>
            <span className="font-mono font-medium">${formatPrice(portfolio.cashBalance)}</span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Valor em Ativos</span>
            <span className="font-mono font-medium">${formatPrice(portfolio.assetBalance)}</span>
          </div>
          {availableHoldingQty > 0 && (
            <div className="flex items-center justify-between text-[10px] pt-1.5 border-t border-border/20">
              <span className="text-crypto-cyan font-semibold flex items-center gap-1">
                <Wallet className="w-2.5 h-2.5" />
                Saldo {cleanSym}
              </span>
              <span className="font-mono font-bold text-crypto-cyan">
                {availableHoldingQty.toLocaleString('en-US', { maximumFractionDigits: 6 })} {cleanSym}
                {currentPrice > 0 && (
                  <span className="text-muted-foreground font-normal ml-1">
                    (~${formatPrice(availableHoldingValueUsd)})
                  </span>
                )}
              </span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
