
// Agente de sinais com Tool Use. O LLM ativo (Claude, OpenAI, Gemini ou Qwen) pode chamar
// ferramentas ligadas aos motores reais (candles + indicadores, livro de ofertas L2, funding/24h,
// avaliação de risco). Cada chamada é registrada em telemetria para o widget "AI Brain".
//
// Regra de segurança: qualquer falha do LLM (sem chave, erro HTTP, timeout, JSON inválido)
// resulta em HOLD com `agent_error = true`. Um erro de sistema nunca gera BUY/SELL.

import type { AIProviderId } from "@/lib/ai/providers";

export const MIN_RISK_REWARD_THRESHOLD = 4.0;
export const MIN_WIN_PROBABILITY_THRESHOLD = 70; // Exigido estritamente > 70%
export const TOOL_TIMEOUT_MS = 3_000;
export const LLM_TIMEOUT_MS = 20_000;
export const MAX_ITERATIONS = 4;
export const BINANCE = "https://api.binance.com";
export const BINANCE_FUTURES = "https://fapi.binance.com";

// ---------------------------------------------------------------------------
// Telemetria
// ---------------------------------------------------------------------------

/** success: dados reais completos. fallback: dados parciais. failed: sem dados (timeout/erro). */
export type ToolStatus = "success" | "fallback" | "failed";

export interface ToolInvocation {
  name: string;
  label: string;
  status: ToolStatus;
  duration_ms: number;
  args: Record<string, unknown>;
  summary?: string;
  error?: string;
}

export interface AgentTelemetry {
  /** agent: o LLM respondeu. fail_safe: o LLM falhou e o sistema forçou HOLD. */
  mode: "agent" | "fail_safe";
  provider: AIProviderId | null;
  model: string | null;
  iterations: number;
  tools: ToolInvocation[];
  llm_error?: string;
  started_at: string;
  duration_ms: number;
}

export interface AgentSignal {
  signal: "BUY" | "SELL" | "HOLD";
  confidence_score: number;
  risk_reward_ratio: number;
  key_driver: string;
  risk_warning: string;
  stop_loss: number;
  take_profit: number;
  vetoed: boolean;
  veto_reason?: string;
  agent_error: boolean;
  error_reason?: string;
  agent_telemetry: AgentTelemetry;
}

// ---------------------------------------------------------------------------
// Ferramentas (motores reais)
// ---------------------------------------------------------------------------

export interface ToolDef {
  name: string;
  label: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required: string[] };
}

export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"];

export const AGENT_TOOLS: ToolDef[] = [
  {
    name: "trend_momentum_analysis",
    label: "Tendência & Momentum",
    description:
      "Busca candles reais da Binance e calcula RSI(14), EMA 20/50, MACD(12,26,9), ADX(14) e ATR relativo. Use para avaliar tendência e momentum.",
    parameters: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Par, ex: BTCUSDT" },
        interval: { type: "string", enum: INTERVALS, description: "Tempo gráfico" },
      },
      required: ["symbol", "interval"],
    },
  },
  {
    name: "order_book_liquidity",
    label: "Livro de Ofertas L2",
    description:
      "Lê o livro de ofertas L2 real (20 níveis): spread, volume de bids/asks, desequilíbrio de fluxo (OFI, -1 a +1), melhor bid/ask.",
    parameters: {
      type: "object",
      properties: { symbol: { type: "string", description: "Par, ex: BTCUSDT" } },
      required: ["symbol"],
    },
  },
  {
    name: "market_context",
    label: "Funding & Scanner 24h",
    description:
      "Funding rate real dos futuros perpétuos e estatísticas 24h do par, incluindo a posição do par no ranking de volume do scanner de mercado (pares USDT).",
    parameters: {
      type: "object",
      properties: { symbol: { type: "string", description: "Par, ex: BTCUSDT" } },
      required: ["symbol"],
    },
  },
  {
    name: "trade_risk_evaluation",
    label: "Avaliação de Risco",
    description:
      "Valida um plano de trade: calcula a relação risco/retorno real, a distância do stop em múltiplos de ATR (1h) e o slippage estimado pela profundidade do livro. Use antes de propor BUY ou SELL.",
    parameters: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Par, ex: BTCUSDT" },
        side: { type: "string", enum: ["BUY", "SELL"] },
        entry_price: { type: "number" },
        stop_loss: { type: "number" },
        take_profit: { type: "number" },
        order_usd: { type: "number", description: "Tamanho da ordem em USDT (padrão 100)" },
      },
      required: ["symbol", "side", "entry_price", "stop_loss", "take_profit"],
    },
  },
  {
    name: "technical_scanner",
    label: "Scanner Técnico & Pivots",
    description:
      "Calcula os Pivot Points diários (PP, R1, S1, R2, S2), o Composite Score de 6 indicadores (-12 a +12) e detecta a proximidade de resistências. Use para evitar comprar no topo ou colado em resistências.",
    parameters: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Par, ex: BTCUSDT" },
      },
      required: ["symbol"],
    },
  },
];

export const TOOL_LABELS = Object.fromEntries(AGENT_TOOLS.map((t) => [t.name, t.label]));
