"use client";

import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Sparkles } from "lucide-react";

export function BotDialogFooter(props: {
  isAutofilling: boolean;
  aiUpdated: boolean;
  isDuplicateSymbol: boolean;
  isEditing: boolean;
  onAiAutofill: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { isAutofilling, aiUpdated, isDuplicateSymbol, isEditing, onAiAutofill, onCancel, onSave } = props;
  return (
    <DialogFooter className="px-5 py-3 gap-2 border-t border-border/40 shrink-0 flex items-center justify-between sm:justify-between flex-wrap">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isAutofilling}
        onClick={onAiAutofill}
        className={`text-xs h-9 px-3.5 border-crypto-cyan/50 text-crypto-cyan bg-crypto-cyan/10 hover:bg-crypto-cyan/20 font-bold shadow-sm transition-all cursor-pointer flex items-center gap-1.5 ${
          aiUpdated ? "ring-2 ring-crypto-cyan bg-crypto-cyan/20" : ""
        }`}
      >
        <Sparkles className={`w-3.5 h-3.5 ${isAutofilling ? "animate-spin" : "text-amber-300"}`} />
        {isAutofilling ? "Analisando..." : "Autopreencher com IA"}
      </Button>
      <div className="flex items-center gap-2 ml-auto">
        <Button type="button" variant="outline" onClick={onCancel} className="text-xs h-9 cursor-pointer">
          Cancelar
        </Button>
        <Button
          type="button"
          onClick={onSave}
          disabled={isDuplicateSymbol}
          className={cn(
            "text-xs h-9 font-semibold shadow-md transition-all",
            isDuplicateSymbol
              ? "bg-secondary/40 text-muted-foreground border border-border/40 cursor-not-allowed opacity-60"
              : "bg-gradient-to-r from-crypto-cyan to-blue-600 text-white cursor-pointer hover:opacity-95"
          )}
        >
          {isDuplicateSymbol ? "Par Já Existe na Frota" : isEditing ? "Salvar Alterações" : "Criar Robô"}
        </Button>
      </div>
    </DialogFooter>
  );
}
