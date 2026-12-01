"use client";

import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { CheckCircle2, Loader2, ShieldCheck, Trash2 } from "lucide-react";

export function BinanceSecurityTips() {
  return (
    <div className="p-2.5 rounded-lg bg-secondary/15 border border-border/30 text-[11px] space-y-1 text-muted-foreground">
      <div className="flex items-center gap-1.5 font-semibold text-foreground text-xs">
        <ShieldCheck className="w-3.5 h-3.5 text-crypto-cyan" />
        <span>Dicas de Segurança Binance:</span>
      </div>
      <ul className="list-disc list-inside space-y-0.5 pl-1">
        <li>
          Marque a permissão:{" "}
          <strong className="text-foreground">&quot;Enable Spot &amp; Margin Trading&quot;</strong>
        </li>
        <li>
          Mantenha desmarcado:{" "}
          <strong className="text-crypto-red">&quot;Enable Withdrawals&quot;</strong> (nunca ative saque)
        </li>
        <li>Restrição de IP recomendada: adicione o IP deste servidor caso tenha ativado restrição.</li>
      </ul>
    </div>
  );
}

export function OkxSecurityTips() {
  return (
    <div className="p-2.5 rounded-lg bg-secondary/15 border border-border/30 text-[11px] space-y-1 text-muted-foreground">
      <div className="flex items-center gap-1.5 font-semibold text-foreground text-xs">
        <ShieldCheck className="w-3.5 h-3.5 text-crypto-cyan" />
        <span>Dicas de Segurança OKX V5:</span>
      </div>
      <ul className="list-disc list-inside space-y-0.5 pl-1">
        <li>
          Marque a permissão: <strong className="text-foreground">&quot;Read&quot;</strong> e{" "}
          <strong className="text-foreground">&quot;Trade&quot;</strong>
        </li>
        <li>
          Mantenha desmarcado: <strong className="text-crypto-red">&quot;Withdraw&quot;</strong> (nunca habilite saque)
        </li>
        <li>Para Demo Trading, gere a chave dentro do ambiente Demo da OKX.</li>
      </ul>
    </div>
  );
}

interface ApiSettingsFooterProps {
  currentConnected: boolean;
  isOkxTab: boolean;
  isLoading: boolean;
  requiresRiskAck: boolean;
  riskAck: boolean;
  onDisconnect: () => void;
  onClose: () => void;
  onSave: () => void;
}

export function ApiSettingsFooter({
  currentConnected,
  isOkxTab,
  isLoading,
  requiresRiskAck,
  riskAck,
  onDisconnect,
  onClose,
  onSave,
}: ApiSettingsFooterProps) {
  return (
    <DialogFooter className="flex flex-row items-center justify-between gap-2 p-4 sm:p-5 pt-3 shrink-0 border-t border-border/40 bg-card/60">
      {currentConnected ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onDisconnect}
          className="text-xs text-crypto-red hover:text-crypto-red hover:bg-crypto-red/10 border-crypto-red/30 gap-1.5 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Desconectar {isOkxTab ? "OKX" : "Binance"}</span>
        </Button>
      ) : (
        <div />
      )}

      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose} className="text-xs">
          Fechar
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={isLoading || (requiresRiskAck && !riskAck)}
          onClick={onSave}
          className="text-xs bg-gradient-to-r from-crypto-cyan to-crypto-green text-black font-bold hover:opacity-90 gap-1.5 cursor-pointer shadow-md"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Validando...</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Salvar &amp; Conectar {isOkxTab ? "OKX" : "Binance"}</span>
            </>
          )}
        </Button>
      </div>
    </DialogFooter>
  );
}
