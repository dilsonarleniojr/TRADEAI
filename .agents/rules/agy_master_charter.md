# AGY Master Charter — Produção Institucional (Meta 100/100)

- **Regra #1**: Nenhuma funcionalidade pode existir apenas no backend (deve possuir tela, fluxo, feedback visual e monitoramento).
- **Regra #2**: Nenhuma funcionalidade pode existir apenas no frontend (deve possuir endpoint, persistência, logs e auditoria).
- **Regra #3**: Paridade obrigatória entre corretoras (`Binance` e `OKX`, e futuras). Diferença bloqueia deploy via `scripts/check-exchange-parity.ts` e `scripts/release-readiness-gate.ts`.
- **Critério de Aprovação**: 100/100 em Arquitetura, Frontend, Backend, UX, IA, Trading, Risco, Segurança, Performance, Observabilidade, Testes e Paridade Exchanges.
- **REGRA ABSOLUTA**: O sistema NÃO está pronto para produção enquanto existir: 1 rota backend sem frontend, 1 tela sem backend, 1 divergência entre exchanges, 1 vulnerabilidade crítica, 1 erro de build ou 1 arquivo > 800 linhas (refatoração crítica).
- **Ciclo Contínuo**: Escanear -> Mapear -> Identificar gaps -> Implementar -> Testar -> Auditar -> Reportar (14 pontos) -> Atualizar score.
