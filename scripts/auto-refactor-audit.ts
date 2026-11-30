import fs from "node:fs";
import path from "node:path";

const SRC_DIR = path.join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = walk(SRC_DIR);
const largeFiles: Array<{ file: string; lines: number }> = [];

for (const f of files) {
  const lines = fs.readFileSync(f, "utf8").split("\n").length;
  if (lines > 800) {
    largeFiles.push({ file: path.relative(process.cwd(), f), lines });
  }
}

largeFiles.sort((a, b) => b.lines - a.lines);
console.log("=== Auto Refactor Audit (#8) ===");
console.log(`Arquivos analisados: ${files.length}`);
console.log(`Candidatos a modularização (> 800 linhas): ${largeFiles.length}`);
for (const item of largeFiles.slice(0, 10)) {
  console.log(` - ${item.file}: ${item.lines} linhas`);
}

