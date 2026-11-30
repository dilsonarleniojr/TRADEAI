"use client";

import React, { useEffect } from "react";
import { captureException } from "@/lib/observability/telemetry";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class GlobalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || "Erro inesperado de renderização." };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    captureException(error, { componentStack: info.componentStack });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-screen flex flex-col items-center justify-center p-6 bg-background text-foreground text-center gap-3"
        >
          <h2 className="text-lg font-bold">Algo deu errado na interface do TradeAI</h2>
          <p className="text-sm text-muted-foreground max-w-md">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
          >
            Recarregar Plataforma
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ObservabilityProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      captureException(event.error || new Error(event.message), {
        filename: event.filename,
        lineno: event.lineno,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      captureException(event.reason, { type: "unhandledrejection" });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return <GlobalErrorBoundary>{children}</GlobalErrorBoundary>;
}
