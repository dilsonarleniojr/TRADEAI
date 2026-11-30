"use client";

import React, { useEffect, useState } from "react";
import { TopNav } from "./top-nav";
import { AppSidebar } from "./app-sidebar";
import { MobileNavBar } from "./mobile-nav";
import { AlertNotification } from "@/components/dashboard/alert-notification";
import { DataFreshnessBanner } from "@/components/dashboard/data-freshness-banner";
import { BotBackgroundRunner } from "@/components/bot/bot-background-runner";
import { HistoryBootstrap } from "@/components/bot/history-bootstrap";
import { BotReadinessWatcher } from "@/components/bot/bot-readiness";
import { BotExecutionReportDialog } from "@/components/bot/bot-execution-report-dialog";
import { QuantCopilotInstantModal } from "@/components/journal/quant-copilot-instant-modal";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useCryptoStore } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { activeExecutionReport, setActiveExecutionReport, setTradingMode, setAccount, setTrades } = useCryptoStore(
    useShallow((s) => ({
      activeExecutionReport: s.activeExecutionReport,
      setActiveExecutionReport: s.setActiveExecutionReport,
      setTradingMode: s.setTradingMode,
      setAccount: s.setAccount,
      setTrades: s.setTrades,
    }))
  );
  const [confirmLiveModalOpen, setConfirmLiveModalOpen] = useState(false);

  useEffect(() => {
    const onRequestLiveMode = () => setConfirmLiveModalOpen(true);
    const onDismissModal = () => {
      setConfirmLiveModalOpen(false);
      setActiveExecutionReport(null);
    };
    window.addEventListener("tradeai:request-live-mode", onRequestLiveMode);
    window.addEventListener("tradeai:dismiss-modal", onDismissModal);
    return () => {
      window.removeEventListener("tradeai:request-live-mode", onRequestLiveMode);
      window.removeEventListener("tradeai:dismiss-modal", onDismissModal);
    };
  }, [setActiveExecutionReport]);

  const handleConfirmLiveMode = async () => {
    setConfirmLiveModalOpen(false);
    setTradingMode("live");
    try {
      const [accRes, tradesRes] = await Promise.all([
        fetch("/api/account?mode=live"),
        fetch("/api/trades?mode=live"),
      ]);
      const accData = await accRes.json();
      const tradesData = await tradesRes.json();
      if (accData.success && accData.data) setAccount(accData.data);
      if (tradesData.success && Array.isArray(tradesData.data)) setTrades(tradesData.data);
    } catch {
      // Silencioso: banner e estados da UI tratam falha de sincronização
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground font-sans flex antialiased selection:bg-accent selection:text-accent-foreground">
      {/* Background Services & Dialogs essenciais mantidos */}
      <AlertNotification />
      <BotBackgroundRunner />
      <HistoryBootstrap />
      <BotReadinessWatcher />
      <BotExecutionReportDialog
        report={activeExecutionReport}
        open={!!activeExecutionReport}
        onOpenChange={(open) => {
          if (!open) setActiveExecutionReport(null);
        }}
      />
      <QuantCopilotInstantModal />

      {/* Sidebar Institucional Desktop */}
      <AppSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Header Simplificado */}
        <TopNav />

        {/* Main Content Area (otimizado para 1440p / 4K / Ultrawide e alta densidade) */}
        <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 py-4 pb-20 md:pb-8 space-y-4">
          <DataFreshnessBanner />
          {children}
        </main>
      </div>

      {/* Barra Inferior Mobile */}
      <MobileNavBar />

      {/* Confirmação explícita ao alternar de Paper para Modo Real via atalho */}
      <AlertDialog open={confirmLiveModalOpen} onOpenChange={setConfirmLiveModalOpen}>
        <AlertDialogContent className="rounded-[16px] max-w-[640px] p-6 bg-card border border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[18px] font-semibold text-foreground">
              Ativar Modo Real (Capital Real)?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground">
              Você pressionou o atalho para sair do modo Simulado (Paper) e operar com saldo real na exchange. Confirme apenas se desejar enviar ordens reais.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-[8px]">Continuar em Simulado</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmLiveMode}
              className="rounded-[8px] bg-[#EF4444] text-white hover:bg-[#DC2626]"
            >
              Confirmar Modo Real
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

