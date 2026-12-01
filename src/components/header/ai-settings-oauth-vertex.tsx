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


export function AiSettingsOAuthSection(props: {
  data: any;
  busy: string | null;
  googleClientId: string;
  setGoogleClientId: (v: string) => void;
  googleClientSecret: string;
  setGoogleClientSecret: (v: string) => void;
  onClearOAuth: () => void;
  onSaveAndConnectGoogle: () => void;
}) {
  const {
    data, busy, googleClientId, setGoogleClientId,
    googleClientSecret, setGoogleClientSecret,
    onClearOAuth: handleClearGoogleOAuth,
    onSaveAndConnectGoogle: handleSaveAndConnectGoogle,
  } = props;
  return (
                <div className="space-y-2 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-cyan-400" />
                      <span className="text-xs font-semibold text-foreground">
                        Entrar com Conta Google (Sem Faturamento)
                      </span>
                    </div>
                    {data.googleOAuth?.configured ? (
                      <Badge variant="outline" className="text-[9px] border-cyan-500/40 text-cyan-400 bg-cyan-500/10">
                        Conectado · Google OAuth
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[9px] border-border text-muted-foreground">
                        Desconectado
                      </Badge>
                    )}
                  </div>

                  {data.googleOAuth?.configured ? (
                    <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                      <span className="text-[11px] text-cyan-300/90 font-mono truncate">
                        {data.googleOAuth.email ? `Conta: ${data.googleOAuth.email}` : "Sessão OAuth ativa para Gemini"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            window.location.href = "/api/ai/oauth/google/start";
                          }}
                          disabled={busy !== null}
                          className="h-7 px-2 text-[10px] border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3 mr-1" /> Reconectar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={handleClearGoogleOAuth}
                          disabled={busy !== null}
                          className="h-7 px-2 text-[10px] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3 mr-1" /> Desconectar
                        </Button>
                      </div>
                    </div>
                  ) : data.googleOAuth?.clientConfigured ? (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">
                        Usa o tier gratuito da Gemini API direto na sua conta Google.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          window.location.href = "/api/ai/oauth/google/start";
                        }}
                        className="h-8 px-3 text-xs bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer shrink-0"
                      >
                        Conectar com Google
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">
                          1. Crie um <strong>OAuth Client ID (Web)</strong> no Google Cloud (sem faturamento) com Redirect URI:{" "}
                          <code className="text-cyan-300">
                            {typeof window !== "undefined" ? `${window.location.origin}/api/ai/oauth/google/callback` : "/api/ai/oauth/google/callback"}
                          </code>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => window.open("https://console.cloud.google.com/apis/credentials", "_blank", "noopener,noreferrer")}
                          className="h-7 px-2.5 text-[11px] border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 cursor-pointer shrink-0"
                        >
                          <ExternalLink className="w-3 h-3 mr-1" /> Abrir Google Cloud
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input
                          value={googleClientId}
                          onChange={(e) => setGoogleClientId(e.target.value)}
                          placeholder="Google Client ID (...apps.googleusercontent.com)"
                          className="h-8 text-xs font-mono bg-background/80"
                        />
                        <Input
                          type="password"
                          value={googleClientSecret}
                          onChange={(e) => setGoogleClientSecret(e.target.value)}
                          placeholder="Google Client Secret"
                          className="h-8 text-xs font-mono bg-background/80"
                        />
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleSaveAndConnectGoogle}
                          disabled={busy !== null}
                          className="h-8 px-3 text-xs bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                        >
                          2. Salvar e Conectar com Google
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
  );
}

export function AiSettingsVertexSection(props: {
  data: any;
  editing: AIProviderId;
  busy: string | null;
  vertexProjectId: string;
  setVertexProjectId: (v: string) => void;
  vertexLocation: string;
  setVertexLocation: (v: string) => void;
  vertexJson: string;
  setVertexJson: (v: string) => void;
  onSaveVertex: () => void;
  onClearVertex: () => void;
}) {
  const {
    data, editing, busy, vertexProjectId, setVertexProjectId,
    vertexLocation, setVertexLocation, vertexJson, setVertexJson,
    onSaveVertex: handleSave,
    onClearVertex: handleClearVertex,
  } = props;
  return (
                <div className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      <span className="text-xs font-semibold text-foreground">
                        Auth Google Cloud Vertex AI (Sem API Key)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => window.open("https://console.cloud.google.com/iam-admin/serviceaccounts", "_blank", "noopener,noreferrer")}
                        className="h-6 px-2 text-[10px] border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                      >
                        <ExternalLink className="w-2.5 h-2.5 mr-1" /> Service Accounts
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => window.open("https://console.cloud.google.com/apis/library/aiplatform.googleapis.com", "_blank", "noopener,noreferrer")}
                        className="h-6 px-2 text-[10px] border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                      >
                        <ExternalLink className="w-2.5 h-2.5 mr-1" /> Ativar Vertex AI
                      </Button>
                      {data.vertex?.configured ? (
                        <Badge variant="outline" className="text-[9px] border-emerald-500/40 text-emerald-400 bg-emerald-500/10">
                          OAuth Ativo · {data.vertex.source === "env" ? ".env" : "Servidor"}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[9px] border-amber-500/40 text-amber-400">
                          Não configurado
                        </Badge>
                      )}
                    </div>
                  </div>

                  {data.vertex?.configured && data.vertex.clientEmail && (
                    <div className="text-[11px] text-emerald-300/90 font-mono truncate">
                      Conta: {data.vertex.clientEmail} ({data.vertex.projectId} · {data.vertex.location})
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="vertex-project-id" className="text-[11px] text-muted-foreground">
                        Project ID (GCP)
                      </Label>
                      <Input
                        id="vertex-project-id"
                        value={vertexProjectId}
                        onChange={(e) => setVertexProjectId(e.target.value)}
                        placeholder="meu-projeto-gcp"
                        className="h-8 text-xs font-mono bg-background/80 mt-1"
                      />
                    </div>
                    <div>
                      <Label htmlFor="vertex-location" className="text-[11px] text-muted-foreground">
                        Região (Location)
                      </Label>
                      <Input
                        id="vertex-location"
                        value={vertexLocation}
                        onChange={(e) => setVertexLocation(e.target.value)}
                        placeholder="us-central1"
                        className="h-8 text-xs font-mono bg-background/80 mt-1"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="vertex-sa-json" className="text-[11px] text-muted-foreground">
                        Service Account JSON (cifrado em AES-256-GCM)
                      </Label>
                      <label className="text-[10px] text-cyan-400 hover:underline cursor-pointer">
                        Carregar arquivo .json
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const txt = await f.text();
                            setVertexJson(txt);
                            try {
                              const parsed = JSON.parse(txt);
                              if (parsed?.project_id && !vertexProjectId.trim()) {
                                setVertexProjectId(parsed.project_id);
                              }
                            } catch {
                              // validado no servidor ao salvar
                            }
                          }}
                        />
                      </label>
                    </div>
                    <textarea
                      id="vertex-sa-json"
                      value={vertexJson}
                      onChange={(e) => setVertexJson(e.target.value)}
                      rows={3}
                      placeholder={
                        data.vertex?.configured
                          ? "Credencial Service Account já salva e cifrada no servidor. Cole aqui apenas para substituir."
                          : '{"type":"service_account","project_id":"...","private_key":"...","client_email":"..."}'
                      }
                      className="w-full rounded-md border border-border/80 bg-background/80 px-2.5 py-1.5 text-[11px] font-mono text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-emerald-500/40"
                    />
                  </div>

                  {data.vertex?.source === "app" && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={handleClearVertex}
                        disabled={busy !== null}
                        className="h-6 px-2 text-[10px] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3 mr-1" /> Remover Auth Vertex
                      </Button>
                    </div>
                  )}
                </div>
  );
}
