/**
 * Institutional Security (Fase 15)
 * - Security Score (API Keys, OAuth, 2FA, Sessões, IPs, Dispositivos, Permissões)
 * - Behavioral Detection (login incomum, IP anormal, ordens suspeitas)
 * - Secrets Vault status
 */

export interface SecurityAuditInput {
  hasEncryptedKeys: boolean;
  twoFactorEnabled: boolean;
  withdrawalDisabledOnExchangeKeys: boolean;
  oauthConfigured: boolean;
  vaultActive: boolean;
  ipWhitelistActive: boolean;
}

export interface SecurityScoreReport {
  score: number; // 0..100
  grade: "HEDGE_FUND" | "INSTITUTIONAL" | "STANDARD" | "WEAK";
  findings: string[];
}

export interface BehavioralEvent {
  type: "LOGIN" | "ORDER";
  ip?: string;
  knownIps?: string[];
  orderNotionalUsd?: number;
  avgOrderNotionalUsd?: number;
}

export function computeSecurityScore(input: SecurityAuditInput): SecurityScoreReport {
  let score = 0;
  const findings: string[] = [];

  if (input.hasEncryptedKeys) score += 20;
  else findings.push("Chaves sem criptografia AES-256-GCM.");

  if (input.withdrawalDisabledOnExchangeKeys) score += 25;
  else findings.push("Permissão de saque deve estar desabilitada nas chaves.");

  if (input.twoFactorEnabled) score += 20;
  else findings.push("2FA TOTP não habilitado.");

  if (input.vaultActive) score += 15;
  else findings.push("Secrets Vault não ativo.");

  if (input.ipWhitelistActive) score += 10;
  else findings.push("Whitelist de IP recomendada.");

  if (input.oauthConfigured) score += 10;

  const grade = score >= 95 ? "HEDGE_FUND" : score >= 85 ? "INSTITUTIONAL" : score >= 70 ? "STANDARD" : "WEAK";
  return { score, grade, findings };
}

export function detectSuspiciousBehavior(ev: BehavioralEvent): { suspicious: boolean; reason?: string } {
  if (ev.type === "LOGIN" && ev.ip && ev.knownIps && ev.knownIps.length > 0 && !ev.knownIps.includes(ev.ip)) {
    return { suspicious: true, reason: `Login a partir de IP incomum (${ev.ip}).` };
  }
  if (
    ev.type === "ORDER" &&
    ev.orderNotionalUsd &&
    ev.avgOrderNotionalUsd &&
    ev.orderNotionalUsd > ev.avgOrderNotionalUsd * 5
  ) {
    return { suspicious: true, reason: `Ordem suspeita: $${ev.orderNotionalUsd} (> 5x média habitual).` };
  }
  return { suspicious: false };
}
