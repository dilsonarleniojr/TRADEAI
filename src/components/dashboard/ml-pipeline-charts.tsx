"use client";

import { useState, useCallback, useMemo } from "react";
import { useCryptoStore } from "@/lib/store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Brain,
  Play,
  Loader2,
  TrendingUp,
  TrendingDown,
  Minus,
  BarChart3,
  Target,
  Activity,
  Zap,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  Layers,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  LineChart,
  PieChart,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  PieChart as RechartsPie,
  Pie,
  Legend,
} from "recharts";
import {
  runMLPipeline,
  extractFeatures,
  normalizeFeatures,
  DEFAULT_CONFIG,
  type TrainingConfig,
  type MLPipelineResult,
  type KlinePoint,
} from "@/lib/ml/engine";
import { useShallow } from "zustand/react/shallow";


export const FEATURE_LABELS: Record<string, string> = {
  rsi: "RSI (14)",
  ema9: "EMA 9",
  ema21: "EMA 21",
  macdLine: "MACD",
  macdSignal: "Sinal MACD",
  macdHistogram: "Histograma MACD",
  volumeChange: "Variação Volume",
  priceChange: "Variação Preço",
  hlRange: "Range H-L",
  closePosition: "Posição Close",
  emaSpread: "Spread EMA",
};

export const ALL_FEATURES = Object.keys(FEATURE_LABELS);

export interface KlineRaw {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}


export function MLFeatureImportanceChart({
  featureImportanceData,
  activeModelTab,
}: {
  featureImportanceData: Array<{ name: string; value: number }>;
  activeModelTab: "logistic" | "dt" | "rf";
}) {
  if (featureImportanceData.length === 0) return null;
  return (
                <div className="bg-secondary/10 rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-2">
                    <BarChart3 className="w-3 h-3 text-crypto-cyan" />
                    <span className="text-[10px] font-medium">
                      Importância das Features — {activeModelTab === "logistic" ? "Reg. Logística (|pesos|)" : activeModelTab === "dt" ? "Árvore Decisão (splits)" : "Random Forest (média)"}
                    </span>
                  </div>
                  <ResponsiveContainer width="100%" height={180}>
                    <BarChart data={featureImportanceData} layout="vertical" margin={{ left: 10, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="oklch(1 0 0 / 5%)" />
                      <XAxis
                        type="number"
                        tick={{ fontSize: 8 }}
                        stroke="oklch(0.5 0 0)"
                        domain={[0, 100]}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        tick={{ fontSize: 9 }}
                        stroke="oklch(0.5 0 0)"
                        width={100}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "oklch(0.14 0.012 260)",
                          border: "1px solid oklch(0.3 0 0)",
                          borderRadius: 8,
                          fontSize: 10,
                        }}
                        formatter={(value: number) => [`${value}%`, "Importância"]}
                      />
                      <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                        {featureImportanceData.map((entry, index) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={index === 0 ? "#06b6d4" : index === 1 ? "#22c55e" : index < 3 ? "#f59e0b" : "#64748b"}
                            fillOpacity={Math.max(0.4, 1 - index * 0.12)}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
  );
}
