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

export function runFrontendParityAudit() {
  const INFRA_PROBES = new Set(["/api/live", "/api/ready", "/api/health"]);

  const apiRoutes = walk(API_DIR)
    .filter((f) => f.endsWith("route.ts"))
    .map((f) => "/" + path.relative(path.join(process.cwd(), "src", "app"), path.dirname(f)).replace(/\\/g, "/"))
    .filter((r) => r !== "/api" && !INFRA_PROBES.has(r))
    .sort();

  // Corpus 1: Componentes React (.tsx), Hooks e Store (exclui platform-api-client isolado!)
  const directUiFiles = [
    ...walk(path.join(SRC_DIR, "components")).filter((f) => /\.(ts|tsx)$/.test(f)),
    ...walk(path.join(SRC_DIR, "hooks")).filter((f) => /\.(ts|tsx)$/.test(f)),
    ...walk(path.join(SRC_DIR, "lib", "store")).filter((f) => /\.(ts|tsx)$/.test(f)),
    path.join(SRC_DIR, "app", "page.tsx"),
    path.join(SRC_DIR, "lib", "data-provider.tsx"),
  ].filter((f) => fs.existsSync(f));

  const directUiCorpus = directUiFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

  // Corpus 2: Módulos de serviço/domínio em src/lib (exceto platform-api-client.ts que exige verificação de chamada de método na UI!)
  const libDomainFiles = walk(path.join(SRC_DIR, "lib")).filter(
    (f) =>
      /\.(ts|tsx)$/.test(f) &&
      !f.endsWith("platform-api-client.ts")
  );
  const libDomainCorpus = libDomainFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

  // Mapa de métodos do platformApiClient -> verifica se o método é realmente chamado dentro de directUiCorpus!
  const clientPath = path.join(SRC_DIR, "lib", "services", "platform-api-client.ts");
  const clientSource = fs.existsSync(clientPath) ? fs.readFileSync(clientPath, "utf8") : "";

  // Extrai pares metodo -> rota em platformApiClient
  const verifiedViaClientRoutes = new Set<string>();
  const methodRegex = /(\w+)\s*:\s*\([^)]*\)\s*=>[\s\S]*?["'`]((?:\/api\/)[a-zA-Z0-9/_-]+)["'`]/g;
  let match: RegExpExecArray | null;
  while ((match = methodRegex.exec(clientSource)) !== null) {
    const methodName = match[1];
    const routePrefix = match[2];
    if (directUiCorpus.includes(`platformApiClient.${methodName}(`)) {
      verifiedViaClientRoutes.add(routePrefix);
    }
  }

  const matched: string[] = [];
  const backendOnly: string[] = [];

  for (const route of apiRoutes) {
    const base = route.replace(/\/\[.*$/, "");
    const inDirectUi = directUiCorpus.includes(base);
    const inDomainLib = libDomainCorpus.includes(base);
    const inVerifiedClient = Array.from(verifiedViaClientRoutes).some(
      (vr) => vr === base || vr.startsWith(base + "/")
    );

    if (inDirectUi || inDomainLib || inVerifiedClient) {
      matched.push(route);
    } else {
      backendOnly.push(route);
    }
  }

  return {
    totalRoutes: apiRoutes.length,
    matched,
    backendOnly,
    coveragePct: Math.round((matched.length / Math.max(1, apiRoutes.length)) * 100),
  };
}

if (import.meta.main) {
  const audit = runFrontendParityAudit();
  console.log("=== Frontend Parity Matrix (Verified UI + Reachable Client Graph) ===");
  console.log(`Total de rotas API de negócio: ${audit.totalRoutes}`);
  console.log(`Conectadas a fluxos reais de UI: ${audit.matched.length} (${audit.coveragePct}%)`);
  console.log(`Sem fluxo de Frontend: ${audit.backendOnly.length}`);
  for (const r of audit.backendOnly) {
    console.log(` ❌ ${r}`);
  }
  if (audit.backendOnly.length > 0) {
    process.exit(1);
  }
}
