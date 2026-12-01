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
import { BotDialogRulesSection } from "./bot-dialog-rules";
interface BotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  botToEdit?: BotInstance | null;
}
export function BotDialog({ open, onOpenChange, botToEdit }: BotDialogProps) {
  const { addBot, updateBot, tickers, bots, selectedExchange } = useCryptoStore(
    useShallow((s) => ({
      addBot: s.addBot,
      updateBot: s.updateBot,
      tickers: s.tickers,
      bots: s.bots,
      selectedExchange: s.selectedExchange,
    }))
  );
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [exchange, setExchange] = useState<"binance" | "okx">("binance");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [strategy, setStrategy] = useState<BotStrategy>("QUANT_ENSEMBLE");
  const [takeProfit, setTakeProfit] = useState(3.0);
  const [stopLoss, setStopLoss] = useState(1.5);
  const [trailingStop, setTrailingStop] = useState(true);
  const [trailingStopDistance, setTrailingStopDistance] = useState(0.6);
  const [allocationAmount, setAllocationAmount] = useState(35);
  const [active, setActive] = useState(false);
  const [useMarketRegime, setUseMarketRegime] = useState(true);
  const [useQuantFunnel, setUseQuantFunnel] = useState(false);
  const [useEnsemble, setUseEnsemble] = useState(false);
  const [useMultiTimeframe, setUseMultiTimeframe] = useState(true);
  const [useAutoScreener, setUseAutoScreener] = useState(false);
  const [autoBreakEven, setAutoBreakEven] = useState(true);
  const [breakEvenTrigger, setBreakEvenTrigger] = useState(1.30);
  const [breakEvenBuffer, setBreakEvenBuffer] = useState(0.40);
  const [trailingTakeProfit, setTrailingTakeProfit] = useState(true);
  const [trailingTakeProfitDistance, setTrailingTakeProfitDistance] = useState(0.5);
  const [usePartialTp, setUsePartialTp] = useState(true);
  const [partialTpTrigger, setPartialTpTrigger] = useState(1.0);
  const [partialTpPercent, setPartialTpPercent] = useState(50);
  const [timeStopMinutes, setTimeStopMinutes] = useState(45);
  const [useBtcGatekeeper, setUseBtcGatekeeper] = useState(true);
  const [useSmartDca, setUseSmartDca] = useState(false);
  const [dcaDipThreshold, setDcaDipThreshold] = useState(1.5);
  const [maxDcaOrders, setMaxDcaOrders] = useState(1);
  const [useOrderBookFilter, setUseOrderBookFilter] = useState(true);
  const [rsiPeriod, setRsiPeriod] = useState(14);
  const [buyThreshold, setBuyThreshold] = useState(30);
  const [sellThreshold, setSellThreshold] = useState(70);
  const [emaFast, setEmaFast] = useState(12);
  const [emaSlow, setEmaSlow] = useState(26);
  const [stopAfterProfit, setStopAfterProfit] = useState(false);
  const [disableConsecutiveLossBrake, setDisableConsecutiveLossBrake] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [optimized, setOptimized] = useState<GeneticChromosome | null>(null);
  const [isAutofilling, setIsAutofilling] = useState(false);
  const [aiUpdated, setAiUpdated] = useState(false);
  const [symbolSelectOpen, setSymbolSelectOpen] = useState(false);
  const [symbolSearch, setSymbolSearch] = useState("");
  const [symbolCategory, setSymbolCategory] = useState<"gainers" | "volume" | "dips" | "all">("gainers");
  const existingSymbols = useMemo(() => {
    return new Set((bots || []).map((b) => b.symbol.trim().toUpperCase()));
  }, [bots]);
  const isDuplicateSymbol = useMemo(() => {
    const clean = symbol.trim().toUpperCase();
    return (bots || []).some((b) => {
      if (botToEdit && b.id === botToEdit.id) return false;
      return b.symbol.trim().toUpperCase() === clean;
    });
  }, [bots, symbol, botToEdit]);
  const cryptoMetaMap = useMemo(() => {
    const map = new Map<string, (typeof CRYPTO_LIST)[0]>();
    for (const c of CRYPTO_LIST) {
      map.set(c.symbol, c);
    }
    return map;
  }, []);
  const allAvailableSymbols = useMemo(() => {
    const tickerList = Object.values(tickers || {});
    if (tickerList.length === 0) {
      return CRYPTO_LIST.map((c) => ({
        symbol: c.symbol,
        name: c.name,
        short: c.short,
        quote: c.quoteAsset || splitSymbolPair(c.symbol).quote,
        price: 0,
        change24h: 0,
        volume: 0,
      }));
    }
    return tickerList.map((t) => {
      const meta = cryptoMetaMap.get(t.symbol);
      const { base, quote } = splitSymbolPair(t.symbol, meta?.quoteAsset);
      const short = meta?.short || base;
      const name = meta?.name || short;
      return {
        symbol: t.symbol,
        name,
        short,
        quote,
        price: t.price,
        change24h: t.priceChangePercent,
        volume: t.quoteVolume,
      };
    });
  }, [tickers, cryptoMetaMap]);
  const filteredCryptoList = useMemo(() => {
    const q = symbolSearch.toLowerCase().trim();
    let list = allAvailableSymbols;
    if (q) {
      list = list.filter(
        (c) =>
          c.symbol.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.short.toLowerCase().includes(q) ||
          c.quote.toLowerCase().includes(q) ||
          `${c.short}/${c.quote}`.toLowerCase().includes(q)
      );
    }
    if (symbolCategory === "gainers") {
      list = [...list].sort((a, b) => b.change24h - a.change24h);
    } else if (symbolCategory === "volume") {
      list = [...list].sort((a, b) => b.volume - a.volume);
    } else if (symbolCategory === "dips") {
      list = [...list].sort((a, b) => a.change24h - b.change24h);
    } else {
      list = [...list].sort((a, b) => b.volume - a.volume);
    }
    return list.slice(0, 80);
  }, [allAvailableSymbols, symbolSearch, symbolCategory]);
  const handleAiAutofill = async () => {
    const parseNum = (val: unknown, fallback: number): number => {
      if (typeof val === "number" && !isNaN(val)) return val;
      if (typeof val === "string") {
        const cleaned = val.replace(/[^0-9.-]/g, "");
        const n = parseFloat(cleaned);
        if (!isNaN(n)) return n;
      }
      return fallback;
    };
    const parseBool = (val: unknown, fallback: boolean): boolean => {
      if (typeof val === "boolean") return val;
      if (typeof val === "string") {
        const s = val.toLowerCase().trim();
        if (s === "true" || s === "1" || s === "sim" || s === "yes") return true;
        if (s === "false" || s === "0" || s === "nao" || s === "não" || s === "no") return false;
      }
      return fallback;
    };
    try {
      setIsAutofilling(true);
      toast({
        title: "🤖 Analisando Mercado com IA...",
        description: `Calculando parâmetros ideais de lucro, filtros e risco para ${symbol.replace("USDT", "")}...`,
      });
      const res = await fetch("/api/ai/bot-autofill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          currentConfig: { name, strategy, takeProfit, stopLoss, allocationAmount, trailingStop, trailingStopDistance },
        }),
      });
      if (!res.ok) throw new Error("Erro na requisição da IA");
      const data = await res.json();
      if (data.success && data.config) {
        const cfg = data.config;
        if (!botToEdit && cfg.name && typeof cfg.name === "string") {
          setName(cfg.name);
        }
        if (cfg.strategy && typeof cfg.strategy === "string") {
          setStrategy(cfg.strategy as BotStrategy);
        }
        const newTp = parseNum(cfg.takeProfit, takeProfit);
        const newSl = parseNum(cfg.stopLoss, stopLoss);
        const newTs = parseBool(cfg.trailingStop, trailingStop);
        const newTsDist = parseNum(cfg.trailingStopDistance, trailingStopDistance);
        const newAlloc = parseNum(cfg.allocationAmount, allocationAmount);
        setTakeProfit(newTp);
        setStopLoss(newSl);
        setTrailingStop(newTs);
        setTrailingStopDistance(newTsDist);
        setAllocationAmount(newAlloc);
        if (cfg.useMarketRegime !== undefined) setUseMarketRegime(parseBool(cfg.useMarketRegime, useMarketRegime));
        if (cfg.useQuantFunnel !== undefined) setUseQuantFunnel(parseBool(cfg.useQuantFunnel, useQuantFunnel));
        if (cfg.useEnsemble !== undefined) setUseEnsemble(parseBool(cfg.useEnsemble, useEnsemble));
        if (cfg.useMultiTimeframe !== undefined) setUseMultiTimeframe(parseBool(cfg.useMultiTimeframe, useMultiTimeframe));
        if (cfg.autoBreakEven !== undefined) setAutoBreakEven(parseBool(cfg.autoBreakEven, autoBreakEven));
        if (cfg.breakEvenTrigger !== undefined) setBreakEvenTrigger(parseNum(cfg.breakEvenTrigger, breakEvenTrigger));
        if (cfg.breakEvenBuffer !== undefined) setBreakEvenBuffer(parseNum(cfg.breakEvenBuffer, breakEvenBuffer));
        if (cfg.buyThreshold !== undefined) setBuyThreshold(parseNum(cfg.buyThreshold, buyThreshold));
        if (cfg.sellThreshold !== undefined) setSellThreshold(parseNum(cfg.sellThreshold, sellThreshold));
        if (cfg.rsiPeriod !== undefined) setRsiPeriod(Math.round(parseNum(cfg.rsiPeriod, rsiPeriod)));
        if (cfg.emaFast !== undefined) setEmaFast(Math.round(parseNum(cfg.emaFast, emaFast)));
        if (cfg.emaSlow !== undefined) setEmaSlow(Math.round(parseNum(cfg.emaSlow, emaSlow)));
        setAiUpdated(true);
        setTimeout(() => setAiUpdated(false), 3500);
        toast({
          title: "✨ Parâmetros Otimizados pela IA!",
          description: `Alvo: +${newTp}% · Stop: -${newSl}% · Trailing: ${newTs ? `${newTsDist}%` : "Off"}. ${cfg.reasoning || ""}`,
        });
      }
    } catch (err: any) {
      toast({
        title: "Falha na Análise IA",
        description: "Não foi possível autopreencher no momento. Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setIsAutofilling(false);
    }
  };
  useEffect(() => {
    if (botToEdit) {
      setName(botToEdit.name);
      setExchange(botToEdit.exchange || selectedExchange || "binance");
      setSymbol(botToEdit.symbol);
      setStrategy(botToEdit.strategy);
      setTakeProfit(botToEdit.takeProfit);
      setStopLoss(botToEdit.stopLoss);
      setTrailingStop(botToEdit.trailingStop);
      setTrailingStopDistance(botToEdit.trailingStopDistance);
      setAllocationAmount(botToEdit.allocationAmount);
      setActive(botToEdit.active);
      setUseMarketRegime(botToEdit.useMarketRegime ?? false);
      setUseQuantFunnel(botToEdit.useQuantFunnel ?? false);
      setUseEnsemble(botToEdit.useEnsemble ?? false);
      setUseMultiTimeframe(botToEdit.useMultiTimeframe ?? true);
      setUseAutoScreener(botToEdit.useAutoScreener ?? (botToEdit.symbol === "AUTO"));
      setAutoBreakEven(botToEdit.autoBreakEven ?? true);
      setBreakEvenTrigger(botToEdit.breakEvenTrigger ?? 0.8);
      setBreakEvenBuffer(botToEdit.breakEvenBuffer ?? 0.25);
      setTrailingTakeProfit(botToEdit.trailingTakeProfit ?? true);
      setTrailingTakeProfitDistance(botToEdit.trailingTakeProfitDistance ?? 0.5);
      setUsePartialTp(botToEdit.usePartialTp ?? true);
      setPartialTpTrigger(botToEdit.partialTpTrigger ?? 1.0);
      setPartialTpPercent(botToEdit.partialTpPercent ?? 50);
      setTimeStopMinutes(botToEdit.timeStopMinutes ?? 60);
      setUseBtcGatekeeper(botToEdit.useBtcGatekeeper ?? true);
      setUseSmartDca(botToEdit.useSmartDca ?? false);
      setDcaDipThreshold(botToEdit.dcaDipThreshold ?? 1.5);
      setMaxDcaOrders(botToEdit.maxDcaOrders ?? 1);
      setUseOrderBookFilter(botToEdit.useOrderBookFilter ?? true);
      setRsiPeriod(botToEdit.rsiPeriod ?? 14);
      setBuyThreshold(botToEdit.buyThreshold ?? 30);
      setSellThreshold(botToEdit.sellThreshold ?? 70);
      setEmaFast(botToEdit.emaFast ?? 12);
      setEmaSlow(botToEdit.emaSlow ?? 26);
      setStopAfterProfit(botToEdit.stopAfterProfit ?? false);
      setDisableConsecutiveLossBrake(botToEdit.disableConsecutiveLossBrake ?? false);
    } else {
      setName("Novo Robô de Lucro");
      setExchange(selectedExchange || "binance");
      setSymbol("SOLUSDT");
      setStrategy("QUANT_ENSEMBLE");
      setTakeProfit(3.0);
      setStopLoss(1.5);
      setTrailingStop(true);
      setTrailingStopDistance(0.6);
      setAllocationAmount(40);
      setActive(false);
      setUseMarketRegime(true);
      setUseQuantFunnel(false);
      setUseEnsemble(false);
      setUseMultiTimeframe(true);
      setUseAutoScreener(false);
      setAutoBreakEven(true);
      setBreakEvenTrigger(0.85);
      setBreakEvenBuffer(0.30);
      setTrailingTakeProfit(true);
      setTrailingTakeProfitDistance(0.5);
      setUsePartialTp(true);
      setPartialTpTrigger(1.0);
      setPartialTpPercent(50);
      setTimeStopMinutes(45);
      setUseBtcGatekeeper(true);
      setUseSmartDca(true);
      setDcaDipThreshold(1.5);
      setMaxDcaOrders(1);
      setUseOrderBookFilter(true);
      setStopAfterProfit(false);
      setDisableConsecutiveLossBrake(false);
      setRsiPeriod(14);
      setBuyThreshold(30);
      setSellThreshold(70);
      setEmaFast(12);
      setEmaSlow(26);
    }
    setOptimized(null);
  }, [botToEdit, open]);
  const handleApplyPreset = (preset: "scalp" | "swing" | "dips" | "screener") => {
    if (preset === "scalp") {
      setTakeProfit(2.2);
      setStopLoss(1.0);
      setTrailingStop(true);
      setTrailingStopDistance(0.4);
      setBreakEvenTrigger(1.2);
      setBreakEvenBuffer(0.25);
      setUsePartialTp(true);
      setPartialTpTrigger(1.0);
      setPartialTpPercent(50);
      setTimeStopMinutes(20);
      setUseBtcGatekeeper(true);
      setUseAutoScreener(false);
      setName(`Scalper ${symbol.replace("USDT", "")}`);
    } else if (preset === "swing") {
      setTakeProfit(5.0);
      setStopLoss(2.5);
      setTrailingStop(true);
      setTrailingStopDistance(1.2);
      setUseAutoScreener(false);
      setName(`Swing ${symbol.replace("USDT", "")} Trend`);
    } else if (preset === "dips") {
      setStrategy("RSI");
      setTakeProfit(3.8);
      setStopLoss(1.8);
      setTrailingStop(true);
      setTrailingStopDistance(0.8);
      setUseAutoScreener(false);
      setName(`Dip Hunter ${symbol.replace("USDT", "")}`);
    } else if (preset === "screener") {
      setSymbol("AUTO");
      setStrategy("QUANT_ENSEMBLE");
      setTakeProfit(2.2);
      setStopLoss(1.6);
      setTrailingStop(true);
      setTrailingStopDistance(0.45);
      setAutoBreakEven(true);
      setBreakEvenTrigger(0.85);
      setBreakEvenBuffer(0.30);
      setUsePartialTp(true);
      setPartialTpTrigger(1.0);
      setPartialTpPercent(50);
      setTimeStopMinutes(45);
      setUseAutoScreener(true);
      setUseMultiTimeframe(true);
      setUseMarketRegime(false);
      setName("Auto-Screener Líderes de Alta");
    }
  };
  const gaMode = strategy === "RSI" ? "RSI" : strategy === "MACD" ? "MACD" : null;
  const handleOptimize = async () => {
    if (!gaMode) return;
    setIsOptimizing(true);
    try {
      const klines = await getSymbolKlines(symbol);
      if (klines.length < 40) {
        toast({
          title: "Dados insuficientes",
          description: `Só há ${klines.length} candles de ${symbol}; o otimizador precisa de pelo menos 40.`,
          variant: "destructive",
        });
        return;
      }
      // Roda fora do clique para a interface atualizar o estado "otimizando" antes do cálculo.
      await new Promise((r) => setTimeout(r, 30));
      const best = runGeneticOptimization(klines, gaMode);
      if ((best.fitness ?? -999) <= -999) {
        toast({
          title: "Sem resultado confiável",
          description: "Nenhuma combinação gerou operações suficientes no histórico recente. Mantive seus parâmetros.",
        });
        return;
      }
      setOptimized(best);
    } finally {
      setIsOptimizing(false);
    }
  };
  const applyOptimized = () => {
    if (!optimized) return;
    if (gaMode === "RSI") {
      setRsiPeriod(optimized.rsiPeriod);
      setBuyThreshold(optimized.rsiBuyThreshold);
      setSellThreshold(optimized.rsiSellThreshold);
    } else {
      setEmaFast(optimized.emaFast);
      setEmaSlow(optimized.emaSlow);
    }
    setOptimized(null);
  };
  const handleSave = () => {
    if (!name.trim()) {
      toast({
        title: "Nome Obrigatório",
        description: "Por favor insira um nome para o robô.",
        variant: "destructive",
      });
      return;
    }
    if (isDuplicateSymbol) {
      toast({
        title: "Robô Duplicado Não Permitido",
        description: `Já existe um robô na sua frota configurado para o par ${symbol}. Para garantir a segurança operacional e evitar conflitos de ordem, cada par só pode ter 1 robô.`,
        variant: "destructive",
      });
      return;
    }
    if (botToEdit) {
      updateBot(botToEdit.id, {
        name,
        exchange: exchange || "binance",
        symbol,
        strategy,
        takeProfit,
        stopLoss,
        trailingStop,
        trailingStopDistance,
        allocationAmount,
        active,
        useMarketRegime,
        useQuantFunnel,
        useEnsemble,
        useMultiTimeframe,
        useAutoScreener: useAutoScreener || symbol === "AUTO",
        autoBreakEven,
        breakEvenTrigger,
        breakEvenBuffer,
        trailingTakeProfit,
        trailingTakeProfitDistance,
        usePartialTp,
        partialTpTrigger,
        partialTpPercent,
        timeStopMinutes,
        useBtcGatekeeper,
        useSmartDca,
        dcaDipThreshold,
        maxDcaOrders,
        useOrderBookFilter,
        rsiPeriod,
        buyThreshold,
        sellThreshold,
        emaFast,
        emaSlow,
        stopAfterProfit,
        disableConsecutiveLossBrake,
      });
      toast({
        title: "Robô Atualizado!",
        description: `As configurações do robô ${name} foram salvas com sucesso.`,
      });
    } else {
      addBot({
        name,
        exchange: exchange || "binance",
        symbol,
        strategy,
        takeProfit,
        stopLoss,
        trailingStop,
        trailingStopDistance,
        allocationAmount,
        active,
        useMarketRegime,
        useQuantFunnel,
        useEnsemble,
        useMultiTimeframe,
        useAutoScreener: useAutoScreener || symbol === "AUTO",
        autoBreakEven,
        breakEvenTrigger,
        breakEvenBuffer,
        trailingTakeProfit,
        trailingTakeProfitDistance,
        usePartialTp,
        partialTpTrigger,
        partialTpPercent,
        timeStopMinutes,
        useBtcGatekeeper,
        useSmartDca,
        dcaDipThreshold,
        maxDcaOrders,
        useOrderBookFilter,
        rsiPeriod,
        buyThreshold,
        sellThreshold,
        emaFast,
        emaSlow,
        stopAfterProfit,
        disableConsecutiveLossBrake,
      });
      toast({
        title: "🎉 Robô Criado com Sucesso!",
        description: `${name} foi adicionado à frota (desligado) e está pronto para ser ativado.`,
      });
    }
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-[720px] max-h-[88dvh] overflow-y-auto p-0 gap-0 flex flex-col overflow-hidden bg-card/95 backdrop-blur-xl border border-border/80 text-foreground">
        <DialogHeader className="px-5 pt-5 pb-3 pr-10 border-b border-border/40 shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Bot className="w-5 h-5 text-crypto-cyan" />
            {botToEdit ? `Editar ${botToEdit.name}` : "Criar Novo Robô de Lucro Simultâneo"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Configure o ativo, estratégia e parâmetros de lucro automatizado para operar em conjunto com os outros robôs.
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 py-4 space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Predefinições & Otimização por IA
            </span>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={isAutofilling}
              onClick={handleAiAutofill}
              className="text-xs h-7 px-3 bg-gradient-to-r from-purple-600 via-indigo-600 to-crypto-cyan text-white font-bold shadow-md hover:opacity-90 transition-all cursor-pointer flex items-center gap-1.5"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isAutofilling ? "animate-spin" : "text-amber-300"}`} />
              {isAutofilling ? "Analisando..." : "Autopreencher com IA"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleApplyPreset("scalp")}
              className="text-xs h-7 px-2.5 border-border/60 hover:border-crypto-cyan/40 hover:bg-secondary/40 cursor-pointer"
            >
              ⚡ Scalper Rápido (+1.8%)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleApplyPreset("dips")}
              className="text-xs h-7 px-2.5 border-border/60 hover:border-crypto-green/40 hover:bg-secondary/40 cursor-pointer"
            >
              🎯 Caçador de Dips (+3.8%)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleApplyPreset("swing")}
              className="text-xs h-7 px-2.5 border-border/60 hover:border-crypto-gold/40 hover:bg-secondary/40 cursor-pointer"
            >
              🚀 Swing Lucro Alto (+5.0%)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleApplyPreset("screener")}
              className="text-xs h-7 px-2.5 border-orange-500/50 text-orange-400 hover:bg-orange-500/10 cursor-pointer font-bold"
            >
              🔥 Auto-Screener de Altas
            </Button>
          </div>
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="bot-name" className="text-xs font-semibold">Nome do Robô</Label>
              <Input
                id="bot-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Bot Alpha BTC"
                className="h-9 text-xs bg-secondary/30"
              />
            </div>
            <div className="space-y-1.5 flex flex-col justify-end">
              <Label className="text-xs font-semibold">Status Inicial</Label>
              <div className="flex items-center gap-2 h-9 px-2 bg-secondary/20 rounded-md border border-border/40">
                <Switch checked={active} onCheckedChange={setActive} />
                <span className="text-xs font-medium">{active ? "Ativo" : "Pausado"}</span>
              </div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Corretora de Execução (Investimento)</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExchange("binance")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer",
                  exchange === "binance"
                    ? "bg-[#3B82F6] text-white border-[#3B82F6] dark:bg-white dark:text-foreground shadow-xs"
                    : "bg-secondary/40 text-muted-foreground border-border/50 hover:text-foreground"
                )}
              >
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span>Binance Spot</span>
              </button>
              <button
                type="button"
                onClick={() => setExchange("okx")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer",
                  exchange === "okx"
                    ? "bg-[#3B82F6] text-white border-[#3B82F6] dark:bg-white dark:text-foreground shadow-xs"
                    : "bg-secondary/40 text-muted-foreground border-border/50 hover:text-foreground"
                )}
              >
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                <span>OKX V5 Unified</span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Par de Moeda (Ativo)</Label>
              <Popover open={symbolSelectOpen} onOpenChange={setSymbolSelectOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className={`w-full h-9 text-xs border-border justify-between px-2.5 font-bold ${
                      symbol === "AUTO" || useAutoScreener
                        ? "bg-orange-500/15 border-orange-500/40 text-orange-400 hover:bg-orange-500/25"
                        : "bg-secondary/30"
                    }`}
                  >
                    <span>{symbol === "AUTO" ? "🔥 AUTO (Screener de Altas)" : formatSymbolPair(symbol)}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0 ml-1" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[320px] sm:w-[350px] p-0 glass border-border/50 bg-[#0d1424]/95 shadow-sm" align="start">
                  <div className="p-2 border-b border-border/30 space-y-1.5">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Buscar entre 500+ pares Binance..."
                        value={symbolSearch}
                        onChange={(e) => setSymbolSearch(e.target.value)}
                        className="h-7 pl-7 text-xs bg-secondary/30 border-border/50"
                        autoFocus
                      />
                    </div>
                    <div className="flex items-center gap-1 justify-between pt-0.5">
                      {[
                        { id: "gainers", label: "🔥 Em Alta" },
                        { id: "volume", label: "📊 Volume" },
                        { id: "dips", label: "📉 Dips" },
                        { id: "all", label: "🌐 Todas (500+)" },
                      ].map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSymbolCategory(cat.id as any)}
                          className={cn(
                            "px-1.5 py-0.5 text-[10px] rounded font-semibold transition-colors flex-1 text-center cursor-pointer",
                            symbolCategory === cat.id
                              ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                              : "text-muted-foreground hover:text-white hover:bg-white/[0.05]"
                          )}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="max-h-[250px] overflow-y-auto cyan-scrollbar p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSymbol("AUTO");
                        setUseAutoScreener(true);
                        setSymbolSelectOpen(false);
                        setSymbolSearch("");
                      }}
                      className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-orange-500/20 flex items-center justify-between transition-colors border border-orange-500/30 mb-1 ${
                        symbol === "AUTO" ? "bg-orange-500/20 text-orange-400 font-bold" : "text-orange-400"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="font-bold">🔥 AUTO</span>
                        <span className="text-muted-foreground text-[10px] truncate">Auto-Screener de Altas</span>
                      </div>
                      <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 border-orange-500/40 text-orange-300">
                        Top 500+ Dinâmico
                      </Badge>
                    </button>
                    {filteredCryptoList.map((c) => {
                      const isUsed = existingSymbols.has(c.symbol.toUpperCase()) && (!botToEdit || botToEdit.symbol.toUpperCase() !== c.symbol.toUpperCase());
                      return (
                        <button
                          type="button"
                          key={c.symbol}
                          onClick={() => {
                            setSymbol(c.symbol);
                            setSymbolSelectOpen(false);
                            setSymbolSearch("");
                          }}
                          className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-secondary/40 flex items-center justify-between transition-colors ${
                            c.symbol === symbol ? "bg-crypto-cyan/15 text-crypto-cyan font-bold" : ""
                          }`}
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            <span className="font-bold">{c.short}/{c.quote}</span>
                            <span className="text-muted-foreground text-[10px] truncate">
                              {c.name !== c.short ? `(${c.name})` : ""}
                            </span>
                            {isUsed && (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 border-amber-500/40 text-amber-300 font-normal">
                                Na Frota
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                            {c.price > 0 && (
                              <span className="text-muted-foreground font-medium">
                                ${formatPrice(c.price)}
                              </span>
                            )}
                            <span
                              className={cn(
                                "text-[10px] font-bold px-1 rounded",
                                c.change24h >= 0
                                  ? "text-emerald-400 bg-emerald-500/10"
                                  : "text-red-400 bg-red-500/10"
                              )}
                            >
                              {c.change24h >= 0 ? "+" : ""}
                              {c.change24h.toFixed(1)}%
                            </span>
                          </div>
                        </button>
                      );
                    })}
                    {filteredCryptoList.length === 0 && (
                      <div className="p-3 text-center text-xs text-muted-foreground">
                        Nenhuma moeda encontrada
                      </div>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
              {isDuplicateSymbol && (
                <div className="flex items-center gap-2 p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[11px] mt-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  <span>
                    Já existe um robô na frota para <strong>{symbol}</strong>. Não é permitido criar robôs repetidos para o mesmo par.
                  </span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-alloc" className="text-xs font-semibold">Alocação por Operação (USDT)</Label>
              <div className="relative">
                <DollarSign className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  id="bot-alloc"
                  type="number"
                  min="10"
                  step="10"
                  value={allocationAmount}
                  onChange={(e) => setAllocationAmount(Math.max(10, parseFloat(e.target.value) || 10))}
                  className="h-9 pl-8 text-xs bg-secondary/30 font-semibold"
                />
              </div>
            </div>
          </div>
          <BotDialogRulesSection {...{ strategy, setStrategy, rsiPeriod, setRsiPeriod, buyThreshold, setBuyThreshold, emaFast, setEmaFast, emaSlow, setEmaSlow, takeProfit, setTakeProfit, stopLoss, setStopLoss, trailingStopDistance, setTrailingStopDistance, breakEvenTrigger, setBreakEvenTrigger, partialTpTrigger, setPartialTpTrigger, partialTpPercent, setPartialTpPercent, disableConsecutiveLossBrake, setDisableConsecutiveLossBrake, timeStopMinutes, setTimeStopMinutes, stopAfterProfit, setStopAfterProfit, useSmartDca, setUseSmartDca, dcaDipThreshold, setDcaDipThreshold, usePartialTp, setUsePartialTp, useBtcGatekeeper, setUseBtcGatekeeper, trailingStop, setTrailingStop, autoBreakEven, setAutoBreakEven, breakEvenBuffer, setBreakEvenBuffer, aiUpdated, trailingTakeProfit, setTrailingTakeProfit, trailingTakeProfitDistance, setTrailingTakeProfitDistance, useMarketRegime, setUseMarketRegime, useQuantFunnel, setUseQuantFunnel, useMultiTimeframe, setUseMultiTimeframe, useAutoScreener, setUseAutoScreener, useOrderBookFilter, setUseOrderBookFilter, useEnsemble, setUseEnsemble, isOptimizing, optimized, gaMode, applyOptimized, sellThreshold, setSellThreshold, symbol, handleOptimize }} />
        </div>
        </div>
        <DialogFooter className="px-5 py-3 gap-2 border-t border-border/40 shrink-0 flex items-center justify-between sm:justify-between flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isAutofilling}
            onClick={handleAiAutofill}
            className={`text-xs h-9 px-3.5 border-crypto-cyan/50 text-crypto-cyan bg-crypto-cyan/10 hover:bg-crypto-cyan/20 font-bold shadow-sm transition-all cursor-pointer flex items-center gap-1.5 ${
              aiUpdated ? "ring-2 ring-crypto-cyan bg-crypto-cyan/20" : ""
            }`}
          >
            <Sparkles className={`w-3.5 h-3.5 ${isAutofilling ? "animate-spin" : "text-amber-300"}`} />
            {isAutofilling ? "Analisando..." : "Autopreencher com IA"}
          </Button>
          <div className="flex items-center gap-2 ml-auto">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="text-xs h-9 cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={isDuplicateSymbol}
              className={cn(
                "text-xs h-9 font-semibold shadow-md transition-all",
                isDuplicateSymbol
                  ? "bg-secondary/40 text-muted-foreground border border-border/40 cursor-not-allowed opacity-60"
                  : "bg-gradient-to-r from-crypto-cyan to-blue-600 text-white cursor-pointer hover:opacity-95"
              )}
            >
              {isDuplicateSymbol ? "Par Já Existe na Frota" : (botToEdit ? "Salvar Alterações" : "Criar Robô")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
