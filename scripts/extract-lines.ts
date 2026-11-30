// Uso: bun scripts/extract-lines.ts <arquivo> <ini> <fim> <novo> <headerEnd> [extraImports] [reexport=1]
// Move linhas [ini,fim] para <novo>, copiando imports (linhas 1..headerEnd) podados pelo uso,
// e acrescenta `export * from` (ou export type) no original.
import fs from "node:fs";
import path from "node:path";

const [file, ini, fim, novo, headerEnd, extra = "", reexport = "1"] = process.argv.slice(2);
const lines = fs.readFileSync(file, "utf8").split("\n");
const s = Number(ini), e = Number(fim), h = Number(headerEnd);
const block = lines.slice(s - 1, e).join("\n");
const header = lines.slice(0, h).join("\n");

// poda imports nomeados não usados no bloco
const pruned = header.replace(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+("[^"]+"|'[^']+');?/g, (_m, t, names, from) => {
  const keep = names.split(",").map((n: string) => n.trim()).filter(Boolean).filter((n: string) => {
    const id = n.replace(/^type\s+/, "").split(/\s+as\s+/).pop()!.trim();
    return new RegExp(`\\b${id}\\b`).test(block);
  });
  return keep.length ? `import ${t ?? ""}{ ${keep.join(", ")} } from ${from};` : "";
}).replace(/import\s+(type\s+)?(\w+)\s+from\s+("[^"]+"|'[^']+');?/g, (m, _t, id) =>
  new RegExp(`\\b${id}\\b`).test(block) ? m : "");

const out = [lines[0].includes("use client") ? lines[0] : "", pruned.replace(/^"use client";?\n?/, ""), extra, "", block, ""].join("\n").replace(/\n{3,}/g, "\n\n");
fs.writeFileSync(novo, out);
const rel = "./" + path.basename(novo).replace(/\.tsx?$/, "");
const rest = [...lines.slice(0, s - 1), ...(reexport === "1" ? [`export * from "${rel}";`] : []), ...lines.slice(e)];
fs.writeFileSync(file, rest.join("\n"));
console.log(file, rest.length, novo, out.split("\n").length);
