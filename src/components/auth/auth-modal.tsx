'use client';

import React, { useEffect, useState } from 'react';
import { useAuthStore } from '@/lib/auth/auth-store';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Lock,
  Mail,
  User,
  ShieldCheck,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { toast } from 'sonner';

export const AuthModal: React.FC = () => {
  const { isAuthModalOpen, closeAuthModal, login, register } = useAuthStore();
  const [tab, setTab] = useState<'login' | 'register'>('login');

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginOtp, setLoginOtp] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [requiresOtp, setRequiresOtp] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Register form state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);
  const [regSuccessDetails, setRegSuccessDetails] = useState<{
    secret: string;
    uri: string;
  } | null>(null);

  // Google OAuth state
  const [googleClientConfigured, setGoogleClientConfigured] = useState<boolean | null>(null);
  const [showGoogleSetup, setShowGoogleSetup] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [googleErrorMsg, setGoogleErrorMsg] = useState<string | null>(null);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    try {
      const res = await login(
        loginEmail,
        loginPassword,
        requiresOtp ? loginOtp : undefined
      );

      if (res.requiresTwoFactor) {
        setRequiresOtp(true);
        toast.info('Autenticação em 2 Etapas', {
          description: 'Insira o código de 6 dígitos gerado pelo seu autenticador.',
        });
      } else if (res.success) {
        toast.success('Bem-vindo ao TradeAI Pro!', {
          description: 'Sessão institucional autenticada com sucesso.',
        });
        resetForms();
      } else {
        toast.error('Erro de autenticação', {
          description: res.error || 'Credenciais inválidas.',
        });
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regPassword !== regConfirmPassword) {
      toast.error('Senhas não coincidem', {
        description: 'Certifique-se de que ambas as senhas inseridas sejam idênticas.',
      });
      return;
    }
    if (regPassword.length < 8) {
      toast.error('Senha fraca', {
        description: 'A senha deve conter no mínimo 8 caracteres.',
      });
      return;
    }

    setIsRegistering(true);
    try {
      const res = await register(regName, regEmail, regPassword, true);
      if (res.success) {
        toast.success('Conta criada com sucesso!', {
          description: 'Chave de autenticação em 2 etapas (2FA) configurada.',
        });
        if (res.twoFactorSecret && res.otpauthUri) {
          setRegSuccessDetails({
            secret: res.twoFactorSecret,
            uri: res.otpauthUri,
          });
        } else {
          resetForms();
        }
      } else {
        toast.error('Erro no cadastro', {
          description: res.error || 'Não foi possível concluir o registro.',
        });
      }
    } finally {
      setIsRegistering(false);
    }
  };

  const resetForms = () => {
    setLoginEmail('');
    setLoginPassword('');
    setLoginOtp('');
    setRequiresOtp(false);
    setRegName('');
    setRegEmail('');
    setRegPassword('');
    setRegConfirmPassword('');
    setRegSuccessDetails(null);
    closeAuthModal();
  };

  useEffect(() => {
    if (!isAuthModalOpen) return;
    fetch('/api/ai/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.data?.googleOAuth) {
          setGoogleClientConfigured(Boolean(json.data.googleOAuth.clientConfigured));
        }
      })
      .catch(() => {});
  }, [isAuthModalOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthStatus = params.get('google_oauth');
    const reason = params.get('reason');
    if (!oauthStatus) return;

    if (oauthStatus === 'connected') {
      setGoogleErrorMsg(null);
      toast.success('Conta Google conectada!', {
        description: 'Login na plataforma e Gemini IA autenticados em conjunto.',
      });
    } else if (oauthStatus === 'error') {
      const msg =
        reason === 'missing_client_config'
          ? 'Informe seu Google OAuth Client ID e Client Secret abaixo para habilitar o login com Google.'
          : reason || 'Não foi possível autenticar com a conta Google.';
      setGoogleErrorMsg(msg);
      if (reason === 'missing_client_config') {
        setShowGoogleSetup(true);
      }
      toast.error('Falha ao conectar com Google', { description: msg });
    }
    params.delete('google_oauth');
    params.delete('reason');
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
    window.history.replaceState({}, '', nextUrl);
  }, []);

  const handleGoogleLogin = async () => {
    setGoogleErrorMsg(null);
    if (googleClientConfigured === false) {
      setShowGoogleSetup(true);
      return;
    }
    setIsConnectingGoogle(true);
    try {
      const res = await fetch('/api/ai/settings');
      const json = res.ok ? await res.json() : null;
      const configured = Boolean(json?.data?.googleOAuth?.clientConfigured);
      setGoogleClientConfigured(configured);
      if (!configured) {
        setShowGoogleSetup(true);
        setIsConnectingGoogle(false);
        return;
      }
      window.location.href = '/api/ai/oauth/google/start?source=auth';
    } catch {
      window.location.href = '/api/ai/oauth/google/start?source=auth';
    }
  };

  const handleSaveAndConnectGoogle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleClientId.trim() || !googleClientSecret.trim()) {
      setGoogleErrorMsg('Preencha o Client ID e o Client Secret do Google.');
      return;
    }
    setIsConnectingGoogle(true);
    setGoogleErrorMsg(null);
    try {
      const res = await fetch('/api/ai/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          googleOAuthClientId: googleClientId.trim(),
          googleOAuthClientSecret: googleClientSecret.trim(),
        }),
      });
      const raw = await res.text();
      let json: any = {};
      if (raw) {
        try {
          json = JSON.parse(raw);
        } catch {
          throw new Error(`Resposta inválida do servidor (${res.status}).`);
        }
      }
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Falha ao salvar credenciais Google OAuth (${res.status}).`);
      }
      setGoogleClientConfigured(true);
      window.location.href = '/api/ai/oauth/google/start?source=auth';
    } catch (err: any) {
      setGoogleErrorMsg(err?.message || 'Erro ao salvar configuração Google OAuth.');
      setIsConnectingGoogle(false);
    }
  };

  return (
    <Dialog open={isAuthModalOpen} onOpenChange={(open) => !open && resetForms()}>
      <DialogContent className="sm:max-w-[460px] bg-slate-950 border-slate-800 text-slate-100 p-6 rounded-2xl shadow-2xl overflow-y-auto">
        <DialogHeader className="space-y-1">
          <div className="flex items-center gap-2 text-emerald-400 font-semibold text-xs tracking-wider uppercase">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Acesso Institucional Seguro</span>
          </div>
          <DialogTitle className="text-2xl font-bold tracking-tight text-white">
            TradeAI Pro
          </DialogTitle>
          <DialogDescription className="text-sm text-slate-400">
            Conecte sua conta para sincronizar estratégias, bots e telemetria quantitativa.
          </DialogDescription>
        </DialogHeader>

        {regSuccessDetails ? (
          <div className="space-y-5 py-4">
            <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl space-y-2 text-emerald-300 text-sm">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                <span>2FA TOTP Ativado com Sucesso!</span>
              </div>
              <p className="text-xs text-slate-300">
                Guarde seu segredo Base32 ou adicione ao Google Authenticator / 1Password:
              </p>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-lg text-center font-mono text-xs select-all text-emerald-400 tracking-wider">
                {regSuccessDetails.secret}
              </div>
            </div>
            <Button
              className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold"
              onClick={resetForms}
            >
              Concluir e Ir para o Cockpit
            </Button>
          </div>
        ) : (
          <Tabs value={tab} onValueChange={(val) => setTab(val as any)} className="w-full mt-2">
            <TabsList className="grid grid-cols-2 w-full bg-slate-900 border border-slate-800 p-1 rounded-xl">
              <TabsTrigger
                value="login"
                className="rounded-lg data-[state=active]:bg-slate-800 data-[state=active]:text-white text-xs font-medium"
              >
                Entrar
              </TabsTrigger>
              <TabsTrigger
                value="register"
                className="rounded-lg data-[state=active]:bg-slate-800 data-[state=active]:text-white text-xs font-medium"
              >
                Criar Conta
              </TabsTrigger>
            </TabsList>

            {/* TAB: LOGIN */}
            <TabsContent value="login" className="space-y-4 pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={isConnectingGoogle}
                onClick={handleGoogleLogin}
                className="w-full h-10 bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-100 font-medium flex items-center justify-center gap-2.5 cursor-pointer"
              >
                {isConnectingGoogle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                    <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                  </svg>
                )}
                <span>Entrar com Google (Plataforma + Gemini IA)</span>
              </Button>

              {googleErrorMsg && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{googleErrorMsg}</span>
                </div>
              )}

              {showGoogleSetup && (
                <form onSubmit={handleSaveAndConnectGoogle} autoComplete="off" className="p-3 rounded-xl bg-slate-900/90 border border-cyan-500/30 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[11px] text-slate-300 leading-relaxed">
                      Para ativar o login Google + Gemini, crie um <strong>OAuth Client ID (Aplicativo da Web)</strong> com Redirect URI:{" "}
                      <code className="text-cyan-300 select-all break-all">
                        {typeof window !== 'undefined' ? `${window.location.origin}/api/ai/oauth/google/callback` : '/api/ai/oauth/google/callback'}
                      </code>
                    </div>
                    <a
                      href="https://console.cloud.google.com/apis/credentials/oauthclient"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 text-[11px] font-medium shrink-0 transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Criar no Google
                    </a>
                  </div>
                  <Input
                    type="text"
                    name="google_oauth_client_id"
                    autoComplete="off"
                    required
                    placeholder="Google Client ID (...apps.googleusercontent.com)"
                    value={googleClientId}
                    onChange={(e) => setGoogleClientId(e.target.value)}
                    className="h-8 text-xs font-mono bg-slate-950 border-slate-800 text-white"
                  />
                  <Input
                    type="password"
                    name="google_oauth_client_secret"
                    autoComplete="new-password"
                    required
                    placeholder="Google Client Secret"
                    value={googleClientSecret}
                    onChange={(e) => setGoogleClientSecret(e.target.value)}
                    className="h-8 text-xs font-mono bg-slate-950 border-slate-800 text-white"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      type="submit"
                      disabled={isConnectingGoogle}
                      className="flex-1 h-8 text-xs bg-cyan-600 hover:bg-cyan-500 text-white font-semibold"
                    >
                      {isConnectingGoogle ? 'Conectando...' : 'Salvar e Abrir Google'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setShowGoogleSetup(false)}
                      className="h-8 text-xs text-slate-400"
                    >
                      Fechar
                    </Button>
                  </div>
                </form>
              )}

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-800" />
                <span className="mx-3 text-[11px] uppercase tracking-wider text-slate-500">ou com email</span>
                <div className="flex-grow border-t border-slate-800" />
              </div>

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type="email"
                      required
                      placeholder="trader@tradeai.org"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      className="pl-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Senha</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      placeholder="••••••••••••"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      className="pl-9 pr-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                      className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-300"
                    >
                      {showLoginPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {requiresOtp && (
                  <div className="space-y-1.5 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl animate-in fade-in slide-in-from-top-2">
                    <Label className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Código 2FA TOTP (6 Dígitos)</span>
                    </Label>
                    <Input
                      type="text"
                      maxLength={6}
                      required
                      autoFocus
                      placeholder="000000"
                      value={loginOtp}
                      onChange={(e) => setLoginOtp(e.target.value.replace(/\D/g, ''))}
                      className="text-center font-mono text-lg tracking-widest bg-slate-900 border-emerald-500/50 text-white focus-visible:ring-emerald-500"
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={isLoggingIn}
                  className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold h-10 rounded-xl transition-all shadow-lg shadow-emerald-500/20"
                >
                  {isLoggingIn ? (
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Autenticando...</span>
                    </div>
                  ) : requiresOtp ? (
                    'Confirmar Código 2FA'
                  ) : (
                    'Entrar na Plataforma'
                  )}
                </Button>
              </form>
            </TabsContent>

            {/* TAB: REGISTER */}
            <TabsContent value="register" className="space-y-4 pt-4">
              <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Nome Completo / Trader Tag</Label>
                  <div className="relative">
                    <User className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type="text"
                      required
                      placeholder="Dilson Jr."
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      className="pl-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type="email"
                      required
                      placeholder="trader@tradeai.org"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      className="pl-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Senha (mínimo 8 caracteres)</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type={showRegPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      placeholder="••••••••••••"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      className="pl-9 pr-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPassword(!showRegPassword)}
                      className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-300"
                    >
                      {showRegPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300 font-medium">Confirmar Senha</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      type="password"
                      required
                      minLength={8}
                      placeholder="••••••••••••"
                      value={regConfirmPassword}
                      onChange={(e) => setRegConfirmPassword(e.target.value)}
                      className="pl-9 bg-slate-900 border-slate-800 text-white placeholder:text-slate-600 focus-visible:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 p-2.5 bg-slate-900/60 border border-slate-800/80 rounded-xl text-xs text-slate-400">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Proteção 2FA TOTP RFC 6238 habilitada automaticamente por padrão.</span>
                </div>

                <Button
                  type="submit"
                  disabled={isRegistering}
                  className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold h-10 rounded-xl transition-all shadow-lg shadow-emerald-500/20"
                >
                  {isRegistering ? (
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Criando conta segura...</span>
                    </div>
                  ) : (
                    'Criar Conta Institucional'
                  )}
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
};
