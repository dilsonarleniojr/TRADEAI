"use client";

import { useEffect, useState, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  Brain,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  List,
  Loader2,
  PlugZap,
  Trash2,
  ChevronDown,
  Sparkles,
  Search,
  Check,
  RefreshCw,
  KeyRound,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { AI_PROVIDERS, type AIProviderId, type AIProviderInfo } from "@/lib/ai/providers";

import { SettingsData, DEFAULT_SETTINGS } from "./ai-settings-types";
export * from "./ai-settings-types";

export function AiSettingsProviderList(props: {
  data: SettingsData;
  editing: AIProviderId;
  selectProvider: (id: AIProviderId) => void;
  handleToggleActiveProvider: (id: AIProviderId, e?: React.MouseEvent) => void;
  healthMap: Record<string, any>;
}) {
  const { data, editing, selectProvider, handleToggleActiveProvider, healthMap } = props;
  return (
    <>
              {AI_PROVIDERS.map((p) => {
                const st = data.providers.find((x) => x.id === p.id);
                const isPrimary = data.provider === p.id;
                const isEditing = editing === p.id;
                const isInMulti = data.activeProviders?.includes(p.id);
                const h = healthMap[p.id];

                return (
                  <div
                    key={p.id}
                    onClick={() => selectProvider(p.id)}
                    className={cn(
                      "text-left p-3 rounded-xl border transition-all space-y-1.5 cursor-pointer relative overflow-hidden group",
                      isEditing
                        ? "border-crypto-cyan/70 bg-crypto-cyan/10 shadow-[0_0_15px_rgba(6,182,212,0.12)]"
                        : "border-border/50 bg-secondary/20 hover:bg-secondary/40 hover:border-border"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={cn("text-xs font-bold", isEditing ? "text-crypto-cyan" : "text-foreground")}>
                        {p.name}
                      </span>
                      <div className="flex items-center gap-1">
                        {isPrimary && (
                          <Badge className="text-[8px] h-4 px-1.5 bg-crypto-green/20 text-crypto-green border-crypto-green/40 font-bold">
                            PRINCIPAL
                          </Badge>
                        )}
                        {data.multiAiEnabled && isInMulti && !isPrimary && (
                          <Badge className="text-[8px] h-4 px-1 bg-purple-500/20 text-purple-300 border-purple-500/40 font-semibold">
                            MULTI
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="text-[10px] text-muted-foreground">{p.vendor}</div>

                    {/* Status da Chave e Conexão */}
                    <div className="flex items-center gap-1.5 pt-0.5">
                      {h?.checking ? (
                        <span className="text-[10px] text-crypto-cyan flex items-center gap-1">
                          <Loader2 className="w-2.5 h-2.5 animate-spin" /> Verificando...
                        </span>
                      ) : h?.ok ? (
                        <span className="text-[10px] text-crypto-green font-semibold flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-crypto-green animate-pulse" />
                          Online
                        </span>
                      ) : h && !h.ok ? (
                        <span className="text-[10px] text-rose-400 font-semibold flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-rose-500" />
                          Erro
                        </span>
                      ) : st?.configured ? (
                        <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-crypto-green/70" /> Chave salva
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted-foreground/60 flex items-center gap-1">
                          ⚪ Sem chave
                        </span>
                      )}
                    </div>

                    {/* Modelo & Toggle de Inclusão no Modo Multi */}
                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/[0.05]">
                      <div className="text-[9px] text-muted-foreground/80 font-mono truncate max-w-[120px]">
                        {st?.model || p.defaultModel}
                      </div>

                      {data.multiAiEnabled && (
                        <button
                          type="button"
                          onClick={(e) => handleToggleActiveProvider(p.id, e)}
                          className={cn(
                            "text-[9px] px-1.5 py-0.5 rounded font-medium transition-all flex items-center gap-0.5",
                            isInMulti
                              ? "bg-purple-500/20 text-purple-300 border border-purple-500/40 hover:bg-purple-500/30"
                              : "bg-white/[0.04] text-muted-foreground/70 border border-white/[0.08] hover:bg-white/[0.08]"
                          )}
                          title="Ativar/desativar este motor nas consultas simultâneas"
                        >
                          <Check className={cn("w-2.5 h-2.5", isInMulti ? "opacity-100" : "opacity-30")} />
                          {isInMulti ? "Simultâneo" : "Inativo"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
    </>
  );
}

export function AiSettingsFooter(props: {
  busy: string | null;
  editing: AIProviderId;
  infoName: string;
  isPrimary: boolean;
  hasKey: boolean;
  onSave: () => void;
  onTest: () => void;
  onSetPrimary: () => void;
  onClose: () => void;
}) {
  const { busy, editing, infoName, isPrimary, hasKey, onSave: handleSave, onTest: handleTest, onSetPrimary: handleActivate, onClose } = props;
  return (
              <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-border/40">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleTest}
                  disabled={busy !== null}
                  className="h-8 text-xs cursor-pointer border-border/70 hover:bg-white/[0.05]"
                >
                  {busy === "test" ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5 mr-1.5 text-crypto-cyan" />}
                  Testar Conexão
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSave}
                  disabled={busy !== null}
                  className="h-8 text-xs cursor-pointer border-border/70 hover:bg-white/[0.05]"
                >
                  {busy === "save" && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  Salvar
                </Button>

                <Button
                  type="button"
                  size="sm"
                  onClick={handleActivate}
                  disabled={busy !== null || isPrimary}
                  className={cn(
                    "h-8 text-xs ml-auto font-bold cursor-pointer transition-all",
                    isPrimary
                      ? "bg-secondary text-muted-foreground cursor-default border border-border/50"
                      : "bg-crypto-cyan text-black hover:bg-crypto-cyan/90 shadow-sm shadow-crypto-cyan/20"
                  )}
                >
                  {busy === "activate" && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  {isPrimary ? "✓ Motor Principal Ativo" : `Tornar ${infoName} Principal`}
                </Button>
              </div>
  );
}
