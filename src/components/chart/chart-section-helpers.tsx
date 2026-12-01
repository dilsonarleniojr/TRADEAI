"use client";
'use client';

import { useMemo } from 'react';
import { useCryptoStore, type SpoofingChartMarker } from '@/lib/store';

export const EMPTY_SPOOFING_MARKERS: SpoofingChartMarker[] = [];
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { motion, AnimatePresence } from 'framer-motion';
import { MousePointer2, TrendingUp, Minus, Trash2, Search, ChevronDown, Zap, Activity } from 'lucide-react';
import { ALL_SYMBOLS } from '@/lib/crypto-meta';
import { cn } from '@/lib/utils';
import type { DrawingTool, Drawing } from './candlestick-chart';

export const INTERVALS = [
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
  { value: '1d', label: '1D' },
  { value: '1w', label: '1W' },
  { value: '1M', label: '1M' },
];

// RSI calculation for the badge
export function calculateRSI(closes: number[], period = 14): number[] {
  if (closes.length < period + 1) return [];
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    gains.push(change > 0 ? change : 0);
    losses.push(change < 0 ? -change : 0);
  }
  const rsi: number[] = [];
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i <= gains.length; i++) {
    if (i > period) {
      avgGain = (avgGain * (period - 1) + gains[i - 1]) / period;
      avgLoss = (avgLoss * (period - 1) + losses[i - 1]) / period;
    }
    if (avgLoss === 0) rsi.push(100);
    else {
      const rs = avgGain / avgLoss;
      rsi.push(100 - 100 / (1 + rs));
    }
  }
  return rsi;
}

export function SymbolDropdownRow({
  sym,
  isSelected,
  onSelect,
}: {
  sym: string;
  isSelected: boolean;
  onSelect: (sym: string) => void;
}) {
  const price = useCryptoStore((s) => s.tickers[sym]?.price);

  return (
    <button
      onClick={() => onSelect(sym)}
      className={cn(
        "w-full text-left px-2 py-1.5 text-xs rounded hover:bg-secondary/40 flex items-center justify-between transition-colors",
        isSelected && "bg-crypto-cyan/15 text-crypto-cyan font-bold"
      )}
    >
      <span>{(sym || '').replace('USDT', '/USDT')}</span>
      {price !== undefined && (
        <span className="text-[10px] font-mono text-muted-foreground">
          ${price < 1 ? price.toFixed(4) : price.toFixed(2)}
        </span>
      )}
    </button>
  );
}

export function SymbolDropdownList({
  selectedSymbol,
  onSelect,
  symbolSearch,
}: {
  selectedSymbol: string;
  onSelect: (sym: string) => void;
  symbolSearch: string;
}) {
  const tickerCount = useCryptoStore((s) => Object.keys(s.tickers).length);
  const filteredSymbols = useMemo(() => {
    void tickerCount;
    const query = symbolSearch.toLowerCase().trim();
    if (!query) {
      const snapshotTickers = useCryptoStore.getState().tickers;
      return [...ALL_SYMBOLS]
        .sort((a, b) => (snapshotTickers[b]?.quoteVolume || 0) - (snapshotTickers[a]?.quoteVolume || 0))
        .slice(0, 50);
    }
    return ALL_SYMBOLS.filter((s) => s.toLowerCase().includes(query)).slice(0, 60);
  }, [symbolSearch, tickerCount]);

  return (
    <div className="max-h-[220px] overflow-y-auto cyan-scrollbar p-1">
      {filteredSymbols.map((sym) => (
        <SymbolDropdownRow
          key={sym}
          sym={sym}
          isSelected={sym === selectedSymbol}
          onSelect={onSelect}
        />
      ))}
      {filteredSymbols.length === 0 && (
        <div className="p-3 text-center text-xs text-muted-foreground">
          Nenhuma moeda encontrada
        </div>
      )}
    </div>
  );
}

