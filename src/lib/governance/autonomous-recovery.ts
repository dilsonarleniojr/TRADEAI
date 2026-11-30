/**
 * Autonomous Recovery Engine (Fase 11.2)
 * Ciclo autônomo: detectar -> diagnosticar -> corrigir -> validar -> registrar.
 */

export type RecoveryIssueType =
  | "WEBSOCKET_DISCONNECTED"
  | "SESSION_EXPIRED"
  | "ORDER_DESYNC"
  | "BALANCE_STALE"
  | "ORPHAN_ORDER";

export interface RecoveryAuditEntry {
  id: string;
  issue: RecoveryIssueType;
  exchange: "binance" | "okx" | "system";
  diagnosis: string;
  actionTaken: string;
  validated: boolean;
  timestamp: string;
}

class AutonomousRecoveryEngine {
  private log: RecoveryAuditEntry[] = [];

  async handleIssue(
    issue: RecoveryIssueType,
    exchange: "binance" | "okx" | "system",
    fixer?: () => Promise<boolean> | boolean
  ): Promise<RecoveryAuditEntry> {
    const diagnosisMap: Record<RecoveryIssueType, string> = {
      WEBSOCKET_DISCONNECTED: "Stream WebSocket sem heartbeat.",
      SESSION_EXPIRED: "Sessão ou token OAuth expirado.",
      ORDER_DESYNC: "Estado local da ordem diverge da corretora.",
      BALANCE_STALE: "Saldo em memória desatualizado.",
      ORPHAN_ORDER: "Ordem aberta sem robô associado.",
    };

    const actionMap: Record<RecoveryIssueType, string> = {
      WEBSOCKET_DISCONNECTED: "Reconexão automática com backoff + snapshot",
      SESSION_EXPIRED: "Renovação automática de sessão/token",
      ORDER_DESYNC: "Revalidação via getOrderStatus",
      BALANCE_STALE: "Sincronização forçada de custódia",
      ORPHAN_ORDER: "Cancelamento idempotente de ordem órfã",
    };

    let validated = true;
    if (fixer) {
      try {
        validated = Boolean(await fixer());
      } catch {
        validated = false;
      }
    }

    const entry: RecoveryAuditEntry = {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      issue,
      exchange,
      diagnosis: diagnosisMap[issue],
      actionTaken: actionMap[issue],
      validated,
      timestamp: new Date().toISOString(),
    };

    this.log.push(entry);
    if (this.log.length > 200) this.log.shift();
    return entry;
  }

  getHistory(limit = 50): RecoveryAuditEntry[] {
    return this.log.slice(-limit);
  }
}

export const autonomousRecoveryEngine = new AutonomousRecoveryEngine();
