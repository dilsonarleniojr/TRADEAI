"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useCryptoStore } from "@/lib/store";
import { useAuthStore } from "@/lib/auth/auth-store";
import type { ActiveSection } from "@/lib/store/types";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import {
  LayoutDashboard,
  CandlestickChart,
  Star,
  Wallet,
  Briefcase,
  Bot,
  Globe,
  Newspaper,
  Brain,
  LineChart,
  SlidersHorizontal,
  KeyRound,
  User,
  Smartphone,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section?: ActiveSection;
  action?: "api" | "account" | "system" | "binance" | "okx";
  badge?: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

export function AppSidebar() {
  const router = useRouter();
  const { openAuthModal } = useAuthStore();
  const {
    activeSection,
    setActiveSection,
    setOpenApiSettingsModal,
    bots,
    selectedExchange,
    setSelectedExchange,
    tradingMode,
    setTradingMode,
    binanceConnected,
    okxConnected,
  } = useCryptoStore(
    useShallow((s) => ({
      activeSection: s.activeSection,
      setActiveSection: s.setActiveSection,
      setOpenApiSettingsModal: s.setOpenApiSettingsModal,
      bots: s.bots,
      selectedExchange: s.selectedExchange,
      setSelectedExchange: s.setSelectedExchange,
      tradingMode: s.tradingMode,
      setTradingMode: s.setTradingMode,
      binanceConnected: s.binanceConnected,
      okxConnected: s.okxConnected,
    }))
  );

  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tradeai_v2_sidebar_collapsed");
      if (saved === "true") {
        queueMicrotask(() => setCollapsed(true));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("tradeai_v2_sidebar_collapsed", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const activeBotsCount = bots.filter((b) => b.active).length;

  const groups: NavGroup[] = [
    {
      title: "Trading",
      items: [
        { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, section: "dashboard" },
        { id: "smart-trading", label: "Smart Trading", icon: CandlestickChart, section: "chart" },
        { id: "watchlists", label: "Watchlists", icon: Star, section: "trade-hub" },
      ],
    },
    {
      title: "Portfólio",
      items: [
        { id: "carteira", label: "Carteira", icon: Wallet, section: "history" },
        { id: "posicoes", label: "Posições", icon: Briefcase, section: "institutional" },
        {
          id: "ordens",
          label: "Ordens",
          icon: Bot,
          section: "bot",
          badge: activeBotsCount > 0 ? String(activeBotsCount) : undefined,
        },
      ],
    },
    {
      title: "Mercado",
      items: [
        {
          id: "binance",
          label: "Binance",
          icon: Globe,
          action: "binance",
          badge: binanceConnected ? "ON" : undefined,
        },
        {
          id: "okx",
          label: "OKX",
          icon: Globe,
          action: "okx",
          badge: okxConnected ? "ON" : undefined,
        },
        { id: "noticias", label: "Notícias", icon: Newspaper, section: "education" },
      ],
    },
    {
      title: "IA",
      items: [
        { id: "sinais", label: "Sinais", icon: Brain, section: "ai" },
        { id: "journal", label: "Journal", icon: LineChart, section: "journal" },
        { id: "analises", label: "Análises", icon: SlidersHorizontal, section: "backtest" },
      ],
    },
    {
      title: "Configurações",
      items: [
        { id: "apis", label: "APIs", icon: KeyRound, action: "api" },
        { id: "conta", label: "Conta", icon: User, action: "account" },
        { id: "sistema", label: "Sistema", icon: Smartphone, action: "system" },
      ],
    },
  ];

  const handleItemClick = (item: NavItem) => {
    if (item.section) {
      setActiveSection(item.section);
      return;
    }
    if (item.action === "binance") {
      setSelectedExchange("binance");
      setActiveSection("chart");
    } else if (item.action === "okx") {
      setSelectedExchange("okx");
      setActiveSection("chart");
    } else if (item.action === "api") {
      setOpenApiSettingsModal(true);
    } else if (item.action === "account") {
      openAuthModal();
    } else if (item.action === "system") {
      router.push("/mobile");
    }
  };

  return (
    <aside
      aria-label="Navegação principal"
      className={cn(
        "hidden md:flex flex-col shrink-0 bg-sidebar border-r border-sidebar-border transition-all duration-150 select-none sticky top-0 h-screen z-30",
        collapsed ? "w-[64px]" : "w-[232px]"
      )}
    >
      {/* Brand + Collapse */}
      <div
        className={cn(
          "h-14 flex items-center border-b border-sidebar-border px-3",
          collapsed ? "justify-center" : "justify-between"
        )}
      >
        {!collapsed && (
          <button
            type="button"
            onClick={() => setActiveSection("dashboard")}
            className="flex items-center gap-2 text-left focus:outline-none cursor-pointer"
          >
            <div className="w-7 h-7 rounded-[8px] bg-[#3B82F6] text-[#FAFAFA] flex items-center justify-center text-xs font-bold tracking-tight">
              T
            </div>
            <span className="font-semibold text-[15px] tracking-tight text-foreground">
              TradeAI
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={toggleCollapse}
          aria-label={collapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
          title={collapsed ? "Expandir menu" : "Recolher menu"}
          className="p-1.5 rounded-[8px] text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors duration-150 cursor-pointer"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto py-4 px-2 space-y-4">
        {groups.map((group) => (
          <div key={group.title} className="space-y-1">
            {!collapsed && (
              <div className="px-3 pb-1 text-[12px] font-medium text-muted-foreground">
                {group.title}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isExchangeActive =
                  (item.id === "binance" && selectedExchange === "binance" && activeSection === "chart") ||
                  (item.id === "okx" && selectedExchange === "okx" && activeSection === "chart");
                const isActive =
                  (item.section !== undefined && activeSection === item.section) || isExchangeActive;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item)}
                    title={collapsed ? item.label : undefined}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "w-full flex items-center gap-2.5 rounded-[8px] text-[14px] font-medium transition-colors duration-150 cursor-pointer",
                      collapsed ? "justify-center p-2" : "px-3 py-2",
                      isActive
                        ? "bg-secondary text-foreground font-semibold"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && (
                      <span className="flex-1 text-left truncate">{item.label}</span>
                    )}
                    {!collapsed && item.badge && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium rounded-[6px] bg-[#22C55E]/15 text-[#22C55E] tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer: Modo Simulado | Real */}
      <div className="p-3 border-t border-sidebar-border">
        {collapsed ? (
          <button
            type="button"
            onClick={() => setTradingMode(tradingMode === "paper" ? "live" : "paper")}
            title={`Modo atual: ${tradingMode === "live" ? "Real" : "Simulado"}`}
            className={cn(
              "w-full p-2 rounded-[8px] text-[11px] font-semibold transition-colors duration-150 cursor-pointer",
              tradingMode === "live"
                ? "bg-[#EF4444]/15 text-[#EF4444]"
                : "bg-secondary text-muted-foreground"
            )}
          >
            {tradingMode === "live" ? "REAL" : "SIM"}
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-[8px] bg-secondary border border-border">
            <button
              type="button"
              onClick={() => setTradingMode("paper")}
              className={cn(
                "py-1.5 rounded-[6px] text-xs font-medium transition-colors duration-150 cursor-pointer",
                tradingMode === "paper"
                  ? "bg-card text-foreground shadow-sm font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Simulado
            </button>
            <button
              type="button"
              onClick={() => {
                if (tradingMode !== "live") {
                  window.dispatchEvent(new CustomEvent("tradeai:request-live-mode"));
                }
              }}
              className={cn(
                "py-1.5 rounded-[6px] text-xs font-medium transition-colors duration-150 cursor-pointer",
                tradingMode === "live"
                  ? "bg-[#EF4444] text-white shadow-sm font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Real
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
