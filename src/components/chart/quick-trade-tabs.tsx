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

export function QuickTradeTabs(props: any) {
  const {
    orderSide, setOrderSide, usdtAmount, setUsdtAmount, coinAmount, setCoinAmount,
    limitPrice, setLimitPrice, stopLossPct, setStopLossPct, takeProfitPct, setTakeProfitPct,
    isExecuting, handleExecuteOrder, availableCash, availableHolding, availableHoldingValueUsd,
    currentPrice, selectedSymbol, baseAsset, quoteAsset, selectedExchange, tradingMode,
    algoType, setAlgoType, algoSlices, setAlgoSlices, algoDurationMin, setAlgoDurationMin,
    presetAmounts, applyPresetAmount, formatPrice, toast, scheduledQty, handleScheduledQtyChange, scheduledUsdt, handleScheduledUsdtChange, handleScheduleOrder, isSubmitting, triggerPrice, scheduledIsMaxSell, activeScheduledOrders, removeScheduledOrder, setTriggerPrice, scheduledSide, setScheduledSide, availableCashUsdt, cleanSym, applyScheduledBuyPct, availableHoldingQty, applyScheduledSellPct, isMaxSell, quantity, handleQuantityChange, applySellHoldingPct, handleUsdtChange, handleTrade, setScheduledIsMaxSell, tradeSide, setTradeSide, setIsMaxSell, applyBuyUsdtFixed, applyBuyCashPct,
  } = props;
  return (
    <>
          <TabsContent value="instant" className="space-y-3 outline-none">
            {/* Compra / Venda Mode Selector */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-secondary/40 rounded-lg border border-border/40">
              <button
                type="button"
                onClick={() => {
                  setTradeSide("BUY");
                  setIsMaxSell(false);
                }}
                className={cn(
                  "py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center gap-1.5",
                  tradeSide === "BUY"
                    ? "bg-crypto-green text-white shadow-sm shadow-crypto-green/20"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Comprar
              </button>
              <button
                type="button"
                onClick={() => setTradeSide("SELL")}
                className={cn(
                  "py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center gap-1.5",
                  tradeSide === "SELL"
                    ? "bg-crypto-red text-white shadow-sm shadow-crypto-red/20"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <TrendingDown className="w-3.5 h-3.5" />
                Vender
              </button>
            </div>

            {tradeSide === "BUY" ? (
              <div className="space-y-3">
                {/* Available Cash Banner */}
                <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-md bg-crypto-green/5 border border-crypto-green/20">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Wallet className="w-3 h-3 text-crypto-green" />
                    Caixa Disponível:
                  </span>
                  <span className="font-mono font-semibold text-crypto-green">
                    ${formatPrice(availableCashUsdt)} USDT
                  </span>
                </div>

                {/* Input: Desired Buy Amount in USDT */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-foreground flex items-center gap-1">
                      <DollarSign className="w-3 h-3 text-crypto-cyan" />
                      Valor de Compra (USDT)
                    </label>
                    <span className="text-[10px] text-muted-foreground font-mono">Desejado</span>
                  </div>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Ex: 50.00"
                      value={usdtAmount}
                      onChange={(e) => handleUsdtChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-sm h-9 pr-14 focus-visible:ring-crypto-green/40"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded">
                      USDT
                    </span>
                  </div>
                  {/* Presets */}
                  <div className="grid grid-cols-4 gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-green/50 hover:text-crypto-green"
                      onClick={() => applyBuyUsdtFixed(25)}
                    >
                      $25
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-green/50 hover:text-crypto-green"
                      onClick={() => applyBuyUsdtFixed(50)}
                    >
                      $50
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-green/50 hover:text-crypto-green"
                      onClick={() => applyBuyCashPct(0.5)}
                    >
                      50% Caixa
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-crypto-green/40 text-crypto-green hover:bg-crypto-green/10 font-bold"
                      onClick={() => applyBuyCashPct(1.0)}
                    >
                      100% Caixa
                    </Button>
                  </div>
                </div>

                {/* Input: Coin Quantity */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-foreground">
                      Quantidade a Comprar ({cleanSym})
                    </label>
                    {quantity && currentPrice > 0 && (
                      <span className="text-[10px] text-muted-foreground font-mono">
                        ~${formatPrice(parseFloat(quantity) * currentPrice)}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="0.00"
                      value={quantity}
                      onChange={(e) => handleQuantityChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-sm h-9 pr-16 focus-visible:ring-crypto-green/40"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded">
                      {cleanSym}
                    </span>
                  </div>
                </div>

                {/* Buy Button */}
                <Button
                  onClick={() => handleTrade("BUY")}
                  disabled={isSubmitting || !quantity || parseFloat(quantity) <= 0}
                  className="w-full bg-crypto-green hover:bg-crypto-green/90 text-white font-bold h-10 gap-1.5 touch-target shadow-sm"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Processando Ordem...</span>
                    </>
                  ) : (
                    <>
                      <TrendingUp className="w-4 h-4" />
                      <span>Comprar {cleanSym} {usdtAmount && parseFloat(usdtAmount) > 0 ? `(~$${parseFloat(usdtAmount).toFixed(2)})` : ""}</span>
                    </>
                  )}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Available Portfolio Banner */}
                <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-md bg-crypto-red/5 border border-crypto-red/20">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Wallet className="w-3 h-3 text-crypto-red" />
                    No Portfólio:
                  </span>
                  <span className="font-mono font-semibold text-foreground">
                    {availableHoldingQty > 0 ? availableHoldingQty.toLocaleString('en-US', { maximumFractionDigits: 6 }) : "0"} {cleanSym}
                    {availableHoldingQty > 0 && currentPrice > 0 && (
                      <span className="text-muted-foreground text-[10px] ml-1">
                        (~${formatPrice(availableHoldingValueUsd)})
                      </span>
                    )}
                  </span>
                </div>

                {/* Input: Coin Quantity to Sell with Máx Portfólio */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-foreground">
                      Quantidade para Vender ({cleanSym})
                    </label>
                    {isMaxSell && (
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 border-crypto-red text-crypto-red bg-crypto-red/10 font-bold">
                        100% PORTFÓLIO
                      </Badge>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="0.00"
                      value={quantity}
                      onChange={(e) => handleQuantityChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-sm h-9 pr-16 focus-visible:ring-crypto-red/40"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded">
                      {cleanSym}
                    </span>
                  </div>
                  {/* Presets including Max Portfolio */}
                  <div className="grid grid-cols-4 gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-red/50 hover:text-crypto-red"
                      onClick={() => applySellHoldingPct(0.25)}
                    >
                      25%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-red/50 hover:text-crypto-red"
                      onClick={() => applySellHoldingPct(0.5)}
                    >
                      50%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 text-[10px] px-1 border-border/60 hover:border-crypto-red/50 hover:text-crypto-red"
                      onClick={() => applySellHoldingPct(0.75)}
                    >
                      75%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={cn(
                        "h-6 text-[10px] px-1 border-crypto-red font-bold transition-all",
                        isMaxSell
                          ? "bg-crypto-red text-white shadow-sm"
                          : "text-crypto-red hover:bg-crypto-red/10"
                      )}
                      onClick={() => applySellHoldingPct(1.0)}
                      title="Colocar o máximo disponível no portfólio"
                    >
                      🎯 Máx Portfólio
                    </Button>
                  </div>
                </div>

                {/* Input: Estimated USDT Received */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-foreground flex items-center gap-1">
                      <DollarSign className="w-3 h-3 text-crypto-cyan" />
                      Valor Estimado a Receber (USDT)
                    </label>
                    <span className="text-[10px] text-muted-foreground font-mono">Estimado</span>
                  </div>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="0.00"
                      value={usdtAmount}
                      onChange={(e) => handleUsdtChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-sm h-9 pr-14 focus-visible:ring-crypto-red/40"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded">
                      USDT
                    </span>
                  </div>
                </div>

                {/* Sell Button */}
                <Button
                  onClick={() => handleTrade("SELL")}
                  disabled={isSubmitting || !quantity || parseFloat(quantity) <= 0}
                  className="w-full bg-crypto-red hover:bg-crypto-red/90 text-white font-bold h-10 gap-1.5 touch-target shadow-sm"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Processando Ordem...</span>
                    </>
                  ) : (
                    <>
                      <TrendingDown className="w-4 h-4" />
                      <span>
                        {isMaxSell
                          ? `Vender Tudo (${quantity} ${cleanSym})`
                          : `Vender ${cleanSym} ${usdtAmount && parseFloat(usdtAmount) > 0 ? `(~$${parseFloat(usdtAmount).toFixed(2)})` : ""}`}
                      </span>
                    </>
                  )}
                </Button>
              </div>
            )}
          </TabsContent>

          <TabsContent value="scheduled" className="space-y-3 outline-none">
            {/* Scheduled Mode Selector */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-secondary/40 rounded-lg border border-border/40">
              <button
                type="button"
                onClick={() => {
                  setScheduledSide("BUY");
                  setScheduledIsMaxSell(false);
                }}
                className={cn(
                  "py-1 text-[11px] font-semibold rounded-md transition-all flex items-center justify-center gap-1",
                  scheduledSide === "BUY"
                    ? "bg-crypto-green text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <TrendingUp className="w-3 h-3" />
                Programar Compra
              </button>
              <button
                type="button"
                onClick={() => setScheduledSide("SELL")}
                className={cn(
                  "py-1 text-[11px] font-semibold rounded-md transition-all flex items-center justify-center gap-1",
                  scheduledSide === "SELL"
                    ? "bg-crypto-red text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <TrendingDown className="w-3 h-3" />
                Programar Venda
              </button>
            </div>

            {/* Trigger Price input */}
            <div className="space-y-1">
              <div className="flex justify-between items-center">
                <label className="text-[10px] font-medium text-muted-foreground">Preço Gatilho (USD)</label>
                <button
                  type="button"
                  onClick={() => setTriggerPrice(currentPrice.toString())}
                  className="text-[9px] text-crypto-cyan hover:underline cursor-pointer"
                >
                  Preço Atual (${formatPrice(currentPrice)})
                </button>
              </div>
              <Input
                type="number"
                step="any"
                min="0"
                placeholder={`Meta Ex: $${formatPrice(currentPrice * (scheduledSide === "BUY" ? 0.95 : 1.05))}`}
                value={triggerPrice}
                onChange={(e) => setTriggerPrice(e.target.value)}
                className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-xs h-8 focus-visible:ring-crypto-cyan/30"
              />
            </div>

            {scheduledSide === "BUY" ? (
              <div className="space-y-2">
                {/* Desired USDT input */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <label className="text-[10px] font-medium text-muted-foreground">Valor Desejado (USDT)</label>
                    <span className="text-[9px] text-muted-foreground font-mono">Caixa: ${formatPrice(availableCashUsdt)}</span>
                  </div>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Ex: 50.00"
                      value={scheduledUsdt}
                      onChange={(e) => handleScheduledUsdtChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-xs h-8 pr-12 focus-visible:ring-crypto-green/30"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground font-bold">
                      USDT
                    </span>
                  </div>
                </div>

                {/* Quantity input */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <label className="text-[10px] font-medium text-muted-foreground">Quantidade ({cleanSym})</label>
                    <div className="flex gap-1 text-[9px]">
                      <button
                        type="button"
                        onClick={() => applyScheduledBuyPct(0.25)}
                        className="text-crypto-cyan hover:underline cursor-pointer"
                      >
                        25%
                      </button>
                      <button
                        type="button"
                        onClick={() => applyScheduledBuyPct(0.50)}
                        className="text-crypto-cyan hover:underline cursor-pointer"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => applyScheduledBuyPct(1.00)}
                        className="text-crypto-cyan hover:underline cursor-pointer font-bold"
                      >
                        MAX
                      </button>
                    </div>
                  </div>
                  <Input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={scheduledQty}
                    onChange={(e) => handleScheduledQtyChange(e.target.value)}
                    className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-xs h-8 focus-visible:ring-crypto-green/30"
                  />
                </div>

                <Button
                  onClick={() => handleScheduleOrder("BUY")}
                  disabled={isSubmitting || !triggerPrice || !scheduledQty || parseFloat(scheduledQty) <= 0 || parseFloat(triggerPrice) <= 0}
                  size="sm"
                  className="w-full bg-crypto-green hover:bg-crypto-green/90 text-white font-semibold text-xs h-9 shadow-sm"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    "Programar Compra"
                  )}
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {/* Available holding info */}
                <div className="flex justify-between items-center text-[10px] px-2 py-1 rounded bg-crypto-red/5 border border-crypto-red/20">
                  <span className="text-muted-foreground">No Portfólio:</span>
                  <span className="font-mono font-semibold">
                    {availableHoldingQty > 0 ? availableHoldingQty.toLocaleString('en-US', { maximumFractionDigits: 6 }) : "0"} {cleanSym}
                  </span>
                </div>

                {/* Quantity input with MAX PORTFOLIO */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <label className="text-[10px] font-medium text-muted-foreground">Quantidade ({cleanSym})</label>
                    <div className="flex gap-1 text-[9px]">
                      <button
                        type="button"
                        onClick={() => applyScheduledSellPct(0.50)}
                        className="text-crypto-red hover:underline cursor-pointer"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => applyScheduledSellPct(1.00)}
                        className="text-crypto-red hover:underline cursor-pointer font-bold"
                        title="Colocar o máximo disponível no portfólio"
                      >
                        🎯 Máx
                      </button>
                    </div>
                  </div>
                  <Input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={scheduledQty}
                    onChange={(e) => handleScheduledQtyChange(e.target.value)}
                    className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-xs h-8 focus-visible:ring-crypto-red/30"
                  />
                </div>

                {/* Estimated USDT value */}
                <div className="space-y-1">
                  <label className="text-[10px] font-medium text-muted-foreground">Valor Estimado (USDT)</label>
                  <div className="relative">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="0.00"
                      value={scheduledUsdt}
                      onChange={(e) => handleScheduledUsdtChange(e.target.value)}
                      className="font-mono bg-background/80 backdrop-blur-sm border-border/50 text-xs h-8 pr-12 focus-visible:ring-crypto-red/30"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground font-bold">
                      USDT
                    </span>
                  </div>
                </div>

                <Button
                  onClick={() => handleScheduleOrder("SELL")}
                  disabled={isSubmitting || !triggerPrice || !scheduledQty || parseFloat(scheduledQty) <= 0 || parseFloat(triggerPrice) <= 0}
                  size="sm"
                  className="w-full bg-crypto-red hover:bg-crypto-red/90 text-white font-semibold text-xs h-9 shadow-sm"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    `Programar Venda ${scheduledIsMaxSell ? "(Tudo)" : ""}`
                  )}
                </Button>
              </div>
            )}

            {/* Scheduled Orders List */}
            <div className="space-y-1.5 pt-2">
              <span className="text-[10px] font-semibold text-muted-foreground block">Agendamentos Ativos</span>
              <ScrollArea className="h-[120px] w-full border border-border/30 rounded-lg p-2 bg-secondary/10">
                <div className="space-y-1.5">
                  {activeScheduledOrders.map((order) => (
                    <div key={order.id} className="flex items-center justify-between bg-card/40 border border-border/20 rounded px-2 py-1.5 text-[10px]">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1">
                          <Badge variant={order.side === "BUY" ? "default" : "secondary"} className={cn(
                            "text-[8px] px-1 py-0 h-4 border-none",
                            order.side === "BUY" ? "bg-crypto-green/10 text-crypto-green" : "bg-crypto-red/10 text-crypto-red"
                          )}>
                            {order.side === "BUY" ? "COMPRA" : "VENDA"}
                          </Badge>
                          <span className="font-mono tabular-nums text-muted-foreground text-[9px]">{stripQuoteAsset(order.symbol)}</span>
                        </div>
                        <span className="text-muted-foreground block font-mono tabular-nums">
                          Gatilho: {order.direction === "above" ? "≥" : "≤"} ${formatPrice(order.triggerPrice)}
                        </span>
                        <span className="text-muted-foreground block font-mono tabular-nums text-[9px]">Qtd: {order.quantity}</span>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Excluir ordem programada de ${stripQuoteAsset(order.symbol)}`}
                        className="h-5 w-5 text-muted-foreground hover:text-crypto-red hover:bg-crypto-red/10"
                        onClick={() => removeScheduledOrder(order.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                  {activeScheduledOrders.length === 0 && (
                    <span className="text-[10px] text-muted-foreground text-center block py-4">Nenhuma ordem programada ativa.</span>
                  )}
                </div>
              </ScrollArea>
            </div>
          </TabsContent>
    </>
  );
}
