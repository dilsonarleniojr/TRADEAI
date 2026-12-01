"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { useCryptoStore, type BotInstance } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Search,
  LayoutDashboard,
  BarChart3,
  Bot,
  Brain,
  History,
  BookOpen,
  SlidersHorizontal,
  Gauge,
  Sparkles,
  KeyRound,
  RefreshCw,
  Plus,
  Zap,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  Newspaper,
  LineChart,
  FlaskConical,
  BookOpenCheck,
  CalendarCheck,
  Wallet,
  ArrowRight,
  Layers,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { ALL_SYMBOLS, formatSymbolPair } from "@/lib/crypto-meta";
import { splitSymbolPair } from "@/lib/binance-spot-sync";

interface GlobalCommandSearchProps {
  onOpenApiDialog?: () => void;
  onOpenAiDialog?: () => void;
  className?: string;
  compactOnly?: boolean;
}


export interface CommandSearchQuickActionsProps {
  setIsCommandSearchOpen: (open: boolean) => void;
  setSelectedExchange: (ex: "binance" | "okx") => void;
  onOpenApiDialog?: () => void;
  onOpenAiDialog?: () => void;
  setOpenApiSettingsModal: (open: boolean) => void;
  setOpenAiSettingsModal: (open: boolean) => void;
  handleSyncAccount: () => void;
  setOpenBotCreateModal: (open: boolean) => void;
  toast: (opts: any) => void;
  tradingMode: "paper" | "live";
  setTradingMode: (m: "paper" | "live") => void;
  setActiveSection: (s: any) => void;
}

export function CommandSearchQuickActions({
  setIsCommandSearchOpen,
  setSelectedExchange,
  onOpenApiDialog,
  onOpenAiDialog,
  setOpenApiSettingsModal,
  setOpenAiSettingsModal,
  handleSyncAccount,
  setOpenBotCreateModal,
  toast,
  tradingMode,
  setTradingMode,
  setActiveSection,
}: CommandSearchQuickActionsProps) {
  return (
          <CommandGroup heading="⚙️ Ações Rápidas & Configurações">
            <CommandItem
              onSelect={() => {
                setIsCommandSearchOpen(false);
                setSelectedExchange("binance");
                if (onOpenApiDialog) {
                  onOpenApiDialog();
                } else {
                  setOpenApiSettingsModal(true);
                }
              }}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-medium text-foreground">Configurar Chaves de API da Binance</span>
              </div>
              <Badge variant="outline" className="text-[9px] border-white/[0.1] text-slate-400">API Key &amp; Secret</Badge>
            </CommandItem>

            <CommandItem
              onSelect={() => {
                setIsCommandSearchOpen(false);
                setSelectedExchange("okx");
                if (onOpenApiDialog) {
                  onOpenApiDialog();
                } else {
                  setOpenApiSettingsModal(true);
                }
              }}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-medium text-foreground">Abrir / Configurar OKX (V5 Unified Account)</span>
              </div>
              <Badge variant="outline" className="text-[9px] border-cyan-500/30 text-cyan-300 bg-cyan-500/10">OKX V5</Badge>
            </CommandItem>

            <CommandItem
              onSelect={() => {
                setIsCommandSearchOpen(false);
                if (onOpenAiDialog) {
                  onOpenAiDialog();
                } else {
                  setOpenAiSettingsModal(true);
                }
              }}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-purple-400" />
                <span className="text-xs font-medium text-foreground">Configurar Provedores de IA</span>
              </div>
              <Badge variant="outline" className="text-[9px] border-white/[0.1] text-slate-400">Gemini / OpenAI / DeepSeek</Badge>
            </CommandItem>

            <CommandItem
              onSelect={handleSyncAccount}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-medium text-foreground">Sincronizar Saldo & Carteira com a Binance</span>
              </div>
              <Badge variant="outline" className="text-[9px] border-white/[0.1] text-slate-400">Atualizar</Badge>
            </CommandItem>

            <CommandItem
              onSelect={() => {
                setIsCommandSearchOpen(false);
                setActiveSection("bot");
                setOpenBotCreateModal(true);
              }}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-medium text-foreground">Criar Novo Robô de Lucro</span>
              </div>
              <Badge variant="outline" className="text-[9px] border-emerald-500/30 text-emerald-400 bg-emerald-500/10">Novo Bot</Badge>
            </CommandItem>

            <CommandItem
              onSelect={() => {
                setIsCommandSearchOpen(false);
                setTradingMode(tradingMode === "live" ? "paper" : "live");
                toast({
                  title: `Modo Alterado: ${tradingMode === "live" ? "Simulado (Paper)" : "Real (Spot Binance)"}`,
                  description: "Ambiente de operação atualizado.",
                });
              }}
              className="flex items-center justify-between py-2 px-3 rounded-lg cursor-pointer hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-medium text-foreground">
                  Alternar Modo de Operação (Atual: {tradingMode === "live" ? "Conta Real" : "Simulado"})
                </span>
              </div>
              <Badge variant="outline" className="text-[9px] border-cyan-500/30 text-cyan-400 bg-cyan-500/10">Alternar</Badge>
            </CommandItem>
          </CommandGroup>
  );
}
