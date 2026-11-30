"use client";

import React, { useEffect, useState } from "react";
import { Activity, AlertTriangle, Inbox, RefreshCw, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";

export interface AsyncStateBoundaryProps {
  title?: string;
  loading: boolean;
  initialLoading?: boolean;
  error: string | null;
  offline?: boolean;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  latencyMs?: number | null;
  lastUpdatedAt?: number | null;
  retryCount?: number;
  onRetry: () => void;
  skeletonRows?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Componente institucional da Fase 22 (Frontend Production Excellence).
 * Garante cobertura explícita dos 8 estados obrigatórios:
 * 1. Skeleton State
 * 2. Loading State
 * 3. Offline State
 * 4. Error State
 * 5. Retry State
 * 6. Empty State
 * 7. Success State
 * 8. Telemetry State
 */
export function AsyncStateBoundary({
  title,
  loading,
  initialLoading,
  error,
  offline = false,
  isEmpty = false,
  emptyTitle = "Nenhum registro encontrado",
  emptyDescription = "Não há dados disponíveis para os filtros selecionados no momento.",
  emptyAction,
  latencyMs,
  lastUpdatedAt,
  retryCount = 0,
  onRetry,
  skeletonRows = 3,
  className,
  children,
}: AsyncStateBoundaryProps) {
  const [browserOffline, setBrowserOffline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncOnline = () => {
      const isOff = navigator.onLine === false;
      setBrowserOffline(isOff);
      if (!isOff && offline) {
        onRetry();
      }
    };
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, [offline, onRetry]);

  const effectiveOffline = offline || browserOffline;
  const showSkeleton = (initialLoading ?? loading) && !lastUpdatedAt && !error && !effectiveOffline;

  return (
    <div className={cn("space-y-3", className)}>
      {/* 8. Telemetry State + Loading Refresh Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-2">
          {title && <span className="font-semibold text-foreground text-xs">{title}</span>}
          {typeof latencyMs === "number" && latencyMs > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary border border-border font-mono text-[10px]">
              <Activity className="w-2.5 h-2.5 text-emerald-500" />
              {latencyMs} ms
            </span>
          )}
          {lastUpdatedAt ? (
            <span className="text-[10px] font-mono">
              Sincronizado às {new Date(lastUpdatedAt).toLocaleTimeString("pt-BR")}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onRetry}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-border hover:bg-secondary text-foreground font-medium transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={cn("w-3 h-3", loading && "animate-spin text-primary")} />
          <span>{loading ? "Atualizando..." : "Atualizar"}</span>
        </button>
      </div>

      {/* 1. Skeleton State */}
      {showSkeleton ? (
        <div className="space-y-2.5" aria-busy="true" aria-label="Carregando conteúdo">
          {Array.from({ length: skeletonRows }).map((_, idx) => (
            <div
              key={idx}
              className="h-12 w-full rounded-[10px] bg-secondary/70 animate-pulse border border-border/40"
            />
          ))}
        </div>
      ) : effectiveOffline ? (
        /* 3. Offline State + 5. Retry State */
        <div className="p-5 rounded-[12px] border border-amber-500/40 bg-amber-500/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <WifiOff className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-foreground">Modo Offline Detectado</p>
              <p className="text-[11px] text-muted-foreground">
                Sem conectividade com o servidor. A sincronização será retomada assim que a rede voltar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 rounded-full bg-amber-500 text-black text-xs font-semibold hover:opacity-90 cursor-pointer shrink-0"
          >
            Tentar reconectar {retryCount > 0 ? `(${retryCount})` : ""}
          </button>
        </div>
      ) : error ? (
        /* 4. Error State + 5. Retry State */
        <div className="p-5 rounded-[12px] border border-rose-500/40 bg-rose-500/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-foreground">Falha ao carregar dados</p>
              <p className="text-[11px] text-muted-foreground">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 rounded-full bg-rose-500 text-white text-xs font-semibold hover:opacity-90 cursor-pointer shrink-0"
          >
            Repetir leitura {retryCount > 0 ? `(#${retryCount})` : ""}
          </button>
        </div>
      ) : isEmpty ? (
        /* 6. Empty State */
        <div className="p-6 rounded-[12px] border border-dashed border-border bg-secondary/20 text-center space-y-2">
          <div className="w-8 h-8 rounded-full bg-secondary mx-auto flex items-center justify-center text-muted-foreground">
            <Inbox className="w-4 h-4" />
          </div>
          <p className="text-xs font-semibold text-foreground">{emptyTitle}</p>
          <p className="text-[11px] text-muted-foreground max-w-md mx-auto">{emptyDescription}</p>
          {emptyAction && <div className="pt-1">{emptyAction}</div>}
        </div>
      ) : (
        /* 7. Success State */
        children
      )}
    </div>
  );
}
