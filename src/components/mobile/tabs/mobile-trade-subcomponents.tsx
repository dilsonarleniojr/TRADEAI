"use client";

import React, { useState, useEffect, useMemo, memo, useCallback } from "react";
import { type KlineData, type TickerData } from "@/lib/store";

import { MOBILE_PAIRS, computeMobileIndicators, formatMonoPrice } from "../mobile-helpers";
import { TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

export const CHART_INTERVALS = ["1m", "5m", "15m", "1h", "4h"] as const;
export type OrderAlgoType = "MARKET" | "LIMIT" | "TWAP" | "VWAP";

export interface PairHeaderProps {
  symbol: string;
  ticker?: TickerData;
  selectedExchange: "binance" | "okx";
  onSelectSymbol: (sym: string) => void;
  onSelectExchange: (ex: "binance" | "okx") => void;
}

export const PairHeaderCard = memo(function PairHeaderCard({
  symbol,
  ticker,
  selectedExchange,
  onSelectSymbol,
  onSelectExchange,
}: PairHeaderProps) {
  const price = ticker?.price ?? 0;
  const pct = ticker?.priceChangePercent ?? 0;
  const isUp = pct >= 0;

  return (
    <div className="rounded-xl bg-[#111827] border border-white/10 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <select
            aria-label="Selecionar par"
            value={MOBILE_PAIRS.includes(symbol as any) ? symbol : "BTCUSDT"}
            onChange={(e) => onSelectSymbol(e.target.value)}
            className="bg-[#090D16] border border-white/10 rounded-lg px-2.5 py-1.5 text-sm font-bold text-white font-mono focus:outline-none focus:border-[#6366F1]"
          >
            {MOBILE_PAIRS.map((p) => (
              <option key={p} value={p} className="bg-[#111827] text-white">
                {p.replace("USDT", "/USDT")}
              </option>
            ))}
          </select>

          <div className="inline-flex p-0.5 rounded-lg bg-[#090D16] border border-white/10 text-[10px] font-semibold">
            {(["binance", "okx"] as const).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => onSelectExchange(ex)}
                className={cn(
                  "px-2 py-1 rounded-md transition-colors cursor-pointer uppercase",
                  selectedExchange === ex
                    ? ex === "okx"
                      ? "bg-[#6366F1] text-white"
                      : "bg-amber-500 text-black"
                    : "text-slate-400 hover:text-white"
                )}
              >
                {ex === "okx" ? "OKX" : "Binance"}
              </button>
            ))}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className="text-base font-bold text-white font-mono tabular-nums leading-none">
            ${formatMonoPrice(price)}
          </div>
          <div
            className={cn(
              "text-[11px] font-mono tabular-nums font-semibold mt-0.5 inline-flex items-center gap-0.5",
              isUp ? "text-[#10B981]" : "text-[#F43F5E]"
            )}
          >
            {isUp ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
            {isUp ? "+" : ""}
            {pct.toFixed(2)}%
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-white/10 text-[10px]">
        <div>
          <span className="text-slate-400 block">Máxima 24h</span>
          <span className="text-slate-200 font-mono tabular-nums font-semibold">
            ${formatMonoPrice(ticker?.high ?? 0)}
          </span>
        </div>
        <div>
          <span className="text-slate-400 block">Mínima 24h</span>
          <span className="text-slate-200 font-mono tabular-nums font-semibold">
            ${formatMonoPrice(ticker?.low ?? 0)}
          </span>
        </div>
        <div className="text-right">
          <span className="text-slate-400 block">Vol 24h (USDT)</span>
          <span className="text-slate-200 font-mono tabular-nums font-semibold">
            ${((ticker?.quoteVolume ?? 0) / 1e6).toFixed(1)}M
          </span>
        </div>
      </div>
    </div>
  );
});

export interface VerticalChartProps {
  klines: KlineData[];
  currentPrice: number;
  interval: string;
  onIntervalChange: (iv: string) => void;
  botEntryPrice?: number | null;
  aiAction?: "BUY" | "SELL" | "HOLD" | null;
}

export const MobileVerticalChart = memo(function MobileVerticalChart({
  klines,
  currentPrice,
  interval,
  onIntervalChange,
  botEntryPrice,
  aiAction,
}: VerticalChartProps) {
  const [showEma, setShowEma] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showBotSignals, setShowBotSignals] = useState(true);

  const visibleCandles = useMemo(() => klines.slice(-46), [klines]);
  const indicators = useMemo(() => computeMobileIndicators(klines), [klines]);

  const offset = Math.max(0, klines.length - visibleCandles.length);
  const visibleEma9 = useMemo(() => indicators.ema9Series.slice(offset), [indicators.ema9Series, offset]);
  const visibleEma21 = useMemo(() => indicators.ema21Series.slice(offset), [indicators.ema21Series, offset]);
  const visibleVwap = useMemo(() => indicators.vwapSeries.slice(offset), [indicators.vwapSeries, offset]);

  const { minP, maxP } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of visibleCandles) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    if (showBotSignals && botEntryPrice && botEntryPrice > 0) {
      if (botEntryPrice < lo) lo = botEntryPrice;
      if (botEntryPrice > hi) hi = botEntryPrice;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
      const ref = currentPrice || 100;
      return { minP: ref * 0.99, maxP: ref * 1.01 };
    }
    const pad = (hi - lo) * 0.08;
    return { minP: lo - pad, maxP: hi + pad };
  }, [visibleCandles, showBotSignals, botEntryPrice, currentPrice]);

  const svgW = 360;
  const svgH = 175;
  const plotW = 308;
  const padTop = 10;
  const plotH = svgH - 22;

  const toY = (p: number) => {
    const span = maxP - minP || 1;
    return padTop + ((maxP - p) / span) * plotH;
  };

  const buildPolyline = (series: number[]) => {
    if (series.length < 2 || visibleCandles.length < 2) return "";
    const step = plotW / visibleCandles.length;
    return series
      .map((val, i) => `${(i * step + step * 0.5).toFixed(1)},${toY(val).toFixed(1)}`)
      .join(" ");
  };

  const stepW = visibleCandles.length > 0 ? plotW / visibleCandles.length : 8;
  const candleW = Math.max(2.5, stepW * 0.62);

  return (
    <div className="rounded-xl bg-[#111827] border border-white/10 p-2.5 flex flex-col justify-between h-[38vh] min-h-[220px] max-h-[300px]">
      {/* Controles superiores: Intervalo + Toggles de Overlays */}
      <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-white/10">
        <div className="flex items-center gap-1">
          {CHART_INTERVALS.map((iv) => (
            <button
              key={iv}
              type="button"
              onClick={() => onIntervalChange(iv)}
              className={cn(
                "px-2 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer transition-colors",
                interval === iv ? "bg-[#6366F1] text-white" : "text-slate-400 hover:text-white bg-[#090D16]"
              )}
            >
              {iv}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowEma((v) => !v)}
            className={cn(
              "px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer",
              showEma
                ? "border-[#6366F1]/50 bg-[#6366F1]/15 text-[#A5B4FC]"
                : "border-white/10 text-slate-500"
            )}
          >
            EMA
          </button>
          <button
            type="button"
            onClick={() => setShowVwap((v) => !v)}
            className={cn(
              "px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer",
              showVwap
                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-300"
                : "border-white/10 text-slate-500"
            )}
          >
            VWAP
          </button>
          <button
            type="button"
            onClick={() => setShowBotSignals((v) => !v)}
            className={cn(
              "px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer",
              showBotSignals
                ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                : "border-white/10 text-slate-500"
            )}
          >
            Bot
          </button>
        </div>
      </div>

      {/* Canvas/SVG de Candles Verticais */}
      <div className="flex-1 w-full relative overflow-hidden pt-1">
        {visibleCandles.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400 font-mono">
            Carregando velas ({interval})...
          </div>
        ) : (
          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-full">
            {[0.2, 0.5, 0.8].map((ratio) => {
              const y = padTop + plotH * ratio;
              const labelPrice = maxP - (maxP - minP) * ratio;
              return (
                <g key={ratio}>
                  <line x1={0} y1={y} x2={plotW} y2={y} stroke="rgba(255,255,255,0.06)" strokeDasharray="2 2" />
                  <text x={plotW + 4} y={y + 3} fill="#64748B" fontSize="8" fontFamily="monospace">
                    {formatMonoPrice(labelPrice)}
                  </text>
                </g>
              );
            })}

            {visibleCandles.map((c, idx) => {
              const cx = idx * stepW + stepW * 0.5;
              const isGreen = c.close >= c.open;
              const color = isGreen ? "#10B981" : "#F43F5E";
              const yHigh = toY(c.high);
              const yLow = toY(c.low);
              const yOpen = toY(c.open);
              const yClose = toY(c.close);
              const bodyTop = Math.min(yOpen, yClose);
              const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
              return (
                <g key={c.time ?? idx}>
                  <line x1={cx} y1={yHigh} x2={cx} y2={yLow} stroke={color} strokeWidth={1} />
                  <rect
                    x={cx - candleW / 2}
                    y={bodyTop}
                    width={candleW}
                    height={bodyHeight}
                    fill={color}
                    rx={0.5}
                  />
                </g>
              );
            })}

            {showEma && visibleEma9.length > 1 && (
              <polyline fill="none" stroke="#6366F1" strokeWidth="1.25" points={buildPolyline(visibleEma9)} />
            )}
            {showEma && visibleEma21.length > 1 && (
              <polyline fill="none" stroke="#F59E0B" strokeWidth="1.2" points={buildPolyline(visibleEma21)} />
            )}
            {showVwap && visibleVwap.length > 1 && (
              <polyline
                fill="none"
                stroke="#06B6D4"
                strokeWidth="1.15"
                strokeDasharray="3 2"
                points={buildPolyline(visibleVwap)}
              />
            )}

            {showBotSignals && botEntryPrice && botEntryPrice > 0 && (
              <g>
                <line
                  x1={0}
                  y1={toY(botEntryPrice)}
                  x2={plotW}
                  y2={toY(botEntryPrice)}
                  stroke="#10B981"
                  strokeWidth="1"
                  strokeDasharray="4 2"
                />
                <text x={4} y={Math.max(10, toY(botEntryPrice) - 3)} fill="#10B981" fontSize="8" fontFamily="monospace">
                  ENTRADA BOT ${formatMonoPrice(botEntryPrice)}
                </text>
              </g>
            )}

            {currentPrice > 0 && (
              <g>
                <line
                  x1={0}
                  y1={toY(currentPrice)}
                  x2={plotW}
                  y2={toY(currentPrice)}
                  stroke="rgba(255,255,255,0.4)"
                  strokeDasharray="2 2"
                />
                <rect x={plotW + 1} y={toY(currentPrice) - 6} width={50} height={12} rx={2} fill="#6366F1" />
                <text x={plotW + 4} y={toY(currentPrice) + 3} fill="#FFFFFF" fontSize="7.5" fontFamily="monospace">
                  {formatMonoPrice(currentPrice)}
                </text>
              </g>
            )}
          </svg>
        )}

        {showBotSignals && aiAction && aiAction !== "HOLD" && (
          <span
            className={cn(
              "absolute top-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono",
              aiAction === "BUY" ? "bg-[#10B981]/20 text-[#10B981]" : "bg-[#F43F5E]/20 text-[#F43F5E]"
            )}
          >
            SINAL IA: {aiAction}
          </span>
        )}
      </div>

      {/* Rodapé compacto de leitura rápida */}
      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400 pt-1">
        <span>RSI14: {indicators.rsi14.toFixed(1)}</span>
        <span className="text-[#A5B4FC]">EMA9: {formatMonoPrice(indicators.ema9)}</span>
        <span className="text-amber-300">EMA21: {formatMonoPrice(indicators.ema21)}</span>
      </div>
    </div>
  );
});

export const OrderBookRow = memo(function OrderBookRow({
  price,
  volume,
  maxVol,
  side,
  onPickPrice,
}: {
  price: number;
  volume: number;
  maxVol: number;
  side: "bid" | "ask";
  onPickPrice: (p: number) => void;
}) {
  const pct = maxVol > 0 ? Math.min(100, (volume / maxVol) * 100) : 0;
  return (
    <button
      type="button"
      onClick={() => onPickPrice(price)}
      className="relative w-full flex items-center justify-between px-2 py-0.5 text-[11px] font-mono tabular-nums overflow-hidden rounded hover:bg-white/5 cursor-pointer"
    >
      <div
        className={cn(
          "absolute inset-y-0 right-0 opacity-20",
          side === "bid" ? "bg-[#10B981]" : "bg-[#F43F5E]"
        )}
        style={{ width: `${pct}%` }}
      />
      <span className={cn("relative z-10 font-semibold", side === "bid" ? "text-[#10B981]" : "text-[#F43F5E]")}>
        {formatMonoPrice(price)}
      </span>
      <span className="relative z-10 text-slate-300">{volume.toFixed(volume >= 1 ? 3 : 5)}</span>
    </button>
  );
});

