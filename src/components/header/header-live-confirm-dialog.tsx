"use client";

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

interface HeaderLiveConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmLive: () => void;
}

export function HeaderLiveConfirmDialog({
  open,
  onOpenChange,
  onConfirmLive,
}: HeaderLiveConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Ativar o modo real?</AlertDialogTitle>
          <AlertDialogDescription>
            Ordens manuais e bots passarão a operar com dinheiro verdadeiro na sua conta Binance Spot.
            Você pode perder capital. Volte ao simulado a qualquer momento pelo seletor do cabeçalho.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpenChange(false);
              onConfirmLive();
            }}
          >
            Entendo, ativar modo real
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
