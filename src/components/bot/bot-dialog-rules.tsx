"use client";

import { useState, useEffect, useMemo } from "react";
import { type BotInstance, type BotStrategy, useCryptoStore } from "@/lib/store";
import { CRYPTO_LIST, formatSymbolPair } from "@/lib/crypto-meta";
import { splitSymbolPair } from "@/lib/binance-spot-sync";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { Bot, Sparkles, Target, ShieldAlert, ShieldCheck, DollarSign, Search, ChevronDown, Dna, Loader2, CheckCircle2, Rocket, TrendingUp, Zap, Shield, Clock, AlertTriangle } from "lucide-react";
import { STRATEGY_CATALOG, ENGINE_FILTERS, getStrategy } from "@/lib/bot/strategy-catalog";
import { runGeneticOptimization, type GeneticChromosome } from "@/lib/bot/quant-engine";
import { getSymbolKlines } from "@/lib/bot/kline-cache";
import { useToast } from "@/hooks/use-toast";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";


export function BotDialogRulesSection(props: any) {
  const {
    strategy, setStrategy,
    rsiPeriod, setRsiPeriod, buyThreshold, setBuyThreshold,
    emaFast, setEmaFast, emaSlow, setEmaSlow,
    signalConfidenceThreshold, setSignalConfidenceThreshold,
    useVolatilityFilter, setUseVolatilityFilter,
    useAdxFilter, setUseAdxFilter,
    useTrendFilter, setUseTrendFilter,
    useRelativeStrengthFilter, setUseRelativeStrengthFilter,
    takeProfit, setTakeProfit, stopLoss, setStopLoss,
    trailingTpEnabled, setTrailingTpEnabled, trailingTpCallback, setTrailingTpCallback,
    trailingStopEnabled, setTrailingStopEnabled, trailingStopDistance, setTrailingStopDistance,
    breakEvenEnabled, setBreakEvenEnabled, breakEvenTrigger, setBreakEvenTrigger,
    dcaEnabled, setDcaEnabled, dcaMaxEntries, setDcaMaxEntries, dcaDropPercent, setDcaDropPercent,
    partialTpEnabled, setPartialTpEnabled, partialTpTrigger, setPartialTpTrigger, partialTpPercent, setPartialTpPercent,
    btcGatekeeperEnabled, setBtcGatekeeperEnabled,
    timeStopEnabled, setTimeStopEnabled, timeStopHours, setTimeStopHours,
    singleTradeOnly, setSingleTradeOnly,
    disableConsecutiveLossBrake, setDisableConsecutiveLossBrake, timeStopMinutes, setTimeStopMinutes, stopAfterProfit, setStopAfterProfit, useSmartDca, setUseSmartDca, dcaDipThreshold, setDcaDipThreshold, usePartialTp, setUsePartialTp, useBtcGatekeeper, setUseBtcGatekeeper, trailingStop, setTrailingStop, autoBreakEven, setAutoBreakEven, breakEvenBuffer, setBreakEvenBuffer, aiUpdated, trailingTakeProfit, setTrailingTakeProfit, trailingTakeProfitDistance, setTrailingTakeProfitDistance, useMarketRegime, setUseMarketRegime, useQuantFunnel, setUseQuantFunnel, useMultiTimeframe, setUseMultiTimeframe, useAutoScreener, setUseAutoScreener, useOrderBookFilter, setUseOrderBookFilter, useEnsemble, setUseEnsemble, isOptimizing, optimized, gaMode, applyOptimized, sellThreshold, setSellThreshold, symbol, handleOptimize,
    selectedStrategyInfo,
  } = props;
  return (
    <>
          {/* 1. Estratégia: quando o robô compra */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">1. Estratégia — quando o robô compra</Label>
            <div className="grid grid-cols-2 gap-2">
              {STRATEGY_CATALOG.map((strat) => {
                const isSelected = strategy === strat.id;
                return (
                  <div
                    key={strat.id}
                    onClick={() => setStrategy(strat.id)}
                    className={`p-2.5 rounded-lg border cursor-pointer transition-all text-left space-y-1 ${
                      isSelected
                        ? "bg-crypto-cyan/10 border-crypto-cyan/50 shadow-sm"
                        : "bg-secondary/20 border-border/30 hover:bg-secondary/40"
                    }`}
                  >
                    <span className={`text-xs font-bold ${isSelected ? "text-crypto-cyan" : "text-foreground"}`}>
                      {strat.name}
                    </span>
                    <p className="text-[10px] text-muted-foreground leading-snug">{strat.summary}</p>
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-muted-foreground bg-secondary/20 rounded-md p-2 border border-border/30">
              <strong className="text-foreground">Regra exata:</strong> {getStrategy(strategy)?.rule}
            </p>
          </div>

          {/* Parâmetros da estratégia (só os que ela realmente usa) */}
          {gaMode && (
            <div className="bg-secondary/25 p-3 rounded-xl border border-border/40 space-y-3">
              <span className="text-xs font-bold">Parâmetros de {gaMode === "RSI" ? "RSI" : "MACD"}</span>
              {gaMode === "RSI" ? (
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Período</Label>
                    <Input type="number" min={5} max={30} value={rsiPeriod} onChange={(e) => setRsiPeriod(Math.min(30, Math.max(5, parseInt(e.target.value) || 14)))} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Compra se RSI ≤</Label>
                    <Input type="number" min={10} max={50} value={buyThreshold} onChange={(e) => setBuyThreshold(Math.min(50, Math.max(10, parseFloat(e.target.value) || 30)))} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Realiza lucro se RSI ≥</Label>
                    <Input type="number" min={55} max={95} value={sellThreshold} onChange={(e) => setSellThreshold(Math.min(95, Math.max(55, parseFloat(e.target.value) || 70)))} className="h-8 text-xs" />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">EMA rápida</Label>
                    <Input type="number" min={3} max={30} value={emaFast} onChange={(e) => setEmaFast(Math.min(30, Math.max(3, parseInt(e.target.value) || 12)))} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">EMA lenta</Label>
                    <Input type="number" min={10} max={80} value={emaSlow} onChange={(e) => setEmaSlow(Math.min(80, Math.max(10, parseInt(e.target.value) || 26)))} className="h-8 text-xs" />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/30">
                <p className="text-[10px] text-muted-foreground">
                  Otimizador genético: testa combinações no histórico de 1h de {symbol.replace("USDT", "")} e sugere os melhores valores.
                </p>
                <Button type="button" size="sm" variant="outline" onClick={handleOptimize} disabled={isOptimizing} className="h-7 text-xs shrink-0 border-crypto-gold/40 text-crypto-gold hover:bg-crypto-gold/10">
                  {isOptimizing ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Dna className="w-3 h-3 mr-1" />}
                  {isOptimizing ? "Otimizando..." : "Otimizar"}
                </Button>
              </div>

              {optimized && (
                <div className="bg-crypto-gold/5 border border-crypto-gold/20 rounded-lg p-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px]">
                    {gaMode === "RSI"
                      ? `Período ${optimized.rsiPeriod} · compra ≤ ${optimized.rsiBuyThreshold} · lucro ≥ ${optimized.rsiSellThreshold}`
                      : `EMA ${optimized.emaFast} / ${optimized.emaSlow}`}
                    <span className="text-muted-foreground"> (pontuação {(optimized.fitness ?? 0).toFixed(1)})</span>
                  </span>
                  <Button type="button" size="sm" onClick={applyOptimized} className="h-7 text-xs bg-crypto-gold text-black hover:bg-crypto-gold/80 font-bold">
                    Aplicar
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* 2. Filtros do motor: quando o robô NÃO compra */}
          <div className={`bg-secondary/25 p-3 rounded-xl border transition-all duration-300 space-y-3 ${
            aiUpdated
              ? "border-crypto-cyan/70 shadow-[0_0_15px_rgba(0,240,255,0.15)] ring-1 ring-crypto-cyan/50"
              : "border-border/40"
          }`}>
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-bold">2. Filtros de segurança — quando o robô NÃO compra</span>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Filtros só bloqueiam compras; nunca forçam uma. Além deles, o robô sempre bloqueia compras com volatilidade (ATR) ≥ 5%.
                </p>
              </div>
              {aiUpdated && (
                <span className="text-[10px] font-bold text-crypto-cyan bg-crypto-cyan/15 px-2 py-0.5 rounded-full animate-pulse border border-crypto-cyan/30 shrink-0">
                  ✨ IA Otimizou
                </span>
              )}
            </div>
            {ENGINE_FILTERS.map((f) => {
              const checked =
                f.key === "useMarketRegime"
                  ? useMarketRegime
                  : f.key === "useQuantFunnel"
                  ? useQuantFunnel
                  : f.key === "useMultiTimeframe"
                  ? useMultiTimeframe
                  : f.key === "useAutoScreener"
                  ? useAutoScreener
                  : f.key === "autoBreakEven"
                  ? autoBreakEven
                  : f.key === "useOrderBookFilter"
                  ? useOrderBookFilter
                  : f.key === "useSmartDca"
                  ? useSmartDca
                  : useEnsemble;
              const set =
                f.key === "useMarketRegime"
                  ? setUseMarketRegime
                  : f.key === "useQuantFunnel"
                  ? setUseQuantFunnel
                  : f.key === "useMultiTimeframe"
                  ? setUseMultiTimeframe
                  : f.key === "useAutoScreener"
                  ? setUseAutoScreener
                  : f.key === "autoBreakEven"
                  ? setAutoBreakEven
                  : f.key === "useOrderBookFilter"
                  ? setUseOrderBookFilter
                  : f.key === "useSmartDca"
                  ? setUseSmartDca
                  : setUseEnsemble;
              const moot = f.key === "useEnsemble" && strategy === "QUANT_ENSEMBLE";
              return (
                <div key={f.key} className={`flex items-start justify-between gap-3 ${moot ? "opacity-50" : ""}`}>
                  <div className="space-y-0.5">
                    <Label className="text-xs font-medium">{f.name}</Label>
                    <p className="text-[10px] text-muted-foreground leading-snug">{f.description}</p>
                  </div>
                  <Switch checked={moot ? true : checked} disabled={moot} onCheckedChange={set} className="mt-0.5" />
                </div>
              );
            })}
          </div>

          {/* Profit & Risk Rules */}
          <div className={`bg-secondary/25 p-3 rounded-xl border transition-all duration-300 space-y-3.5 ${
            aiUpdated
              ? "border-crypto-green/70 shadow-[0_0_15px_rgba(0,255,136,0.15)] ring-1 ring-crypto-green/50"
              : "border-border/40"
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5 text-crypto-green">
                <Target className="w-3.5 h-3.5" />
                Meta de Lucro: Take Profit (+{takeProfit}%)
              </span>
              <div className="flex items-center gap-1.5">
                {aiUpdated && (
                  <span className="text-[10px] font-bold text-crypto-green bg-crypto-green/15 px-2 py-0.5 rounded-full animate-pulse border border-crypto-green/30">
                    ✨ IA Otimizou
                  </span>
                )}
                <span className="text-xs font-extrabold text-crypto-green">+{takeProfit}%</span>
              </div>
            </div>
            <Slider
              value={[takeProfit]}
              min={0.5}
              max={15.0}
              step={0.1}
              onValueChange={([val]) => setTakeProfit(parseFloat(val.toFixed(1)))}
              className="py-1"
            />
            <p className="text-[10px] text-muted-foreground">
              O robô venderá automaticamente 100% da posição quando o lucro atingir +{takeProfit}%.
            </p>

            {/* Trailing Take-Profit Dinâmico */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                    <Rocket className="w-3.5 h-3.5 text-emerald-400" />
                    Trailing Take-Profit Dinâmico (Deixar Lucro Correr)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Ao atingir a meta de +{takeProfit}%, não encerra imediatamente: acompanha a alta e só realiza se recuar {trailingTakeProfitDistance}% do pico.
                  </p>
                </div>
                <Switch checked={trailingTakeProfit} onCheckedChange={setTrailingTakeProfit} />
              </div>

              {trailingTakeProfit && (
                <div className="space-y-1.5 pt-1 bg-emerald-500/10 border border-emerald-500/20 p-2.5 rounded-lg">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-emerald-200">Distância de Saída do Topo:</span>
                    <span className="font-bold text-emerald-300">{trailingTakeProfitDistance}%</span>
                  </div>
                  <Slider
                    value={[trailingTakeProfitDistance]}
                    min={0.2}
                    max={2.0}
                    step={0.1}
                    onValueChange={([val]) => setTrailingTakeProfitDistance(parseFloat(val.toFixed(1)))}
                  />
                  <p className="text-[9px] text-muted-foreground">
                    Se a moeda continuar subindo após +{takeProfit}%, o robô surfa a alta até o topo e vende no primeiro recuo de {trailingTakeProfitDistance}%.
                  </p>
                </div>
              )}
            </div>

            <div className="border-t border-border/30 pt-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold flex items-center gap-1.5 text-crypto-red">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Proteção: Stop Loss (-{stopLoss}%)
                </span>
                <span className="text-xs font-extrabold text-crypto-red">-{stopLoss}%</span>
              </div>
              <Slider
                value={[stopLoss]}
                min={0.5}
                max={8.0}
                step={0.1}
                onValueChange={([val]) => setStopLoss(parseFloat(val.toFixed(1)))}
                className="py-1"
              />
              <p className="text-[10px] text-muted-foreground">
                Corta a perda se o mercado reverter -{stopLoss}%, protegendo o capital para a próxima oportunidade.
              </p>
            </div>

            {/* Trailing Stop Profit Lock */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-crypto-cyan flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    Trailing Stop (Trava de Lucro Dinâmica)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Protege o lucro conquistado se o preço bater máxima e começar a recuar.
                  </p>
                </div>
                <Switch checked={trailingStop} onCheckedChange={setTrailingStop} />
              </div>

              {trailingStop && (
                <div className="space-y-1.5 pt-1 bg-secondary/30 p-2 rounded-lg">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-muted-foreground">Distância de Recuo:</span>
                    <span className="font-bold text-crypto-cyan">{trailingStopDistance}%</span>
                  </div>
                  <Slider
                    value={[trailingStopDistance]}
                    min={0.3}
                    max={3.0}
                    step={0.1}
                    onValueChange={([val]) => setTrailingStopDistance(parseFloat(val.toFixed(1)))}
                  />
                </div>
              )}
            </div>

            {/* Break-Even Automático (Risco Zero Protegido) */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-amber-400 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    Break-Even Automático (Risco Zero Protegido)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Quando o lucro atingir +{breakEvenTrigger}%, move o Stop para o preço de entrada +{breakEvenBuffer}% (cobrindo taxas). Zero risco de prejuízo no trade.
                  </p>
                </div>
                <Switch checked={autoBreakEven} onCheckedChange={setAutoBreakEven} />
              </div>

              {autoBreakEven && (
                <div className="space-y-3 pt-1 bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-lg">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[11px] text-amber-200">Gatilho de Ativação do Break-Even:</span>
                      <span className="font-bold text-amber-300">+{breakEvenTrigger}%</span>
                    </div>
                    <Slider
                      value={[breakEvenTrigger]}
                      min={0.6}
                      max={4.0}
                      step={0.1}
                      onValueChange={([val]) => setBreakEvenTrigger(parseFloat(val.toFixed(1)))}
                    />
                    <p className="text-[9px] text-muted-foreground">
                      Ao atingir este ganho parcial, o Break-Even é armado permanentemente nesta posição.
                    </p>
                  </div>

                  <div className="space-y-1 pt-1 border-t border-amber-500/20">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[11px] text-amber-200">Margem Acima da Entrada (Buffer Taxas Binance):</span>
                      <span className="font-bold text-amber-300">+{breakEvenBuffer}%</span>
                    </div>
                    <Slider
                      value={[breakEvenBuffer]}
                      min={0.1}
                      max={0.8}
                      step={0.05}
                      onValueChange={([val]) => setBreakEvenBuffer(parseFloat(val.toFixed(2)))}
                    />
                    <p className="text-[9px] text-muted-foreground">
                      Garante que a saída ocorra acima das taxas Spot da Binance (0.1% compra + 0.1% venda = 0.20%), saindo no verde.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* DCA Inteligente em Níveis de Suporte */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-cyan-400 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
                    DCA Inteligente em Suporte (Preço Médio Estratégico)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Se a operação recuar até o suporte sem tocar no Stop Loss, executa 1 reentrada calculada para baratear o preço médio e lucrar no repique.
                  </p>
                </div>
                <Switch checked={useSmartDca} onCheckedChange={setUseSmartDca} />
              </div>

              {useSmartDca && (
                <div className="space-y-1.5 pt-1 bg-cyan-500/10 border border-cyan-500/20 p-2.5 rounded-lg">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-cyan-200">Recuo Mínimo para DCA em Suporte:</span>
                    <span className="font-bold text-cyan-300">-{dcaDipThreshold}%</span>
                  </div>
                  <Slider
                    value={[dcaDipThreshold]}
                    min={0.8}
                    max={3.5}
                    step={0.1}
                    onValueChange={([val]) => setDcaDipThreshold(parseFloat(val.toFixed(1)))}
                  />
                  <p className="text-[9px] text-muted-foreground">
                    Dispara reentrada apenas se o recuo atingir -{dcaDipThreshold}% E houver confirmação técnica de suporte/sobrevenda (RSI ≤ 38 ou rejeição de fundo).
                  </p>
                </div>
              )}
            </div>

            {/* Realização Parcial (Scale-Out 50% no 1º Alvo) */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-violet-400 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-violet-400" />
                    Realização Parcial (Scale-Out 50% no 1º Alvo)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Ao atingir +{partialTpTrigger}%, vende 50% da moeda garantindo lucro em caixa e trava os 50% restantes no Break-Even com risco ZERO.
                  </p>
                </div>
                <Switch checked={usePartialTp} onCheckedChange={setUsePartialTp} />
              </div>

              {usePartialTp && (
                <div className="space-y-1.5 pt-1 bg-violet-500/10 border border-violet-500/20 p-2.5 rounded-lg">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-violet-200">Gatilho do 1º Alvo Parcial:</span>
                    <span className="font-bold text-violet-300">+{partialTpTrigger}%</span>
                  </div>
                  <Slider
                    value={[partialTpTrigger]}
                    min={0.6}
                    max={2.5}
                    step={0.1}
                    onValueChange={([val]) => setPartialTpTrigger(parseFloat(val.toFixed(1)))}
                  />
                  <p className="text-[9px] text-muted-foreground">
                    Ao bater +{partialTpTrigger}%, o robô embolsa 50% do lucro líquido imediatamente e deixa o restante surfar a alta via Trailing Stop.
                  </p>
                </div>
              )}
            </div>

            {/* Filtro Direcional do Bitcoin (BTC Market Gatekeeper) */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-amber-400" />
                    Filtro Direcional do Bitcoin (BTC Gatekeeper)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Pausa novas ordens de compra se o Bitcoin estiver em queda intradiária rápida no gráfico de 5m/15m, evitando armadilhas de baixa do mercado geral.
                  </p>
                </div>
                <Switch checked={useBtcGatekeeper} onCheckedChange={setUseBtcGatekeeper} />
              </div>
            </div>

            {/* Time-Stop (Saída por Estagnação de Capital) */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-orange-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-orange-400" />
                    Time-Stop (Saída por Estagnação de Capital)
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    Inicia com {timeStopMinutes} minutos base. Após esse tempo, aguarda mais 15 minutos buscando saída com prejuízo zero. Se expirar, encerra a operação a mercado.
                  </p>
                </div>
                <Switch checked={timeStopMinutes > 0} onCheckedChange={(chk) => setTimeStopMinutes(chk ? 60 : 0)} />
              </div>

              {timeStopMinutes > 0 && (
                <div className="space-y-1.5 pt-1 bg-orange-500/10 border border-orange-500/20 p-2.5 rounded-lg">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-orange-200">Tempo Base de Estagnação:</span>
                    <span className="font-bold text-orange-300">{timeStopMinutes} minutos (+15m tolerância a prejuízo zero)</span>
                  </div>
                  <Slider
                    value={[timeStopMinutes]}
                    min={15}
                    max={120}
                    step={5}
                    onValueChange={([val]) => setTimeStopMinutes(val)}
                  />
                  <p className="text-[9px] text-muted-foreground">
                    Ao atingir {timeStopMinutes}m, o motor tenta sair no zero a zero por até 15m. Se em {timeStopMinutes + 15}m não zerar, encerra a mercado.
                  </p>
                </div>
              )}
            </div>

            {/* Encerrar após Obter Lucro (Operação Única) */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="pr-3">
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Encerrar Robô após Lucro (Operação Única)
                  </span>
                  <p className="text-[10px] text-muted-foreground leading-snug mt-0.5">
                    Vende 100% da posição assim que obtiver lucro (+{takeProfit}% ou via Trailing Stop/encerramento) e desativa o robô automaticamente. Não abrirá novas compras.
                  </p>
                </div>
                <Switch checked={stopAfterProfit} onCheckedChange={setStopAfterProfit} />
              </div>

              {stopAfterProfit && (
                <div className="bg-emerald-500/10 border border-emerald-500/30 p-2.5 rounded-lg text-[10px] text-emerald-300 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    Modo de Operação Única Ativado
                  </div>
                  <p className="opacity-90 leading-relaxed">
                    O robô realizará a compra, protegerá a operação e, no momento em que a venda for executada com lucro, encerrará a operação e desligará sem recomprar.
                  </p>
                </div>
              )}
            </div>

            {/* Desativar Trava de Perdas Consecutivas */}
            <div className="border-t border-border/30 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="pr-3">
                  <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    Retirar / Desativar Trava de Perdas Consecutivas
                  </span>
                  <p className="text-[10px] text-muted-foreground leading-snug mt-0.5">
                    Quando ativado, este robô nunca entrará em pausa pelo Circuit Breaker de 3 perdas seguidas, continuando a buscar novas operações livremente.
                  </p>
                </div>
                <Switch checked={disableConsecutiveLossBrake} onCheckedChange={setDisableConsecutiveLossBrake} />
              </div>

              {disableConsecutiveLossBrake && (
                <div className="bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-lg text-[10px] text-amber-300 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Shield className="w-3 h-3 text-amber-400" />
                    Trava de Perda Consecutiva Desativada
                  </div>
                  <p className="opacity-90 leading-relaxed">
                    O robô continuará operando e escaneando o mercado ininterruptamente sem pausas por sequências de stop-loss.
                  </p>
                </div>
              )}
        </div>
        </div>
    </>
  );
}
