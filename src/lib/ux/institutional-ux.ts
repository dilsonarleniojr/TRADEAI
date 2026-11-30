/**
 * UX Institutional Grade (Fase 14)
 * - Workspace Builder (layout drag-and-drop serializável)
 * - Quick Actions Registry (CTRL+K)
 * - Context Engine (preferências aprendidas do operador)
 */

export type WorkspaceWidgetId = "painel" | "grafico" | "book" | "bots" | "pnl" | "ia" | "risco";

export interface WorkspaceLayoutItem {
  id: WorkspaceWidgetId;
  order: number;
  visible: boolean;
  colSpan: 1 | 2 | 3;
}

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutItem[] = [
  { id: "painel", order: 0, visible: true, colSpan: 3 },
  { id: "grafico", order: 1, visible: true, colSpan: 2 },
  { id: "book", order: 2, visible: true, colSpan: 1 },
  { id: "bots", order: 3, visible: true, colSpan: 2 },
  { id: "pnl", order: 4, visible: true, colSpan: 1 },
  { id: "ia", order: 5, visible: true, colSpan: 2 },
  { id: "risco", order: 6, visible: true, colSpan: 1 },
];

export interface QuickActionCommand {
  id: string;
  label: string;
  shortcut?: string;
  category: "bot" | "risk" | "ai" | "navigation";
}

export const QUICK_ACTIONS_CATALOG: QuickActionCommand[] = [
  { id: "create_bot_sol", label: "Criar robô SOL", category: "bot" },
  { id: "pause_all_bots", label: "Pausar todos os robôs", category: "bot" },
  { id: "open_risk_brain", label: "Abrir Risk Brain", category: "risk" },
  { id: "consult_ai", label: "Consultar IA", shortcut: "Ctrl+K", category: "ai" },
  { id: "open_health_center", label: "Abrir Centro de Saúde", category: "navigation" },
];

export interface OperatorContextProfile {
  favoriteAssets: string[];
  favoriteStrategies: string[];
  primaryExchange: "binance" | "okx";
  activeHoursUtc: number[];
}

export function learnOperatorContext(
  current: OperatorContextProfile,
  event: { symbol?: string; strategy?: string; exchange?: "binance" | "okx" }
): OperatorContextProfile {
  const nextAssets = event.symbol
    ? Array.from(new Set([event.symbol.toUpperCase(), ...current.favoriteAssets])).slice(0, 8)
    : current.favoriteAssets;
  const nextStrategies = event.strategy
    ? Array.from(new Set([event.strategy, ...current.favoriteStrategies])).slice(0, 5)
    : current.favoriteStrategies;
  const hour = new Date().getUTCHours();
  const nextHours = Array.from(new Set([hour, ...current.activeHoursUtc])).slice(0, 8);

  return {
    favoriteAssets: nextAssets,
    favoriteStrategies: nextStrategies,
    primaryExchange: event.exchange || current.primaryExchange,
    activeHoursUtc: nextHours,
  };
}
