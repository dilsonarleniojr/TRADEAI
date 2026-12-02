import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

const SAFE_FILE_RE = /^profitability_[a-zA-Z0-9_-]+\.json$/;

export async function GET(request: NextRequest) {
  try {
    const reportsDir = path.join(process.cwd(), "reports");
    let entries: string[] = [];
    try {
      entries = await fs.readdir(reportsDir);
    } catch {
      return NextResponse.json({ empty: true, reports: [] });
    }

    const reports = entries
      .filter((name) => SAFE_FILE_RE.test(name))
      .sort((a, b) => b.localeCompare(a));

    if (reports.length === 0) {
      return NextResponse.json({ empty: true, reports: [] });
    }

    const requested = request.nextUrl.searchParams.get("file");
    let targetFile = reports[0];
    if (requested) {
      if (!SAFE_FILE_RE.test(requested)) {
        return NextResponse.json({ error: "Nome de arquivo inválido." }, { status: 400 });
      }
      if (!reports.includes(requested)) {
        return NextResponse.json({ error: "Relatório não encontrado." }, { status: 404 });
      }
      targetFile = requested;
    }

    const raw = await fs.readFile(path.join(reportsDir, targetFile), "utf-8");
    const parsed = JSON.parse(raw);

    return NextResponse.json({
      empty: false,
      file: targetFile,
      reports,
      ...parsed,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao ler relatórios de lucratividade." },
      { status: 500 }
    );
  }
}
