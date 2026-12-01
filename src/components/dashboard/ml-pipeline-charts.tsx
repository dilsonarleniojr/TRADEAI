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


export function MLModelComparisonTabs({
  result,
  config,
  lossHistoryData,
  getMetricColor,
}: {
  result: MLPipelineResult;
  config: TrainingConfig;
  lossHistoryData: Array<{ epoch: number; loss: number }>;
  getMetricColor: (val: number) => string;
}) {
  return (
    <>
                <TabsContent value="logistic" className="mt-3 space-y-3">
                  {/* LR Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                      { label: "Acurácia", value: result.logRegResult.metrics.accuracy, pct: true },
                      { label: "Precisão", value: result.logRegResult.metrics.precision, pct: true },
                      { label: "Recall", value: result.logRegResult.metrics.recall, pct: true },
                      { label: "F1-Score", value: result.logRegResult.metrics.f1, pct: true },
                      { label: "AUC-ROC", value: result.logRegResult.metrics.auc, pct: true },
                    ].map((m) => (
                      <div key={m.label} className="bg-secondary/20 rounded-lg p-2 text-center">
                        <p className="text-[8px] text-muted-foreground">{m.label}</p>
                        <p className={cn("text-sm font-mono font-bold", getMetricColor(m.value))}>
                          {(m.value * 100).toFixed(1)}%
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Loss Curve */}
                  {lossHistoryData.length > 0 && (
                    <div className="bg-secondary/10 rounded-lg p-3">
                      <div className="flex items-center gap-1.5 mb-2">
                        <Activity className="w-3 h-3 text-crypto-cyan" />
                        <span className="text-[10px] font-medium">Curva de Loss (Treino)</span>
                      </div>
                      <ResponsiveContainer width="100%" height={120}>
                        <AreaChart data={lossHistoryData}>
                          <defs>
                            <linearGradient id="lossGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#06b6d4" stopOpacity={0.3} />
                              <stop offset="100%" stopColor="#06b6d4" stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="oklch(1 0 0 / 5%)" />
                          <XAxis dataKey="epoch" tick={{ fontSize: 8 }} stroke="oklch(0.5 0 0)" />
                          <YAxis tick={{ fontSize: 8 }} stroke="oklch(0.5 0 0)" />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "oklch(0.14 0.012 260)",
                              border: "1px solid oklch(0.3 0 0)",
                              borderRadius: 8,
                              fontSize: 10,
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="loss"
                            stroke="#06b6d4"
                            fill="url(#lossGrad)"
                            strokeWidth={1.5}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="dt" className="mt-3 space-y-3">
                  {/* DT Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                      { label: "Acurácia", value: result.decisionTreeResult.metrics.accuracy, pct: true },
                      { label: "Precisão", value: result.decisionTreeResult.metrics.precision, pct: true },
                      { label: "Recall", value: result.decisionTreeResult.metrics.recall, pct: true },
                      { label: "F1-Score", value: result.decisionTreeResult.metrics.f1, pct: true },
                      { label: "AUC-ROC", value: result.decisionTreeResult.metrics.auc, pct: true },
                    ].map((m) => (
                      <div key={m.label} className="bg-secondary/20 rounded-lg p-2 text-center">
                        <p className="text-[8px] text-muted-foreground">{m.label}</p>
                        <p className={cn("text-sm font-mono font-bold", getMetricColor(m.value))}>
                          {(m.value * 100).toFixed(1)}%
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Tree info */}
                  <div className="bg-secondary/10 rounded-lg p-3">
                    <div className="flex items-center gap-1.5 mb-1">
                      <GitBranch className="w-3 h-3 text-amber-400" />
                      <span className="text-[10px] font-medium">Configuração da Árvore</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Profundidade Máx.</p>
                        <p className="text-xs font-mono font-bold text-amber-400">{config.maxDepth}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Min Samples Split</p>
                        <p className="text-xs font-mono font-bold text-amber-400">{config.minSamplesSplit}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Critério</p>
                        <p className="text-xs font-mono font-bold text-amber-400">Gini</p>
                      </div>
                    </div>
                  </div>
                </TabsContent>
                <TabsContent value="rf" className="mt-3 space-y-3">
                  {/* RF Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                      { label: "Acurácia", value: result.randomForestResult.metrics.accuracy, pct: true },
                      { label: "Precisão", value: result.randomForestResult.metrics.precision, pct: true },
                      { label: "Recall", value: result.randomForestResult.metrics.recall, pct: true },
                      { label: "F1-Score", value: result.randomForestResult.metrics.f1, pct: true },
                      { label: "AUC-ROC", value: result.randomForestResult.metrics.auc, pct: true },
                    ].map((m) => (
                      <div key={m.label} className="bg-secondary/20 rounded-lg p-2 text-center">
                        <p className="text-[8px] text-muted-foreground">{m.label}</p>
                        <p className={cn("text-sm font-mono font-bold", getMetricColor(m.value))}>
                          {(m.value * 100).toFixed(1)}%
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* RF info */}
                  <div className="bg-secondary/10 rounded-lg p-3">
                    <div className="flex items-center gap-1.5 mb-1">
                      <Layers className="w-3 h-3 text-crypto-green" />
                      <span className="text-[10px] font-medium">Configuração do Random Forest</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Árvores</p>
                        <p className="text-xs font-mono font-bold text-crypto-green">15</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Profundidade Máx.</p>
                        <p className="text-xs font-mono font-bold text-crypto-green">{config.maxDepth}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Bootstrap</p>
                        <p className="text-xs font-mono font-bold text-crypto-green">Sim</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] text-muted-foreground">Features/Split</p>
                        <p className="text-xs font-mono font-bold text-crypto-green">&radic;n</p>
                      </div>
                    </div>
                  </div>
                </TabsContent>
    </>
  );
}
