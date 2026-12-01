"use client";

import { formatPrice } from "@/lib/format";

import { Sparkles, TrendingUp, TrendingDown, Flame, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ExitAction, TradeEntry } from "@/lib/ai-entries";

export const MAX_PAIRS = 6;
export const RISK_PER_TRADE = 0.01; // 1% do patrimônio por operação
export const MAX_POSITION_SHARE = 0.25; // nenhuma operação passa de 25% do patrimônio

export type EntryFilter = "destaques" | "gainers" | "dips" | "volatilidade" | "favoritos";

export const FILTER_TABS: { id: EntryFilter; label: string; icon: any }[] = [
  { id: "destaques", label: "Destaques IA", icon: Sparkles },
  { id: "gainers", label: "Maiores Altas", icon: TrendingUp },
  { id: "dips", label: "Sobrevenda / Dips", icon: TrendingDown },
  { id: "volatilidade", label: "Volatilidade", icon: Flame },
  { id: "favoritos", label: "Blue Chips & Fav", icon: Zap },
];

export const SIDE_STYLE: Record<TradeEntry["side"], string> = {
  BUY: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  SELL: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  WAIT: "bg-amber-500/15 text-amber-400 border-amber-500/30",
};
export const SIDE_LABEL: Record<TradeEntry["side"], string> = { BUY: "▲ COMPRA", SELL: "▼ VENDA", WAIT: "● AGUARDAR" };
export const SOURCE_LABEL: Record<TradeEntry["source"], string> = {
  "ia+regras": "IA Quant + Indicadores",
  ia: "IA Neural",
  regras: "Motor Algorítmico",
};

export const EXIT_STYLE: Record<ExitAction, string> = {
  MANTER: "bg-crypto-cyan/15 text-crypto-cyan border-crypto-cyan/30",
  PARCIAL: "bg-crypto-gold/15 text-crypto-gold border-crypto-gold/30",
  SAIR: "bg-crypto-red/15 text-crypto-red border-crypto-red/30",
};
export const EXIT_LABEL: Record<ExitAction, string> = { MANTER: "● MANTER", PARCIAL: "◐ REALIZAR PARCIAL", SAIR: "▼ SAIR" };

export function pct(from: number, to: number) {
  const v = ((to - from) / from) * 100;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;
}

export function Level({ label, value, tone, hint }: { label: string; value: number; tone?: "red" | "green"; hint?: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("font-mono font-semibold", tone === "red" && "text-crypto-red", tone === "green" && "text-crypto-green")}>
        ${formatPrice(value)}
        {hint && <span className="font-normal text-muted-foreground"> ({hint})</span>}
      </dd>
    </div>
  );
}

