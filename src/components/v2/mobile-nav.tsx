"use client";

import React from "react";
import { useCryptoStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import type { V2NavigationArea } from "./top-nav";
import {
  LayoutDashboard,
  CandlestickChart,
  Bot,
  Wallet,
  Brain,
} from "lucide-react";

export function MobileNavBar() {
  const { activeSection, setActiveSection } = useCryptoStore(
    useShallow((s) => ({
      activeSection: s.activeSection,
      setActiveSection: s.setActiveSection,
    }))
  );

  const getActiveArea = (): V2NavigationArea | "ia" => {
    switch (activeSection) {
      case "dashboard":
        return "inicio";
      case "chart":
        return "mercado";
      case "bot":
        return "robos";
      case "history":
      case "journal":
        return "carteira";
      case "ai":
      case "trade-hub":
        return "ia";
      default:
        return "inicio";
    }
  };

  const currentArea = getActiveArea();

  const navItems = [
    {
      id: "inicio" as const,
      label: "Início",
      section: "dashboard" as const,
      icon: LayoutDashboard,
    },
    {
      id: "mercado" as const,
      label: "Mercado",
      section: "chart" as const,
      icon: CandlestickChart,
    },
    {
      id: "robos" as const,
      label: "Robôs",
      section: "bot" as const,
      icon: Bot,
    },
    {
      id: "carteira" as const,
      label: "Carteira",
      section: "history" as const,
      icon: Wallet,
    },
    {
      id: "ia" as const,
      label: "IA",
      section: "ai" as const,
      icon: Brain,
    },
  ];

  return (
    <nav
      aria-label="Navegação mobile"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur-md border-t border-border safe-bottom"
    >
      <div className="grid grid-cols-5 h-16 w-full max-w-[540px] mx-auto px-1">
        {navItems.map((item) => {
          const isActive = currentArea === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.section)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex flex-col items-center justify-center gap-1 h-full min-h-[48px] select-none transition-colors cursor-pointer",
                isActive ? "text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {isActive && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-primary" />
              )}
              <Icon className="w-5 h-5" />
              <span className="text-[11px] leading-none">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
