# TradeAI Pro — Plataforma de Trading Algorítmico em Tempo Real

Plataforma institucional de trading quantitativo e gestão de robôs Spot (Binance & OKX), construída com **Next.js 16**, **React 19**, **TypeScript**, **Zustand**, **Tailwind CSS** e **Prisma/SQLite**, com suporte a aplicativo Android WebView nativo.

## Arquitetura

- **Frontend Web (`src/app`, `src/components/v2`):**
  - Shell unificado (`AppShell`, `TopNav`, `MobileNavBar`) com navegação por áreas (`Início`, `Mercado`, `Robôs`, `Cockpit`, `Carteira`, `Aprender`) e rotas dedicadas (`/`, `/mobile`, `/smart-trading`).
  - Streaming em tempo real via Web Worker dedicado (`BinanceWorkerManager`) com fallback automático para Socket.IO (porta `3002`) e REST (`/api/market/ticker`), além de coalescência V-Sync (`TickCoalescer`).
  - Suporte completo a pares Spot multi-cotação (`USDT`, `BRL`, `USDC`, `FDUSD`, `BTC`, `ETH`, `EUR`, etc.) nas exchanges **Binance** e **OKX**.
- **Camada de Autenticação & Segurança (`src/lib/auth`):**
  - Sessões HTTP-Only assinadas (`tradeai_session`), proteção CSRF Same-Origin, rate limiting em memória e armazenamento cifrado (`AES-256-GCM`) de credenciais de exchange e IA.
- **Motores de IA (`src/lib/ai`):**
  - Suporte a **Google Gemini** (via **Google OAuth 2.0** sem faturamento, **Vertex AI Service Account** ou API Key), **Anthropic Claude** (via **Vertex AI Service Account** ou API Key), **OpenAI** e **Qwen**.
- **Microserviços (`mini-services/`):**
  - `binance-service` (portas `3001`/`3002`), `quant-ai-service` (`8001`), `funding-rates-mcp` (`8002`) e `crypto-portfolio-mcp` (`8003`).

## Desenvolvimento Local

```bash
# 1. Instalar dependências
bun install   # ou npm ci

# 2. Gerar cliente Prisma
npx prisma generate

# 3. Iniciar servidor de desenvolvimento
bun run dev
```

## Variáveis de Ambiente Principais

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | String SQLite Prisma (ex.: `file:/app/db/custom.db`) |
| `SESSION_SECRET` | Segredo para assinatura de sessão e cifragem `AES-256-GCM` |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | Opcional: habilita login Google OAuth 2.0 (Gemini sem faturamento) |
| `VERTEX_SERVICE_ACCOUNT_JSON` / `VERTEX_PROJECT_ID` | Opcional: habilita Vertex AI (Gemini + Claude) sem API Key |
| `TRADEAI_DISABLE_2FA` | `true` para dispensar 2FA TOTP no login local |

## Qualidade, Testes e Build

```bash
# Lint (0 erros / 0 avisos)
bun run lint

# Verificação de tipos TypeScript
bun run typecheck

# Suíte de testes unitários e de integração
bun test tests/unit/

# Testes E2E (Playwright)
bun run test:e2e

# Checagem completa
bun run check
```

## Health Checks, Feature Flags & Observabilidade

- **Health Checks:** `GET /api/live`, `GET /api/ready` e `GET /api/health` (Database, Redis, Binance, OKX, Vertex AI e Google OAuth).
- **Métricas SRE:** `GET /api/telemetry/metrics` (errorRate, latências API/Binance/OKX/IA/DB/Cache).
- **Observabilidade:** `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_LOGROCKET_APP_ID`.
- **Feature Flags (`useFeatureFlag()`):** `ENABLE_AI_TRADING`, `ENABLE_VERTEX_AI`, `ENABLE_SOCIAL_TRADING`, `ENABLE_EXPERIMENTAL_UI`, `ENABLE_ADVANCED_SIGNALS`, `ENABLE_PAPER_TRADING`.

## Docker / Produção

```bash
docker compose -f docker-compose.prod.yml up -d --build
```
