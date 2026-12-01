// Uso: bun scripts/extract2.ts <arquivo> <ini> <fim> <novo> <headerEnd>
// Extrai [ini,fim] para <novo>. Poda imports do header (1..headerEnd) por uso,
// exporta declarações do bloco usadas no resto e importa de volta (+ re-export).
// Se o bloco usa declarações do resto, exporta-as e importa do original (ciclo; só seguro p/ uso tardio).
import fs from "node:fs";
import path from "node:path";

const [file, ini, fim, novo, headerEnd] = process.argv.slice(2);
const raw = fs.readFileSync(file, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const lines = raw.split(/\r?\n/);
const s = Number(ini), e = Number(fim), h = Number(headerEnd);
const useClient = lines.slice(0, 3).find((l) => /use client/.test(l)) ? '"use client";' : "";
let block = lines.slice(s - 1, e);
let rest = [...lines.slice(0, s - 1), "@@MARK@@", ...lines.slice(e)];
const header = lines.slice(0, h).join("\n");
const declRe = /^(?:export\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z0-9_$]+)/;
const names = (ls: string[]) => ls.map((l) => declRe.exec(l)?.[1]).filter(Boolean) as string[];
const used = (name: string, text: string) => new RegExp(`(?<![A-Za-z0-9_$.])${name}(?![A-Za-z0-9_$])`).test(text);
const isTypeName = (ls: string[], n: string) => ls.some((l) => new RegExp(`^(export\\s+)?(interface|type)\\s+${n}\\b`).test(l));

const blockNames = names(block);
const restNames = names(rest.slice(0, rest.length));
const blockText = block.join("\n");
const restText = rest.join("\n");

// exporta no bloco
block = block.map((l) => (declRe.test(l) && !/^export\s/.test(l) ? "export " + l : l));
// nomes do bloco usados no resto
const back = blockNames.filter((n) => used(n, restText));
// nomes do resto usados no bloco
const fwd = restNames.filter((n) => !blockNames.includes(n) && used(n, blockText));
rest = rest.map((l) => {
  const n = declRe.exec(l)?.[1];
  return n && fwd.includes(n) && !/^export\s/.test(l) ? "export " + l : l;
});

const prunedHeader = header
  .replace(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+("[^"]+"|'[^']+');?/g, (_m, t, ns, from) => {
    const keep = ns.split(",").map((x: string) => x.trim()).filter(Boolean).filter((x: string) => {
      const id = x.replace(/^type\s+/, "").split(/\s+as\s+/).pop()!.trim();
      return used(id, blockText);
    });
    return keep.length ? `import ${t ?? ""}{ ${keep.join(", ")} } from ${from};` : "";
  })
  .replace(/import\s+(type\s+)?([A-Za-z0-9_$]+)\s+from\s+("[^"]+"|'[^']+');?/g, (m, _t, id) => (used(id, blockText) ? m : ""))
  .replace(/^"use client";?/m, "");

const rel = "./" + path.basename(novo).replace(/\.tsx?$/, "");
const orig = "./" + path.basename(file).replace(/\.tsx?$/, "");
const fwdImp = fwd.length ? `import { ${fwd.join(", ")} } from "${orig}";` : "";
const out = [useClient, prunedHeader, fwdImp, "", block.join("\n"), ""].join("\n").replace(/\n{3,}/g, "\n\n");
fs.writeFileSync(novo, out.replace(/\n/g, eol));

const imp = back.length ? `import { ${back.join(", ")} } from "${rel}";\nexport * from "${rel}";` : `export * from "${rel}";`;
const final = rest.join("\n").replace("@@MARK@@", imp);
fs.writeFileSync(file, final.replace(/\n/g, eol));
console.log(`${file}: ${final.split("\n").length}L  ${novo}: ${out.split("\n").length}L  back=[${back.length}] fwd=[${fwd.join(",")}]`);
