import fs from "node:fs";
import path from "node:path";

const API_DIR = path.join(process.cwd(), "src", "app", "api");
const SRC_DIR = path.join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const apiRoutes = walk(API_DIR)
  .filter((f) => f.endsWith("route.ts"))
  .map((f) => "/" + path.relative(path.join(process.cwd(), "src", "app"), path.dirname(f)).replace(/\\/g, "/"))
  .filter((r) => r !== "/api");

const frontendFiles = walk(SRC_DIR).filter(
  (f) => /\.(ts|tsx)$/.test(f) && !f.includes(`${path.sep}app${path.sep}api${path.sep}`)
);
const frontendCorpus = frontendFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

const INFRA_PROBES = new Set(["/api/live", "/api/ready", "/api/health"]);
const matched: string[] = [];
const backendOnly: string[] = [];

for (const route of apiRoutes.sort()) {
  if (INFRA_PROBES.has(route)) continue;
  const base = route.replace(/\/\[.*$/, "");
  if (frontendCorpus.includes(base)) matched.push(route);
  else backendOnly.push(route);
}

console.log("=== Frontend Parity Matrix ===");
console.log(`Total de rotas API: ${apiRoutes.length}`);
console.log(`Conectadas ao Frontend: ${matched.length}`);
console.log(`Sem referência direta no Frontend: ${backendOnly.length}`);
for (const r of backendOnly) {
  console.log(` ⚠️  ${r}`);
}
