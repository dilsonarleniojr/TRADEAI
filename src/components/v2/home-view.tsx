"use client";

import React, { useState, useMemo, useEffect } from "react";
import { useCryptoStore } from "@/lib/store";
import { formatCurrency, formatPercent, formatPrice, formatVolume } from "@/lib/format";
import { useUnifiedPortfolioMetrics } from "@/hooks/use-unified-portfolio-metrics";
import {
  AppBadge,
  AppButton,
  AppInput,
  AppTable,
  AppTableHeaderRow,
  AppTableRow,
  StatusIndicator,
  type SystemStatusType,
} from "./atoms";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowUpRight,
  ArrowDownRight,
  Brain,
  Calendar,
  ExternalLink,
  Newspaper,
  Plus,
  Search,
  Sparkles,
  Star,
} from "lucide-react";
import { AlertsWatchlistHub } from "@/components/dashboard/alerts-watchlist-hub";

interface NewsItem {
  id: string;
  title: string;
  source: string;
  timeAgo?: string;
  category: string;
  url?: string;
}

const ECONOMIC_EVENTS = [
  { date: "Qua · 15:00", event: "Decisão de Juros FOMC (Fed)", impact: "Alto" as const, asset: "BTC / DXY" },
  { date: "Qui · 09:30", event: "Pedidos de Seguro-Desemprego (EUA)", impact: "Médio" as const, asset: "BTC / S&P" },
  { date: "Sex · 05:00", event: "Vencimento Semanal de Opções Deribit", impact: "Alto" as const, asset: "BTC / ETH" },
  { date: "Ter · 09:30", event: "Índice de Preços ao Consumidor (CPI EUA)", impact: "Alto" as const, asset: "Macro / USDT" },
];

export function HomeView() {
  const {
    portfolio,
    bots,
    toggleBotActive,
    setActiveSection,
    setSelectedSymbol,
    tickers,
    watchlist,
    toggleWatchlist,
    tradingMode,
    selectedExchange,
    connectionStatus,
    setTradePrefill,
  } = useCryptoStore(
    useShallow((s) => ({
      portfolio: s.portfolio,
      bots: s.bots,
      toggleBotActive: s.toggleBotActive,
      setActiveSection: s.setActiveSection,
      setSelectedSymbol: s.setSelectedSymbol,
      tickers: s.tickers,
      watchlist: s.watchlist,
      toggleWatchlist: s.toggleWatchlist,
      tradingMode: s.tradingMode,
      selectedExchange: s.selectedExchange,
      connectionStatus: s.connectionStatus,
      setTradePrefill: s.setTradePrefill,
    }))
  );

  const metrics = useUnifiedPortfolioMetrics();
  const totalBalance = metrics.totalBalance;
  const inCash = metrics.cashBalance;
  const invested = metrics.allocatedBalance;
  const pnlUsd = metrics.netPnl;
  const pnlPct = metrics.netPnlPercent;
  const isGain = pnlUsd >= 0;
  const exposurePct = totalBalance > 0 ? Math.min(100, Math.max(0, (invested / totalBalance) * 100)) : 0;
  const activeBotsCount = bots.filter((b) => b.active).length;

  const [positionsTab, setPositionsTab] = useState<"positions" | "bots">("positions");
  const [watchlistQuery, setWatchlistQuery] = useState("");
  const [news, setNews] = useState<NewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/news?limit=4")
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (active && res?.success && Array.isArray(res.data)) {
          setNews(res.data.slice(0, 4));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setNewsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const positions = useMemo(() => portfolio?.positions ?? [], [portfolio]);

  const watchlistTickers = useMemo(() => {
    const q = watchlistQuery.trim().toUpperCase();
    return watchlist
      .map((sym) => tickers[sym])
      .filter(Boolean)
      .filter((t) => (!q ? true : t.symbol.includes(q)))
      .sort((a, b) => b.quoteVolume - a.quoteVolume)
      .slice(0, 8);
  }, [watchlist, tickers, watchlistQuery]);

  const aiInsights = useMemo(() => {
    const list = Object.values(tickers).filter((t) => t.quoteVolume > 0);
    const sorted = [...list].sort((a, b) => Math.abs(b.priceChangePercent) - Math.abs(a.priceChangePercent));
    return sorted.slice(0, 3).map((t) => ({
      symbol: t.symbol,
      price: t.price,
      change: t.priceChangePercent,
      bias: t.priceChangePercent >= 0 ? "Continuação de Alta" : "Monitorar Reversão",
      isPositive: t.priceChangePercent >= 0,
    }));
  }, [tickers]);

  const openSymbolChart = (symbol: string) => {
    setSelectedSymbol(symbol);
    setActiveSection("chart");
  };

  const quickClosePosition = (symbol: string) => {
    setTradePrefill({
      symbol,
      side: "SELL",
      reason: "Fechamento rápido via Trading Desk",
    });
    setSelectedSymbol(symbol);
    setActiveSection("chart");
  };

  const deskStatus: SystemStatusType =
    connectionStatus === "connected"
      ? "online"
      : connectionStatus === "connecting"
        ? "syncing"
        : connectionStatus === "disconnected"
          ? "offline"
          : "waiting";

  return (
    <div className="space-y-4">
      {/* Cabeçalho compacto da Trading Desk */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[24px] font-semibold leading-none tracking-tight text-foreground">
            Dashboard
          </h1>
          <StatusIndicator status={deskStatus} />
          <span className="text-xs text-muted-foreground hidden sm:inline">
            {selectedExchange === "okx" ? "OKX Unified" : "Binance Spot"} ·{" "}
            {tradingMode === "live" ? "Real" : "Simulado"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <AppButton variant="secondary" size="sm" onClick={() => setActiveSection("ai")}>
            <Brain className="w-3.5 h-3.5" />
            <span>Consultar IA</span>
          </AppButton>
          <AppButton variant="primary" size="sm" onClick={() => setActiveSection("chart")}>
            <Plus className="w-3.5 h-3.5" />
            <span>Operar agora</span>
          </AppButton>
        </div>
      </div>

      {/* LINHA 1: Faixa densa de KPIs sem bordas extras (Saldo Total | PnL | Exposição) */}
      <section
        aria-label="Indicadores principais"
        className="bg-card rounded-[12px] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border/50"
      >
        {/* KPI 1: Saldo Total */}
        <div className="p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Saldo Total
            </span>
            <AppBadge variant={tradingMode === "live" ? "negative" : "neutral"}>
              {tradingMode === "live" ? "Real" : "Simulado"}
            </AppBadge>
          </div>
          <div className="text-[22px] font-semibold tracking-tight text-foreground tabular-nums">
            {formatCurrency(totalBalance)}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Caixa: <strong className="text-foreground tabular-nums">{formatCurrency(inCash)}</strong></span>
            <span>Alocado: <strong className="text-foreground tabular-nums">{formatCurrency(invested)}</strong></span>
          </div>
        </div>

        {/* KPI 2: PnL */}
        <div className="p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              PnL Líquido
            </span>
            <AppBadge variant={isGain ? "positive" : "negative"}>
              <span className="inline-flex items-center gap-1">
                {isGain ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                {isGain ? "+" : ""}
                {formatPercent(pnlPct)}
              </span>
            </AppBadge>
          </div>
          <div
            className={cn(
              "text-[22px] font-semibold tracking-tight tabular-nums",
              isGain ? "text-[#22C55E]" : "text-[#EF4444]"
            )}
          >
            {isGain ? "+" : ""}
            {formatCurrency(pnlUsd)}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Ordens: <strong className="text-foreground tabular-nums">{metrics.totalOrders}</strong></span>
            <span>
              Win Rate:{" "}
              <strong className="text-foreground tabular-nums">
                {metrics.winRate !== null ? `${metrics.winRate.toFixed(0)}%` : "—"}
              </strong>
            </span>
          </div>
        </div>

        {/* KPI 3: Exposição ao Risco */}
        <div className="p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Exposição ao Risco
            </span>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {activeBotsCount}/{bots.length} robôs
            </span>
          </div>
          <div className="text-[22px] font-semibold tracking-tight text-foreground tabular-nums">
            {exposurePct.toFixed(1)}%
          </div>
          <div className="space-y-1">
            <div className="w-full h-1.5 bg-secondary rounded-[6px] overflow-hidden">
              <div
                className={cn(
                  "h-full rounded-[6px] transition-all duration-150",
                  exposurePct > 70 ? "bg-[#F59E0B]" : "bg-[#3B82F6]"
                )}
                style={{ width: `${exposurePct.toFixed(1)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{positions.length} posições</span>
              <span>{(100 - exposurePct).toFixed(1)}% livre</span>
            </div>
          </div>
        </div>
      </section>

      {/* LINHA 2: Posições Abertas (1 Surface -> Tabela 44px) */}
      <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h3 className="text-[18px] font-semibold text-foreground">Posições Abertas</h3>
            <div className="inline-flex p-0.5 bg-secondary rounded-[8px] border border-border text-xs">
              <button
                type="button"
                onClick={() => setPositionsTab("positions")}
                className={cn(
                  "px-3 py-1 rounded-[6px] font-medium transition-colors duration-150 cursor-pointer",
                  positionsTab === "positions"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Carteira ({positions.length})
              </button>
              <button
                type="button"
                onClick={() => setPositionsTab("bots")}
                className={cn(
                  "px-3 py-1 rounded-[6px] font-medium transition-colors duration-150 cursor-pointer",
                  positionsTab === "bots"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Robôs ({activeBotsCount})
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveSection(positionsTab === "bots" ? "bot" : "history")}
            className="text-xs font-medium text-[#3B82F6] hover:underline cursor-pointer"
          >
            {positionsTab === "bots" ? "Gerenciar robôs →" : "Ver carteira completa →"}
          </button>
        </div>

        {positionsTab === "positions" ? (
          positions.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-medium text-foreground">Nenhuma posição aberta</p>
              <p className="text-xs text-muted-foreground">
                Abra uma operação no Smart Trading ou ative um robô automatizado.
              </p>
              <div>
                <AppButton variant="primary" size="sm" onClick={() => setActiveSection("chart")}>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Abrir posição</span>
                </AppButton>
              </div>
            </div>
          ) : (
            <AppTable>
              <thead>
                <AppTableHeaderRow>
                  <th className="px-6">Ativo</th>
                  <th className="px-4 text-right">Quantidade</th>
                  <th className="px-4 text-right">Entrada</th>
                  <th className="px-4 text-right">Valor</th>
                  <th className="px-4 text-right">PnL</th>
                  <th className="px-6 text-right">Ação</th>
                </AppTableHeaderRow>
              </thead>
              <tbody>
                {positions.map((pos) => {
                  const sym = pos.symbol.endsWith("USDT") || pos.symbol.endsWith("BRL") ? pos.symbol : `${pos.symbol}USDT`;
                  const uPnl = pos.unrealizedPnl ?? 0;
                  const uGain = uPnl >= 0;
                  return (
                    <AppTableRow key={pos.symbol}>
                      <td className="px-6 font-semibold text-foreground">{pos.symbol}</td>
                      <td className="px-4 text-right text-muted-foreground">
                        {Number(pos.quantity ?? 0).toFixed(4)}
                      </td>
                      <td className="px-4 text-right text-muted-foreground">
                        {pos.avgPrice ? formatPrice(pos.avgPrice) : "—"}
                      </td>
                      <td className="px-4 text-right font-medium text-foreground">
                        {formatCurrency(pos.marketValue ?? 0)}
                      </td>
                      <td
                        className={cn(
                          "px-4 text-right font-medium",
                          uGain ? "text-[#22C55E]" : "text-[#EF4444]"
                        )}
                      >
                        {uGain ? "+" : ""}
                        {formatCurrency(uPnl)}
                      </td>
                      <td className="px-6 text-right">
                        <div className="inline-flex items-center gap-2">
                          <AppButton variant="secondary" size="sm" onClick={() => openSymbolChart(sym)}>
                            Operar
                          </AppButton>
                          <AppButton variant="danger" size="sm" onClick={() => quickClosePosition(sym)}>
                            Fechar
                          </AppButton>
                        </div>
                      </td>
                    </AppTableRow>
                  );
                })}
              </tbody>
            </AppTable>
          )
        ) : (
          <div className="divide-y divide-border">
            {bots.slice(0, 5).map((bot) => (
              <div
                key={bot.id}
                className="h-[44px] px-6 flex items-center justify-between gap-3 hover:bg-secondary/40 transition-colors duration-150"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0",
                      bot.active ? "bg-[#22C55E]" : "bg-muted-foreground/40"
                    )}
                  />
                  <span className="text-sm font-medium text-foreground truncate">{bot.name}</span>
                  <span className="text-xs text-muted-foreground hidden sm:inline">
                    {bot.symbol} · {bot.strategy}
                  </span>
                </div>
                <AppButton
                  variant={bot.active ? "success" : "secondary"}
                  size="sm"
                  onClick={() => toggleBotActive(bot.id)}
                >
                  {bot.active ? "Ativo" : "Pausado"}
                </AppButton>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* LINHA 3: Watchlist (1 Surface -> Tabela 44px) */}
      <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Star className="w-4 h-4 text-[#F59E0B]" />
            <h3 className="text-[18px] font-semibold text-foreground">Watchlist</h3>
            <span className="text-xs text-muted-foreground tabular-nums">({watchlistTickers.length})</span>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <AppInput
              type="text"
              value={watchlistQuery}
              onChange={(e) => setWatchlistQuery(e.target.value)}
              placeholder="Filtrar par..."
              aria-label="Filtrar watchlist"
              className="pl-9"
            />
          </div>
        </div>

        {watchlistTickers.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            Nenhum ativo encontrado na watchlist.
          </div>
        ) : (
          <AppTable>
            <thead>
              <AppTableHeaderRow>
                <th className="px-6">Par</th>
                <th className="px-4 text-right">Preço</th>
                <th className="px-4 text-right">24h</th>
                <th className="px-4 text-right hidden sm:table-cell">Volume 24h</th>
                <th className="px-6 text-right">Ação</th>
              </AppTableHeaderRow>
            </thead>
            <tbody>
              {watchlistTickers.map((t) => {
                const pos = t.priceChangePercent >= 0;
                return (
                  <AppTableRow key={t.symbol} onClick={() => openSymbolChart(t.symbol)}>
                    <td className="px-6 font-semibold text-foreground">{t.symbol}</td>
                    <td className="px-4 text-right font-medium text-foreground">
                      {formatPrice(t.price)}
                    </td>
                    <td className="px-4 text-right">
                      <AppBadge variant={pos ? "positive" : "negative"}>
                        {pos ? "+" : ""}
                        {formatPercent(t.priceChangePercent)}
                      </AppBadge>
                    </td>
                    <td className="px-4 text-right text-muted-foreground hidden sm:table-cell">
                      {formatVolume(t.quoteVolume)}
                    </td>
                    <td className="px-6 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-2">
                        <AppButton variant="primary" size="sm" onClick={() => openSymbolChart(t.symbol)}>
                          Trade
                        </AppButton>
                        <button
                          type="button"
                          onClick={() => toggleWatchlist(t.symbol)}
                          title="Remover da watchlist"
                          className="p-1.5 rounded-[8px] text-[#F59E0B] hover:bg-secondary transition-colors duration-150 cursor-pointer"
                        >
                          <Star className="w-4 h-4 fill-current" />
                        </button>
                      </div>
                    </td>
                  </AppTableRow>
                );
              })}
            </tbody>
          </AppTable>
        )}
      </section>

      {/* LINHA 4: Insights IA (1 Surface, sem nesting de cards) */}
      <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#3B82F6]" />
            <h3 className="text-[18px] font-semibold text-foreground">Insights IA</h3>
          </div>
          <div className="flex items-center gap-2">
            <AppButton variant="secondary" size="sm" onClick={() => setActiveSection("trade-hub")}>
              Estúdio Quant
            </AppButton>
            <AppButton variant="primary" size="sm" onClick={() => setActiveSection("ai")}>
              Escanear mercado
            </AppButton>
          </div>
        </div>

        {aiInsights.length === 0 ? (
          <p className="px-6 py-6 text-xs text-muted-foreground">
            Aguardando ticks em tempo real para calcular destaques de momentum.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {aiInsights.map((item) => (
              <button
                key={item.symbol}
                type="button"
                onClick={() => openSymbolChart(item.symbol)}
                className="w-full h-[44px] px-6 flex items-center justify-between gap-4 text-left hover:bg-secondary/40 transition-colors duration-150 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-sm font-semibold text-foreground">{item.symbol}</span>
                  <span className="text-xs text-muted-foreground truncate">{item.bias}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span className="text-sm font-medium text-foreground">{formatPrice(item.price)}</span>
                  <AppBadge variant={item.isPositive ? "positive" : "negative"}>
                    {item.isPositive ? "+" : ""}
                    {formatPercent(item.change)}
                  </AppBadge>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* LINHA 5: Notícias + Calendário Econômico (2 Surfaces lado a lado, sem nesting) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Notícias */}
        <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-border flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-[18px] font-semibold text-foreground">Notícias</h3>
          </div>

          {newsLoading ? (
            <div className="p-6 space-y-3">
              <div className="h-8 rounded-[8px] bg-secondary animate-pulse" />
              <div className="h-8 rounded-[8px] bg-secondary animate-pulse" />
            </div>
          ) : news.length === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">Nenhuma notícia recente disponível.</p>
          ) : (
            <div className="divide-y divide-border">
              {news.map((item) => (
                <a
                  key={item.id}
                  href={item.url || "#"}
                  target={item.url ? "_blank" : undefined}
                  rel={item.url ? "noopener noreferrer" : undefined}
                  className="px-6 py-3 flex items-start justify-between gap-3 hover:bg-secondary/40 transition-colors duration-150"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                      <AppBadge variant="neutral">{item.category}</AppBadge>
                      <span className="truncate">{item.source}</span>
                      {item.timeAgo && <span>· {item.timeAgo}</span>}
                    </div>
                    <p className="text-sm font-medium text-foreground line-clamp-1">{item.title}</p>
                  </div>
                  {item.url && <ExternalLink className="w-4 h-4 text-muted-foreground shrink-0 mt-1" />}
                </a>
              ))}
            </div>
          )}
        </section>

        {/* Calendário Econômico */}
        <section className="bg-card border border-border rounded-[12px] shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-muted-foreground" />
              <h3 className="text-[18px] font-semibold text-foreground">Calendário Econômico</h3>
            </div>
            <span className="text-xs text-muted-foreground">Macro & Cripto</span>
          </div>

          <div className="divide-y divide-border">
            {ECONOMIC_EVENTS.map((ev) => (
              <div
                key={ev.event}
                className="h-[44px] px-6 flex items-center justify-between gap-3 text-xs hover:bg-secondary/40 transition-colors duration-150"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono text-muted-foreground w-24 shrink-0">{ev.date}</span>
                  <span className="text-sm font-medium text-foreground truncate">{ev.event}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-muted-foreground hidden sm:inline">{ev.asset}</span>
                  <AppBadge variant={ev.impact === "Alto" ? "negative" : "warning"}>
                    {ev.impact}
                  </AppBadge>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* LINHA 6: Alertas de Preço & Watchlist Persistida (Binance USDT / OKX USDC) */}
      <AlertsWatchlistHub />
    </div>
  );
}
