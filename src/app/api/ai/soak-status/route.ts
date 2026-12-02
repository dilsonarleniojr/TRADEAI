import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const reportsDir = path.join(process.cwd(), "reports");
    const logsFile = path.join(process.cwd(), "logs", "soak_health.jsonl");

    let latestHealth: any = null;
    try {
      const rawLog = await fs.readFile(logsFile, "utf-8");
      const lines = rawLog.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length > 0) latestHealth = JSON.parse(lines[lines.length - 1]);
    } catch {}

    let latestDaily: any = null;
    try {
      const files = (await fs.readdir(reportsDir))
        .filter((f) => /^soak_daily_\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .sort((a, b) => b.localeCompare(a));
      if (files.length > 0) {
        latestDaily = JSON.parse(await fs.readFile(path.join(reportsDir, files[0]), "utf-8"));
      }
    } catch {}

    const uptimeSec = Number(latestHealth?.uptime_sec || 0);
    return NextResponse.json({
      active: Boolean(latestHealth || latestDaily),
      daysRunning: Number((uptimeSec / 86400).toFixed(2)),
      uptimePct: latestHealth ? 100 : 0,
      rssMb: Number(latestHealth?.rss_mb || latestDaily?.rss_mb || 0),
      forwardTrades: Number(latestDaily?.trades || 0),
      verdict: latestDaily?.verdict || (latestHealth ? "RUNNING" : "IDLE"),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Erro ao ler soak status." }, { status: 500 });
  }
}
