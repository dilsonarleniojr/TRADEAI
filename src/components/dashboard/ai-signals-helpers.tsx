"use client";

import type { AISignalData } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Bot, CheckCircle2, Loader2, XCircle } from "lucide-react";

export function getActionColor(action: AISignalData["action"]) {
  switch (action) {
    case "BUY":
      return "text-crypto-green bg-crypto-green/10 border-crypto-green/25";
    case "SELL":
      return "text-crypto-red bg-crypto-red/10 border-crypto-red/25";
    default:
      return "text-crypto-amber bg-crypto-amber/10 border-crypto-amber/25";
  }
}

export function getConfidenceBarColor(action: AISignalData["action"]) {
  switch (action) {
    case "BUY":
      return "bg-crypto-green";
    case "SELL":
      return "bg-crypto-red";
    default:
      return "bg-crypto-amber";
  }
}

export function getConfidenceBars(confidence: number) {
  const filled = Math.round((confidence / 100) * 5);
  return Array.from({ length: 5 }, (_, i) => i < filled);
}

export function isExecutableSignal(signal: AISignalData): boolean {
  return signal.action === "BUY" || signal.action === "SELL";
}

export function getQuantityDecimals(price: number): number {
  if (price >= 10000) return 5;
  if (price >= 100) return 4;
  if (price >= 1) return 2;
  return 0;
}

export function AISignalLinkBotCheckbox({
  linkBot,
  setLinkBot,
  currentTpPct,
  currentSlPct,
}: {
  linkBot: boolean;
  setLinkBot: (v: boolean) => void;
  currentTpPct: number;
  currentSlPct: number;
}) {
  return (
    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-secondary/20 border border-border/30">
      <Checkbox
        id="link-bot-check"
        checked={linkBot}
        onCheckedChange={(checked) => setLinkBot(Boolean(checked))}
        className="mt-0.5"
      />
      <div className="grid gap-0.5 leading-none cursor-pointer" onClick={() => setLinkBot(!linkBot)}>
        <Label
          htmlFor="link-bot-check"
          className="text-xs font-semibold cursor-pointer flex items-center gap-1 text-foreground"
        >
          <Bot className="w-3.5 h-3.5 text-crypto-cyan" />
          Vincular e monitorar com Robô Automático
        </Label>
        <p className="text-[10px] text-muted-foreground">
          O robô acompanhará esta posição e executará o Take Profit (+{currentTpPct.toFixed(1)}%) ou Stop Loss (-
          {currentSlPct.toFixed(1)}%) automaticamente.
        </p>
      </div>
    </div>
  );
}

export function AISignalDialogFooter({
  action,
  isExecuting,
  disabled,
  onCancel,
  onConfirm,
}: {
  action: AISignalData["action"];
  isExecuting: boolean;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogFooter className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
      <Button
        type="button"
        variant="outline"
        onClick={onCancel}
        disabled={isExecuting}
        className="px-4 text-xs h-9 flex items-center gap-1 hover:bg-secondary/60"
      >
        <XCircle className="w-3.5 h-3.5 text-muted-foreground" />
        CANCELAR
      </Button>
      <Button
        type="button"
        onClick={onConfirm}
        disabled={disabled}
        className={cn(
          "px-5 text-xs h-9 font-semibold flex items-center gap-1.5 shadow-lg",
          action === "SELL"
            ? "bg-crypto-red hover:bg-crypto-red/90 text-white"
            : "bg-crypto-green hover:bg-crypto-green/90 text-black"
        )}
      >
        {isExecuting ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Executando...
          </>
        ) : (
          <>
            <CheckCircle2 className="w-3.5 h-3.5" />
            OK
          </>
        )}
      </Button>
    </DialogFooter>
  );
}
