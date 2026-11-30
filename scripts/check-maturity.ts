import { computeMaturityIndex } from "../src/lib/governance/maturity-index";

const report = computeMaturityIndex();
console.log("=== Índice de Maturidade TradeAI (#10) ===");
for (const [k, v] of Object.entries(report.scores)) {
  console.log(`${k.padEnd(14)} ${v}/100 ${v >= report.targetMinScore ? "✅" : "⚠️"}`);
}
console.log("-".repeat(30));
console.log(`Score geral:   ${report.overallScore}/100`);
if (report.belowTarget.length > 0) {
  console.log(`Abaixo de ${report.targetMinScore}: ${report.belowTarget.join(", ")}`);
}

