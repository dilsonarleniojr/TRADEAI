"use client";

import React, { useEffect, useState } from "react";
import { useCryptoStore } from "@/lib/store";
import { useAuthStore } from "@/lib/auth/auth-store";
import {
  Bell,
  Search,
  LogIn,
  LogOut,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SystemStatusPopover } from "@/components/header/system-status-popover";
import { GlobalCommandSearch } from "@/components/header/global-command-search";
import { ApiSettingsDialog } from "@/components/header/api-settings-dialog";
import { AiSettingsDialog } from "@/components/header/ai-settings-dialog";
import { AuthModal } from "@/components/auth/auth-modal";
import { DirectAiTradeModal } from "@/components/bot/direct-ai-trade-modal";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useShallow } from "zustand/react/shallow";

export type V2NavigationArea = "inicio" | "mercado" | "robos" | "cockpit" | "carteira" | "aprender";

export function TopNav() {
  const { user, isAuthenticated, openAuthModal, logout, checkSession } = useAuthStore();

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const mode = useCryptoStore.getState().tradingMode;
    const exchange = useCryptoStore.getState().selectedExchange || "binance";
    void Promise.allSettled([
      fetch(`/api/account?mode=${mode}&exchange=${exchange}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.success && j?.data) useCryptoStore.getState().setAccount(j.data);
        }),
      fetch(`/api/trades?mode=${mode}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.success && Array.isArray(j?.data)) useCryptoStore.getState().setTrades(j.data);
        }),
    ]);
  }, [isAuthenticated]);

  const {
    setActiveSection,
    setIsCommandSearchOpen,
    openApiSettingsModal,
    setOpenApiSettingsModal,
    openAiSettingsModal,
    setOpenAiSettingsModal,
    alerts,
  } = useCryptoStore(
    useShallow((s) => ({
      setActiveSection: s.setActiveSection,
      setIsCommandSearchOpen: s.setIsCommandSearchOpen,
      openApiSettingsModal: s.openApiSettingsModal,
      setOpenApiSettingsModal: s.setOpenApiSettingsModal,
      openAiSettingsModal: s.openAiSettingsModal,
      setOpenAiSettingsModal: s.setOpenAiSettingsModal,
      alerts: s.alerts,
    }))
  );

  const [directTradeModalOpen, setDirectTradeModalOpen] = useState(false);

  const triggeredAlerts = alerts.filter((a) => a.isTriggered);

  return (
    <>
      <header className="sticky top-0 z-30 h-14 w-full bg-card/95 backdrop-blur-md border-b border-border transition-colors duration-150">
        <div className="h-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          {/* 1. Busca */}
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setActiveSection("dashboard")}
              className="md:hidden flex items-center gap-2 shrink-0 focus:outline-none cursor-pointer"
            >
              <span className="w-7 h-7 rounded-[8px] bg-[#3B82F6] text-[#FAFAFA] flex items-center justify-center text-xs font-bold">
                T
              </span>
              <span className="font-semibold text-[15px] tracking-tight text-foreground">
                TradeAI
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsCommandSearchOpen(true)}
              aria-label="Buscar ativos, robôs e comandos"
              className="flex items-center justify-between gap-2 w-full max-w-[380px] h-10 px-3.5 rounded-[8px] bg-[#18181B] border border-[#3F3F46] hover:border-[#3B82F6]/60 text-[14px] text-[#E4E4E7] transition-colors duration-150 cursor-pointer shadow-sm"
            >
              <span className="flex items-center gap-2.5 truncate">
                <Search className="w-4 h-4 text-[#3B82F6] shrink-0" />
                <span className="truncate">Buscar ativo, robô ou comando...</span>
              </span>
              <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#111113] border border-[#3F3F46] text-[12px] font-mono text-[#FAFAFA]">
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Direita: 2. Notificações | 3. Indicador de Conexão | 4. Perfil */}
          <div className="flex items-center gap-2 shrink-0">
            {/* 2. Notificações */}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Notificações e alertas"
                  className="relative h-10 w-10 flex items-center justify-center rounded-[8px] border border-border bg-card hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors duration-150 cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  {triggeredAlerts.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-[6px] bg-[#EF4444] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                      {triggeredAlerts.length}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-4 rounded-[12px] border border-border shadow-sm">
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-xs font-semibold text-foreground">Notificações</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {alerts.length} alertas
                  </span>
                </div>
                {alerts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhum alerta configurado.
                  </p>
                ) : (
                  <div className="divide-y divide-border max-h-56 overflow-y-auto mt-1">
                    {alerts.slice(0, 6).map((alert) => (
                      <div key={alert.id} className="py-2 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-semibold text-foreground">{alert.symbol}</span>
                          <span className="text-muted-foreground ml-1.5 tabular-nums">
                            {alert.direction === "below" ? "≤" : "≥"} ${alert.targetPrice ?? alert.currentPrice}
                          </span>
                        </div>
                        <span
                          className={cn(
                            "px-1.5 py-0.5 rounded-[6px] text-[11px] font-medium",
                            alert.isTriggered
                              ? "bg-[#22C55E]/15 text-[#22C55E]"
                              : "bg-secondary text-muted-foreground"
                          )}
                        >
                          {alert.isTriggered ? "Disparado" : "Ativo"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {/* 3. Indicador de Conexão */}
            <SystemStatusPopover />

            {/* 4. Perfil */}
            {isAuthenticated && user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Menu do perfil"
                    className="inline-flex items-center gap-2 h-10 px-3 rounded-[8px] border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground transition-colors duration-150 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-[6px] bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center">
                      <User className="w-3.5 h-3.5" />
                    </span>
                    <span className="hidden sm:inline max-w-[96px] truncate">
                      {user.name || user.email.split("@")[0]}
                    </span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52 rounded-[12px] border border-border shadow-sm">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground truncate">
                    {user.email}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setOpenApiSettingsModal(true)} className="text-xs cursor-pointer">
                    APIs (Binance / OKX)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setOpenAiSettingsModal(true)} className="text-xs cursor-pointer">
                    Motor de IA
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => void logout()}
                    className="text-xs text-[#EF4444] focus:text-[#EF4444] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 mr-2" />
                    Sair
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="inline-flex items-center gap-1.5 h-10 px-3 rounded-[8px] border border-border bg-card hover:bg-secondary text-xs font-semibold text-foreground transition-colors duration-150 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Entrar</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Diálogos Globais integrados */}
      <GlobalCommandSearch />
      <ApiSettingsDialog
        open={openApiSettingsModal}
        onOpenChange={setOpenApiSettingsModal}
      />
      <AiSettingsDialog
        open={openAiSettingsModal}
        onOpenChange={setOpenAiSettingsModal}
      />
      <DirectAiTradeModal
        open={directTradeModalOpen}
        onOpenChange={setDirectTradeModalOpen}
      />
      <AuthModal />
    </>
  );
}
