"use client";

import React, { useState, useEffect } from "react";
import { RefreshCw } from "lucide-react";

interface ViewSkeletonProps {
  label: string;
  onRetry?: () => void;
}

export function ViewSkeleton({ label, onRetry }: ViewSkeletonProps) {
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setTimedOut(true);
    }, 10_000);
    return () => clearTimeout(timer);
  }, []);

  if (timedOut) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[45vh] gap-3 text-center p-6 bg-card rounded-[12px] border border-border">
        <div className="w-10 h-10 rounded-[8px] bg-amber-500/10 text-[#D97706] flex items-center justify-center">
          <RefreshCw className="w-5 h-5" />
        </div>
        <h4 className="text-sm font-semibold text-foreground">
          O carregamento de {label} demorou mais que o esperado
        </h4>
        <p className="text-xs text-muted-foreground max-w-sm">
          A conexão pode estar oscilando ou os dados de mercado estão demorando a responder.
        </p>
        <button
          type="button"
          onClick={() => {
            setTimedOut(false);
            if (onRetry) {
              onRetry();
            } else {
              window.location.reload();
            }
          }}
          className="mt-1 px-4 py-2 rounded-[8px] bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer flex items-center gap-2"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Tentar novamente</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-pulse" aria-label={`Carregando ${label}`}>
      <div className="h-8 w-48 rounded-[8px] bg-muted" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-28 rounded-[12px] bg-card border border-border" />
        <div className="h-28 rounded-[12px] bg-card border border-border" />
        <div className="h-28 rounded-[12px] bg-card border border-border" />
      </div>
      <div className="h-64 rounded-[12px] bg-card border border-border" />
    </div>
  );
}
