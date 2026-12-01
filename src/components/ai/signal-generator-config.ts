import type { AgentTelemetryData } from "@/lib/store";
"use client";
'use client';

import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

interface SignalResult {
  action: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  reasoning: string;
  stopLoss: number;
  takeProfit: number;
  // Campos estritos HFT
  signal: 'BUY' | 'SELL' | 'HOLD';
  confidence_score: number;
  risk_reward_ratio: number;
  key_driver: string;
  risk_warning: string;
  vetoed?: boolean;
  veto_reason?: string;
  flow_context?: {
    vwap?: number;
    vwap_distance_percent?: number;
    order_flow_imbalance?: number;
    funding_rate_percent?: number;
    liquidity_controller?: string;
  };
  agent_error?: boolean;
  error_reason?: string;
  agent_telemetry?: AgentTelemetryData;
}

export const ACTION_CONFIG = {
  BUY: {
    icon: TrendingUp,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/15',
    border: 'border-emerald-500/30',
    badge: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
    label: 'COMPRA (BUY)',
    barColor: 'bg-emerald-500',
  },
  SELL: {
    icon: TrendingDown,
    color: 'text-rose-400',
    bg: 'bg-rose-500/15',
    border: 'border-rose-500/30',
    badge: 'bg-rose-500/20 text-rose-400 border-rose-500/30',
    label: 'VENDA (SELL)',
    barColor: 'bg-rose-500',
  },
  HOLD: {
    icon: Minus,
    color: 'text-zinc-400',
    bg: 'bg-zinc-500/15',
    border: 'border-zinc-500/30',
    badge: 'bg-zinc-500/20 text-zinc-300 border-zinc-500/30',
    label: 'NEUTRO (HOLD)',
    barColor: 'bg-zinc-500',
  },
};

export const PRIORITY_SYMBOLS = [
  "BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT",
  "XRPUSDT", "ADAUSDT", "DOGEUSDT", "AVAXUSDT",
  "DOTUSDT", "LINKUSDT", "POLUSDT", "ATOMUSDT",
];

export const TOP_SYMBOLS = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "AVAXUSDT", "ADAUSDT",
  "DOTUSDT", "ATOMUSDT", "NEARUSDT", "ALGOUSDT", "SUIUSDT", "APTUSDT",
  "SEIUSDT", "TIAUSDT", "INJUSDT",
  "POLUSDT", "ARBUSDT", "OPUSDT", "MANTAUSDT", "STRKUSDT",
  "LINKUSDT", "UNIUSDT", "AAVEUSDT", "ENAUSDT", "COMPUSDT",
  "CRVUSDT", "SNXUSDT", "LDOUSDT", "DYDXUSDT", "PENDLEUSDT",
  "DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "FLOKIUSDT", "BONKUSDT", "WIFUSDT",
  "FETUSDT", "RENDERUSDT", "IOUSDT", "TAOUSDT",
  "IMXUSDT", "GALAUSDT", "RONINUSDT", "AXSUSDT",
  "FILUSDT", "ARUSDT", "ETHFIUSDT",
  "XRPUSDT", "LTCUSDT", "TRXUSDT", "XLMUSDT",
  "MOVRUSDT", "JUPUSDT", "ZROUSDT", "PUMPUSDT", "BERAUSDT",
  "PHAUSDT", "NIGHTUSDT", "INITUSDT", "OGUSDT", "QNTUSDT",
];

export function getEstimateSeconds(symbol: string, uptime: number): number {
  if (PRIORITY_SYMBOLS.includes(symbol)) {
    return 0;
  }
  const idx = TOP_SYMBOLS.indexOf(symbol);
  if (idx === -1) return 10;
  
  const targetBatch = Math.floor(idx / 8);
  const totalBatches = Math.ceil(TOP_SYMBOLS.length / 8);
  
  const t = uptime - 5;
  if (t < 0) {
    return Math.max(1, Math.ceil(5 + targetBatch * 10 - uptime));
  }
  
  const currentCycle = Math.floor(t / 10);
  const currentBatchIndex = currentCycle % totalBatches;
  
  let cyclesAway = (targetBatch - currentBatchIndex + totalBatches) % totalBatches;
  if (cyclesAway === 0) {
    return Math.max(1, Math.ceil(10 - (t % 10)));
  }
  
  return Math.max(1, Math.ceil(cyclesAway * 10 - (t % 10)));
}

