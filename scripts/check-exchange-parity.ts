import { assertExchangeParity } from "../src/lib/exchanges/feature-matrix";

const report = assertExchangeParity();

console.log("=== Exchange Feature Matrix (Paridade Automatizada) ===");
console.log("Feature".padEnd(18), "Binance".padEnd(10), "OKX");
console.log("-".repeat(38));

for (const feature of report.features) {
  const bn = report.matrix[feature].binance ? "✅" : "❌";
  const okx = report.matrix[feature].okx ? "✅" : "❌";
  console.log(feature.padEnd(18), bn.padEnd(10), okx);
}

if (!report.ok) {
  console.error("\n❌ FALHA DE PARIDADE ENTRE CORRETORAS:");
  for (const d of report.divergences) {
    console.error(" -", d);
  }
  process.exit(1);
}

console.log("\n✅ Paridade 100% validada entre Binance e OKX.");
