"use client";

import { Button } from "@/components/ui/button";
import { CheckCircle2, Loader2, Sparkles, Zap } from "lucide-react";

interface SignalExecutionActionsProps {
  action: "BUY" | "SELL" | "HOLD";
  isExecuting: boolean;
  hasPrice: boolean;
  selectedSymbol: string;
  executedSuccess: boolean;
  onExecute: () => void;
}

export function SignalExecutionActions({
  action,
  isExecuting,
  hasPrice,
  selectedSymbol,
  executedSuccess,
  onExecute,
}: SignalExecutionActionsProps) {
  return (
    <>
      {action === "SELL" && (
        <Button
          type="button"
          onClick={onExecute}
          disabled={isExecuting || !hasPrice}
          className="w-full h-10 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-bold text-xs shadow-md shadow-red-500/20 cursor-pointer flex items-center justify-center gap-1.5 transition-all"
        >
          {isExecuting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Executando Venda...
            </>
          ) : (
            <>
              <Zap className="w-4 h-4 fill-current" />
              Executar Sugestão: Vender {selectedSymbol.replace("USDT", "")}
            </>
          )}
        </Button>
      )}

      {action === "HOLD" && (
        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-center">
          <p className="text-xs text-amber-400 font-semibold">
            ⏸️ A IA recomenda AGUARDAR neste momento (sem compra nem venda imediata).
          </p>
        </div>
      )}

      {executedSuccess && (
        <div className="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center gap-2 text-emerald-400 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Ordem executada com sucesso! Stop Loss e Take Profit programados.</span>
        </div>
      )}
    </>
  );
}

export function SignalEmptyState() {
  return (
    <div className="text-center py-4">
      <div className="w-12 h-12 rounded-xl bg-muted/50 flex items-center justify-center mx-auto mb-3">
        <Sparkles className="w-6 h-6 text-muted-foreground" />
      </div>
      <p className="text-sm text-muted-foreground">
        Clique em gerar para obter um sinal de trading com IA
      </p>
    </div>
  );
}
