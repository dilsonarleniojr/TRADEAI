"use client";

import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useCryptoStore } from "@/lib/store";
import { useToast } from "@/hooks/use-toast";
import { FastCloseBadge } from "@/components/bot/fast-close-badge";
import { isTradableBinanceSpotSymbol } from "@/lib/binance-spot-sync";
import {
  Sparkles,
  TrendingUp,
  TrendingDown,
  ArrowUpRight,
  ShieldAlert,
  Target,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  Bot,
  Zap,
  Radio,
  Layers,
  Cpu,
  Info,
  AlertTriangle,
  Clock,
  ShieldCheck,
} from "lucide-react";

import { TradeIdeaCard } from "./trade-idea-card";
interface TradeIdea {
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
  fundamentalReason: string;
  timeframe: string;
  horizon?: "RAPIDO" | "MEDIO_LONGO";
  horizonLabel?: string;
  holdingPeriod?: string;
  strategyType?: string;
  correlationBeta?: number;
  correlationLabel?: string;
  sector?: string;
  isDecorrelated?: boolean;
  sources?: {
    exchange?: string;
    pricing?: string;
    indicators?: string;
    aiModel?: string;
  };
}

const normalizeSym = (s: string) => {
  const u = (s || "").toUpperCase().trim();
  return u.endsWith("USDT") ? u : `${u}USDT`;
};

export function TradeIdeasTab() {
  const [category, setCategory] = useState<string>("all");
  const [horizon, setHorizon] = useState<string>("all");
  const [hideActiveBots, setHideActiveBots] = useState<boolean>(false);
  const [decorrelateRisk, setDecorrelateRisk] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [ideas, setIdeas] = useState<TradeIdea[]>([]);
  const [copiedSymbol, setCopiedSymbol] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const setSelectedSymbol = useCryptoStore((state) => state.setSelectedSymbol);
  const setActiveSection = useCryptoStore((state) => state.setActiveSection);
  const setTradePrefill = useCryptoStore((state) => state.setTradePrefill);
  const bots = useCryptoStore((state) => state.bots);
  const addBot = useCryptoStore((state) => state.addBot);
  const updateBot = useCryptoStore((state) => state.updateBot);
  const setSelectedBotId = useCryptoStore((state) => state.setSelectedBotId);
  const addBotLog = useCryptoStore((state) => state.addBotLog);
  const tickers = useCryptoStore((state) => state.tickers);

  const { toast } = useToast();

  // Lista normalizada de símbolos com robôs ativos sob custódia
  const activeBotSymbols = useMemo(() => {
    return Array.from(new Set(bots.filter((b) => b.active).map((b) => normalizeSym(b.symbol))));
  }, [bots]);

  const fetchIdeas = async (cat = category, hor = horizon, hide = hideActiveBots, decorr = decorrelateRisk) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const excludeList = hide ? activeBotSymbols : [];
      const res = await fetch("/api/ai/trade-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: "trade_ideas",
          params: {
            category: cat,
            horizon: hor,
            excludeSymbols: excludeList,
            decorrelateRisk: decorr,
            nonce: Date.now(),
          },
        }),
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data) && json.data.length > 0) {
        setIdeas(json.data);
      } else {
        setErrorMsg(json.error || "Nenhum setup gerado no momento.");
      }
    } catch (e: any) {
      console.error("Erro ao buscar ideias de trade:", e);
      setErrorMsg("Erro de conexão ao comunicar com o servidor.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchIdeas(category, horizon, hideActiveBots, decorrelateRisk);
  }, [category, horizon]);

  const handleToggleHideActiveBots = (checked: boolean) => {
    setHideActiveBots(checked);
    // Dispara nova varredura com IA excluindo os ativos sob custódia
    fetchIdeas(category, horizon, checked, decorrelateRisk);
  };

  const handleToggleDecorrelateRisk = (checked: boolean) => {
    setDecorrelateRisk(checked);
    // Dispara nova varredura aplicando a trava cross-asset
    fetchIdeas(category, horizon, hideActiveBots, checked);
  };

  const copySetup = (idea: TradeIdea) => {
    const isFast = idea.horizon === "RAPIDO";
    const horizonDesc = idea.horizonLabel || (isFast ? "Aplicação Rápida (Day / Scalp)" : "Médio/Longo Prazo (Swing Trade)");
    const text = `🎯 [TradeAI Setup - ${idea.symbol}]
Perfil: ${horizonDesc} (${idea.timeframe})
Estratégia: ${idea.strategyType || (isFast ? "Scalp / Rompimento" : "Swing Estrutural")} | Duração: ${idea.holdingPeriod || "Intraday"}
Tipo: ${idea.type}
Entrada: $${idea.entryPrice}
Alvo 1: $${idea.tp1}
Alvo 2: $${idea.tp2}
Stop Loss: $${idea.stopLoss}
Risco/Retorno: ${idea.riskReward}:1 | Probabilidade: ${idea.winProbability}%
Técnico: ${idea.technicalReason}
Fontes: Binance Spot Live API, Floor Trader Pivots, RSI 14, TradeAI Quant Engine`;
    navigator.clipboard.writeText(text);
    setCopiedSymbol(idea.symbol);
    setTimeout(() => setCopiedSymbol(null), 2000);
  };

  // Redireciona para o próximo passo (Boleta de Trading) com todos os campos pré-preenchidos
  const handleExecuteSetup = (idea: TradeIdea) => {
    const side = idea.type === "LONG" ? "BUY" : "SELL";
    const isFast = idea.horizon === "RAPIDO";
    const horizonTag = isFast ? "⚡ Rápida (Day/Scalp)" : "🏛️ Médio/Longo Prazo";

    // Governança Institucional de Margem e Alavancagem proporcional ao horizonte
    const marginMode = isFast ? "ISOLATED" : "SPOT";
    const suggestedLeverage = isFast ? 2 : 1;
    const timeStopHours = isFast ? 4 : 0;
    const timeStopEnabled = isFast;
    const riskAllocationPercent = isFast ? 3.5 : 5.0;
    const maxRiskPerTradePercent = isFast ? 1.2 : 3.5;

    setTradePrefill({
      symbol: idea.symbol,
      side,
      entryPrice: idea.entryPrice,
      stopLoss: idea.stopLoss,
      takeProfit: idea.tp1,
      tp1: idea.tp1,
      tp2: idea.tp2,
      riskReward: idea.riskReward,
      winProbability: idea.winProbability,
      source: `Estúdio Quant (${isFast ? 'Day Trade' : 'Swing'} - ${idea.type})`,
      reason: `[${horizonTag} | ${idea.timeframe} - ${idea.strategyType || 'Quant'}] ${idea.technicalReason}`,
      timestamp: Date.now(),
      horizon: isFast ? "RAPIDO" : "MEDIO_LONGO",
      horizonLabel: isFast ? "Aplicação Rápida (Day/Scalp)" : "Médio/Longo Prazo (Spot/Swing)",
      marginMode,
      suggestedLeverage,
      timeStopHours,
      timeStopEnabled,
      riskAllocationPercent,
      maxRiskPerTradePercent,
    });

    setSelectedSymbol(idea.symbol);
    setActiveSection("chart");

    toast({
      title: `🎯 Boleta Pronta: ${side === "BUY" ? "COMPRA" : "VENDA"} de ${idea.symbol}`,
      description: isFast
        ? `${horizonTag}: Entrada $${idea.entryPrice} | SL Curto: $${idea.stopLoss} (~1.2%) | Margem Isolada ${suggestedLeverage}x | Time-Stop: 4h`
        : `${horizonTag}: Entrada $${idea.entryPrice} | SL: $${idea.stopLoss} | Estritamente Spot 1x (Proteção Anti-Wicking)`,
    });
  };

  const handleOpenChart = (symbol: string) => {
    setSelectedSymbol(symbol);
    setActiveSection("chart");
  };

  // Cria e ativa o robô autônomo com os parâmetros quantitativos do setup
  const handleCreateBot = (idea: TradeIdea) => {
    const cleanSym = idea.symbol.toUpperCase();
    const baseSym = cleanSym.replace(/USDT$|BUSD$|USDC$/, "");
    const curPrice = (idea.entryPrice && idea.entryPrice > 0)
      ? idea.entryPrice
      : (tickers[cleanSym]?.price || 1);

    // Stop Loss percentual calibrado pelo preço sugerido (respeitando guardrail institucional <= 2.0%)
    let slPct = idea.stopLoss > 0 && curPrice > 0
      ? Math.abs(Number((((curPrice - idea.stopLoss) / curPrice) * 100).toFixed(2)))
      : (idea.horizon === "RAPIDO" ? 1.4 : 1.8);
    slPct = Math.max(0.8, Math.min(2.0, slPct));

    // Take Profit percentual calibrado pelo alvo 1
    let tpPct = idea.tp1 > 0 && curPrice > 0
      ? Math.abs(Number((((idea.tp1 - curPrice) / curPrice) * 100).toFixed(2)))
      : (idea.horizon === "RAPIDO" ? 2.5 : 6.0);
    if (tpPct < slPct * 1.5) {
      tpPct = Number((slPct * 2.0).toFixed(2));
    }

    const isFast = idea.horizon === "RAPIDO";
    const strategy = isFast ? "QUANT_ENSEMBLE" : "AI";
    const botName = isFast
      ? `Bot Scalp — ${baseSym} (${idea.timeframe})`
      : `Bot Swing — ${baseSym} (${idea.timeframe})`;

    const trailPct = Math.max(0.6, Number((slPct * 0.5).toFixed(2)));
    const beTrigger = Math.max(1.0, Number((tpPct * 0.4).toFixed(2)));
    const timeStopMins = isFast ? 240 : 1440; // 4 horas para scalp vs 24h para swing

    const existingBot = bots.find((b) => b.symbol === cleanSym);
    let targetBotId = "";

    const botConfigData = {
      name: botName,
      symbol: cleanSym,
      strategy,
      active: true,
      takeProfit: tpPct,
      stopLoss: slPct,
      trailingStop: true,
      trailingStopDistance: trailPct,
      allocationAmount: isFast ? 25 : 50,
      maxDailyTrades: isFast ? 20 : 5,
      buyThreshold: 30,
      sellThreshold: 70,
      rsiPeriod: 14,
      emaFast: 9,
      emaSlow: 21,
      autoBreakEven: true,
      breakEvenTrigger: beTrigger,
      breakEvenBuffer: 0.3,
      usePartialTp: true,
      partialTpTrigger: tpPct,
      partialTpPercent: 50,
      trailingTakeProfit: true,
      trailingTakeProfitDistance: trailPct,
      timeStopMinutes: timeStopMins,
      signalConfidenceThreshold: Math.min(95, Math.max(50, Math.round(idea.winProbability || 65))),
      autoTradeSignals: true,
      useMarketRegime: true,
      useMultiTimeframe: true,
      useEnsemble: isFast,
      algorithmVersion: "v2.6.0-quant-studio",
    };

    if (existingBot) {
      targetBotId = existingBot.id;
      updateBot(existingBot.id, {
        ...botConfigData,
        status: existingBot.position ? "in_position" : "scanning",
        stats: {
          ...existingBot.stats,
          lastAction: `Configurado via Estúdio Quant (${idea.type}): Alvo +${tpPct}%, Stop -${slPct}%`,
          lastActionTime: new Date().toISOString(),
        },
      });
    } else {
      targetBotId = addBot({
        ...botConfigData,
        status: "scanning",
      });
    }

    const corrDetails = idea.correlationBeta !== undefined ? ` | Pearson r=${idea.correlationBeta} (${idea.sector || 'Geral'})` : '';
    addBotLog({
      botId: targetBotId,
      botName,
      type: "info",
      message: `Robô ${baseSym} criado e ativado via Estúdio Quant: Entrada $${curPrice} | Alvo 1 $${idea.tp1} (+${tpPct}%) | Stop $${idea.stopLoss} (-${slPct}%) | Time-Stop: ${timeStopMins / 60}h${corrDetails}`,
    });

    setSelectedBotId(targetBotId);
    setSelectedSymbol(cleanSym);
    setActiveSection("bot");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    toast({
      title: `🤖 Robô ${baseSym} Criado e Ativado!`,
      description: `Estratégia ${strategy} em execução: Alvo +${tpPct}% ($${idea.tp1}) | Stop -${slPct}% ($${idea.stopLoss}) | Time-Stop: ${timeStopMins / 60}h`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Category & Horizon Filters */}
      <div className="space-y-3 bg-card/60 backdrop-blur-md p-4 rounded-xl border border-border/40 shadow-sm">
        {/* Row 1: Horizon Selector (Aplicações Rápidas vs Médio/Longo Prazo) */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-border/30">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-cyan-400" />
              Horizonte Operacional:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {[
              { id: "all", label: "Todos os Prazos", icon: Sparkles, color: "default" },
              { id: "fast", label: "⚡ Aplicações Rápidas (Day / Scalp)", icon: Zap, color: "amber" },
              { id: "long", label: "🏛️ Médio / Longo Prazo (Swing & Position)", icon: Layers, color: "cyan" },
            ].map((h) => {
              const active = horizon === h.id;
              return (
                <Button
                  key={h.id}
                  variant={active ? "default" : "outline"}
                  size="sm"
                  onClick={() => setHorizon(h.id)}
                  className={`text-xs h-8 px-3 font-semibold transition-all ${
                    active
                      ? h.color === "amber"
                        ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md shadow-amber-500/20"
                        : h.color === "cyan"
                        ? "bg-cyan-600 hover:bg-cyan-500 text-white shadow-md shadow-cyan-600/20"
                        : "bg-slate-200 text-slate-900 dark:bg-slate-100 dark:text-slate-900"
                      : "text-muted-foreground hover:text-foreground border-border/60"
                  }`}
                >
                  <h.icon className={`w-3.5 h-3.5 mr-1.5 ${active && h.color === "amber" ? "text-slate-950" : "text-cyan-400"}`} />
                  {h.label}
                </Button>
              );
            })}
          </div>
        </div>

        {/* Row 2: Asset Categories & Refresh */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-1">
          <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {[
              { id: "all", label: "🌟 Todas (Diversificado)" },
              { id: "gainers", label: "🚀 Top Momentum / Altas" },
              { id: "reversal", label: "🔄 Reversão / Repique" },
              { id: "depin", label: "🌐 DePIN" },
              { id: "rwa", label: "🏛️ RWA Institucional" },
              { id: "ai", label: "🧠 IA & Dados" },
              { id: "defi", label: "🏦 DeFi" },
              { id: "layer1", label: "🏛️ Layer 1s" },
              { id: "memes", label: "🔥 Memes" },
              { id: "volatility", label: "⚡ Volatilidade" },
            ].map((cat) => (
              <Button
                key={cat.id}
                variant={category === cat.id ? "default" : "outline"}
                size="sm"
                onClick={() => setCategory(cat.id)}
                className={`text-xs h-7 px-2.5 transition-all ${
                  category === cat.id
                    ? "bg-cyan-600 hover:bg-cyan-500 text-white font-medium shadow-sm shadow-cyan-600/30"
                    : "text-muted-foreground hover:text-foreground border-border/40 hover:border-cyan-500/40"
                }`}
              >
                {cat.label}
              </Button>
            ))}
          </div>

          <Button
            onClick={() => fetchIdeas(category, horizon, hideActiveBots, decorrelateRisk)}
            disabled={loading}
            variant="outline"
            size="sm"
            className="border-cyan-500/40 text-cyan-400 hover:bg-cyan-950/40 text-xs h-8 font-medium shadow-sm shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-2 ${loading ? "animate-spin" : ""}`} />
            {loading ? "Rotacionando Setups..." : "Gerar Novos Setups"}
          </Button>
        </div>

        {/* Row 3: Filtros Institucionais de Não-Canibalização & Trava de Correlação Cruzada (Beta r < 0.85) */}
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pt-3 border-t border-border/30">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-6 w-full lg:w-auto">
            {/* Filtro 1: Não-Canibalização */}
            <label
              htmlFor="hide-active-bots-checkbox"
              className="flex items-center gap-2.5 cursor-pointer select-none group"
            >
              <Checkbox
                id="hide-active-bots-checkbox"
                checked={hideActiveBots}
                onCheckedChange={(checked) => handleToggleHideActiveBots(!!checked)}
                className="border-slate-500 data-[state=checked]:bg-emerald-500 data-[state=checked]:border-emerald-500"
              />
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-foreground group-hover:text-emerald-400 transition-colors">
                  Ocultar pares com robôs ativos
                </span>
                <Badge
                  variant="outline"
                  className={`text-[10px] h-5 px-1.5 font-mono transition-colors ${
                    hideActiveBots
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                      : "border-border/60 text-muted-foreground"
                  }`}
                >
                  <Bot className="w-3 h-3 mr-1" />
                  {activeBotSymbols.length} sob custódia
                </Badge>
              </div>
            </label>

            {/* Filtro 2: Trava de Correlação Cruzada de Risco (Beta Cross-Asset r < 0.85) */}
            <label
              htmlFor="decorrelate-risk-checkbox"
              className="flex items-center gap-2.5 cursor-pointer select-none group"
            >
              <Checkbox
                id="decorrelate-risk-checkbox"
                checked={decorrelateRisk}
                onCheckedChange={(checked) => handleToggleDecorrelateRisk(!!checked)}
                className="border-slate-500 data-[state=checked]:bg-cyan-500 data-[state=checked]:border-cyan-500"
              />
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-foreground group-hover:text-cyan-400 transition-colors">
                  Descorrelacionar Carteira (Beta Cross-Asset r &lt; 0.85)
                </span>
                <Badge
                  variant="outline"
                  className={`text-[10px] h-5 px-1.5 font-mono transition-colors ${
                    decorrelateRisk
                      ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-400"
                      : "border-border/60 text-muted-foreground"
                  }`}
                >
                  <ShieldAlert className="w-3 h-3 mr-1" />
                  DePIN & RWA
                </Badge>
              </div>
            </label>
          </div>

          <div className="text-[11px] font-medium flex items-center gap-1.5 shrink-0">
            {decorrelateRisk ? (
              <span className="text-cyan-400 flex items-center gap-1.5 animate-fadeIn">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                Trava Cross-Asset Ativa (prioriza DePIN/RWA e desacoplamento r &lt; 0.85)
              </span>
            ) : hideActiveBots ? (
              <span className="text-emerald-400 flex items-center gap-1.5 animate-fadeIn">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                100% oportunidades inexploradas (anti-canibalização ativo)
              </span>
            ) : (
              <span className="text-muted-foreground/80 flex items-center gap-1">
                <Info className="w-3 h-3" />
                Trava de risco: protege a carteira contra concentração de risco correlacionada a BTC/ETH
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Grid of Setups */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-96 rounded-xl bg-card/40 border border-border/40 animate-pulse p-6 space-y-4"
            >
              <div className="h-6 bg-muted/40 rounded w-1/2"></div>
              <div className="h-10 bg-muted/30 rounded"></div>
              <div className="h-24 bg-muted/20 rounded"></div>
              <div className="h-10 bg-muted/30 rounded"></div>
            </div>
          ))}
        </div>
      ) : (() => {
        const validSpotIdeas = ideas.filter((idea) =>
          isTradableBinanceSpotSymbol(normalizeSym(idea.symbol), tickers[normalizeSym(idea.symbol)])
        );
        const displayedIdeas = hideActiveBots
          ? validSpotIdeas.filter((idea) => !activeBotSymbols.includes(normalizeSym(idea.symbol)))
          : validSpotIdeas;

        if (ideas.length > 0 && displayedIdeas.length === 0 && hideActiveBots) {
          return (
            <Card className="border-emerald-500/30 bg-emerald-950/10 backdrop-blur-md p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/20">
                <Bot className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-lg text-foreground">
                  Todos os setups gerados já estão sob custódia de robôs ativos!
                </h3>
                <p className="text-sm text-muted-foreground max-w-md mx-auto mt-1">
                  O filtro de anti-canibalização ocultou os pares em operação ({activeBotSymbols.join(", ")}). Clique abaixo para forçar a IA a buscar novas oportunidades inéditas.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  onClick={() => fetchIdeas(category, horizon, true)}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs h-9"
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-2" />
                  Forçar Nova Varredura Inédita
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleToggleHideActiveBots(false)}
                  className="border-border text-muted-foreground hover:text-foreground text-xs h-9"
                >
                  Exibir Todos os Pares
                </Button>
              </div>
            </Card>
          );
        }

        if (displayedIdeas.length === 0) {
          return (
            <Card className="border-border/60 bg-card/40 backdrop-blur-md p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-cyan-500/10 text-cyan-400 flex items-center justify-center mx-auto border border-cyan-500/20">
                <Sparkles className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="font-bold text-lg text-foreground">
                  {errorMsg ? "Falha ao Carregar Oportunidades" : "Nenhuma Oportunidade Identificada"}
                </h3>
                <p className="text-sm text-muted-foreground max-w-md mx-auto mt-1">
                  {errorMsg ||
                    "O scanner quantitativo não encontrou operações que atendam aos critérios de Relação Risco-Retorno >= 2.0:1 no filtro selecionado."}
                </p>
              </div>
              <Button
                onClick={() => fetchIdeas(category, horizon, hideActiveBots)}
                className="bg-cyan-600 hover:bg-cyan-500 text-white font-medium mx-auto"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                Escanear Novamente com IA & Quants
              </Button>
            </Card>
          );
        }

        return (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedIdeas.map((idea, index) => (
              <TradeIdeaCard
                key={`${idea.symbol}-${index}`}
                idea={idea}
                index={index}
                bots={bots}
                tickers={tickers}
                onCreateBot={handleCreateBot}
                onOpenChart={handleOpenChart}
                onExecuteSetup={handleExecuteSetup}
                onCopySetup={copySetup}
                copiedSymbol={copiedSymbol}
              />
            ))}
        </div>
      );
    })()}
    </div>
  );
}
export default TradeIdeasTab;
